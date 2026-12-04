//! A deliberately tiny log file, written next to the database.
//!
//! Why this exists at all: the desktop binary is a GUI-subsystem executable, so
//! it has no console and its stderr goes nowhere. When the app starts but
//! behaves wrongly, the only question that matters is "did the web view reach
//! Rust, and what did Rust do" — and without a log there is no way to answer it
//! from the outside.
//!
//! Rules:
//!
//!  - **No secrets, ever.** Entries are fixed strings and byte counts. Nothing
//!    derived from a vault, a token or the recovery phrase is written here, and
//!    no command argument is logged verbatim.
//!  - Bounded growth: the file is truncated when it exceeds a small limit, so a
//!    long-running app cannot fill the disk with diagnostics.
//!  - Best effort: a failure to log must never fail an operation.

use std::fs::OpenOptions;
use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::AppHandle;

use crate::storage;

const LOG_FILE: &str = "stream.log";
const MAX_BYTES: u64 = 512 * 1024;

pub fn log(app: &AppHandle, message: &str) {
    let Ok(dir) = storage::data_dir(app) else {
        return;
    };
    let path = dir.join(LOG_FILE);

    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > MAX_BYTES {
            let _ = std::fs::remove_file(&path);
        }
    }

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{stamp} {message}");
    }
}
