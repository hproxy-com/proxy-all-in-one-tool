//! Signing in to the apps with an hproxy.com account (2026-12-26): the website's half, as the apps call it.
//!
//! The browser signs in on hproxy.com, where the person's session usually lasts two years, and sends a one-time code
//! back to the app on this computer; the app swaps the code here for a key that can read the account and never spend
//! (its scope is `proxies`). PKCE (RFC 7636) binds the code to the app that started: only the verifier made here, whose
//! SHA-256 went out as the challenge, can swap it, so a code read off an address is worth nothing.
//!
//!   start          the sign-in's random values: `state`, the verifier, its challenge
//!   sign_in_page   `https://hproxy.com/login/app?port&state&challenge&device`, opened in the browser
//!   swap           `POST https://hproxy.com/v1/app/token {code, verifier}`: the key and the account's email
//!   chat_identity  `GET https://hproxy.com/v1/app/chat-identity` with the key: the support chat's signed claim
//!   sign_out       `POST https://hproxy.com/v1/app/sign-out` with the key: the key is revoked
//!   profiles_get   `GET https://hproxy.com/v1/app/profiles` with the key: the app's profiles kept in the account
//!   profiles_put   `PUT https://hproxy.com/v1/app/profiles` with the key: this app's profiles, the whole copy
//!
//! With the key, hproxy.com sends a `/v1/` request to its key door.

use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::HttpClient;

/// The website every door here is on.
pub const SITE: &str = "https://hproxy.com";

/// A sign-in's random values. `state` comes back with the code and must match; the verifier stays in the app.
#[derive(Debug, Clone)]
pub struct Start {
    pub state: String,
    pub verifier: String,
    pub challenge: String,
}

/// New values for one sign-in, from the system's randomness.
pub fn start() -> Result<Start, String> {
    let state = random_b64(32)?;
    let verifier = random_b64(32)?;
    let challenge = challenge_of(&verifier);
    Ok(Start {
        state,
        verifier,
        challenge,
    })
}

/// The page the browser opens: the site's own sign-in when needed, then one press, then back to `port` here.
pub fn sign_in_page(start: &Start, port: u16, device: &str) -> String {
    format!(
        "{SITE}/login/app?port={port}&state={}&challenge={}&device={}",
        start.state,
        start.challenge,
        percent(device)
    )
}

/// The S256 challenge of a verifier: `BASE64URL(SHA256(verifier))`, no padding.
pub fn challenge_of(verifier: &str) -> String {
    b64url(&Sha256::digest(verifier.as_bytes()))
}

/// What the swap gives: the key, and whose account it opens.
#[derive(Debug, Clone, Deserialize)]
pub struct Signed {
    pub key: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(rename = "userId")]
    pub user_id: String,
}

/// Why a door with the key said no.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// The key no longer opens the account (revoked in the dashboard, or signed out elsewhere): sign in again.
    SignedOut,
    /// Anything else, in words for the person.
    Other(String),
}

/// Swap the code the browser brought for the key.
pub async fn swap(client: &HttpClient, code: &str, verifier: &str) -> Result<Signed, String> {
    let resp = client
        .post(format!("{SITE}/v1/app/token"))
        .json(&json!({ "code": code, "verifier": verifier }))
        .send()
        .await
        .map_err(|e| format!("hproxy.com could not be reached: {e}"))?;
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(words_of(&body).unwrap_or_else(|| format!("Signing in did not work ({status}). Try again.")));
    }
    serde_json::from_value(body).map_err(|_| "hproxy.com answered something this app does not read.".to_string())
}

/// The support chat's identity claim for the key's account: `{email, userId, hmac, signupSite?, signupSiteHmac?}`.
pub async fn chat_identity(client: &HttpClient, key: &str) -> Result<Value, Refused> {
    let resp = client
        .get(format!("{SITE}/v1/app/chat-identity"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| Refused::Other(format!("hproxy.com could not be reached: {e}")))?;
    let status = resp.status();
    if status.as_u16() == 401 {
        return Err(Refused::SignedOut);
    }
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(Refused::Other(
            words_of(&body).unwrap_or_else(|| format!("hproxy.com answered {status}.")),
        ));
    }
    Ok(body)
}

/// Sign out: the key is revoked on hproxy.com. A key that no longer works is signed out already.
pub async fn sign_out(client: &HttpClient, key: &str) -> Result<(), String> {
    let resp = client
        .post(format!("{SITE}/v1/app/sign-out"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| format!("hproxy.com could not be reached: {e}"))?;
    let status = resp.status();
    if status.is_success() || status.as_u16() == 401 {
        return Ok(());
    }
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    Err(words_of(&body).unwrap_or_else(|| format!("hproxy.com answered {status}.")))
}

/// The account's copy of the app's profiles: `{profiles: [{id, name, settings}], active?, updatedAt}` (an account that
/// never kept any: `profiles` empty, `updatedAt` null).
pub async fn profiles_get(client: &HttpClient, key: &str) -> Result<Value, Refused> {
    let resp = client
        .get(format!("{SITE}/v1/app/profiles"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| Refused::Other(format!("hproxy.com could not be reached: {e}")))?;
    answer_of(resp).await
}

/// Keep this app's profiles in the account, the whole copy (the last write wins). The copy as kept comes back.
pub async fn profiles_put(client: &HttpClient, key: &str, doc: &Value) -> Result<Value, Refused> {
    let resp = client
        .put(format!("{SITE}/v1/app/profiles"))
        .bearer_auth(key)
        .json(doc)
        .send()
        .await
        .map_err(|e| Refused::Other(format!("hproxy.com could not be reached: {e}")))?;
    answer_of(resp).await
}

/// A keyed door's answer: its body, a signed-out key, or the door's own words.
async fn answer_of(resp: reqwest::Response) -> Result<Value, Refused> {
    let status = resp.status();
    if status.as_u16() == 401 {
        return Err(Refused::SignedOut);
    }
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(Refused::Other(
            words_of(&body).unwrap_or_else(|| format!("hproxy.com answered {status}.")),
        ));
    }
    Ok(body)
}

/// hproxy.com's own words for a refusal (`{"error": "...", "code": "..."}`).
fn words_of(body: &Value) -> Option<String> {
    body.get("error")
        .or_else(|| body.get("message"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 300)
        .map(String::from)
}

fn random_b64(n: usize) -> Result<String, String> {
    let mut bytes = vec![0u8; n];
    getrandom::getrandom(&mut bytes).map_err(|e| format!("this computer gave no randomness: {e}"))?;
    Ok(b64url(&bytes))
}

/// Base64url without padding (RFC 4648 5): what PKCE and hproxy.com's codes use.
fn b64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        let chars = chunk.len() + 1;
        for i in 0..chars {
            out.push(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

/// A value for an address's query: everything but `A-Z a-z 0-9 - . _ ~` percent-encoded.
fn percent(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rfc_7636_example_verifier_gives_its_challenge() {
        // RFC 7636, Appendix B: hproxy.com checks the same pair.
        assert_eq!(
            challenge_of("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn base64url_matches_the_rfc_4648_vectors_without_padding() {
        for (raw, want) in [
            ("", ""),
            ("f", "Zg"),
            ("fo", "Zm8"),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg"),
            ("fooba", "Zm9vYmE"),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(b64url(raw.as_bytes()), want);
        }
        assert_eq!(b64url(&[0xfb, 0xff]), "-_8");
    }

    #[test]
    fn a_start_has_the_lengths_the_brain_accepts() {
        let s = start().unwrap();
        assert_eq!(s.state.len(), 43);
        assert_eq!(s.verifier.len(), 43);
        assert_eq!(s.challenge, challenge_of(&s.verifier));
        assert_ne!(s.state, s.verifier);
    }

    #[test]
    fn the_page_carries_the_values_and_an_encoded_computer_name() {
        let s = Start {
            state: "st".into(),
            verifier: "v".into(),
            challenge: "ch".into(),
        };
        assert_eq!(
            sign_in_page(&s, 53682, "Front desk's PC & co"),
            "https://hproxy.com/login/app?port=53682&state=st&challenge=ch&device=Front%20desk%27s%20PC%20%26%20co"
        );
    }

    #[test]
    fn the_brains_words_are_read_from_its_envelope() {
        assert_eq!(
            words_of(&json!({ "error": "Run out", "code": "invalid_code" })).as_deref(),
            Some("Run out")
        );
        assert_eq!(words_of(&json!({ "nothing": 1 })), None);
    }
}
