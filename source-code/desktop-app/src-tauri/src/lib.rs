//! The desktop app: the engine (`hproxy_probe`) and the relay (`hproxy_relay`)
//! with a window around them. One module per screen or door:
//!
//!   check       the Checker screen: start a run, cancel it, read one line
//!   connect     the Connect screen: the connection (hproxy-connection), the system
//!               proxy setting and the kill switch
//!   files       import a list, export results: the dialogs open from Rust
//!   fraud       fraud scores of addresses, with the service picked in Settings
//!   places      the person's proxies, groups and picked place, kept here, not in the window
//!   timezone    the computer's time zone matched to the exit while connected
//!
//! The HProxy web APIs (locations, API-mode checking) are the `hproxy-api`
//! crate, shared with the CLI.
//!
//! Updates (`update`, `channel`, `store`, `versions`): at start a copy takes a newer version
//! before its screens open, the way its channel allows (src/components/StartGate.tsx); while it
//! runs the window looks on a timer and offers "Restart to update" (`src/lib/updater.ts`); while
//! nobody uses it the downloaded version installs itself. The Rust side puts the system proxy
//! back on every exit, whichever way the app ends.

mod account;
mod channel;
mod check;
mod connect;
mod files;
mod fraud;
mod notify;
mod phone;
mod places;
#[cfg(desktop)]
mod reminders;
mod store;
mod support;
mod timezone;
mod tool;
mod tray;
mod update;
mod usage;
mod versions;
mod vpn;

use tauri::Manager;

use check::AppState;

/// What the setups on Use with AI name to start this app as the tool with `mcp`
/// (src/main.rs): `hproxy` where the tool's folder is on the user's PATH or the
/// copy came from the Microsoft Store, else the program's full path (src/tool.rs).
#[tauri::command]
fn tool_command(app: tauri::AppHandle) -> Option<String> {
    tool::command(&app)
}

/// The argument the uninstaller starts this program with, followed by the AI
/// tool's folder (windows/installer-hooks.nsh; src/main.rs acts on it first).
#[cfg(windows)]
pub const FORGET_TOOL_PATH: &str = "--forget-tool-path";

/// Take the AI tool's folder off the user's PATH (src/tool.rs). Only a `tool`
/// folder inside the user's own local app data is accepted: the argument comes
/// from our uninstaller, and nothing else may leave the PATH this way. The exit
/// code: 0 done or nothing to do, 1 the PATH could not be written, 2 refused.
#[cfg(windows)]
pub fn forget_tool_path(dir: &str) -> i32 {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default().to_lowercase();
    let dir = std::path::Path::new(dir);
    let inside = !local.is_empty() && dir.to_string_lossy().to_lowercase().starts_with(&format!("{local}\\"));
    let is_tool = dir.file_name().is_some_and(|name| name.eq_ignore_ascii_case("tool"));
    if !(inside && is_tool) {
        return 2;
    }
    match tool::forget_path(dir) {
        Ok(_) => 0,
        Err(_) => 1,
    }
}

/// What must happen however the app ends (closed, an update installing, a
/// restart into the new version): the system proxy and the time zone put back
/// (connect.rs), and what the last checks found written down (places.rs).
pub fn before_exit(app: &tauri::AppHandle) {
    connect::restore_on_exit(app);
    if let Some(places) = app.try_state::<places::PlacesState>() {
        places.flush();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // One copy at a time, and it goes first so a second launch ends before it
    // builds anything. Two copies would each run a relay and each take a
    // snapshot of the system proxy, and only one snapshot can be the truth.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        // `hproxy app --background` wakes the app in the tray; when it already
        // runs, that is done, and the window stays where it is.
        if args.iter().any(|a| a == "--background") {
            return;
        }
        if let Some(window) = app.get_webview_window("main") {
            if !window.is_visible().unwrap_or(true) {
                usage::opened(app);
            }
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    // Signed updates: desktop only. Phones update through their store, and the
    // plugin does not build for them. Which version is taken: newer, and signed
    // after this build was released (update.rs), so an old build of ours cannot
    // come back as a new one.
    #[cfg(desktop)]
    let builder = builder
        .plugin(
            tauri_plugin_updater::Builder::new()
                .default_version_comparator(update::newer_and_signed_after_release)
                .build(),
        )
        // Start with the computer, only when the person ticks it in Settings
        // (off by default). Started that way, the app waits in the tray.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        // The computer's own notifications away from Windows (notify.rs).
        .plugin(tauri_plugin_notification::init());

    // On Android, which app installed this copy (Google Play or a download): channel.rs.
    // And the phone's own controls for the window (the status bar's colours, a buzz,
    // Back to the background): phone.rs.
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(channel::android::plugin())
        .plugin(phone::android::plugin());

    // On Android, the VPN that carries every app to the relay: vpn.rs.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(vpn::android::plugin());

    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Logging. A windowed app has no terminal, so `eprintln!` goes nowhere
        // a user can reach, and a bug report arrives with nothing to go on.
        // This writes to a rotating file in the OS log directory (and to
        // stdout in dev), at Info by default so an ordinary run stays quiet.
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("hproxy-checker".into()),
                    }),
                ])
                .build(),
        )
        .setup(|app| {
            // The window, made here from its config (tauri.conf.json, "create": false) rather than
            // by Tauri before this runs, so the page may read what you copied: My proxies' Paste
            // reads the clipboard (AddProxies.tsx), and without this the system webview asks
            // first or refuses (WebView2, WebKitGTK; a Mac allows it already).
            let main = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("tauri.conf.json has no main window")?;
            tauri::WebviewWindowBuilder::from_config(app.handle(), &main)?
                .enable_clipboard_access()
                .build()?;
            app.manage(AppState::new());
            // The places before anything that connects: the tray and a
            // connection read them (places.rs).
            app.manage(places::PlacesState::open(app.handle()));
            // The hproxy.com account, kept beside the places (account.rs): Help's chat needs it.
            let account = account::AccountState::open(&app.state::<places::PlacesState>());
            app.manage(account);
            // Usage counts, beside the places and only after the person's yes (usage.rs):
            // this start, a crash of the engine, and the finished days sent once an hour.
            let usage_counts = usage::UsageState::open(app.state::<places::PlacesState>().dir());
            app.manage(usage_counts);
            usage::count_panics(app.handle());
            usage::opened(app.handle());
            usage::start(app.handle());
            let geo = app.state::<AppState>().geo.clone();
            app.manage(connect::RelayState::new(app.handle(), geo));
            app.manage(tray::TrayState::default());
            app.manage(update::Pending::default());
            app.manage(timezone::ZoneState::default());
            app.manage(support::SupportChat::new(app.handle()));
            // A previous run that died while connected left the system proxy
            // pointing at a relay that no longer exists. Put it back first.
            if let Some(notice) = connect::repair_on_start(app.handle()) {
                log::warn!("{notice}");
            }
            // The same for a time zone that was matched to the exit (timezone.rs).
            if let Some(notice) = timezone::repair_on_start(app.handle()) {
                log::warn!("{notice}");
            }
            // The icon by the clock. Without it, closing must quit again, or
            // a closed window would leave the app running with no way back.
            #[cfg(desktop)]
            {
                if let Err(e) = tray::build(app.handle()) {
                    log::warn!("the tray icon could not be made: {e}");
                    tray::set_keep_running(app.handle().clone(), false);
                }
                // Quick connect in the tray's menu, from the library.
                tray::places_changed(app.handle());
                // Proxies near the day they expire say so (reminders.rs).
                reminders::start(app.handle());
                // The AI assistant's tool: its own copy, which updates never
                // end (src/tool.rs), brought up to date with this build. The
                // Microsoft Store copy has the package's `hproxy` command
                // instead (src/store.rs).
                #[cfg(all(windows, not(debug_assertions)))]
                if !store::is_store_install() {
                    let handle = app.handle().clone();
                    std::thread::spawn(move || {
                        tool::ensure_copy(&handle);
                    });
                }
                // Started with the computer, or again after a quiet update
                // (src/update.rs): wait in the tray, no window.
                let after_update = update::starts_hidden_after_update(app.handle());
                if after_update || std::env::args().any(|a| a == "--background") {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.hide();
                    }
                }
            }
            Ok(())
        })
        // Closing hides the window to the tray while "Keep running in the
        // background" is on: the connection goes on, with no taskbar button.
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && tray::keeps_running(window.app_handle()) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            check::check_proxies,
            check::cancel_checks,
            check::checker_judges,
            check::check_line,
            check::parse_line,
            files::import_proxy_file,
            files::export_text_file,
            places::describe_lines,
            places::places_get,
            places::places_move_from_window,
            places::places_add,
            places::places_rename,
            places::places_name_each,
            places::places_describe,
            places::places_group_describe,
            places::places_forget,
            places::places_forget_many,
            places::places_pick,
            places::places_group_save,
            places::places_group_from,
            places::places_group_add,
            places::places_group_forget,
            places::places_group_lines,
            places::places_group_members,
            places::places_proxy_line,
            places::places_check,
            connect::connect_start,
            connect::connect_cancel,
            connect::connect_stop,
            connect::connect_status,
            connect::connect_rotate,
            connect::connect_back,
            connect::connect_member,
            connect::connect_probe,
            connect::connect_set_probe,
            connect::connect_set_whole_computer,
            connect::connect_set_kill_switch,
            connect::connect_set_routing,
            connect::connect_set_share,
            connect::system_proxy_current,
            connect::leak_dns,
            timezone::timezone_set_matching,
            timezone::timezone_match_again,
            timezone::timezone_status,
            fraud::fraud_lookup,
            tray::set_keep_running,
            channel::install_channel,
            phone::phone_colors,
            phone::phone_buzz,
            phone::phone_to_background,
            phone::phone_insets,
            update::update_at_start,
            update::update_check,
            update::update_download,
            update::update_install,
            update::update_forget,
            update::update_idle,
            update::update_install_quietly,
            store::store_install,
            store::store_update_at_start,
            account::account_status,
            account::account_sign_in,
            account::account_sign_in_cancel,
            account::account_sign_out,
            account::account_profiles_get,
            account::account_profiles_put,
            support::chat_open,
            support::chat_send,
            support::chat_read,
            support::chat_close,
            versions::versions_check,
            usage::usage_get,
            usage::usage_answer,
            usage::usage_count,
            tool_command,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app, event| {
        // Whichever way the app ends, a machine must never be left pointing at
        // a relay that no longer exists. Both events can fire; the restore
        // takes the running relay out of the state and the flush clears what
        // was waiting, so the second call finds nothing to do.
        if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
            before_exit(app);
        }
    });
}
