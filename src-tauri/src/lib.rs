//! Tauri 2 native shell for `use-my-pen` (Windows, macOS, Android).
//!
//! All pure business logic lives in [`pen_core`] so unit tests compile and run cleanly
//! without WebView/GTK dependencies while this crate wires up Tauri v2 plugins,
//! IPC commands, and desktop/mobile entry points.

use std::path::PathBuf;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use pen_core::{
    crypto::{self, EncryptedVaultPayload},
    db::{self, MigrationInfo, RevisionSnapshotRecord},
    glossary::{self, GlossaryNoteInput, DEFAULT_MAX_GLOSSARY_TERMS},
};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

/// Result returned by [`write_export_file`] after persisting a TXT / Markdown / DOCX export.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFileResult {
    pub path: String,
    pub bytes_written: usize,
}

/// Request payload for creating a non-destructive conflict snapshot in the local SQLite database.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictSnapshotRequest {
    pub book_id: String,
    pub chapter_id: String,
    pub content_json: String,
    pub content_plain: String,
    pub device_label: String,
    pub created_at: i64,
}

/// Diagnostic metadata for the local SQLite database.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    pub db_url: String,
    pub db_path: String,
    pub schema_version: i64,
}

/// Encrypts a plaintext API key vault JSON string with PBKDF2-HMAC-SHA256 (210,000 iterations)
/// + AES-256-GCM, wire-compatible with browser WebCrypto.
#[tauri::command]
fn encrypt_vault(plaintext: String, passphrase: String) -> Result<EncryptedVaultPayload, String> {
    crypto::encrypt_vault(&plaintext, &passphrase).map_err(|err| err.to_string())
}

/// Decrypts an [`EncryptedVaultPayload`] with the author's sync passphrase.
#[tauri::command]
fn decrypt_vault(payload: EncryptedVaultPayload, passphrase: String) -> Result<String, String> {
    crypto::decrypt_vault(&payload, &passphrase).map_err(|err| err.to_string())
}

/// Writes an exported manuscript (`.txt`, `.md`, or base64-encoded `.docx`) to disk.
#[tauri::command]
fn write_export_file(
    path: String,
    content: String,
    is_base64: Option<bool>,
) -> Result<ExportFileResult, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("export path must be a non-empty valid file path".to_string());
    }

    let bytes = if is_base64.unwrap_or(false) {
        BASE64_STANDARD
            .decode(content.as_bytes())
            .map_err(|err| format!("invalid base64 export payload: {err}"))?
    } else {
        content.into_bytes()
    };

    let target_path = PathBuf::from(trimmed);
    if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|err| format!("failed to create export directory: {err}"))?;
        }
    }

    std::fs::write(&target_path, &bytes)
        .map_err(|err| format!("failed to write export file `{trimmed}`: {err}"))?;

    Ok(ExportFileResult {
        path: trimmed.to_string(),
        bytes_written: bytes.len(),
    })
}

/// Returns the canonical ordered SQLite schema migrations from `pen_core`.
#[tauri::command]
fn get_sqlite_migrations() -> Vec<MigrationInfo> {
    db::migration_infos()
}

/// Extracts deduplicated proper-noun glossary hints from reference notes for ASR injection.
#[tauri::command]
fn extract_glossary_terms(
    notes: Vec<GlossaryNoteInput>,
    max_terms: Option<usize>,
) -> Vec<String> {
    glossary::extract_glossary_terms(&notes, max_terms.unwrap_or(DEFAULT_MAX_GLOSSARY_TERMS))
}

/// Counts CJK + Latin writing words accurately (ignoring whitespace, punctuation, and scene dividers).
#[tauri::command]
fn count_cjk_words(text: String) -> usize {
    db::count_cjk_words(&text)
}

/// Persists a non-destructive `reason = "conflict"` revision snapshot directly into the app's
/// local SQLite database so offline multi-device edits never lose prose.
#[tauri::command]
fn save_conflict_snapshot(
    app: tauri::AppHandle,
    request: ConflictSnapshotRequest,
) -> Result<RevisionSnapshotRecord, String> {
    serde_json::from_str::<serde_json::Value>(&request.content_json)
        .map_err(|err| format!("invalid snapshot contentJson: {err}"))?;
    let db_path = resolve_db_path(&app)?;
    let conn = db::open_file(&db_path).map_err(|err| err.to_string())?;
    db::save_conflict_snapshot(
        &conn,
        &request.book_id,
        &request.chapter_id,
        &request.content_json,
        &request.content_plain,
        &request.device_label,
        request.created_at,
    )
    .map_err(|err| err.to_string())
}

/// Returns local SQLite location and schema version metadata.
#[tauri::command]
fn get_db_info(app: tauri::AppHandle) -> Result<DbInfo, String> {
    let db_path = resolve_db_path(&app)?;
    let schema_version = db::migrations()
        .last()
        .map(|m| m.version)
        .unwrap_or(0);

    Ok(DbInfo {
        db_url: db::DB_URL.to_string(),
        db_path: db_path.to_string_lossy().into_owned(),
        schema_version,
    })
}

fn resolve_db_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("failed to resolve app data dir: {err}"))?;
    Ok(data_dir.join(db::DB_FILE_NAME))
}

fn build_tauri_sql_migrations() -> Vec<Migration> {
    db::migrations()
        .into_iter()
        .map(|m| Migration {
            version: m.version,
            description: m.description,
            sql: m.sql,
            kind: MigrationKind::Up,
        })
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sql_migrations = build_tauri_sql_migrations();

    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(db::DB_URL, sql_migrations)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            encrypt_vault,
            decrypt_vault,
            write_export_file,
            get_sqlite_migrations,
            extract_glossary_terms,
            count_cjk_words,
            save_conflict_snapshot,
            get_db_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running use-my-pen tauri application");
}
