//! The tray icon. Closing the window leaves TinyFloor running here, still in
//! the office; Quit is the only way out. Clicking the icon opens the window.

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_autostart::ManagerExt;

use crate::updates;

struct Items<R: Runtime> {
    update: MenuItem<R>,
    autostart: CheckMenuItem<R>,
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open TinyFloor", true, None::<&str>)?;
    let starts = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart = CheckMenuItem::with_id(
        app,
        "autostart",
        "Start at login",
        true,
        starts,
        None::<&str>,
    )?;
    let update = MenuItem::with_id(app, "update", "Check for updates", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit TinyFloor", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &PredefinedMenuItem::separator(app)?,
            &autostart,
            &update,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip(app.package_info().name.as_str())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => open_window(app),
            "autostart" => toggle_autostart(app),
            "update" => updates::on_click(app),
            "quit" => updates::quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                open_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    app.manage(Items { update, autostart });
    Ok(())
}

fn open_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        crate::show(&window);
    }
}

/// The menu ticks itself; this makes the login item match, and puts the tick back if it couldn't.
fn toggle_autostart<R: Runtime>(app: &AppHandle<R>) {
    let items = app.state::<Items<R>>();
    let wanted = items.autostart.is_checked().unwrap_or(false);
    let launcher = app.autolaunch();
    let done = if wanted {
        launcher.enable()
    } else {
        launcher.disable()
    };
    if done.is_err() {
        let _ = items
            .autostart
            .set_checked(launcher.is_enabled().unwrap_or(false));
    }
}

/// The update item's words, and whether it can be clicked (updates.rs).
pub fn set_update<R: Runtime>(app: &AppHandle<R>, text: &str, enabled: bool) {
    if let Some(items) = app.try_state::<Items<R>>() {
        let _ = items.update.set_text(text);
        let _ = items.update.set_enabled(enabled);
    }
}
