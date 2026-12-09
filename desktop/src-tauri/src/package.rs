//! The Microsoft Store's copy of the app (desktop/store): the same program,
//! run from an MSIX package. Windows gives a packaged app its identity, so
//! there the Store brings the updates (not updates.rs), the package's startup
//! task starts it at login (not the registry's Run key, which a package can't
//! write for real), and its toasts go out under the package (toast.rs).

#[cfg(windows)]
mod imp {
    use std::sync::OnceLock;

    use windows::ApplicationModel::Activation::ActivationKind;
    use windows::ApplicationModel::{AppInstance, StartupTask, StartupTaskState};
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
    use windows_core::HSTRING;

    /// The startup task's id in desktop/store/AppxManifest.xml.
    const STARTUP_TASK: &str = "TinyFloorAtLogin";
    /// What Windows answers when the program runs outside a package.
    const NO_PACKAGE: u32 = 15700;

    /// Whether this run is the Store's copy.
    pub fn packaged() -> bool {
        static PACKAGED: OnceLock<bool> = OnceLock::new();
        *PACKAGED.get_or_init(|| {
            let mut length = 0u32;
            unsafe { GetCurrentPackageFullName(&mut length, None) }.0 != NO_PACKAGE
        })
    }

    /// Started by the package's startup task, at login: it starts in the tray.
    pub fn started_at_login() -> bool {
        packaged()
            && AppInstance::GetActivatedEventArgs()
                .and_then(|args| args.Kind())
                .is_ok_and(|kind| kind == ActivationKind::StartupTask)
    }

    fn task() -> Option<StartupTask> {
        StartupTask::GetAsync(&HSTRING::from(STARTUP_TASK))
            .ok()?
            .join()
            .ok()
    }

    /// Whether the startup task is on.
    pub fn starts_at_login() -> bool {
        task()
            .and_then(|task| task.State().ok())
            .is_some_and(|state| {
                state == StartupTaskState::Enabled || state == StartupTaskState::EnabledByPolicy
            })
    }

    /// Turns the startup task on or off; false if Windows said no (it's off in
    /// Settings by the person or by policy, which only they can change there).
    pub fn set_start_at_login(on: bool) -> bool {
        let Some(task) = task() else { return false };
        if !on {
            return task.Disable().is_ok();
        }
        task.RequestEnableAsync()
            .and_then(|request| request.join())
            .is_ok_and(|state| state == StartupTaskState::Enabled)
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn packaged() -> bool {
        false
    }
    pub fn started_at_login() -> bool {
        false
    }
    pub fn starts_at_login() -> bool {
        false
    }
    pub fn set_start_at_login(_on: bool) -> bool {
        false
    }
}

pub use imp::*;
