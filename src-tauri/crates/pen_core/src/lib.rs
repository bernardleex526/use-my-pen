//! Pure-Rust domain core for `use-my-pen`.
//!
//! Contains all non-GUI business logic so unit tests compile and execute natively
//! without platform WebView/GTK dependencies while sharing a single source of truth
//! with the Tauri 2 desktop & Android shell:
//!
//! - [`crypto`]: Client-side E2EE vault encryption/decryption (PBKDF2-HMAC-SHA256 + AES-256-GCM),
//!   100% wire-compatible with browser WebCrypto fallback.
//! - [`db`]: Local-first SQLite schema migrations, CRUD helpers, non-destructive conflict
//!   snapshot creation, and CJK novel word counting.
//! - [`glossary`]: Deduplicated proper-noun glossary extraction from reference notes for
//!   voice ASR vocabulary injection.

pub mod crypto;
pub mod db;
pub mod glossary;
