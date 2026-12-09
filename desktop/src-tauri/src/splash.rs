//! The small window the app opens with (desktop/splash/index.html): it shows
//! while the app looks for an update, through downloading and installing one,
//! and until the office's window has drawn. Started at login, the app opens
//! in the tray and this never shows.

use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "splash";

/// The latest step, written again once the page has loaded (it may come first).
static LAST: Mutex<Option<String>> = Mutex::new(None);

/// Opens the window; it shows once its page has drawn, so never as a white box.
pub fn open<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("TinyFloor")
        .inner_size(280.0, 300.0)
        .resizable(false)
        .maximizable(false)
        .decorations(false)
        .shadow(true)
        .center()
        .visible(false)
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Some(script) = LAST.lock().unwrap().clone() {
                    let _ = window.eval(script);
                }
                crate::show(&window);
            }
        })
        .build()
        .inspect(crate::paint_behind)
}

/// A step's progress bar.
pub enum Bar {
    None,
    /// No measure: a piece slides across.
    Busy,
    /// Done so far, from 0 to 1.
    Share(f64),
}

/// Writes the step into the window, if it's open.
pub fn step<R: Runtime>(app: &AppHandle<R>, words: &str, bar: Bar) {
    let words = serde_json::to_string(words).unwrap_or_default();
    let bar = match bar {
        Bar::None => "null".to_string(),
        Bar::Busy => "\"busy\"".to_string(),
        Bar::Share(share) => format!("{:.3}", share.clamp(0.0, 1.0)),
    };
    let script = format!("step({words}, {bar})");
    *LAST.lock().unwrap() = Some(script.clone());
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval(script);
    }
}

/// Brings it forward, if it's open: a second launch while it's up lands here.
pub fn show<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.get_webview_window(LABEL)
        .map(|window| crate::show(&window))
        .is_some()
}

/// Gone once the office's window is on screen.
pub fn close<R: Runtime>(app: &AppHandle<R>) {
    *LAST.lock().unwrap() = None;
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}
