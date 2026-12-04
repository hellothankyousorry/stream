//! The entire Rust surface of Stream Desktop.
//!
//! Seven commands, no domain logic. Every rule about notes, spaces, ops, clocks
//! and sync lives in TypeScript and is shared with the web build, so the desktop
//! shell cannot drift from the product.
//!
//! Database bytes travel as base64 rather than as a JSON array of numbers: a 4 MB
//! database would become a ~21 MB JSON array and a visible stall on every write,
//! while base64 costs 33%. This whole transfer disappears once the native SQLite
//! driver replaces the whole-file snapshot (ADR-0019) — it exists because the
//! interim backend reuses the browser driver unchanged.

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::diagnostics;
use crate::storage::{self, CmdError};
use crate::vault::Vault;

/// The one vault this installation uses.
///
/// Built on demand from the data directory rather than held in state: it is two
/// fields, and rebuilding it keeps the path resolution in one place.
fn vault(app: &AppHandle) -> Result<Vault, CmdError> {
    Ok(Vault::new(storage::vault_path(app)?, "vault-key"))
}

#[tauri::command]
pub fn data_dir(app: AppHandle) -> Result<String, CmdError> {
    diagnostics::log(&app, "cmd data_dir");
    Ok(storage::data_dir(&app)?.to_string_lossy().into_owned())
}

/// Returns the database as base64, or `null` on first launch.
#[tauri::command]
pub fn db_load(app: AppHandle) -> Result<Option<String>, CmdError> {
    diagnostics::log(&app, "cmd db_load");
    let path = storage::db_path(&app)?;
    Ok(storage::read_database(&path)?.map(|bytes| STANDARD.encode(bytes)))
}

/// Replaces the database atomically. See `storage::write_atomic`.
#[tauri::command]
pub fn db_save(app: AppHandle, data: String) -> Result<(), CmdError> {
    diagnostics::log(&app, &format!("cmd db_save {} chars base64", data.len()));
    let bytes = STANDARD
        .decode(data)
        .map_err(|error| CmdError::new("corrupt", format!("数据库数据无法解码：{error}")))?;
    let path = storage::db_path(&app)?;
    storage::write_atomic(&path, &bytes)
}

#[tauri::command]
pub fn keychain_get(app: AppHandle, name: String) -> Result<Option<String>, CmdError> {
    vault(&app)?.get(&name)
}

#[tauri::command]
pub fn keychain_set(app: AppHandle, name: String, secret: String) -> Result<(), CmdError> {
    diagnostics::log(&app, "cmd keychain_set");
    vault(&app)?.set(&name, &secret)
}

#[tauri::command]
pub fn keychain_delete(app: AppHandle, name: String) -> Result<(), CmdError> {
    vault(&app)?.delete(&name)
}

/// Native "save a copy" for backups.
///
/// Returns the destination for display, or `None` when the user dismissed the
/// dialog — which is a normal outcome, not an error to report.
#[tauri::command]
pub async fn save_backup(
    app: AppHandle,
    suggested_name: String,
    data: String,
) -> Result<Option<String>, CmdError> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|error| CmdError::new("corrupt", format!("备份数据无法解码：{error}")))?;

    let chosen = app
        .dialog()
        .file()
        .set_file_name(&suggested_name)
        .add_filter("SQLite 数据库", &["sqlite"])
        .blocking_save_file();

    let Some(file_path) = chosen else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|error| CmdError::io(format!("无法解析所选路径：{error}")))?;

    // Written atomically for the same reason the live database is: a user who
    // overwrites yesterday's backup with a truncated file has lost the backup.
    storage::write_atomic(&path, &bytes)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}
