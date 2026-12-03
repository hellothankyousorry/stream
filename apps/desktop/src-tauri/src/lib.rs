//! Stream Desktop shell.
//!
//! The shell owns exactly four responsibilities: a window, one process per user,
//! durable bytes on disk, and the OS key store. Everything the product means by
//! "Stream" is in the web view, shared verbatim with the browser build.

mod commands;
mod storage;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // A second launch must never start a second writer on the same SQLite
        // file. It focuses the existing window instead, which is also what a
        // user double-clicking the icon twice expects to happen.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::data_dir,
            commands::db_load,
            commands::db_save,
            commands::keychain_get,
            commands::keychain_set,
            commands::keychain_delete,
            commands::save_backup,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Stream");
}
