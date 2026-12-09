//! The TinyFloor desktop app: a window on https://app.tinyfloor.com, the same
//! app as the browser, plus what a tab can't do (docs/desktop.md). The page
//! gets no access to anything native until a capability grants it.

use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::Webview;

/// The only site the window is for. Anything else gets the webview's defaults.
const APP_HOST: &str = "app.tinyfloor.com";

/// The office asks for the mic, camera and notifications when someone turns
/// them on, the same as in a browser. The app answers for it, the way other
/// desktop call apps do; Windows and macOS still keep their own mic and camera
/// switches.
fn on_permission_request<R: tauri::Runtime>(
    webview: Webview<R>,
    kind: PermissionKind,
) -> PermissionResponse {
    let on_app = webview
        .url()
        .is_ok_and(|url| url.scheme() == "https" && url.host_str() == Some(APP_HOST));
    match kind {
        PermissionKind::Microphone | PermissionKind::Camera | PermissionKind::Notifications
            if on_app =>
        {
            PermissionResponse::Allow
        }
        _ => PermissionResponse::Default,
    }
}

pub fn run() {
    tauri::Builder::default()
        .on_permission_request(on_permission_request)
        .run(tauri::generate_context!())
        .expect("TinyFloor failed to start");
}
