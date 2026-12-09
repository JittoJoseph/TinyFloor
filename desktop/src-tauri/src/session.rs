//! Windows asks running apps to close when it signs out or shuts down, and an
//! update's installer asks the same way (through the Restart Manager) when it's
//! ready to replace the app. Tauri's windows don't answer, so Windows waits a
//! long time before ending the app by force (over a minute, measured with the
//! installer). This hidden window answers: the app quits there and then. Its
//! title is the app's path, so an update's installer that couldn't move the
//! running app aside can find this copy and ask it directly (installer.nsh).

use std::sync::OnceLock;

use tauri::{AppHandle, Runtime};
use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
    TranslateMessage, MSG, WINDOW_EX_STYLE, WM_ENDSESSION, WM_QUERYENDSESSION, WNDCLASSW,
    WS_OVERLAPPED,
};

/// What to tidy before quitting: the tray icon, so it isn't left behind.
static ON_END: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

pub fn watch<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let _ = ON_END.set(Box::new(move || {
        if let Some(icon) = app.tray_by_id("main") {
            let _ = icon.set_visible(false);
        }
    }));
    let title = std::env::current_exe()
        .map(|path| HSTRING::from(path.as_path()))
        .unwrap_or_default();
    std::thread::spawn(move || unsafe {
        let Ok(module) = GetModuleHandleW(None) else {
            return;
        };
        let class = WNDCLASSW {
            lpfnWndProc: Some(on_message),
            hInstance: module.into(),
            lpszClassName: w!("TinyFloorSession"),
            ..Default::default()
        };
        RegisterClassW(&class);
        // Top-level (Windows only asks those) and never shown.
        if CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("TinyFloorSession"),
            &title,
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(module.into()),
            None,
        )
        .is_err()
        {
            return;
        }
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    });
}

unsafe extern "system" fn on_message(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match message {
        WM_QUERYENDSESSION => LRESULT(1),
        WM_ENDSESSION if wparam.0 != 0 => {
            if let Some(tidy) = ON_END.get() {
                tidy();
            }
            // At once: a normal exit waits on the browser view's teardown, and the
            // installer waits for this window to go.
            let _ = TerminateProcess(GetCurrentProcess(), 0);
            std::process::exit(0);
        }
        _ => DefWindowProcW(window, message, wparam, lparam),
    }
}
