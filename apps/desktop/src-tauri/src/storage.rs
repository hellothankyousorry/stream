//! Where the desktop build keeps bytes, and the rules for writing them.
//!
//! Two rules decide everything in this file:
//!
//!  1. **A reader never sees a half-written database.** Writes go to a temporary
//!     file in the same directory, are flushed, and then renamed over the real
//!     one. A crash before the rename leaves the previous database intact, which
//!     is the recovery behaviour we promise after abnormal exit.
//!  2. **Key material never touches a plain file.** It goes to the OS key store,
//!     where "delete this credential" is a real, visible, revocable act.
//!
//! Everything else is deliberately boring.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// Service name shown in Windows Credential Manager.
///
/// It is user-visible on purpose: a user who suspects their keys are somewhere
/// they should not be needs to be able to find and delete them without reading
/// our source.
const SERVICE: &str = "stream.desktop";

/// Credential Manager caps a generic credential at 2560 bytes.
///
/// The vault holds a device identity plus a key ring that grows by one entry per
/// rotation, so a long-lived account with many revoked devices could reach the
/// limit. Refusing with a clear error beats a silent truncation, and the limit is
/// documented in docs/SECURITY.md §5 so nobody is surprised later.
const MAX_SECRET_BYTES: usize = 2_400;

const DB_FILE: &str = "stream.sqlite";

#[derive(Debug, Serialize)]
pub struct CmdError {
    /// Stable machine-readable code; the UI picks its next step from this.
    pub code: String,
    /// Human-readable detail. Never contains a secret.
    pub message: String,
}

impl CmdError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new("io", message)
    }

    pub fn keychain(code: &str, message: impl Into<String>) -> Self {
        Self::new(code, message)
    }
}

/// Per-user data directory, created on first use.
pub fn data_dir(app: &AppHandle) -> Result<PathBuf, CmdError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| CmdError::io(format!("无法定位应用数据目录：{error}")))?;
    fs::create_dir_all(&dir)
        .map_err(|error| CmdError::io(format!("无法创建应用数据目录：{error}")))?;
    Ok(dir)
}

pub fn db_path(app: &AppHandle) -> Result<PathBuf, CmdError> {
    Ok(data_dir(app)?.join(DB_FILE))
}

/// Whole file as bytes, or `None` when this is the first launch.
pub fn read_db(app: &AppHandle) -> Result<Option<Vec<u8>>, CmdError> {
    let path = db_path(app)?;
    match File::open(&path) {
        Ok(mut file) => {
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)
                .map_err(|error| CmdError::io(format!("无法读取数据库：{error}")))?;
            Ok(Some(bytes))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(CmdError::io(format!("无法打开数据库：{error}"))),
    }
}

/// Atomically replaces the database file.
pub fn write_db(app: &AppHandle, bytes: &[u8]) -> Result<(), CmdError> {
    let target = db_path(app)?;
    write_atomic(&target, bytes)
}

/// Writes `bytes` to `target` such that readers only ever see the old or the new
/// file, never a mixture.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), CmdError> {
    let directory = target
        .parent()
        .ok_or_else(|| CmdError::io("目标路径没有父目录"))?;
    fs::create_dir_all(directory).map_err(|error| CmdError::io(format!("无法创建目录：{error}")))?;

    // Same directory as the target: a rename across volumes is not atomic and
    // the temporary file would not be able to replace the destination.
    let temporary = target.with_extension("tmp");
    {
        let mut file = File::create(&temporary)
            .map_err(|error| CmdError::io(format!("无法创建临时文件：{error}")))?;
        file.write_all(bytes)
            .map_err(|error| CmdError::io(format!("无法写入临时文件：{error}")))?;
        // Flushed before the rename, so the rename publishes complete content
        // even if the machine loses power immediately afterwards.
        file.sync_all()
            .map_err(|error| CmdError::io(format!("无法刷新临时文件：{error}")))?;
    }
    fs::rename(&temporary, target)
        .map_err(|error| CmdError::io(format!("无法替换数据库文件：{error}")))
}

fn entry(name: &str) -> Result<keyring::Entry, CmdError> {
    keyring::Entry::new(SERVICE, name)
        .map_err(|error| CmdError::keychain("unavailable", format!("无法访问系统钥匙串：{error}")))
}

/// Reads a secret. `None` means "never written", every failure is an error.
///
/// The distinction is the whole point: reporting an unreadable vault as "no
/// vault" would make the app mint a new device identity and look to the user as
/// if their history disappeared.
pub fn keychain_get(name: &str) -> Result<Option<String>, CmdError> {
    match entry(name)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(classify(error)),
    }
}

pub fn keychain_set(name: &str, secret: &str) -> Result<(), CmdError> {
    if secret.is_empty() {
        return Err(CmdError::keychain("corrupt", "拒绝存储空的密钥"));
    }
    if secret.len() > MAX_SECRET_BYTES {
        return Err(CmdError::keychain(
            "corrupt",
            format!(
                "密钥数据 {} 字节，超过系统钥匙串单条上限 {} 字节",
                secret.len(),
                MAX_SECRET_BYTES
            ),
        ));
    }
    entry(name)?.set_password(secret).map_err(classify)
}

pub fn keychain_delete(name: &str) -> Result<(), CmdError> {
    match entry(name)?.delete_credential() {
        // Deleting something that is not there is the desired end state, not a
        // failure; a second uninstall must not report an error.
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(classify(error)),
    }
}

/// Maps a keyring failure onto the codes the UI knows how to explain.
///
/// Matching on the rendered text rather than on variants keeps this file
/// resilient to the crate's error enum gaining cases, which happens often.
fn classify(error: keyring::Error) -> CmdError {
    let text = error.to_string();
    let lower = text.to_lowercase();
    let code = if lower.contains("too long") {
        "corrupt"
    } else if lower.contains("access") || lower.contains("denied") {
        "denied"
    } else if lower.contains("encoding") || lower.contains("decrypt") {
        "foreign-profile"
    } else {
        "unavailable"
    };
    CmdError::keychain(code, text)
}
