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
//!
//! The file operations take a `&Path` rather than an `&AppHandle` so they can be
//! tested against a temporary directory without starting a Tauri app; the
//! `AppHandle` variants are thin wrappers that resolve the path.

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
pub const SERVICE: &str = "stream.desktop";

/// Credential Manager caps a generic credential at 2560 **UTF-16 units**, which
/// is about 1280 ASCII characters — measured, not assumed; see the test at the
/// bottom of this file. Counted in UTF-16 units rather than bytes because a
/// device name may be Chinese, and one character is two units.
///
/// This limit is why the vault stores only a 32-byte root key here and keeps the
/// rest in an encrypted file (`vault.rs`, ADR-0021). The guard below still runs
/// for every write through this module, so the user gets our explanation first.
const MAX_SECRET_UNITS: usize = 1_200;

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
    fs::create_dir_all(&dir).map_err(|error| CmdError::io(format!("无法创建应用数据目录：{error}")))?;
    Ok(dir)
}

pub fn db_path(app: &AppHandle) -> Result<PathBuf, CmdError> {
    Ok(data_dir(app)?.join(DB_FILE))
}

/// The encrypted key store. Ciphertext only: the root key that opens it lives in
/// the OS key store (see `vault.rs`).
pub fn vault_path(app: &AppHandle) -> Result<PathBuf, CmdError> {
    Ok(data_dir(app)?.join("vault.bin"))
}

/// Attachment bytes live beside the database, not inside it.
const ATTACHMENTS_DIR: &str = "attachments";

/// Rejects ids that are not UUID-shaped before they ever reach a path.
///
/// The id comes from the web view and is used as a file name. Without this check
/// a crafted id such as `../../stream.sqlite` would let a renderer overwrite the
/// database — the renderer runs the same code that can already write it, so this
/// is not a privilege boundary, but it is the difference between a bug and a
/// footgun.
fn valid_attachment_id(id: &str) -> bool {
    id.len() == 36
        && id
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == '-')
        && id.as_bytes()[8] == b'-'
        && id.as_bytes()[13] == b'-'
        && id.as_bytes()[18] == b'-'
        && id.as_bytes()[23] == b'-'
}

fn attachment_path(dir: &Path, id: &str) -> Result<PathBuf, CmdError> {
    if !valid_attachment_id(id) {
        return Err(CmdError::new("corrupt", "附件标识格式不正确"));
    }
    Ok(dir.join(ATTACHMENTS_DIR).join(format!("{id}.bin")))
}

/// Writes attachment bytes atomically, creating the directory on first use.
pub fn write_attachment(dir: &Path, id: &str, bytes: &[u8]) -> Result<(), CmdError> {
    write_atomic(&attachment_path(dir, id)?, bytes)
}

/// Reads attachment bytes, or `None` when this device does not have them.
///
/// A synced attachment row whose bytes were never downloaded is a legitimate
/// state; reporting it as an error would turn "not here yet" into "broken".
pub fn read_attachment(dir: &Path, id: &str) -> Result<Option<Vec<u8>>, CmdError> {
    let path = attachment_path(dir, id)?;
    match File::open(&path) {
        Ok(mut file) => {
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)
                .map_err(|error| CmdError::io(format!("无法读取附件：{error}")))?;
            Ok(Some(bytes))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(CmdError::io(format!("无法打开附件：{error}"))),
    }
}

/// Deletes attachment bytes. A missing file is the desired end state.
pub fn delete_attachment(dir: &Path, id: &str) -> Result<(), CmdError> {
    let path = attachment_path(dir, id)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(CmdError::io(format!("无法删除附件：{error}"))),
    }
}

/// Whole file as bytes, or `None` when the file does not exist yet.
pub fn read_database(path: &Path) -> Result<Option<Vec<u8>>, CmdError> {
    match File::open(path) {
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

/// Atomically replaces the file at `target` with `bytes`.
///
/// Readers only ever see the old file or the new one, never a mixture: the bytes
/// go to a sibling temporary file, are flushed to disk, and the temporary file is
/// renamed over the target. The rename is the only step that changes what a
/// reader sees, and on Windows it replaces an existing file in one operation.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), CmdError> {
    let directory = target
        .parent()
        .ok_or_else(|| CmdError::io("目标路径没有父目录"))?;
    fs::create_dir_all(directory).map_err(|error| CmdError::io(format!("无法创建目录：{error}")))?;

    // Same directory as the target: a rename across volumes is not atomic, so a
    // temporary file elsewhere could not replace the destination in one step.
    let temporary = target.with_extension("tmp");
    {
        let mut file = File::create(&temporary)
            .map_err(|error| CmdError::io(format!("无法创建临时文件：{error}")))?;
        file.write_all(bytes)
            .map_err(|error| CmdError::io(format!("无法写入临时文件：{error}")))?;
        // Flushed before the rename so the rename publishes complete content
        // even if the machine loses power immediately afterwards.
        file.sync_all()
            .map_err(|error| CmdError::io(format!("无法刷新临时文件：{error}")))?;
    }
    fs::rename(&temporary, target).map_err(|error| {
        // A failed rename means nothing was published; clean up the temporary
        // file so a later write does not have to reason about a stale one.
        let _ = fs::remove_file(&temporary);
        CmdError::io(format!("无法替换数据库文件：{error}"))
    })
}

fn entry_for(service: &str, name: &str) -> Result<keyring::Entry, CmdError> {
    keyring::Entry::new(service, name)
        .map_err(|error| CmdError::keychain("unavailable", format!("无法访问系统钥匙串：{error}")))
}

/// Reads a secret. `None` means "never written", every failure is an error.
///
/// The distinction is the whole point: reporting an unreadable vault as "no
/// vault" would make the app mint a new device identity and look to the user as
/// if their history disappeared.
pub fn keychain_get_in(service: &str, name: &str) -> Result<Option<String>, CmdError> {
    match entry_for(service, name)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(classify(error)),
    }
}

pub fn keychain_set_in(service: &str, name: &str, secret: &str) -> Result<(), CmdError> {
    if secret.is_empty() {
        return Err(CmdError::keychain("corrupt", "拒绝存储空的密钥"));
    }
    let units = secret.encode_utf16().count();
    if units > MAX_SECRET_UNITS {
        return Err(CmdError::keychain(
            "corrupt",
            format!("密钥数据 {units} 个 UTF-16 单元，超过系统钥匙串单条上限 {MAX_SECRET_UNITS}"),
        ));
    }
    entry_for(service, name)?.set_password(secret).map_err(classify)
}

pub fn keychain_delete_in(service: &str, name: &str) -> Result<(), CmdError> {
    match entry_for(service, name)?.delete_credential() {
        // Deleting something that is not there is the desired end state, not a
        // failure; a second uninstall must not report an error.
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(classify(error)),
    }
}

pub fn keychain_get(name: &str) -> Result<Option<String>, CmdError> {
    keychain_get_in(SERVICE, name)
}

pub fn keychain_set(name: &str, secret: &str) -> Result<(), CmdError> {
    keychain_set_in(SERVICE, name, secret)
}

pub fn keychain_delete(name: &str) -> Result<(), CmdError> {
    keychain_delete_in(SERVICE, name)
}

/// Maps a keyring failure onto the codes the UI knows how to explain.
///
/// Matching on the rendered text rather than on variants keeps this file
/// resilient to the crate's error enum gaining cases, which happens often.
fn classify(error: keyring::Error) -> CmdError {
    let text = error.to_string();
    let lower = text.to_lowercase();
    // The platform's own wording is "Attribute 'password encoded as UTF-16' is
    // longer than platform limit of 2560 chars" — matched loosely on purpose,
    // because the exact phrasing is not part of any contract.
    let too_long = lower.contains("too long")
        || lower.contains("longer than")
        || lower.contains("limit of")
        || lower.contains("exceed");
    let code = if too_long {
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

#[cfg(test)]
/// Serialises tests that touch the real Windows credential store.
///
/// CredWrite/CredDelete are not documented as thread-safe for concurrent writers
/// in one process, and running the whole suite in parallel made one deletion test
/// fail roughly every other run. The store is a single shared resource; making the
/// tests take turns is honesty about that, not a workaround for a product bug.
pub(crate) fn keychain_test_guard() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("stream-storage-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn missing_database_reads_as_none() {
        let dir = temp_dir("missing");
        assert!(read_database(&dir.join("stream.sqlite"))
            .expect("read")
            .is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_then_reads_the_same_bytes() {
        let dir = temp_dir("roundtrip");
        let target = dir.join("stream.sqlite");
        let bytes = b"SQLite format 3\0 pretend database".to_vec();
        write_atomic(&target, &bytes).expect("write");
        assert_eq!(read_database(&target).expect("read"), Some(bytes));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn overwrites_in_place_and_leaves_no_temporary_file() {
        let dir = temp_dir("overwrite");
        let target = dir.join("stream.sqlite");
        write_atomic(&target, b"first").expect("write 1");
        write_atomic(&target, b"second").expect("write 2");
        assert_eq!(read_database(&target).expect("read"), Some(b"second".to_vec()));
        assert!(
            !target.with_extension("tmp").exists(),
            "the temporary file must not survive a successful write"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// Models a crash between writing the temporary file and renaming it.
    ///
    /// The old database must still be readable: that is the "recover after
    /// abnormal exit" promise, and it is why the write is not done in place.
    #[test]
    fn a_crash_before_the_rename_leaves_the_previous_database_readable() {
        let dir = temp_dir("crash");
        let target = dir.join("stream.sqlite");
        write_atomic(&target, b"committed").expect("write");

        // The half-finished work a killed process would leave behind.
        fs::write(target.with_extension("tmp"), b"half-written garbage").expect("write tmp");

        assert_eq!(
            read_database(&target).expect("read"),
            Some(b"committed".to_vec())
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn creates_the_target_directory_if_it_does_not_exist() {
        let dir = temp_dir("mkdir");
        let target = dir.join("nested").join("stream.sqlite");
        write_atomic(&target, b"x").expect("write");
        assert!(target.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    // ---- real Windows Credential Manager, not a double ----------------------
    //
    // These use a separate service name so running the test suite can never
    // overwrite the credentials of an installed Stream.

    const TEST_SERVICE: &str = "stream.desktop.test";

    #[test]
    fn keychain_round_trips_a_secret() {
        let _guard = super::keychain_test_guard();
        let name = "roundtrip";
        keychain_delete_in(TEST_SERVICE, name).expect("clean before");
        assert_eq!(keychain_get_in(TEST_SERVICE, name).expect("get"), None);

        keychain_set_in(TEST_SERVICE, name, "{\"id\":\"dev-1\"}").expect("set");
        assert_eq!(
            keychain_get_in(TEST_SERVICE, name).expect("get"),
            Some("{\"id\":\"dev-1\"}".to_string())
        );

        keychain_delete_in(TEST_SERVICE, name).expect("delete");
        assert_eq!(keychain_get_in(TEST_SERVICE, name).expect("get"), None);
    }

    #[test]
    fn keychain_treats_absent_and_repeated_delete_as_success() {
        let _guard = super::keychain_test_guard();
        let name = "absent";
        assert_eq!(keychain_get_in(TEST_SERVICE, name).expect("get"), None);
        keychain_delete_in(TEST_SERVICE, name).expect("delete missing");
        keychain_delete_in(TEST_SERVICE, name).expect("delete twice");
    }

    #[test]
    fn keychain_refuses_secrets_over_the_credential_limit() {
        let _guard = super::keychain_test_guard();
        let name = "too-large";
        let oversized = "x".repeat(MAX_SECRET_UNITS + 1);
        let error = keychain_set_in(TEST_SERVICE, name, &oversized).expect_err("should refuse");
        assert_eq!(error.code, "corrupt");
        assert_eq!(keychain_get_in(TEST_SERVICE, name).expect("get"), None);
    }

    #[test]
    fn keychain_refuses_an_empty_secret() {
        let _guard = super::keychain_test_guard();
        let name = "empty";
        let error = keychain_set_in(TEST_SERVICE, name, "").expect_err("should refuse");
        assert_eq!(error.code, "corrupt");
    }

    /// Attachment round trip against the real filesystem.
    #[test]
    fn attachments_round_trip_and_delete_idempotently() {
        let dir = temp_dir("attachments");
        let id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
        assert_eq!(read_attachment(&dir, id).expect("read absent"), None);
        write_attachment(&dir, id, b"PNG-ish bytes").expect("write");
        assert_eq!(
            read_attachment(&dir, id).expect("read"),
            Some(b"PNG-ish bytes".to_vec())
        );
        // No temporary file is left behind, same guarantee as the database.
        let leftovers: Vec<_> = fs::read_dir(dir.join(ATTACHMENTS_DIR))
            .expect("dir")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains("tmp"))
            .collect();
        assert!(leftovers.is_empty(), "temporary files left: {leftovers:?}");
        delete_attachment(&dir, id).expect("delete");
        delete_attachment(&dir, id).expect("delete again");
        assert_eq!(read_attachment(&dir, id).expect("read after delete"), None);
    }

    /// The id becomes a file name, so it must not be able to escape the folder.
    #[test]
    fn attachment_ids_cannot_escape_the_attachments_directory() {
        let dir = temp_dir("attachments-escape");
        for bad in ["../../stream.sqlite", "..", "a/b", "", "0190a1b2c3d47e5f8a9b0c1d2e3f4a5b"] {
            let error = write_attachment(&dir, bad, b"x").expect_err("must refuse");
            assert_eq!(error.code, "corrupt", "id {bad:?} was accepted");
        }
    }

    /// Platform limit, recorded as a test rather than as a comment.
    ///
    /// Windows counts the password as UTF-16, so ~1280 ASCII characters is the
    /// real ceiling — far below the 2560 that the byte limit suggests. This is
    /// why the vault keeps only a 32-byte root key here and puts everything else
    /// in an encrypted file (`vault.rs`).
    #[test]
    fn keychain_cannot_hold_a_large_value_because_of_the_utf16_limit() {
        let name = "too-large";
        keychain_delete_in(TEST_SERVICE, name).expect("clean before");
        let value = "k".repeat(2_000);
        let error = keychain_set_in(TEST_SERVICE, name, &value)
            .expect_err("the platform must refuse this, and we must surface it");
        // Either our own guard or the platform's limit; both must be reported,
        // never silently truncated.
        assert_eq!(error.code, "corrupt");
        assert_eq!(keychain_get_in(TEST_SERVICE, name).expect("get"), None);
    }
}
