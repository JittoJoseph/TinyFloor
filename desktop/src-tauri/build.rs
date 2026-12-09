fn main() {
    // The app's own commands, so its capability (capabilities/app.json) can
    // open just these to the page.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["update_version", "install_update"]),
    ))
    .expect("failed to run tauri-build");
}
