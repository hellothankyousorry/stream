//! Stream Desktop shell.
//!
//! The shell owns exactly four responsibilities: a window, one process per user,
//! durable bytes on disk, and the OS key store. Everything the product means by
//! "Stream" is in the web view, shared verbatim with the browser build.

mod commands;
mod diagnostics;
mod feed;
mod storage;
mod vault;

use tauri::Manager;

/// Public feed diagnostic entry point. Does not create a window or access a user database.
#[doc(hidden)]
pub async fn probe_public_feed(url: &str) -> Result<(u16, Option<String>, usize), (String, String)> {
    let response = feed::fetch_public_feed(url).await.map_err(|error| (error.code, error.message))?;
    let (status, kind, encoded_length) = response.summary();
    Ok((status, kind.map(str::to_owned), encoded_length))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Written before anything that can fail, so "the process started" and "the
    // shell got as far as its setup hook" can be told apart from outside. See
    // diagnostics.rs — this is the marker that survives a broken data directory.
    diagnostics::boot("run() entered");

    tauri::Builder::default()
        // A second launch must never start a second writer on the same SQLite
        // file. It focuses the existing window instead, which is also what a
        // user who double-clicks the icon twice expects to happen.
        //
        // Registered first because the plugin requires it: anything registered
        // before it would run during a launch that is about to be discarded.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            diagnostics::boot("setup entered");
            // Answers "did the shell get as far as running" for a GUI binary
            // that has no console. See diagnostics.rs for what is never logged.
            diagnostics::log(app.handle(), "shell started");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::data_dir,
            commands::db_load,
            commands::db_save,
            commands::keychain_get,
            commands::keychain_set,
            commands::keychain_delete,
            commands::save_backup,
            commands::save_file,
            commands::attachment_save,
            commands::attachment_read,
            commands::attachment_delete,
            feed::fetch_feed,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Stream");
}
