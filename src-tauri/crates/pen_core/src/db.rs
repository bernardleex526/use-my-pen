//! Local-first SQLite schema definitions, idempotent migration runner,
//! CRUD helpers, non-destructive conflict snapshot protection, and CJK word counter.

use std::path::Path;

use rand::{rngs::OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Canonical Tauri SQL plugin database URL.
pub const DB_URL: &str = "sqlite:use_my_pen.db";

/// Canonical SQLite filename inside the Tauri app data directory.
pub const DB_FILE_NAME: &str = "use_my_pen.db";

/// All 10 core domain tables managed by the initial schema migration.
pub const CORE_TABLES: [&str; 10] = [
    "books",
    "chapters",
    "revision_snapshots",
    "notes",
    "inbox_items",
    "ai_personas",
    "annotations",
    "critique_summaries",
    "sync_outbox",
    "app_kv",
];

/// Static migration definition shared between `pen_core` and `tauri-plugin-sql`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MigrationDef {
    pub version: i64,
    pub description: &'static str,
    pub sql: &'static str,
}

/// Serializable migration metadata exposed to the frontend via Tauri command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationInfo {
    pub version: i64,
    pub description: String,
    pub sql: String,
}

/// Pure DDL for schema v1 (no transaction statements or PRAGMAs so both `rusqlite`
/// and `tauri-plugin-sql` / `sqlx` execute it cleanly).
pub const INITIAL_SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    master_outline TEXT NOT NULL DEFAULT '',
    master_beats_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_books_updated ON books(updated_at DESC);

CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    volume_label TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    short_title TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    outline_items_json TEXT NOT NULL DEFAULT '[]',
    outline_text TEXT NOT NULL DEFAULT '',
    content_json TEXT NOT NULL DEFAULT '{}',
    content_plain TEXT NOT NULL DEFAULT '',
    summary_text TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    device_id TEXT NOT NULL DEFAULT '',
    version_seq INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chapters_book_order ON chapters(book_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_chapters_book_updated ON chapters(book_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS revision_snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('auto', 'pre_sync', 'conflict', 'manual')),
    content_json TEXT NOT NULL,
    content_plain TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    device_label TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_snapshots_chapter_created ON revision_snapshots(chapter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_chapter_reason ON revision_snapshots(chapter_id, reason);

CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('character', 'world', 'research')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    source_url TEXT,
    source_label TEXT,
    include_in_glossary INTEGER NOT NULL DEFAULT 1,
    include_in_context INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_notes_book_category ON notes(book_id, category);
CREATE INDEX IF NOT EXISTS idx_notes_book_updated ON notes(book_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS inbox_items (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    text TEXT NOT NULL,
    raw_transcript TEXT,
    via TEXT NOT NULL DEFAULT 'desktop',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_inbox_book_created ON inbox_items(book_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_personas (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    short_name TEXT NOT NULL DEFAULT '',
    role_focus TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL CHECK (provider IN ('deepseek', 'gemini', 'openai')),
    model TEXT NOT NULL,
    strictness TEXT NOT NULL DEFAULT 'harsh' CHECK (strictness IN ('harsh', 'balanced')),
    is_builtin INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS annotations (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    persona_id TEXT NOT NULL,
    quote TEXT NOT NULL,
    paragraph_index INTEGER,
    issue_type TEXT NOT NULL,
    critique TEXT NOT NULL,
    question TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_annotations_chapter_status ON annotations(chapter_id, status);
CREATE INDEX IF NOT EXISTS idx_annotations_book_updated ON annotations(book_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS critique_summaries (
    id TEXT PRIMARY KEY NOT NULL,
    chapter_id TEXT NOT NULL,
    persona_id TEXT NOT NULL,
    model_label TEXT NOT NULL DEFAULT '',
    thesis TEXT NOT NULL,
    roundtable_debate_json TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_critiques_chapter_created ON critique_summaries(chapter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sync_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    book_id TEXT,
    operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    next_retry_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_entity ON sync_outbox(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_created ON sync_outbox(created_at ASC);

CREATE TABLE IF NOT EXISTS app_kv (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
"#;

/// Returns the ordered list of SQLite schema migrations.
pub fn migrations() -> Vec<MigrationDef> {
    vec![MigrationDef {
        version: 1,
        description: "initial_schema",
        sql: INITIAL_SCHEMA_SQL,
    }]
}

/// Returns serializable migration descriptors for the frontend / Tauri IPC layer.
pub fn migration_infos() -> Vec<MigrationInfo> {
    migrations()
        .into_iter()
        .map(|m| MigrationInfo {
            version: m.version,
            description: m.description.to_string(),
            sql: m.sql.to_string(),
        })
        .collect()
}

/// Errors produced by SQLite database operations.
#[derive(Debug, Error)]
pub enum DbError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("invalid snapshot reason: {0}")]
    InvalidSnapshotReason(String),
}

/// Opens an in-memory SQLite database with foreign keys enabled and all migrations applied.
pub fn open_memory() -> Result<Connection, DbError> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    run_migrations(&conn)?;
    Ok(conn)
}

/// Opens a file-backed SQLite database with WAL mode, foreign keys enabled, and all migrations applied.
pub fn open_file(path: &Path) -> Result<Connection, DbError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let conn = Connection::open(path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    run_migrations(&conn)?;
    Ok(conn)
}

/// Idempotently applies all pending schema migrations to `conn`.
/// Returns the number of newly applied migrations (`0` if already up to date).
pub fn run_migrations(conn: &Connection) -> Result<usize, DbError> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS _pen_schema_migrations (
            version INTEGER PRIMARY KEY NOT NULL,
            description TEXT NOT NULL,
            applied_at INTEGER NOT NULL
        );
        "#,
    )?;

    let mut applied_count = 0usize;
    for migration in migrations() {
        let already_applied: Option<i64> = conn
            .query_row(
                "SELECT version FROM _pen_schema_migrations WHERE version = ?1",
                params![migration.version],
                |row| row.get(0),
            )
            .optional()?;

        if already_applied.is_some() {
            continue;
        }

        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(migration.sql)?;
        tx.execute(
            "INSERT INTO _pen_schema_migrations (version, description, applied_at) VALUES (?1, ?2, strftime('%s', 'now') * 1000)",
            params![migration.version, migration.description],
        )?;
        tx.commit()?;
        applied_count += 1;
    }

    Ok(applied_count)
}

/// Returns the highest applied schema migration version, or `0` if none applied.
pub fn current_schema_version(conn: &Connection) -> Result<i64, DbError> {
    let version: Option<i64> = conn
        .query_row(
            "SELECT MAX(version) FROM _pen_schema_migrations",
            [],
            |row| row.get(0),
        )
        .optional()?
        .flatten();
    Ok(version.unwrap_or(0))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookRecord {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub master_outline: String,
    pub master_beats_json: String,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChapterRecord {
    pub id: String,
    pub book_id: String,
    pub volume_label: String,
    pub title: String,
    pub short_title: String,
    pub sort_order: i64,
    pub outline_items_json: String,
    pub outline_text: String,
    pub content_json: String,
    pub content_plain: String,
    pub summary_text: String,
    pub word_count: i64,
    pub device_id: String,
    pub version_seq: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionSnapshotRecord {
    pub id: String,
    pub book_id: String,
    pub chapter_id: String,
    pub reason: String,
    pub content_json: String,
    pub content_plain: String,
    pub word_count: i64,
    pub device_label: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRecord {
    pub id: String,
    pub book_id: String,
    pub category: String,
    pub title: String,
    pub body: String,
    pub source_url: Option<String>,
    pub source_label: Option<String>,
    pub include_in_glossary: bool,
    pub include_in_context: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxItemRecord {
    pub id: String,
    pub book_id: String,
    pub text: String,
    pub raw_transcript: Option<String>,
    pub via: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutboxRecord {
    pub id: i64,
    pub entity_type: String,
    pub entity_id: String,
    pub book_id: Option<String>,
    pub operation: String,
    pub payload_json: String,
    pub created_at: i64,
    pub attempts: i64,
    pub last_error: Option<String>,
    pub next_retry_at: Option<i64>,
}

/// Outcome of merging an incoming remote chapter with non-destructive conflict protection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChapterSyncOutcome {
    Inserted,
    UpdatedCleanly,
    KeptLocalCleanly,
    UpdatedWithConflictSnapshot(RevisionSnapshotRecord),
    KeptLocalWithConflictSnapshot(RevisionSnapshotRecord),
}

pub fn upsert_book(conn: &Connection, book: &BookRecord) -> Result<(), DbError> {
    conn.execute(
        r#"
        INSERT INTO books (
            id, title, subtitle, master_outline, master_beats_json, status,
            created_at, updated_at, deleted_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            subtitle = excluded.subtitle,
            master_outline = excluded.master_outline,
            master_beats_json = excluded.master_beats_json,
            status = excluded.status,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at
        "#,
        params![
            book.id,
            book.title,
            book.subtitle,
            book.master_outline,
            book.master_beats_json,
            book.status,
            book.created_at,
            book.updated_at,
            book.deleted_at,
        ],
    )?;
    Ok(())
}

pub fn get_book(conn: &Connection, id: &str) -> Result<Option<BookRecord>, DbError> {
    conn.query_row(
        r#"
        SELECT id, title, subtitle, master_outline, master_beats_json, status,
               created_at, updated_at, deleted_at
        FROM books WHERE id = ?1
        "#,
        params![id],
        |row| {
            Ok(BookRecord {
                id: row.get(0)?,
                title: row.get(1)?,
                subtitle: row.get(2)?,
                master_outline: row.get(3)?,
                master_beats_json: row.get(4)?,
                status: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
                deleted_at: row.get(8)?,
            })
        },
    )
    .optional()
    .map_err(DbError::from)
}

pub fn upsert_chapter(conn: &Connection, chapter: &ChapterRecord) -> Result<(), DbError> {
    conn.execute(
        r#"
        INSERT INTO chapters (
            id, book_id, volume_label, title, short_title, sort_order,
            outline_items_json, outline_text, content_json, content_plain,
            summary_text, word_count, device_id, version_seq,
            created_at, updated_at, deleted_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6,
            ?7, ?8, ?9, ?10,
            ?11, ?12, ?13, ?14,
            ?15, ?16, ?17
        )
        ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            volume_label = excluded.volume_label,
            title = excluded.title,
            short_title = excluded.short_title,
            sort_order = excluded.sort_order,
            outline_items_json = excluded.outline_items_json,
            outline_text = excluded.outline_text,
            content_json = excluded.content_json,
            content_plain = excluded.content_plain,
            summary_text = excluded.summary_text,
            word_count = excluded.word_count,
            device_id = excluded.device_id,
            version_seq = excluded.version_seq,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at
        "#,
        params![
            chapter.id,
            chapter.book_id,
            chapter.volume_label,
            chapter.title,
            chapter.short_title,
            chapter.sort_order,
            chapter.outline_items_json,
            chapter.outline_text,
            chapter.content_json,
            chapter.content_plain,
            chapter.summary_text,
            chapter.word_count,
            chapter.device_id,
            chapter.version_seq,
            chapter.created_at,
            chapter.updated_at,
            chapter.deleted_at,
        ],
    )?;
    Ok(())
}

pub fn get_chapter(conn: &Connection, id: &str) -> Result<Option<ChapterRecord>, DbError> {
    conn.query_row(
        r#"
        SELECT id, book_id, volume_label, title, short_title, sort_order,
               outline_items_json, outline_text, content_json, content_plain,
               summary_text, word_count, device_id, version_seq,
               created_at, updated_at, deleted_at
        FROM chapters WHERE id = ?1
        "#,
        params![id],
        |row| {
            Ok(ChapterRecord {
                id: row.get(0)?,
                book_id: row.get(1)?,
                volume_label: row.get(2)?,
                title: row.get(3)?,
                short_title: row.get(4)?,
                sort_order: row.get(5)?,
                outline_items_json: row.get(6)?,
                outline_text: row.get(7)?,
                content_json: row.get(8)?,
                content_plain: row.get(9)?,
                summary_text: row.get(10)?,
                word_count: row.get(11)?,
                device_id: row.get(12)?,
                version_seq: row.get(13)?,
                created_at: row.get(14)?,
                updated_at: row.get(15)?,
                deleted_at: row.get(16)?,
            })
        },
    )
    .optional()
    .map_err(DbError::from)
}

pub fn list_chapters(conn: &Connection, book_id: &str) -> Result<Vec<ChapterRecord>, DbError> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, book_id, volume_label, title, short_title, sort_order,
               outline_items_json, outline_text, content_json, content_plain,
               summary_text, word_count, device_id, version_seq,
               created_at, updated_at, deleted_at
        FROM chapters
        WHERE book_id = ?1 AND deleted_at IS NULL
        ORDER BY sort_order ASC, created_at ASC
        "#,
    )?;
    let rows = stmt.query_map(params![book_id], |row| {
        Ok(ChapterRecord {
            id: row.get(0)?,
            book_id: row.get(1)?,
            volume_label: row.get(2)?,
            title: row.get(3)?,
            short_title: row.get(4)?,
            sort_order: row.get(5)?,
            outline_items_json: row.get(6)?,
            outline_text: row.get(7)?,
            content_json: row.get(8)?,
            content_plain: row.get(9)?,
            summary_text: row.get(10)?,
            word_count: row.get(11)?,
            device_id: row.get(12)?,
            version_seq: row.get(13)?,
            created_at: row.get(14)?,
            updated_at: row.get(15)?,
            deleted_at: row.get(16)?,
        })
    })?;

    let mut chapters = Vec::new();
    for row in rows {
        chapters.push(row?);
    }
    Ok(chapters)
}

fn generate_snapshot_id(prefix: &str, created_at: i64) -> String {
    let mut suffix = [0u8; 6];
    OsRng.fill_bytes(&mut suffix);
    let hex: String = suffix.iter().map(|b| format!("{b:02x}")).collect();
    format!("snap_{prefix}_{created_at}_{hex}")
}

/// Inserts a revision snapshot record into `revision_snapshots`.
pub fn save_snapshot(
    conn: &Connection,
    snapshot: &RevisionSnapshotRecord,
) -> Result<(), DbError> {
    if !matches!(
        snapshot.reason.as_str(),
        "auto" | "pre_sync" | "conflict" | "manual"
    ) {
        return Err(DbError::InvalidSnapshotReason(snapshot.reason.clone()));
    }

    conn.execute(
        r#"
        INSERT INTO revision_snapshots (
            id, book_id, chapter_id, reason, content_json, content_plain,
            word_count, device_label, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        "#,
        params![
            snapshot.id,
            snapshot.book_id,
            snapshot.chapter_id,
            snapshot.reason,
            snapshot.content_json,
            snapshot.content_plain,
            snapshot.word_count,
            snapshot.device_label,
            snapshot.created_at,
        ],
    )?;
    Ok(())
}

/// Non-destructive conflict snapshot helper.
///
/// Always stores the displaced chapter draft in `revision_snapshots` with
/// `reason = 'conflict'` and an accurate CJK word count so concurrent offline edits
/// across Windows / macOS / Android can never overwrite or lose prose silently.
pub fn save_conflict_snapshot(
    conn: &Connection,
    book_id: &str,
    chapter_id: &str,
    content_json: &str,
    content_plain: &str,
    device_label: &str,
    created_at: i64,
) -> Result<RevisionSnapshotRecord, DbError> {
    let snapshot = RevisionSnapshotRecord {
        id: generate_snapshot_id("conflict", created_at),
        book_id: book_id.to_string(),
        chapter_id: chapter_id.to_string(),
        reason: "conflict".to_string(),
        content_json: content_json.to_string(),
        content_plain: content_plain.to_string(),
        word_count: count_cjk_words(content_plain) as i64,
        device_label: device_label.to_string(),
        created_at,
    };

    save_snapshot(conn, &snapshot)?;
    Ok(snapshot)
}

/// Merges a remote chapter version using Last-Write-Wins (LWW) while preserving any
/// diverged draft from another device as a non-destructive `conflict` snapshot.
pub fn apply_remote_chapter_lww(
    conn: &Connection,
    remote: &ChapterRecord,
    local_device_label: &str,
    remote_device_label: &str,
    now_ms: i64,
) -> Result<ChapterSyncOutcome, DbError> {
    let Some(local) = get_chapter(conn, &remote.id)? else {
        upsert_chapter(conn, remote)?;
        return Ok(ChapterSyncOutcome::Inserted);
    };

    let content_diverged =
        local.content_json != remote.content_json || local.content_plain != remote.content_plain;
    let different_device = !local.device_id.is_empty()
        && !remote.device_id.is_empty()
        && local.device_id != remote.device_id;

    if content_diverged && different_device {
        if remote.updated_at >= local.updated_at {
            let conflict_snap = save_conflict_snapshot(
                conn,
                &local.book_id,
                &local.id,
                &local.content_json,
                &local.content_plain,
                local_device_label,
                now_ms,
            )?;
            upsert_chapter(conn, remote)?;
            return Ok(ChapterSyncOutcome::UpdatedWithConflictSnapshot(
                conflict_snap,
            ));
        } else {
            let conflict_snap = save_conflict_snapshot(
                conn,
                &remote.book_id,
                &remote.id,
                &remote.content_json,
                &remote.content_plain,
                remote_device_label,
                now_ms,
            )?;
            return Ok(ChapterSyncOutcome::KeptLocalWithConflictSnapshot(
                conflict_snap,
            ));
        }
    }

    if remote.updated_at >= local.updated_at {
        upsert_chapter(conn, remote)?;
        Ok(ChapterSyncOutcome::UpdatedCleanly)
    } else {
        Ok(ChapterSyncOutcome::KeptLocalCleanly)
    }
}

pub fn list_snapshots(
    conn: &Connection,
    chapter_id: &str,
) -> Result<Vec<RevisionSnapshotRecord>, DbError> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, book_id, chapter_id, reason, content_json, content_plain,
               word_count, device_label, created_at
        FROM revision_snapshots
        WHERE chapter_id = ?1
        ORDER BY created_at DESC, id DESC
        "#,
    )?;
    let rows = stmt.query_map(params![chapter_id], |row| {
        Ok(RevisionSnapshotRecord {
            id: row.get(0)?,
            book_id: row.get(1)?,
            chapter_id: row.get(2)?,
            reason: row.get(3)?,
            content_json: row.get(4)?,
            content_plain: row.get(5)?,
            word_count: row.get(6)?,
            device_label: row.get(7)?,
            created_at: row.get(8)?,
        })
    })?;

    let mut snapshots = Vec::new();
    for row in rows {
        snapshots.push(row?);
    }
    Ok(snapshots)
}

pub fn upsert_note(conn: &Connection, note: &NoteRecord) -> Result<(), DbError> {
    conn.execute(
        r#"
        INSERT INTO notes (
            id, book_id, category, title, body, source_url, source_label,
            include_in_glossary, include_in_context, created_at, updated_at, deleted_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
        ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            category = excluded.category,
            title = excluded.title,
            body = excluded.body,
            source_url = excluded.source_url,
            source_label = excluded.source_label,
            include_in_glossary = excluded.include_in_glossary,
            include_in_context = excluded.include_in_context,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at
        "#,
        params![
            note.id,
            note.book_id,
            note.category,
            note.title,
            note.body,
            note.source_url,
            note.source_label,
            i64::from(note.include_in_glossary),
            i64::from(note.include_in_context),
            note.created_at,
            note.updated_at,
            note.deleted_at,
        ],
    )?;
    Ok(())
}

pub fn list_notes(conn: &Connection, book_id: &str) -> Result<Vec<NoteRecord>, DbError> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, book_id, category, title, body, source_url, source_label,
               include_in_glossary, include_in_context, created_at, updated_at, deleted_at
        FROM notes
        WHERE book_id = ?1 AND deleted_at IS NULL
        ORDER BY updated_at DESC, created_at DESC
        "#,
    )?;
    let rows = stmt.query_map(params![book_id], |row| {
        Ok(NoteRecord {
            id: row.get(0)?,
            book_id: row.get(1)?,
            category: row.get(2)?,
            title: row.get(3)?,
            body: row.get(4)?,
            source_url: row.get(5)?,
            source_label: row.get(6)?,
            include_in_glossary: row.get::<_, i64>(7)? != 0,
            include_in_context: row.get::<_, i64>(8)? != 0,
            created_at: row.get(9)?,
            updated_at: row.get(10)?,
            deleted_at: row.get(11)?,
        })
    })?;

    let mut notes = Vec::new();
    for row in rows {
        notes.push(row?);
    }
    Ok(notes)
}

pub fn upsert_inbox_item(conn: &Connection, item: &InboxItemRecord) -> Result<(), DbError> {
    conn.execute(
        r#"
        INSERT INTO inbox_items (
            id, book_id, text, raw_transcript, via, created_at, updated_at, deleted_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            text = excluded.text,
            raw_transcript = excluded.raw_transcript,
            via = excluded.via,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at
        "#,
        params![
            item.id,
            item.book_id,
            item.text,
            item.raw_transcript,
            item.via,
            item.created_at,
            item.updated_at,
            item.deleted_at,
        ],
    )?;
    Ok(())
}

pub fn list_inbox_items(conn: &Connection, book_id: &str) -> Result<Vec<InboxItemRecord>, DbError> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, book_id, text, raw_transcript, via, created_at, updated_at, deleted_at
        FROM inbox_items
        WHERE book_id = ?1 AND deleted_at IS NULL
        ORDER BY created_at DESC
        "#,
    )?;
    let rows = stmt.query_map(params![book_id], |row| {
        Ok(InboxItemRecord {
            id: row.get(0)?,
            book_id: row.get(1)?,
            text: row.get(2)?,
            raw_transcript: row.get(3)?,
            via: row.get(4)?,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
            deleted_at: row.get(7)?,
        })
    })?;

    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn enqueue_sync_outbox(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    book_id: Option<&str>,
    operation: &str,
    payload_json: &str,
    created_at: i64,
) -> Result<i64, DbError> {
    conn.execute(
        r#"
        INSERT INTO sync_outbox (
            entity_type, entity_id, book_id, operation, payload_json, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        "#,
        params![
            entity_type,
            entity_id,
            book_id,
            operation,
            payload_json,
            created_at
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn set_kv(conn: &Connection, key: &str, value_json: &str, updated_at: i64) -> Result<(), DbError> {
    conn.execute(
        r#"
        INSERT INTO app_kv (key, value_json, updated_at) VALUES (?1, ?2, ?3)
        ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json,
            updated_at = excluded.updated_at
        "#,
        params![key, value_json, updated_at],
    )?;
    Ok(())
}

pub fn get_kv(conn: &Connection, key: &str) -> Result<Option<String>, DbError> {
    conn.query_row(
        "SELECT value_json FROM app_kv WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(DbError::from)
}

/// Returns true if `c` is a CJK ideograph, Kana, or Hangul syllable that counts as one word.
#[inline]
fn is_cjk_char(c: char) -> bool {
    let cp = c as u32;
    matches!(
        cp,
        0x3400..=0x4DBF      // CJK Unified Ideographs Extension A
        | 0x4E00..=0x9FFF    // CJK Unified Ideographs
        | 0xF900..=0xFAFF    // CJK Compatibility Ideographs
        | 0x20000..=0x2A6DF  // CJK Unified Ideographs Extension B
        | 0x2A700..=0x2B73F  // CJK Unified Ideographs Extension C
        | 0x2B740..=0x2B81F  // CJK Unified Ideographs Extension D
        | 0x2B820..=0x2CEAF  // CJK Unified Ideographs Extension E
        | 0x2CEB0..=0x2EBEF  // CJK Unified Ideographs Extension F
        | 0x30000..=0x3134F  // CJK Unified Ideographs Extension G
        | 0x3040..=0x309F    // Hiragana
        | 0x30A0..=0x30FF    // Katakana
        | 0xAC00..=0xD7AF    // Hangul Syllables
    )
}

/// Counts Chinese / CJK novel writing words accurately:
/// - Each CJK ideograph, Kana, or Hangul syllable counts as `1`.
/// - Each contiguous run of non-CJK alphanumeric characters (Latin words, numbers like `1937`)
///   counts as `1`.
/// - Whitespace, zero-width formatting chars, punctuation (`，。！？、“”《》`), and scene dividers
///   (`***`, `· · ·`) are excluded.
pub fn count_cjk_words(text: &str) -> usize {
    let mut count = 0usize;
    let mut in_latin_word = false;

    for ch in text.chars() {
        if is_cjk_char(ch) {
            if in_latin_word {
                count += 1;
                in_latin_word = false;
            }
            count += 1;
        } else if ch.is_alphanumeric() {
            in_latin_word = true;
        } else if in_latin_word {
            count += 1;
            in_latin_word = false;
        }
    }

    if in_latin_word {
        count += 1;
    }

    count
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_book() -> BookRecord {
        BookRecord {
            id: "book_1".to_string(),
            title: "静安寺雨夜".to_string(),
            subtitle: "民国悬疑长篇".to_string(),
            master_outline: "1937年秋，沈砚追查霞飞路旧案。".to_string(),
            master_beats_json: r#"["雨夜受托","旧档线索","租界围城"]"#.to_string(),
            status: "active".to_string(),
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_000_000,
            deleted_at: None,
        }
    }

    fn sample_chapter(device_id: &str, content_plain: &str, updated_at: i64) -> ChapterRecord {
        ChapterRecord {
            id: "ch_1".to_string(),
            book_id: "book_1".to_string(),
            volume_label: "第一卷".to_string(),
            title: "第一章 霞飞路雨夜".to_string(),
            short_title: "第一章".to_string(),
            sort_order: 1,
            outline_items_json: r#"["沈砚收到匿名来信","雨中踏入巡捕房"]"#.to_string(),
            outline_text: "沈砚收到匿名来信".to_string(),
            content_json: format!(
                r#"{{"type":"doc","content":[{{"type":"paragraph","content":[{{"type":"text","text":"{content_plain}"}}]}}]}}"#
            ),
            content_plain: content_plain.to_string(),
            summary_text: "沈砚夜访法租界巡捕房。".to_string(),
            word_count: count_cjk_words(content_plain) as i64,
            device_id: device_id.to_string(),
            version_seq: 1,
            created_at: 1_700_000_001_000,
            updated_at,
            deleted_at: None,
        }
    }

    #[test]
    fn migrations_are_idempotent_and_create_all_ten_tables() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

        let first_run = run_migrations(&conn).expect("first migration run should succeed");
        assert_eq!(first_run, 1);
        assert_eq!(current_schema_version(&conn).unwrap(), 1);

        // Running migrations again must be a no-op.
        let second_run = run_migrations(&conn).expect("second migration run should succeed");
        assert_eq!(second_run, 0);

        for table in CORE_TABLES {
            let exists: Option<String> = conn
                .query_row(
                    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    params![table],
                    |row| row.get(0),
                )
                .optional()
                .unwrap();
            assert_eq!(
                exists.as_deref(),
                Some(table),
                "expected table `{table}` to exist after migration"
            );
        }
    }

    #[test]
    fn book_chapter_note_inbox_kv_outbox_crud_works() {
        let conn = open_memory().unwrap();

        let book = sample_book();
        upsert_book(&conn, &book).unwrap();
        assert_eq!(get_book(&conn, "book_1").unwrap(), Some(book));

        let ch = sample_chapter("mac_mini", "沈砚推开法租界巡捕房的木门。", 1_700_000_002_000);
        upsert_chapter(&conn, &ch).unwrap();
        let chapters = list_chapters(&conn, "book_1").unwrap();
        assert_eq!(chapters.len(), 1);
        assert_eq!(chapters[0].word_count, 13);

        let note = NoteRecord {
            id: "note_1".to_string(),
            book_id: "book_1".to_string(),
            category: "character".to_string(),
            title: "沈砚".to_string(),
            body: "前法租界巡捕房档案员".to_string(),
            source_url: None,
            source_label: None,
            include_in_glossary: true,
            include_in_context: true,
            created_at: 1_700_000_003_000,
            updated_at: 1_700_000_003_000,
            deleted_at: None,
        };
        upsert_note(&conn, &note).unwrap();
        assert_eq!(list_notes(&conn, "book_1").unwrap().len(), 1);

        let inbox = InboxItemRecord {
            id: "inbox_1".to_string(),
            book_id: "book_1".to_string(),
            text: "雨声敲在铜门环上，像催命的更鼓。".to_string(),
            raw_transcript: Some("嗯那个雨声敲在铜门环上像催命的更鼓".to_string()),
            via: "android".to_string(),
            created_at: 1_700_000_004_000,
            updated_at: 1_700_000_004_000,
            deleted_at: None,
        };
        upsert_inbox_item(&conn, &inbox).unwrap();
        assert_eq!(list_inbox_items(&conn, "book_1").unwrap().len(), 1);

        let outbox_id = enqueue_sync_outbox(
            &conn,
            "chapter",
            "ch_1",
            Some("book_1"),
            "upsert",
            "{}",
            1_700_000_005_000,
        )
        .unwrap();
        assert!(outbox_id > 0);

        set_kv(&conn, "theme", r#""paper""#, 1_700_000_006_000).unwrap();
        assert_eq!(get_kv(&conn, "theme").unwrap().as_deref(), Some(r#""paper""#));
    }

    #[test]
    fn non_destructive_conflict_snapshot_preserves_overwritten_draft() {
        let conn = open_memory().unwrap();
        upsert_book(&conn, &sample_book()).unwrap();

        let local_draft = sample_chapter(
            "macos_desktop",
            "沈砚站在雨幕下，听见霞飞路尽头传来电车铃声。",
            1_700_000_010_000,
        );
        upsert_chapter(&conn, &local_draft).unwrap();

        // Direct helper check
        let direct_snap = save_conflict_snapshot(
            &conn,
            "book_1",
            "ch_1",
            &local_draft.content_json,
            &local_draft.content_plain,
            "MacBook Pro",
            1_700_000_015_000,
        )
        .unwrap();
        assert_eq!(direct_snap.reason, "conflict");
        assert_eq!(direct_snap.word_count, 20);
        assert!(direct_snap.id.starts_with("snap_conflict_"));

        // Full LWW merge from Android with newer timestamp must preserve Mac draft in conflict snapshot
        let remote_draft = sample_chapter(
            "android_pixel",
            "沈砚推门而入，屋里只剩一盏昏黄煤油灯。",
            1_700_000_020_000,
        );
        let outcome = apply_remote_chapter_lww(
            &conn,
            &remote_draft,
            "MacBook Pro",
            "Pixel Android",
            1_700_000_025_000,
        )
        .unwrap();

        match outcome {
            ChapterSyncOutcome::UpdatedWithConflictSnapshot(snap) => {
                assert_eq!(snap.reason, "conflict");
                assert_eq!(snap.content_plain, local_draft.content_plain);
                assert_eq!(snap.device_label, "MacBook Pro");
            }
            other => panic!("expected UpdatedWithConflictSnapshot, got {other:?}"),
        }

        // Active chapter is now remote_draft, while conflict snapshots hold the overwritten drafts.
        let active = get_chapter(&conn, "ch_1").unwrap().unwrap();
        assert_eq!(active.content_plain, remote_draft.content_plain);

        let snapshots = list_snapshots(&conn, "ch_1").unwrap();
        assert_eq!(snapshots.len(), 2);
        assert!(snapshots.iter().all(|s| s.reason == "conflict"));
    }

    #[test]
    fn cjk_word_counter_handles_chinese_latin_numbers_and_dividers() {
        assert_eq!(count_cjk_words(""), 0);
        assert_eq!(count_cjk_words("   \n\t · · · *** ，。！？ "), 0);
        assert_eq!(count_cjk_words("沈砚推开巡捕房的木门。"), 10);
        assert_eq!(
            count_cjk_words("1937年秋，沈砚回到 Shanghai。\n· · ·\n"),
            8 // "1937" + 年 + 秋 + 沈 + 砚 + 回 + 到 + "Shanghai"
        );
        assert_eq!(count_cjk_words("Hello, world!"), 2);
    }
}
