//! Shell updates (docs/desktop.md). The UI is the website and updates with
//! it; these are only for the app around it. Like Discord, the app looks
//! before the office opens: the small window it starts with (splash.rs)
//! downloads an update it finds, installs it out of sight and the app starts
//! again on it. Later ones download quietly while the app runs; then a green
//! arrow in the title bar and "Restart to update" in the tray restart into
//! it, quitting installs it, and so does the next start if neither happens.
//! Updates are signed: the app checks them against the public key in
//! tauri.conf.json before installing.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

use crate::splash::{self, Bar};
use crate::tray;

/// How often a running app looks for an update: six hours, or what a test
/// build was given (`TINYFLOOR_UPDATE_EVERY_SECS` when it was built).
const EVERY: Duration = Duration::from_secs(match option_env!("TINYFLOOR_UPDATE_EVERY_SECS") {
    Some(secs) => parse_secs(secs),
    None => 6 * 60 * 60,
});

const fn parse_secs(text: &str) -> u64 {
    let bytes = text.as_bytes();
    let mut secs = 0;
    let mut i = 0;
    while i < bytes.len() {
        secs = secs * 10 + (bytes[i] - b'0') as u64;
        i += 1;
    }
    secs
}
/// How long the app waits to hear about an update before it opens anyway (offline, say).
const CHECK_AT_LAUNCH: Duration = Duration::from_secs(5);
/// How long a download may take before the app gives up on it and opens.
const DOWNLOAD: Duration = Duration::from_secs(3 * 60);

pub struct Updates {
    /// Downloaded and waiting for a restart.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// A check or download is under way.
    busy: AtomicBool,
}

pub fn manage<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Updates {
        ready: Mutex::new(None),
        busy: AtomicBool::new(false),
    });
}

/// Whether this copy looks for updates by itself. The Store brings the
/// Store's copy its updates. A dev build would install the released app over
/// itself: it only looks when asked, from the tray, or when pointed at a local
/// feed.
pub fn automatic() -> bool {
    !crate::package::packaged()
        && !(cfg!(debug_assertions) && std::env::var_os("TINYFLOOR_UPDATE_URL").is_none())
}

fn updater<R: Runtime>(
    app: &AppHandle<R>,
    timeout: Option<Duration>,
) -> tauri_plugin_updater::Result<Updater> {
    let tray = app.clone();
    #[allow(unused_mut)]
    let mut builder = app.updater_builder().on_before_exit(move || {
        // Gone with the app, not left in the tray until the mouse passes over it.
        if let Some(icon) = tray.tray_by_id("main") {
            let _ = icon.set_visible(false);
        }
    });
    if let Some(timeout) = timeout {
        builder = builder.timeout(timeout);
    }
    // A dev build can try updates from a local feed (docs/desktop.md).
    #[cfg(debug_assertions)]
    if let Some(url) = std::env::var("TINYFLOOR_UPDATE_URL")
        .ok()
        .and_then(|url| url.parse().ok())
    {
        builder = builder.endpoints(vec![url])?;
    }
    builder.build()
}

/// Before the office opens: an update found now is downloaded and installed,
/// and the app starts again on it, the way it was started (at login: in the
/// tray). Returns when there's none, or when it couldn't be had; the office
/// opens either way (with the arrow, if the download worked).
pub async fn at_launch<R: Runtime>(app: &AppHandle<R>) {
    let updates = app.state::<Updates>();
    updates.busy.store(true, Ordering::SeqCst);
    tray::set_update(app, "Checking for updates…", false);
    let found = match updater(app, Some(CHECK_AT_LAUNCH)) {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    match found {
        Ok(Some(mut update)) => {
            splash::step(app, "Downloading update", Bar::Share(0.0));
            tray::set_update(app, "Downloading update…", false);
            update.timeout = Some(DOWNLOAD);
            let mut got = 0u64;
            let mut shown = 0u64;
            let progress = |chunk: usize, total: Option<u64>| {
                got += chunk as u64;
                if let Some(total) = total.filter(|total| *total > 0) {
                    let percent = got * 100 / total;
                    if percent != shown {
                        shown = percent;
                        splash::step(
                            app,
                            "Downloading update",
                            Bar::Share(got as f64 / total as f64),
                        );
                    }
                }
            };
            match update.download(progress, || {}).await {
                Ok(bytes) => {
                    restart_into(app, update, bytes).await;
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
    splash::step(app, "Starting", Bar::None);
    updates.busy.store(false, Ordering::SeqCst);
}

/// While the app runs: every few hours, after the check at launch.
pub async fn keep_checking<R: Runtime>(app: &AppHandle<R>) {
    loop {
        tokio::time::sleep(EVERY).await;
        check(app).await;
    }
}

/// Looks for an update and downloads it; then it waits for a restart.
async fn check<R: Runtime>(app: &AppHandle<R>) {
    let updates = app.state::<Updates>();
    if updates.ready.lock().unwrap().is_some() || updates.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    tray::set_update(app, "Checking for updates…", false);
    let found = match updater(app, None) {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    match found {
        Ok(Some(update)) => {
            tray::set_update(app, "Downloading update…", false);
            match update.download(|_, _| {}, || {}).await {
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

/// Restarts into a downloaded update. The installer runs out of sight while
/// whatever is on screen stays (the office with its turning arrow, or the
/// small window saying it's installing): it moves this copy's file aside and
/// puts the new one in its place (installer.nsh). Then this copy starts the
/// new one and goes. Returns only if that didn't happen: the update waits
/// behind the arrow again.
async fn restart_into<R: Runtime>(app: &AppHandle<R>, update: Update, bytes: Vec<u8>) {
    #[cfg(windows)]
    {
        splash::step(app, "Installing update", Bar::Busy);
        tray::set_update(app, "Installing update…", false);
        match (std::env::current_exe(), installer::start(&update, &bytes)) {
            (Ok(exe), Ok(mut child)) => {
                let finished = tauri::async_runtime::spawn_blocking(move || child.wait()).await;
                let installed = matches!(&finished, Ok(Ok(status)) if status.success());
                if installed && installer::replaced(&exe) {
                    match installer::start_new(&exe) {
                        Ok(_) => {
                            if let Some(icon) = app.tray_by_id("main") {
                                let _ = icon.set_visible(false);
                            }
                            app.exit(0);
                            return;
                        }
                        // The new copy is in place; it runs from the next start.
                        Err(error) => eprintln!("update: the new copy didn't start: {error}"),
                    }
                } else {
                    installer::put_back(&exe);
                    eprintln!("update: the installer didn't finish: {finished:?}");
                }
            }
            (_, Err(error)) | (Err(error), _) => {
                eprintln!("update: the installer didn't start: {error}")
            }
        }
        tray::set_update(
            app,
            &format!("Restart to update to {}", update.version),
            true,
        );
        *app.state::<Updates>().ready.lock().unwrap() = Some((update, bytes));
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.eval("window.dispatchEvent(new Event('tinyfloor:update'))");
        }
    }
    #[cfg(not(windows))]
    install(app, update, bytes, true);
}

/// At every start: the new copy, started by the old one after an update, waits
/// for the old one to be gone (only one copy runs at a time); then what an
/// update left behind goes (the moved-aside file, the downloaded installer).
pub fn after_restart() {
    #[cfg(windows)]
    installer::after_restart();
}

/// An update's installer, run without closing the app: quiet, as an update.
#[cfg(windows)]
mod installer {
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command};

    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    /// Given to the new copy with the old one's process id.
    const AFTER: &str = "--after-update";

    pub fn start(update: &tauri_plugin_updater::Update, bytes: &[u8]) -> std::io::Result<Child> {
        update.verify(bytes).map_err(std::io::Error::other)?;
        let dir = std::env::temp_dir().join(format!("TinyFloor-update-{}", update.version));
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("TinyFloor-{}-setup.exe", update.version));
        std::fs::write(&path, bytes)?;
        Command::new(&path).args(["/S", "/UPDATE"]).spawn()
    }

    /// Where the installer moves this copy's file.
    fn aside(exe: &Path) -> PathBuf {
        exe.with_extension("old")
    }

    /// The installer moved this copy aside and put the new one in its place.
    pub fn replaced(exe: &Path) -> bool {
        exe.exists() && aside(exe).exists()
    }

    /// If the installer moved this copy aside and then stopped, it goes back.
    pub fn put_back(exe: &Path) {
        if !exe.exists() && aside(exe).exists() {
            let _ = std::fs::rename(aside(exe), exe);
        }
    }

    /// Starts the new copy the way this one was started (at login: in the tray).
    pub fn start_new(exe: &Path) -> std::io::Result<Child> {
        let mut args: Vec<OsString> = Vec::new();
        let mut given = std::env::args_os().skip(1);
        while let Some(arg) = given.next() {
            if arg == AFTER {
                given.next();
            } else {
                args.push(arg);
            }
        }
        Command::new(exe)
            .args(args)
            .arg(AFTER)
            .arg(std::process::id().to_string())
            .spawn()
    }

    pub fn after_restart() {
        let mut args = std::env::args();
        let old = args
            .position(|arg| arg == AFTER)
            .and_then(|_| args.next())
            .and_then(|pid| pid.parse::<u32>().ok());
        if let Some(pid) = old {
            unsafe {
                if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                    WaitForSingleObject(process, 10_000);
                    let _ = CloseHandle(process);
                }
            }
        }
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::fs::remove_file(aside(&exe));
        }
        // Ours, and those of Tauri's own install path (Quit, and updates before 0.1.4).
        // One still running (installing) can't be removed and stays.
        if let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with("TinyFloor")
                    && (name.starts_with("TinyFloor-update-") || name.contains("-updater-"))
                {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
    }
}

/// Runs the installer out of sight, which takes over: the app exits.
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
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match take_ready(&app) {
            Some((update, bytes)) => {
                restart_into(&app, update, bytes).await;
            }
            None => check(&app).await,
        }
    });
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
        tauri::async_runtime::spawn(async move {
            restart_into(&app, update, bytes).await;
        });
    }
}

/// Quit: a downloaded update installs on the way out, without starting the app again.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    if let Some((update, bytes)) = take_ready(app) {
        install(app, update, bytes, false);
    }
    app.exit(0);
}
