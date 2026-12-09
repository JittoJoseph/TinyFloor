//! The TinyFloor desktop app: a window on https://app.tinyfloor.com, the same
//! app as the browser, plus what a tab can't do (docs/desktop.md). The page
//! gets no access to anything native: there is no capability for it.

use tauri::webview::{NewWindowResponse, PermissionKind, PermissionResponse};
use tauri::{
    AppHandle, Manager, Runtime, Url, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

/// The sites the window is for. Debug builds can also open the preview deploy
/// (`TINYFLOOR_APP_URL=https://app-preview.tinyfloor.com`).
const APP_HOSTS: &[&str] = if cfg!(debug_assertions) {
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
/// in through the browser. Only on the app's own pages.
fn marker_script() -> String {
    format!(
        r#"if (location.protocol === "https:" && {hosts:?}.includes(location.hostname)) Object.defineProperty(window, "tinyfloorDesktop", {{ value: Object.freeze({{ version: "{version}" }}) }});"#,
        hosts = APP_HOSTS,
        version = env!("CARGO_PKG_VERSION"),
    )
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
        .initialization_script(marker_script())
        .on_navigation(move |url| {
            let leaving = matches!(url.scheme(), "http" | "https" | "mailto") && !is_app(url);
            if leaving {
                open_in_browser(&navigating, url);
            }
            !leaving
        })
        // Pop-ups and target="_blank" links go to the browser too.
        .on_new_window(move |url, _features| {
            open_in_browser(&opening, &url);
            NewWindowResponse::Deny
        })
        .build()
}

fn show<R: Runtime>(window: &WebviewWindow<R>) {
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
        .on_permission_request(on_permission_request)
        .setup(|app| {
            build_window(app.handle())?;
            // Installers register the scheme; a dev build registers itself.
            #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
            app.deep_link().register_all()?;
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
