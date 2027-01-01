//! The person's hproxy.com account in the app (2026-12-26): signing in, the key it gives, signing out.
//!
//! Optional everywhere but in Help: checking, connecting and the free exits work without an account; the support
//! chat needs one, so support knows who writes and a chat cannot be flooded anonymously from the app.
//!
//! Signing in happens in the browser, where most people are signed in to hproxy.com already (sessions last two
//! years) and where the site's own protection runs (OAuth 2.0 for native apps: a loopback redirect, RFC 8252, with
//! PKCE, RFC 7636):
//!
//! 1. Listen on `127.0.0.1` on a free port; make the sign-in's random values (`hproxy_api::account::start`).
//! 2. Open `https://hproxy.com/login/app?port&state&challenge&device` in the browser. The site signs the person in
//!    if needed and asks for one press, Continue.
//! 3. The browser comes back to `http://127.0.0.1:<port>/signed-in?code&state`. The state must be this sign-in's;
//!    the browser is sent on to the site's "You're signed in" page.
//! 4. The code is swapped for a key (`hproxy_api::account::swap`, with the verifier only this app holds). The key
//!    can read the account and never spend (scope `proxies`), and is kept in `account.json` beside the places.
//!
//! The server's half: hproxy.com's sign-in doors (`/v1/app/...`) and its page `/login/app`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Notify;

use crate::places::PlacesState;

/// How long the app waits for the browser: long enough to sign up and read a code from a mail.
const BROWSER_WAIT: Duration = Duration::from_secs(15 * 60);
/// How long one connection to the listener may take to say what it wants.
const REQUEST_WAIT: Duration = Duration::from_secs(5);
/// The most of a request the listener reads: the first line is all it needs.
const REQUEST_MOST: usize = 8 * 1024;
/// Where the browser goes once the app holds its key.
const DONE_PAGE: &str = "https://hproxy.com/login/app?done=1";
const FILE: &str = "account.json";

/// What the app keeps of the account.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    key: String,
    #[serde(default)]
    email: Option<String>,
    user_id: String,
    /// When it signed in, milliseconds since 1970.
    #[serde(default)]
    at: u64,
}

/// What the window sees: never the key.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AccountView {
    pub signed_in: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

pub struct AccountState {
    saved: Mutex<Option<Saved>>,
    file: Option<PathBuf>,
    /// A sign-in waiting for the browser hears here that it is called off (Cancel, or a new Sign in).
    called_off: Notify,
}

impl AccountState {
    /// The account kept beside the places (one folder for everything the app keeps).
    pub fn open(places: &PlacesState) -> Self {
        let file = places.dir().map(|d| d.join(FILE));
        let saved = file.as_deref().and_then(read_saved);
        AccountState {
            saved: Mutex::new(saved),
            file,
            called_off: Notify::new(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<Saved>> {
        self.saved.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn view(&self) -> AccountView {
        let saved = self.lock();
        AccountView {
            signed_in: saved.is_some(),
            email: saved.as_ref().and_then(|s| s.email.clone()),
        }
    }

    /// The key, for the doors that need it (the support chat's identity).
    pub fn key(&self) -> Option<String> {
        self.lock().as_ref().map(|s| s.key.clone())
    }

    fn keep(&self, saved: Option<Saved>) -> Result<(), String> {
        if let Some(file) = &self.file {
            match &saved {
                Some(s) => write_saved(file, s)?,
                None => match std::fs::remove_file(file) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(format!("the account file could not be removed: {e}")),
                },
            }
        }
        *self.lock() = saved;
        Ok(())
    }
}

fn read_saved(file: &Path) -> Option<Saved> {
    let text = std::fs::read_to_string(file).ok()?;
    serde_json::from_str::<Saved>(&text)
        .ok()
        .filter(|s| !s.key.trim().is_empty())
}

/// Written whole and moved into place, so a crash never leaves half a file; on Linux and a Mac readable by its owner only.
fn write_saved(file: &Path, saved: &Saved) -> Result<(), String> {
    let text = serde_json::to_string_pretty(saved).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("the account could not be kept: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, file).map_err(|e| format!("the account could not be kept: {e}"))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// What the computer is called, for the key's label on hproxy.com ("HProxy app · OFFICE-PC"): the person sees there
/// which computers are signed in. Empty when nothing says.
fn computer_name() -> String {
    let from_env = ["COMPUTERNAME", "HOSTNAME"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|v| !v.trim().is_empty()));
    if let Some(name) = from_env {
        return name.trim().to_string();
    }
    #[cfg(target_os = "macos")]
    if let Ok(out) = std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
    {
        let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !name.is_empty() {
            return name;
        }
    }
    std::fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn tell_window(app: &AppHandle, view: &AccountView) {
    let _ = app.emit("account-changed", view);
}

fn to_front(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// What one request to the listener asks: the sign-in's answer, or anything else.
#[derive(Debug, PartialEq, Eq)]
enum Heard {
    /// `/signed-in?code&state`.
    SignedIn { code: String, state: String },
    /// Another address (the browser's icon request, a stray visit).
    Other,
}

/// The first line of a request, read: `GET /signed-in?code=..&state=.. HTTP/1.1`.
fn heard(request: &str) -> Heard {
    let Some(line) = request.lines().next() else {
        return Heard::Other;
    };
    let mut parts = line.split(' ');
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Heard::Other;
    };
    let Some(query) = target.strip_prefix("/signed-in?") else {
        return Heard::Other;
    };
    let mut code = None;
    let mut state = None;
    for pair in query.split('&') {
        match pair.split_once('=') {
            Some(("code", v)) => code = Some(v.to_string()),
            Some(("state", v)) => state = Some(v.to_string()),
            _ => {}
        }
    }
    match (code, state) {
        (Some(code), Some(state)) if !code.is_empty() => Heard::SignedIn { code, state },
        _ => Heard::Other,
    }
}

async fn answer(stream: &mut TcpStream, head: &str, body: &str) {
    let reply = format!(
        "{head}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(reply.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// Wait on the listener for the browser bringing this sign-in's code; every other visit is answered and ignored.
async fn code_from_browser(listener: &TcpListener, state: &str) -> String {
    loop {
        let Ok((mut stream, _)) = listener.accept().await else {
            continue;
        };
        let mut buf = vec![0u8; REQUEST_MOST];
        let mut got = 0;
        let read = tokio::time::timeout(REQUEST_WAIT, async {
            while got < buf.len() {
                match stream.read(&mut buf[got..]).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        got += n;
                        if buf[..got].windows(4).any(|w| w == b"\r\n\r\n") {
                            break;
                        }
                    }
                }
            }
        })
        .await;
        if read.is_err() || got == 0 {
            continue;
        }
        let request = String::from_utf8_lossy(&buf[..got]).to_string();
        match heard(&request) {
            Heard::SignedIn { code, state: came } if came == state => {
                let head = format!("HTTP/1.1 302 Found\r\nLocation: {DONE_PAGE}");
                answer(&mut stream, &head, "Signed in. Go back to the HProxy app.").await;
                return code;
            }
            Heard::SignedIn { .. } => {
                answer(
                    &mut stream,
                    "HTTP/1.1 400 Bad Request",
                    "This sign-in belongs to an earlier try. Press Sign in in the HProxy app again.",
                )
                .await;
            }
            Heard::Other => answer(&mut stream, "HTTP/1.1 404 Not Found", "Not here.").await,
        }
    }
}

/// Whether the person is signed in, and as whom.
#[tauri::command]
pub fn account_status(account: State<'_, AccountState>) -> AccountView {
    account.view()
}

/// Sign in with hproxy.com in the browser (see the top of this file). Waits for the browser, up to 15 minutes; a
/// second press, or Cancel, calls the first off.
#[tauri::command]
pub async fn account_sign_in(app: AppHandle, account: State<'_, AccountState>) -> Result<AccountView, String> {
    account.called_off.notify_waiters();
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("The app could not wait for your browser: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let start = hproxy_api::account::start()?;
    let page = hproxy_api::account::sign_in_page(&start, port, &computer_name());
    app.opener()
        .open_url(page, None::<&str>)
        .map_err(|e| format!("Your browser could not be opened: {e}"))?;

    let code = tokio::select! {
        waited = tokio::time::timeout(BROWSER_WAIT, code_from_browser(&listener, &start.state)) => {
            waited.map_err(|_| "Your browser did not come back. Press Sign in to try again.".to_string())?
        }
        _ = account.called_off.notified() => return Err("stopped".into()),
    };
    drop(listener);

    let client = hproxy_api::http_client("hproxy-checker", Duration::from_secs(20));
    let signed = hproxy_api::account::swap(&client, &code, &start.verifier).await?;
    account.keep(Some(Saved {
        key: signed.key,
        email: signed.email,
        user_id: signed.user_id,
        at: now_ms(),
    }))?;
    let view = account.view();
    log::info!("signed in to hproxy.com");
    tell_window(&app, &view);
    to_front(&app);
    Ok(view)
}

/// Stop a sign-in that waits for the browser.
#[tauri::command]
pub fn account_sign_in_cancel(account: State<'_, AccountState>) {
    account.called_off.notify_waiters();
}

/// Sign out: the key is revoked on hproxy.com (when it can be reached), and forgotten here either way.
#[tauri::command]
pub async fn account_sign_out(
    app: AppHandle,
    account: State<'_, AccountState>,
    chat: State<'_, crate::support::SupportChat>,
) -> Result<AccountView, String> {
    if let Some(key) = account.key() {
        let client = hproxy_api::http_client("hproxy-checker", Duration::from_secs(10));
        if let Err(e) = hproxy_api::account::sign_out(&client, &key).await {
            log::warn!("the key could not be revoked on hproxy.com ({e}); forgotten here");
        }
    }
    signed_out(&app, &account, &chat)
}

/// Forget the account here: the key no longer works (revoked on hproxy.com) or the person signed out. The chat that
/// knew who they were closes with it.
pub fn signed_out(
    app: &AppHandle,
    account: &AccountState,
    chat: &crate::support::SupportChat,
) -> Result<AccountView, String> {
    chat.forget_who();
    account.keep(None)?;
    let view = account.view();
    tell_window(app, &view);
    Ok(view)
}

/// A keyed door's refusal, in the window's words; a key hproxy.com no longer takes signs the app out first.
fn refused(app: &AppHandle, account: &AccountState, why: hproxy_api::account::Refused) -> String {
    match why {
        hproxy_api::account::Refused::SignedOut => {
            let chat = app.state::<crate::support::SupportChat>();
            if let Err(e) = signed_out(app, account, &chat) {
                log::warn!("signing out after a revoked key: {e}");
            }
            "signed out".into()
        }
        hproxy_api::account::Refused::Other(words) => words,
    }
}

/// The account's copy of the profiles (lib/profileSync.ts), or None while nobody is signed in.
#[tauri::command]
pub async fn account_profiles_get(
    app: AppHandle,
    account: State<'_, AccountState>,
) -> Result<Option<serde_json::Value>, String> {
    let Some(key) = account.key() else {
        return Ok(None);
    };
    let client = hproxy_api::http_client("hproxy-checker", Duration::from_secs(15));
    match hproxy_api::account::profiles_get(&client, &key).await {
        Ok(doc) => Ok(Some(doc)),
        Err(why) => Err(refused(&app, &account, why)),
    }
}

/// Keep this app's profiles in the account; the copy as kept comes back.
#[tauri::command]
pub async fn account_profiles_put(
    app: AppHandle,
    account: State<'_, AccountState>,
    doc: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let Some(key) = account.key() else {
        return Err("signed out".into());
    };
    let client = hproxy_api::http_client("hproxy-checker", Duration::from_secs(15));
    hproxy_api::account::profiles_put(&client, &key, &doc)
        .await
        .map_err(|why| refused(&app, &account, why))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_browsers_answer_is_read_from_the_first_line() {
        assert_eq!(
            heard("GET /signed-in?code=c0de&state=st4te HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"),
            Heard::SignedIn {
                code: "c0de".into(),
                state: "st4te".into()
            }
        );
        assert_eq!(heard("GET /favicon.ico HTTP/1.1\r\n\r\n"), Heard::Other);
        assert_eq!(heard("POST /signed-in?code=c&state=s HTTP/1.1\r\n\r\n"), Heard::Other);
        assert_eq!(heard("GET /signed-in?state=s HTTP/1.1\r\n\r\n"), Heard::Other);
        assert_eq!(heard("GET /signed-in?code=&state=s HTTP/1.1\r\n\r\n"), Heard::Other);
        assert_eq!(heard(""), Heard::Other);
    }

    #[test]
    fn the_account_is_kept_and_forgotten_in_its_file() {
        let dir = std::env::temp_dir().join(format!("hproxy-account-test-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = AccountState {
            saved: Mutex::new(None),
            file: Some(dir.join(FILE)),
            called_off: Notify::new(),
        };
        assert!(!state.view().signed_in);
        state
            .keep(Some(Saved {
                key: "hpx_test".into(),
                email: Some("a@example.com".into()),
                user_id: "u1".into(),
                at: 1,
            }))
            .unwrap();
        assert_eq!(
            state.view(),
            AccountView {
                signed_in: true,
                email: Some("a@example.com".into())
            }
        );
        assert_eq!(read_saved(&dir.join(FILE)).unwrap().key, "hpx_test");
        let shown = serde_json::to_string(&state.view()).unwrap();
        assert!(!shown.contains("hpx_test"), "the window never sees the key");
        state.keep(None).unwrap();
        assert!(!dir.join(FILE).exists());
        assert!(!state.view().signed_in);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn only_this_sign_ins_state_is_taken_and_the_browser_is_sent_on() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let browser = tokio::spawn(async move {
            let mut said = Vec::new();
            for path in [
                "/favicon.ico",
                "/signed-in?code=old&state=other",
                "/signed-in?code=fresh&state=mine",
            ] {
                let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
                s.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
                    .await
                    .unwrap();
                let mut reply = String::new();
                let _ = s.read_to_string(&mut reply).await;
                said.push(reply.lines().next().unwrap_or_default().to_string());
                if path.contains("fresh") {
                    assert!(reply.contains(&format!("Location: {DONE_PAGE}")));
                }
            }
            said
        });
        let code = code_from_browser(&listener, "mine").await;
        assert_eq!(code, "fresh");
        let said = browser.await.unwrap();
        assert_eq!(
            said,
            [
                "HTTP/1.1 404 Not Found",
                "HTTP/1.1 400 Bad Request",
                "HTTP/1.1 302 Found"
            ]
        );
    }
}
