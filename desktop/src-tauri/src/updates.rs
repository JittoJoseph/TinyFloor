//! Shell updates (docs/desktop.md). The UI is the website and updates with
//! it; these are only for the app around it. Like Discord: an update found
//! as the app starts is installed straight away, before anyone is using the
//! window. Later ones download quietly; then a green arrow in the title bar
//! and "Restart to update" in the tray restart into it, and quitting
//! installs it. Updates are signed: the app checks them
//! against the public key in tauri.conf.json before installing.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

use crate::tray;

/// How often a running app looks for an update.
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// An update ready this soon after launch installs at once; later, it waits for a restart.
const AT_LAUNCH: Duration = Duration::from_secs(30);

pub struct Updates {
    started: Instant,
    /// Downloaded and waiting for a restart.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// A check or download is under way.
    busy: AtomicBool,
}

/// Starts looking: now, then every few hours.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Updates {
        started: Instant::now(),
        ready: Mutex::new(None),
        busy: AtomicBool::new(false),
    });
    // A dev build would install the released app over itself: it only looks when asked, from
    // the tray, or when pointed at a local feed.
    if cfg!(debug_assertions) && std::env::var_os("TINYFLOOR_UPDATE_URL").is_none() {
        return;
    }
    // The Store brings the Store's copy its updates.
    if crate::package::packaged() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            check(&app).await;
            tokio::time::sleep(EVERY).await;
        }
    });
}

fn updater<R: Runtime>(app: &AppHandle<R>) -> tauri_plugin_updater::Result<Updater> {
    // A dev build can try updates from a local feed (docs/desktop.md).
    #[cfg(debug_assertions)]
    if let Some(url) = std::env::var("TINYFLOOR_UPDATE_URL")
        .ok()
        .and_then(|url| url.parse().ok())
    {
        return app.updater_builder().endpoints(vec![url])?.build();
    }
    app.updater()
}

/// Looks for an update and downloads it, then installs it or waits for a restart.
async fn check<R: Runtime>(app: &AppHandle<R>) {
    let updates = app.state::<Updates>();
    if updates.ready.lock().unwrap().is_some() || updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    tray::set_update(app, "Checking for updates…", false);
    let found = match updater(app) {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    match found {
        Ok(Some(update)) => {
            tray::set_update(app, "Downloading update…", false);
            match update.download(|_, _| {}, || {}).await {
                Ok(bytes) if updates.started.elapsed() < AT_LAUNCH => {
                    // Exits; the installer starts the app again, with the same arguments.
                    install(app, update, bytes, true);
                }
                Ok(bytes) => {
                    tray::set_update(
                        app,
                        &format!("Restart to update to {}", update.version),
                        true,
                    );
                    *updates.ready.lock().unwrap() = Some((update, bytes));
                    // The title bar asks for the version and shows its arrow.
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.eval("window.dispatchEvent(new Event('tinyfloor:update'))");
                    }
                }
                Err(error) => {
                    eprintln!("update: download failed: {error}");
                    tray::set_update(app, "Check for updates", true);
                }
            }
        }
        Ok(None) => tray::set_update(app, "Up to date", true),
        Err(error) => {
            eprintln!("update: check failed: {error}");
            tray::set_update(app, "Check for updates", true);
        }
    }
    updates.busy.store(false, Ordering::SeqCst);
}

/// Runs the installer, which takes over: the app exits.
fn install<R: Runtime>(app: &AppHandle<R>, update: Update, bytes: Vec<u8>, restart: bool) {
    if let Err(error) = update.restart_after_install(restart).install(bytes) {
        eprintln!("update: install failed: {error}");
        tray::set_update(app, "Check for updates", true);
    }
}

fn take_ready<R: Runtime>(app: &AppHandle<R>) -> Option<(Update, Vec<u8>)> {
    app.state::<Updates>().ready.lock().unwrap().take()
}

/// The tray's update item: restart into a downloaded update, or look now.
pub fn on_click<R: Runtime>(app: &AppHandle<R>) {
    if let Some((update, bytes)) = take_ready(app) {
        install(app, update, bytes, true);
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move { check(&app).await });
}

/// The downloaded update's version, if one is waiting: the title bar shows its arrow.
#[tauri::command]
pub fn update_version<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    let updates = app.state::<Updates>();
    let ready = updates.ready.lock().unwrap();
    ready.as_ref().map(|(update, _)| update.version.clone())
}

/// The title bar's arrow: restart into the downloaded update.
#[tauri::command]
pub fn install_update<R: Runtime>(app: AppHandle<R>) {
    if let Some((update, bytes)) = take_ready(&app) {
        install(&app, update, bytes, true);
    }
}

/// Quit: a downloaded update installs on the way out, without starting the app again.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    if let Some((update, bytes)) = take_ready(app) {
        install(app, update, bytes, false);
    }
    app.exit(0);
}
