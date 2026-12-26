//! Client-side End-to-End Encryption (E2EE) vault for BYOK API keys.
//!
//! Wire format is 100% compatible with browser WebCrypto (`SubtleCrypto`):
//! - KDF: PBKDF2 with HMAC-SHA256, 210,000 iterations, 16-byte random salt, 256-bit key
//! - Cipher: AES-256-GCM, 12-byte (96-bit) random IV, 128-bit authentication tag appended
//!   directly to ciphertext, empty AAD
//! - Encoding: Standard Base64 (`saltB64`, `ivB64`, `ciphertextB64`)
//! - JSON keys: `{ version: 1, kdf: "PBKDF2-SHA256", iterations, saltB64, ivB64, ciphertextB64, updatedAt }`

use std::time::{SystemTime, UNIX_EPOCH};

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use pbkdf2::pbkdf2_hmac;
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use thiserror::Error;
use zeroize::Zeroize;

/// Current vault envelope schema version.
pub const VAULT_VERSION: u32 = 1;

/// Canonical KDF identifier shared with the TypeScript WebCrypto implementation.
pub const VAULT_KDF: &str = "PBKDF2-SHA256";

/// Default OWASP-aligned PBKDF2-HMAC-SHA256 iteration count (matches WebCrypto fallback).
pub const DEFAULT_PBKDF2_ITERATIONS: u32 = 210_000;

/// Minimum acceptable PBKDF2 iterations on decrypt to prevent downgrade attacks.
pub const MIN_PBKDF2_ITERATIONS: u32 = 10_000;

/// Upper bound on PBKDF2 iterations on decrypt to prevent accidental DoS.
pub const MAX_PBKDF2_ITERATIONS: u32 = 5_000_000;

/// Default random salt length in bytes (128 bits).
pub const SALT_LEN: usize = 16;

/// AES-GCM standard IV / nonce length in bytes (96 bits).
pub const IV_LEN: usize = 12;

/// AES-256 symmetric key length in bytes (256 bits).
pub const AES_KEY_LEN: usize = 32;

/// AES-GCM 128-bit authentication tag length in bytes.
const GCM_TAG_LEN: usize = 16;

/// Wire-compatible encrypted vault JSON payload stored in Firestore `vault/api_keys`
/// and cached locally in SQLite `app_kv`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedVaultPayload {
    pub version: u32,
    pub kdf: String,
    pub iterations: u32,
    pub salt_b64: String,
    pub iv_b64: String,
    pub ciphertext_b64: String,
    pub updated_at: i64,
}

/// Errors returned by vault encryption and decryption operations.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum CryptoError {
    #[error("sync passphrase must not be empty")]
    EmptyPassphrase,

    #[error("unsupported vault version: {0}")]
    UnsupportedVersion(u32),

    #[error("unsupported vault KDF: {0}")]
    UnsupportedKdf(String),

    #[error("invalid PBKDF2 iteration count: {0}")]
    InvalidIterations(u32),

    #[error("invalid base64 in field `{field}`")]
    InvalidBase64 { field: &'static str },

    #[error("invalid salt length: expected at least 8 bytes, got {0}")]
    InvalidSaltLength(usize),

    #[error("invalid IV length: expected {IV_LEN} bytes, got {0}")]
    InvalidIvLength(usize),

    #[error("invalid ciphertext length: must contain at least {GCM_TAG_LEN}-byte GCM tag")]
    InvalidCiphertextLength,

    #[error("AES-256-GCM encryption failed")]
    EncryptionFailed,

    #[error("decryption failed: wrong passphrase or tampered ciphertext")]
    DecryptionFailed,

    #[error("decrypted vault payload is not valid UTF-8")]
    InvalidUtf8,
}

fn current_epoch_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn derive_aes256_key(passphrase: &str, salt: &[u8], iterations: u32) -> [u8; AES_KEY_LEN] {
    let mut key = [0u8; AES_KEY_LEN];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, iterations, &mut key);
    key
}

/// Encrypts a UTF-8 plaintext string (typically serialized `ProviderCredentials` JSON)
/// using a fresh CSPRNG 16-byte salt, fresh 12-byte IV, and 210,000 PBKDF2-HMAC-SHA256 iterations.
pub fn encrypt_vault(
    plaintext: &str,
    passphrase: &str,
) -> Result<EncryptedVaultPayload, CryptoError> {
    let mut salt = [0u8; SALT_LEN];
    let mut iv = [0u8; IV_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut iv);

    encrypt_vault_with_params(
        plaintext,
        passphrase,
        &salt,
        &iv,
        DEFAULT_PBKDF2_ITERATIONS,
        current_epoch_millis(),
    )
}

/// Deterministic vault encryption helper for explicit salt, IV, iterations, and timestamp.
/// Primarily useful for reproducible WebCrypto cross-compatibility verification.
pub fn encrypt_vault_with_params(
    plaintext: &str,
    passphrase: &str,
    salt: &[u8],
    iv: &[u8; IV_LEN],
    iterations: u32,
    updated_at: i64,
) -> Result<EncryptedVaultPayload, CryptoError> {
    if passphrase.is_empty() {
        return Err(CryptoError::EmptyPassphrase);
    }
    if salt.len() < 8 {
        return Err(CryptoError::InvalidSaltLength(salt.len()));
    }
    if !(MIN_PBKDF2_ITERATIONS..=MAX_PBKDF2_ITERATIONS).contains(&iterations) {
        return Err(CryptoError::InvalidIterations(iterations));
    }

    let mut key = derive_aes256_key(passphrase, salt, iterations);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| CryptoError::EncryptionFailed)?;
    let nonce = Nonce::from_slice(iv);
    let encrypt_result = cipher.encrypt(nonce, plaintext.as_bytes());
    key.zeroize();

    let ciphertext = encrypt_result.map_err(|_| CryptoError::EncryptionFailed)?;

    Ok(EncryptedVaultPayload {
        version: VAULT_VERSION,
        kdf: VAULT_KDF.to_string(),
        iterations,
        salt_b64: BASE64_STANDARD.encode(salt),
        iv_b64: BASE64_STANDARD.encode(iv),
        ciphertext_b64: BASE64_STANDARD.encode(ciphertext),
        updated_at,
    })
}

/// Decrypts and authenticates an [`EncryptedVaultPayload`] using the user's sync passphrase.
pub fn decrypt_vault(
    payload: &EncryptedVaultPayload,
    passphrase: &str,
) -> Result<String, CryptoError> {
    if passphrase.is_empty() {
        return Err(CryptoError::EmptyPassphrase);
    }
    if payload.version != VAULT_VERSION {
        return Err(CryptoError::UnsupportedVersion(payload.version));
    }
    if payload.kdf != VAULT_KDF {
        return Err(CryptoError::UnsupportedKdf(payload.kdf.clone()));
    }
    if !(MIN_PBKDF2_ITERATIONS..=MAX_PBKDF2_ITERATIONS).contains(&payload.iterations) {
        return Err(CryptoError::InvalidIterations(payload.iterations));
    }

    let salt = BASE64_STANDARD
        .decode(&payload.salt_b64)
        .map_err(|_| CryptoError::InvalidBase64 { field: "saltB64" })?;
    if salt.len() < 8 {
        return Err(CryptoError::InvalidSaltLength(salt.len()));
    }

    let iv = BASE64_STANDARD
        .decode(&payload.iv_b64)
        .map_err(|_| CryptoError::InvalidBase64 { field: "ivB64" })?;
    if iv.len() != IV_LEN {
        return Err(CryptoError::InvalidIvLength(iv.len()));
    }

    let ciphertext = BASE64_STANDARD
        .decode(&payload.ciphertext_b64)
        .map_err(|_| CryptoError::InvalidBase64 {
            field: "ciphertextB64",
        })?;
    if ciphertext.len() < GCM_TAG_LEN {
        return Err(CryptoError::InvalidCiphertextLength);
    }

    let mut key = derive_aes256_key(passphrase, &salt, payload.iterations);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| CryptoError::DecryptionFailed)?;
    let nonce = Nonce::from_slice(&iv);
    let decrypt_result = cipher.decrypt(nonce, ciphertext.as_ref());
    key.zeroize();

    let plaintext_bytes = decrypt_result.map_err(|_| CryptoError::DecryptionFailed)?;
    String::from_utf8(plaintext_bytes).map_err(|_| CryptoError::InvalidUtf8)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn roundtrip_encrypt_and_decrypt_default_210k_iterations() {
        let secret_json = r#"{"deepseekApiKey":"sk-ds-测试123","geminiApiKey":"AIzaSy-demo","openaiApiKey":"sk-proj-abc"}"#;
        let passphrase = "纸墨手稿-my-strong-sync-passphrase!";

        let encrypted = encrypt_vault(secret_json, passphrase).expect("encryption should succeed");
        assert_eq!(encrypted.version, VAULT_VERSION);
        assert_eq!(encrypted.kdf, VAULT_KDF);
        assert_eq!(encrypted.iterations, DEFAULT_PBKDF2_ITERATIONS);
        assert!(encrypted.updated_at > 0);

        let decrypted = decrypt_vault(&encrypted, passphrase).expect("decryption should succeed");
        assert_eq!(decrypted, secret_json);
    }

    #[test]
    fn wrong_passphrase_fails_authentication() {
        let encrypted =
            encrypt_vault(r#"{"openaiApiKey":"sk-test"}"#, "correct-passphrase").unwrap();

        let err = decrypt_vault(&encrypted, "wrong-passphrase").unwrap_err();
        assert_eq!(err, CryptoError::DecryptionFailed);
    }

    #[test]
    fn tampered_ciphertext_is_rejected() {
        let mut encrypted = encrypt_vault("sensitive-key-material", "my-passphrase").unwrap();

        let mut raw = BASE64_STANDARD
            .decode(&encrypted.ciphertext_b64)
            .expect("valid base64");
        // Flip the first bit of the ciphertext body.
        raw[0] ^= 0x01;
        encrypted.ciphertext_b64 = BASE64_STANDARD.encode(&raw);

        let err = decrypt_vault(&encrypted, "my-passphrase").unwrap_err();
        assert_eq!(err, CryptoError::DecryptionFailed);

        // Also verify flipping a bit in the trailing 16-byte GCM authentication tag fails.
        let mut raw2 = BASE64_STANDARD
            .decode(&encrypted.ciphertext_b64)
            .expect("valid base64");
        raw2[0] ^= 0x01; // restore body
        let last = raw2.len() - 1;
        raw2[last] ^= 0x80; // corrupt tag
        encrypted.ciphertext_b64 = BASE64_STANDARD.encode(&raw2);

        let err2 = decrypt_vault(&encrypted, "my-passphrase").unwrap_err();
        assert_eq!(err2, CryptoError::DecryptionFailed);
    }

    #[test]
    fn tampered_iv_and_salt_are_rejected() {
        let encrypted = encrypt_vault("secret-payload", "pass-123").unwrap();

        // Tamper IV
        let mut bad_iv = encrypted.clone();
        let mut iv_bytes = BASE64_STANDARD.decode(&bad_iv.iv_b64).unwrap();
        iv_bytes[0] ^= 0xFF;
        bad_iv.iv_b64 = BASE64_STANDARD.encode(iv_bytes);
        assert_eq!(
            decrypt_vault(&bad_iv, "pass-123").unwrap_err(),
            CryptoError::DecryptionFailed
        );

        // Tamper Salt
        let mut bad_salt = encrypted.clone();
        let mut salt_bytes = BASE64_STANDARD.decode(&bad_salt.salt_b64).unwrap();
        salt_bytes[0] ^= 0xFF;
        bad_salt.salt_b64 = BASE64_STANDARD.encode(salt_bytes);
        assert_eq!(
            decrypt_vault(&bad_salt, "pass-123").unwrap_err(),
            CryptoError::DecryptionFailed
        );
    }

    #[test]
    fn wire_format_json_keys_are_exact_webcrypto_contract() {
        let salt = [0x11u8; SALT_LEN];
        let iv = [0x22u8; IV_LEN];
        let payload = encrypt_vault_with_params(
            r#"{"geminiApiKey":"test"}"#,
            "passphrase",
            &salt,
            &iv,
            DEFAULT_PBKDF2_ITERATIONS,
            1_735_228_800_000,
        )
        .unwrap();

        let serialized = serde_json::to_string(&payload).unwrap();
        let parsed: Value = serde_json::from_str(&serialized).unwrap();
        let obj = parsed.as_object().expect("must serialize as JSON object");

        let expected_keys = [
            "version",
            "kdf",
            "iterations",
            "saltB64",
            "ivB64",
            "ciphertextB64",
            "updatedAt",
        ];
        assert_eq!(obj.len(), expected_keys.len());
        for key in expected_keys {
            assert!(obj.contains_key(key), "missing required wire key `{key}`");
        }

        assert_eq!(obj["version"], Value::from(1));
        assert_eq!(obj["kdf"], Value::from("PBKDF2-SHA256"));
        assert_eq!(obj["iterations"], Value::from(210_000));
        assert_eq!(obj["saltB64"], Value::from(BASE64_STANDARD.encode(salt)));
        assert_eq!(obj["ivB64"], Value::from(BASE64_STANDARD.encode(iv)));
        assert_eq!(obj["updatedAt"], Value::from(1_735_228_800_000_i64));

        // Ensure JSON deserialization back to struct decrypts identically.
        let roundtrip_struct: EncryptedVaultPayload = serde_json::from_str(&serialized).unwrap();
        assert_eq!(
            decrypt_vault(&roundtrip_struct, "passphrase").unwrap(),
            r#"{"geminiApiKey":"test"}"#
        );
    }

    #[test]
    fn fresh_encryptions_use_unique_salt_and_iv() {
        let first = encrypt_vault("identical-plaintext", "same-pass").unwrap();
        let second = encrypt_vault("identical-plaintext", "same-pass").unwrap();

        assert_ne!(first.salt_b64, second.salt_b64);
        assert_ne!(first.iv_b64, second.iv_b64);
        assert_ne!(first.ciphertext_b64, second.ciphertext_b64);
    }

    #[test]
    fn rejects_invalid_inputs_and_metadata() {
        assert_eq!(
            encrypt_vault("hello", "").unwrap_err(),
            CryptoError::EmptyPassphrase
        );

        let valid = encrypt_vault_with_params(
            "hello",
            "pass",
            &[1u8; SALT_LEN],
            &[2u8; IV_LEN],
            MIN_PBKDF2_ITERATIONS,
            100,
        )
        .unwrap();

        let mut bad_ver = valid.clone();
        bad_ver.version = 2;
        assert_eq!(
            decrypt_vault(&bad_ver, "pass").unwrap_err(),
            CryptoError::UnsupportedVersion(2)
        );

        let mut bad_kdf = valid.clone();
        bad_kdf.kdf = "Argon2id".to_string();
        assert_eq!(
            decrypt_vault(&bad_kdf, "pass").unwrap_err(),
            CryptoError::UnsupportedKdf("Argon2id".to_string())
        );

        let mut bad_iter = valid.clone();
        bad_iter.iterations = 100;
        assert_eq!(
            decrypt_vault(&bad_iter, "pass").unwrap_err(),
            CryptoError::InvalidIterations(100)
        );

        let mut bad_iv = valid.clone();
        bad_iv.iv_b64 = BASE64_STANDARD.encode([0u8; 8]);
        assert_eq!(
            decrypt_vault(&bad_iv, "pass").unwrap_err(),
            CryptoError::InvalidIvLength(8)
        );
    }

    #[test]
    fn webcrypto_golden_vector_matches_byte_for_byte() {
        // Golden vector produced directly by SubtleCrypto (PBKDF2-SHA256 210_000 + AES-256-GCM).
        let webcrypto_json = r#"{"version":1,"kdf":"PBKDF2-SHA256","iterations":210000,"saltB64":"AQIDBAUGBwgJCgsMDQ4PEA==","ivB64":"oaKjpKWmp6ipqqus","ciphertextB64":"Wg0H7aeAP0iWbjU+b1UgwHHCuETUJhTk8KVMquij0VHze0Ht/LRPn90w000maXEf22WUOODxs9y+I9wjZOF7j8QJ/1VUxcLF","updatedAt":1735228800000}"#;
        let expected_plaintext = r#"{"deepseekApiKey":"sk-ds-123","geminiApiKey":"AIza-456"}"#;
        let passphrase = "use-my-pen-webcrypto-test";

        // 1. Rust decrypts WebCrypto ciphertext
        let payload: EncryptedVaultPayload = serde_json::from_str(webcrypto_json).unwrap();
        let decrypted = decrypt_vault(&payload, passphrase).expect("must decrypt WebCrypto output");
        assert_eq!(decrypted, expected_plaintext);

        // 2. Rust encrypts with identical salt/IV and produces byte-for-byte identical ciphertext
        let salt: [u8; SALT_LEN] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
        let iv: [u8; IV_LEN] = [161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172];
        let re_encrypted = encrypt_vault_with_params(
            expected_plaintext,
            passphrase,
            &salt,
            &iv,
            DEFAULT_PBKDF2_ITERATIONS,
            1_735_228_800_000,
        )
        .unwrap();
        assert_eq!(re_encrypted, payload);
    }
}
