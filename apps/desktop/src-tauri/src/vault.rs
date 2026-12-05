//! The desktop vault: a random root key in the OS key store, ciphertext on disk.
//!
//! # Why not just put the secrets in the key store
//!
//! Windows Credential Manager was the obvious first design, and it is what the
//! first implementation did. A real test against the platform killed it:
//!
//! ```text
//! Attribute 'password encoded as UTF-16' is longer than platform limit of 2560 chars
//! ```
//!
//! The limit is 2560 **UTF-16 units**, so a credential holds roughly 1280 ASCII
//! characters — not the 2560 bytes the documentation suggests at a glance. The
//! vault holds a device identity plus a key ring that grows by one entry per
//! revoked device, so an ordinary long-lived account would eventually fail to
//! save its state, at which point sync quietly stops working.
//!
//! # What this does instead
//!
//! A 32-byte root key lives in Credential Manager (44 base64 characters, never
//! close to the limit). Everything else is one AES-GCM-256 ciphertext in a file
//! next to the database. Consequences, in order of importance:
//!
//!  - **No size ceiling.** The key ring can grow; the file can be large.
//!  - **The user keeps control.** The credential is still visible in Windows
//!    Credential Manager and deleting it destroys the ability to decrypt the
//!    file — which is exactly the revocability that made Credential Manager
//!    worth choosing over DPAPI (ADR-0020).
//!  - **A copied data directory is useless elsewhere.** The ciphertext travels,
//!    the root key does not: it is scoped to this user on this machine, and
//!    Windows will not hand it to another account.
//!
//! ADR-0021 records the change and what it costs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use rand::RngCore;

use crate::storage::{self, CmdError};

const VERSION: u8 = 1;
const NONCE_BYTES: usize = 12;
const KEY_BYTES: usize = 32;
const AAD: &[u8] = b"stream/vault/1";

/// What a vault looks like on disk: one encrypted map of name to secret.
type SecretMap = BTreeMap<String, String>;

pub struct Vault {
    path: PathBuf,
    /// Name of the Credential Manager entry holding the root key.
    key_entry: String,
}

impl Vault {
    pub fn new(path: PathBuf, key_entry: impl Into<String>) -> Self {
        Self {
            path,
            key_entry: key_entry.into(),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Reads the root key, creating it on first use.
    fn root_key(&self) -> Result<[u8; KEY_BYTES], CmdError> {
        if let Some(encoded) = storage::keychain_get(&self.key_entry)? {
            let raw = base64_decode(&encoded)?;
            if raw.len() != KEY_BYTES {
                return Err(CmdError::keychain(
                    "corrupt",
                    format!("根密钥长度异常：{} 字节", raw.len()),
                ));
            }
            let mut key = [0u8; KEY_BYTES];
            key.copy_from_slice(&raw);
            return Ok(key);
        }

        let mut key = [0u8; KEY_BYTES];
        rand::thread_rng().fill_bytes(&mut key);
        storage::keychain_set(&self.key_entry, &base64_encode(&key))?;
        Ok(key)
    }

    fn load_map(&self) -> Result<SecretMap, CmdError> {
        let Some(bytes) = storage::read_database(&self.path)? else {
            return Ok(SecretMap::new());
        };
        if bytes.len() < 1 + NONCE_BYTES {
            return Err(CmdError::keychain("corrupt", "密钥库文件过短"));
        }
        if bytes[0] != VERSION {
            return Err(CmdError::keychain(
                "corrupt",
                format!("不认识的密钥库版本：{}", bytes[0]),
            ));
        }

        let key = self.root_key()?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let nonce = Nonce::from_slice(&bytes[1..1 + NONCE_BYTES]);
        let plaintext = cipher
            .decrypt(
                nonce,
                Payload {
                    msg: &bytes[1 + NONCE_BYTES..],
                    aad: AAD,
                },
            )
            .map_err(|_| {
                // Wrong root key, tampered file, or a file from another machine.
                // One error for all three: distinguishing them would tell an
                // attacker which part to work on, and the user's next step is
                // the same in every case.
                CmdError::keychain(
                    "foreign-profile",
                    "无法解开本机的密钥库：根密钥与文件不匹配（可能来自另一台电脑或另一个用户）",
                )
            })?;

        let map: SecretMap = serde_json::from_slice(&plaintext).map_err(|error| {
            CmdError::keychain("corrupt", format!("密钥库内容无法解析：{error}"))
        })?;
        Ok(map)
    }

    fn save_map(&self, map: &SecretMap) -> Result<(), CmdError> {
        let key = self.root_key()?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));

        // A fresh nonce per write: reusing one with the same key is the classic
        // way to break AES-GCM completely.
        let mut nonce_bytes = [0u8; NONCE_BYTES];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let plaintext = serde_json::to_vec(map)
            .map_err(|error| CmdError::io(format!("密钥库内容无法序列化：{error}")))?;
        let ciphertext = cipher
            .encrypt(nonce, Payload { msg: &plaintext, aad: AAD })
            .map_err(|_| CmdError::io("密钥库加密失败"))?;

        let mut out = Vec::with_capacity(1 + NONCE_BYTES + ciphertext.len());
        out.push(VERSION);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ciphertext);

        storage::write_atomic(&self.path, &out)
    }

    pub fn get(&self, name: &str) -> Result<Option<String>, CmdError> {
        Ok(self.load_map()?.get(name).cloned())
    }

    pub fn set(&self, name: &str, value: &str) -> Result<(), CmdError> {
        if value.is_empty() {
            return Err(CmdError::keychain("corrupt", "拒绝存储空的密钥"));
        }
        let mut map = self.load_map()?;
        map.insert(name.to_string(), value.to_string());
        self.save_map(&map)
    }

    pub fn delete(&self, name: &str) -> Result<(), CmdError> {
        let mut map = self.load_map()?;
        if map.remove(name).is_none() {
            // Removing something absent is the desired end state, not a failure.
            return Ok(());
        }
        self.save_map(&map)
    }
}

fn base64_encode(bytes: &[u8]) -> String {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine as _;
    STANDARD.encode(bytes)
}

fn base64_decode(value: &str) -> Result<Vec<u8>, CmdError> {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine as _;
    STANDARD
        .decode(value)
        .map_err(|error| CmdError::keychain("corrupt", format!("根密钥无法解码：{error}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A vault in a temp directory, with its root key in a test-only credential
    /// so the suite can never touch an installed app's keys.
    fn test_vault(tag: &str) -> Vault {
        let dir = std::env::temp_dir().join(format!("stream-vault-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let entry = format!("stream.desktop.test.vault-{tag}");
        let _ = storage::keychain_delete(&entry);
        Vault::new(dir.join("vault.bin"), entry)
    }

    #[test]
    fn round_trips_a_secret() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("roundtrip");
        vault.set("device", "{\"id\":\"dev-1\"}").expect("set");
        assert_eq!(
            vault.get("device").expect("get"),
            Some("{\"id\":\"dev-1\"}".to_string())
        );
    }

    #[test]
    fn reports_a_name_that_was_never_written() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("absent");
        assert_eq!(vault.get("device").expect("get"), None);
    }

    #[test]
    fn keeps_names_independent_and_overwrites_in_place() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("names");
        vault.set("device", "one").expect("set device");
        vault.set("state", "two").expect("set state");
        vault.set("device", "three").expect("overwrite");
        assert_eq!(vault.get("device").expect("get"), Some("three".to_string()));
        assert_eq!(vault.get("state").expect("get"), Some("two".to_string()));
    }

    #[test]
    fn deletes_and_treats_a_second_delete_as_success() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("delete");
        vault.set("device", "x").expect("set");
        vault.delete("device").expect("delete");
        assert_eq!(vault.get("device").expect("get"), None);
        vault.delete("device").expect("delete twice");
    }

    /// The whole reason this file exists instead of raw credentials.
    #[test]
    fn stores_far_more_than_a_credential_could_hold() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("large");
        // ~40 KB: a key ring after many rotations, with room to spare.
        let big = "k".repeat(40_000);
        vault.set("state", &big).expect("set large value");
        assert_eq!(vault.get("state").expect("get"), Some(big));
    }

    #[test]
    fn the_file_contains_no_plaintext() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("ciphertext");
        let secret = "{\"secretKey\":\"THIS-MUST-NOT-APPEAR\"}";
        vault.set("device", secret).expect("set");

        let bytes = fs::read(vault.path()).expect("read file");
        let haystack = String::from_utf8_lossy(&bytes);
        assert!(
            !haystack.contains("THIS-MUST-NOT-APPEAR"),
            "the vault file must never contain the secret in the clear"
        );
        // And it is not merely obfuscated JSON either: the leading byte is the
        // format version and the rest is AEAD output.
        assert_eq!(bytes[0], VERSION);
        assert!(bytes.len() > 1 + NONCE_BYTES);
    }

    #[test]
    fn a_tampered_file_is_refused_rather_than_decrypted() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("tamper");
        vault.set("device", "original").expect("set");

        let mut bytes = fs::read(vault.path()).expect("read");
        let last = bytes.len() - 1;
        bytes[last] ^= 0xff;
        fs::write(vault.path(), &bytes).expect("write tampered");

        let error = vault.get("device").expect_err("must refuse");
        assert_eq!(error.code, "foreign-profile");
    }

    /// A data directory copied to another machine cannot be read, because the
    /// root key never left the original user's Credential Manager.
    #[test]
    fn a_file_with_a_different_root_key_is_refused() {
        let original = test_vault("foreign-a");
        original.set("device", "secret").expect("set");
        let copied = fs::read(original.path()).expect("read");

        // Same bytes, different credential — exactly what a copied directory
        // looks like on the other machine.
        let other = test_vault("foreign-b");
        fs::write(other.path(), &copied).expect("write copy");

        let error = other.get("device").expect_err("must refuse");
        assert_eq!(error.code, "foreign-profile");
    }

    #[test]
    fn a_future_version_is_refused() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("version");
        vault.set("device", "x").expect("set");
        let mut bytes = fs::read(vault.path()).expect("read");
        bytes[0] = 99;
        fs::write(vault.path(), &bytes).expect("write");
        let error = vault.get("device").expect_err("must refuse");
        assert_eq!(error.code, "corrupt");
    }

    #[test]
    fn refuses_an_empty_secret() {
        let _guard = crate::storage::keychain_test_guard();
        let vault = test_vault("empty");
        assert_eq!(vault.set("device", "").expect_err("refuse").code, "corrupt");
    }
}
