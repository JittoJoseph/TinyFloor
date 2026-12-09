//! Windows: the page's notifications (`new Notification(…)` in the app's
//! lib/notify.ts) as native toasts, under TinyFloor's name and icon, in the
//! notification centre. WebView2 hands each one over; clicking the toast tells
//! the page it was clicked and brings the window back. Where WebView2 is too
//! old to hand them over, it shows its own pop-ups as before.
//!
//! Windows shows the toasts under the Start menu shortcut that carries the app's
//! id (the identifier in tauri.conf.json), which the installer makes. A dev build
//! has none: its toasts only reach the notification centre (docs/desktop.md).
//! The Store's copy goes by its package instead (package.rs).

use std::cell::RefCell;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Notification, ICoreWebView2Profile4, ICoreWebView2_13, ICoreWebView2_24,
    COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
};
use webview2_com::{
    take_pwstr, NotificationCloseRequestedEventHandler, NotificationReceivedEventHandler,
    SetPermissionStateCompletedHandler,
};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{
    ToastDismissalReason, ToastDismissedEventArgs, ToastNotification, ToastNotificationManager,
};
use windows_core::{Interface, BOOL, HSTRING, PWSTR};

/// All of the page's toasts share a group, so one can be taken back by its tag.
const GROUP: &str = "page";

struct Shown {
    notification: ICoreWebView2Notification,
    /// The page's tag: a new notification with the same one replaces this.
    tag: String,
    toast_tag: String,
}

thread_local! {
    /// The toasts on screen, by id. Only touched on the main thread, where WebView2's events arrive.
    static SHOWN: RefCell<HashMap<u64, Shown>> = RefCell::new(HashMap::new());
}
static NEXT: AtomicU64 = AtomicU64::new(1);

/// Hands the window's notifications to Windows from now on.
pub fn attach<R: Runtime>(window: &WebviewWindow<R>) {
    let app = window.app_handle().clone();
    let app_id = app.config().identifier.clone();
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        // The app's own pages may always notify, from the first launch: whether they do is the
        // app's own setting, and Windows' switch for TinyFloor still applies. A browser asks instead.
        if let Ok(profile) = core
            .cast::<ICoreWebView2_13>()
            .and_then(|core| core.Profile())
            .and_then(|profile| profile.cast::<ICoreWebView2Profile4>())
        {
            for host in crate::APP_HOSTS {
                let _ = profile.SetPermissionState(
                    COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
                    &HSTRING::from(format!("https://{host}")),
                    COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                    &SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(()))),
                );
            }
        }
        let Ok(core) = core.cast::<ICoreWebView2_24>() else {
            eprintln!("notifications: WebView2 too old to hand them over");
            return;
        };
        let mut token = 0i64;
        let _ = core.add_NotificationReceived(
            &NotificationReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let notification = args.Notification()?;
                // Handled only if the toast went up; otherwise WebView2 shows its own.
                // WebView2 takes the page's events (shown, clicked) only once it's handled.
                match show(&app, &app_id, notification.clone()) {
                    Ok(()) => {
                        args.SetHandled(true)?;
                        notification.ReportShown()?;
                    }
                    Err(error) => eprintln!("notifications: couldn't show a toast: {error}"),
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

unsafe fn read(
    get: impl FnOnce(*mut PWSTR) -> windows_core::Result<()>,
) -> windows_core::Result<String> {
    let mut value = PWSTR::null();
    get(&mut value)?;
    Ok(take_pwstr(value))
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

unsafe fn show<R: Runtime>(
    app: &AppHandle<R>,
    app_id: &str,
    notification: ICoreWebView2Notification,
) -> windows_core::Result<()> {
    let title = read(|value| notification.Title(value))?;
    let body = read(|value| notification.Body(value))?;
    let tag = read(|value| notification.Tag(value))?;
    let mut sticky = BOOL(0);
    notification.RequiresInteraction(&mut sticky)?;

    // Silent: the app plays its own sounds, by the person's settings. A call stays up longer.
    let xml = format!(
        r#"<toast{duration}><visual><binding template="ToastGeneric"><text>{title}</text><text>{body}</text></binding></visual><audio silent="true"/></toast>"#,
        duration = if sticky.as_bool() {
            r#" duration="long""#
        } else {
            ""
        },
        title = escape(&title),
        body = escape(&body),
    );
    let document = XmlDocument::new()?;
    document.LoadXml(&HSTRING::from(xml))?;
    let toast = ToastNotification::CreateToastNotification(&document)?;

    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    // Windows caps a toast's tag at 64 characters, so it gets a short one made from the page's.
    let toast_tag = if tag.is_empty() {
        format!("n{id}")
    } else {
        let mut hasher = DefaultHasher::new();
        tag.hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    };
    toast.SetTag(&HSTRING::from(&toast_tag))?;
    toast.SetGroup(&HSTRING::from(GROUP))?;

    let on_click = app.clone();
    toast.Activated(&TypedEventHandler::new(move |_, _| {
        let app = on_click.clone();
        let _ = on_click.run_on_main_thread(move || clicked(&app, id));
        Ok(())
    }))?;
    let on_dismiss = app.clone();
    toast.Dismissed(&TypedEventHandler::<
        ToastNotification,
        ToastDismissedEventArgs,
    >::new(move |_, args| {
        // Timed out, it waits in the notification centre and can still be clicked: only the person closing it counts.
        if args
            .ok()
            .and_then(|args| args.Reason())
            .is_ok_and(|reason| reason == ToastDismissalReason::UserCanceled)
        {
            let _ = on_dismiss.run_on_main_thread(move || closed(id));
        }
        Ok(())
    }))?;
    // The page took it back (a call that was answered).
    let (withdraw_as, withdraw_tag) = (app_id.to_owned(), toast_tag.clone());
    let mut token = 0i64;
    notification.add_CloseRequested(
        &NotificationCloseRequestedEventHandler::create(Box::new(move |_, _| {
            withdraw(&withdraw_as, &withdraw_tag);
            Ok(())
        })),
        &mut token,
    )?;

    let notifier = if crate::package::packaged() {
        ToastNotificationManager::CreateToastNotifier()?
    } else {
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?
    };
    notifier.Show(&toast)?;

    // One with the same tag replaces the last: Windows swaps the toast, and the page
    // treats them as one, so the old one is only forgotten (reporting it closed would
    // close the new one too).
    SHOWN.with(|shown| {
        let mut shown = shown.borrow_mut();
        if !tag.is_empty() {
            shown.retain(|_, s| s.tag != tag);
        }
        shown.insert(
            id,
            Shown {
                notification,
                tag,
                toast_tag,
            },
        );
    });
    Ok(())
}

fn take(id: u64) -> Option<Shown> {
    SHOWN.with(|shown| shown.borrow_mut().remove(&id))
}

fn clicked<R: Runtime>(app: &AppHandle<R>, id: u64) {
    if let Some(shown) = take(id) {
        let _ = unsafe { shown.notification.ReportClicked() };
    }
    if let Some(window) = app.get_webview_window("main") {
        crate::show(&window);
    }
}

fn closed(id: u64) {
    if let Some(shown) = take(id) {
        let _ = unsafe { shown.notification.ReportClosed() };
    }
}

fn withdraw(app_id: &str, toast_tag: &str) {
    SHOWN.with(|shown| shown.borrow_mut().retain(|_, s| s.toast_tag != toast_tag));
    if let Ok(history) = ToastNotificationManager::History() {
        let (tag, group) = (HSTRING::from(toast_tag), HSTRING::from(GROUP));
        let _ = if crate::package::packaged() {
            history.RemoveGroupedTag(&tag, &group)
        } else {
            history.RemoveGroupedTagWithId(&tag, &group, &HSTRING::from(app_id))
        };
    }
}
