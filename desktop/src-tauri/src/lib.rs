//! The TinyFloor desktop app: a window on https://app.tinyfloor.com, the same
//! app as the browser, plus what a tab can't do (docs/desktop.md). The window
//! has no frame: the page draws the title bar, and its capability
//! (capabilities/app.json) opens only the window's buttons and the update to it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::webview::{
    NewWindowFeatures, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse,
};
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, Runtime, Url, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

mod package;
#[cfg(windows)]
mod toast;
mod tray;
mod updates;

/// Starting at login, the app opens in the tray, not on screen.
const HIDDEN: &str = "--hidden";

/// The sites the window is for. Debug builds can also open the preview deploy
/// (`TINYFLOOR_APP_URL=https://app-preview.tinyfloor.com`).
pub(crate) const APP_HOSTS: &[&str] = if cfg!(debug_assertions) {
    &["app.tinyfloor.com", "app-preview.tinyfloor.com"]
} else {
    &["app.tinyfloor.com"]
};

fn is_app(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| APP_HOSTS.contains(&host))
}

/// The office asks for the mic, camera and notifications when someone turns
/// them on, the same as in a browser. The app answers for it, the way other
/// desktop call apps do; Windows and macOS still keep their own mic and camera
/// switches.
fn on_permission_request<R: Runtime>(
    webview: Webview<R>,
    kind: PermissionKind,
) -> PermissionResponse {
    let on_app = webview.url().is_ok_and(|url| is_app(&url));
    match kind {
        PermissionKind::Microphone | PermissionKind::Camera | PermissionKind::Notifications
            if on_app =>
        {
            PermissionResponse::Allow
        }
        _ => PermissionResponse::Default,
    }
}

/// Tells the page it's in the app (`window.tinyfloorDesktop`), so it can sign
/// in through the browser and draws the title bar. Only on the app's own pages.
fn marker_script(analytics: bool) -> String {
    format!(
        r#"if (location.protocol === "https:" && {hosts:?}.includes(location.hostname)) Object.defineProperty(window, "tinyfloorDesktop", {{ value: Object.freeze({{ version: "{version}", analytics: {analytics}, titlebar: true, popOut: true }}) }});"#,
        hosts = APP_HOSTS,
        version = env!("CARGO_PKG_VERSION"),
    )
}

/// Files the installer leaves in the app's config folder for the choices on
/// its last page (desktop/src-tauri/installer.nsh): usage data off, and start
/// at login already decided.
const NO_ANALYTICS: &str = "no-analytics";
const START_AT_LOGIN_SET: &str = "start-at-login-set";

fn chose<R: Runtime>(app: &AppHandle<R>, file: &str) -> bool {
    app.path()
        .app_config_dir()
        .is_ok_and(|dir| dir.join(file).exists())
}

/// Links to anywhere but the app open in the person's browser, so the window
/// never wanders off the app with no way back.
fn open_in_browser<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn build_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
        .expect("tauri.conf.json has the main window");
    if cfg!(debug_assertions) {
        if let Some(url) = std::env::var("TINYFLOOR_APP_URL")
            .ok()
            .and_then(|url| url.parse::<Url>().ok())
        {
            if is_app(&url) {
                config.url = WebviewUrl::External(url);
            }
        }
    }

    let navigating = app.clone();
    let opening = app.clone();
    WebviewWindowBuilder::from_config(app, &config)?
        .initialization_script(marker_script(!chose(app, NO_ANALYTICS)))
        .on_navigation(move |url| {
            let leaving = matches!(url.scheme(), "http" | "https" | "mailto") && !is_app(url);
            if leaving {
                open_in_browser(&navigating, url);
            }
            !leaving
        })
        // Pop-ups and target="_blank" links go to the browser too; a blank
        // popup is the page's small window that stays on top.
        .on_new_window(move |url, features| {
            if url.as_str() == "about:blank" {
                return match pop_out(&opening, features) {
                    Ok(window) => NewWindowResponse::Create { window },
                    Err(_) => NewWindowResponse::Deny,
                };
            }
            open_in_browser(&opening, &url);
            NewWindowResponse::Deny
        })
        // Shown once the page has drawn, so it never opens on a blank white window.
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished
                && SHOW_ON_LOAD.swap(false, Ordering::SeqCst)
            {
                show(&window);
            }
        })
        .build()
        .inspect(paint_behind)
}

/// What shows between one page and the next (WebView2 paints white): the
/// app's rail colour (web-shared ui.css) in the system's light or dark.
fn paint_behind<R: Runtime>(window: &WebviewWindow<R>) {
    let dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
    let color = if dark {
        Color(0x09, 0x09, 0x0a, 0xff)
    } else {
        Color(0xf0, 0xf0, 0xec, 0xff)
    };
    let _ = window.set_background_color(Some(color));
}

/// The window waits for its page before it shows (`--hidden` aside).
static SHOW_ON_LOAD: AtomicBool = AtomicBool::new(false);
/// If the page is slow, the window shows anyway after this long.
const SHOW_AT_MOST_AFTER: Duration = Duration::from_secs(4);

const POP_OUT: &str = "pop-out";

/// The page's small window that stays on top (app-frontend lib/pip.ts), in
/// place of Chrome's picture-in-picture: its popup becomes a window over
/// every other, which the page draws into. One at a time.
fn pop_out<R: Runtime>(
    app: &AppHandle<R>,
    features: NewWindowFeatures,
) -> tauri::Result<WebviewWindow<R>> {
    if let Some(old) = app.get_webview_window(POP_OUT) {
        let _ = old.destroy();
    }
    WebviewWindowBuilder::new(
        app,
        POP_OUT,
        WebviewUrl::External("about:blank".parse().expect("a valid address")),
    )
    .window_features(features)
    .title("TinyFloor")
    .always_on_top(true)
    .skip_taskbar(true)
    .min_inner_size(240.0, 180.0)
    .build()
}

pub(crate) fn show<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// `tinyfloor://auth?code=…`: the browser finished signing in (docs/desktop.md).
/// The window loads the page that trades the code for a session; the code is
/// useless without the secret that page kept.
fn open_link<R: Runtime>(app: &AppHandle<R>, link: &Url) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if link.scheme() == "tinyfloor" && link.host_str() == Some("auth") {
        let code = link
            .query_pairs()
            .find(|(key, _)| key == "code")
            .map(|(_, value)| value.into_owned())
            .filter(|code| {
                code.len() == 43
                    && code
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            });
        let base = window.url().ok().filter(is_app);
        if let (Some(code), Some(base)) = (code, base) {
            if let Ok(mut target) = base.join("/desktop/signed-in") {
                target.query_pairs_mut().append_pair("code", &code);
                let _ = window.navigate(target);
            }
        }
    }
    show(&window);
}

/// An installed app starts at login from its first run, as Slack and Discord
/// do; turned off in the tray, it stays off. Dev builds never add themselves.
fn start_at_login_once<R: Runtime>(app: &AppHandle<R>) {
    // The Store's copy: its startup task is on from the start (desktop/store).
    if cfg!(debug_assertions) || package::packaged() {
        return;
    }
    let Ok(dir) = app.path().app_config_dir() else {
        return;
    };
    let marker = dir.join(START_AT_LOGIN_SET);
    if marker.exists() || app.autolaunch().enable().is_err() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&marker, ""));
}

pub fn run() {
    tauri::Builder::default()
        // First, so a second launch (or a tinyfloor:// link) goes to the running app.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                show(&window);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![HIDDEN]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_permission_request(on_permission_request)
        .invoke_handler(tauri::generate_handler![
            updates::update_version,
            updates::install_update
        ])
        .setup(|app| {
            let window = build_window(app.handle())?;
            // Closing the window leaves the app in the tray, still in the office.
            let hide = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = hide.hide();
                }
            });
            if !std::env::args().any(|arg| arg == HIDDEN) && !package::started_at_login() {
                SHOW_ON_LOAD.store(true, Ordering::SeqCst);
                let late = window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(SHOW_AT_MOST_AFTER).await;
                    if SHOW_ON_LOAD.swap(false, Ordering::SeqCst) {
                        show(&late);
                    }
                });
            }
            #[cfg(windows)]
            toast::attach(&window);
            start_at_login_once(app.handle());
            tray::build(app.handle())?;
            updates::start(app.handle());
            // Installers register the scheme. A dev build takes it only when
            // asked (TINYFLOOR_DEV_LINKS=1): otherwise it would take sign-in's
            // way back from the installed app on the same machine.
            #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
            if std::env::var_os("TINYFLOOR_DEV_LINKS").is_some() {
                app.deep_link().register_all()?;
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for link in event.urls() {
                    open_link(&handle, &link);
                }
            });
            if let Some(links) = app.deep_link().get_current()? {
                for link in links {
                    open_link(app.handle(), &link);
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("TinyFloor failed to start");
}
