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

/// A breadcrumb that does not depend on Tauri resolving any path.
///
/// This exists because "the app opened a window but nothing worked" has two very
/// different causes that look identical from outside: the shell never reached
/// its `setup` hook, or it did and the data directory could not be resolved. The
/// first is an environment problem, the second is a bug — and without a marker
/// written before the first path is resolved, they are indistinguishable. It goes
/// to the temp directory precisely so that it survives a broken data directory.
pub fn boot(message: &str) {
    let path = std::env::temp_dir().join("stream-boot.log");
    // Bounded like the real log: this file survives across launches and must not
    // grow without limit in a directory we do not own.
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > 64 * 1024 {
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

pub fn log(app: &AppHandle, message: &str) {
    let dir = match storage::data_dir(app) {
        Ok(dir) => dir,
        Err(error) => {
            // Not silent: this is the difference between "no log because nothing
            // ran" and "no log because the data directory is unavailable".
            boot(&format!("data_dir failed: {} ({message})", error.message));
            return;
        }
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
