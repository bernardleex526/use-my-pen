/**
 * Local-first workspace persistence for `use-my-pen`.
 *
 * - Inside Tauri 2 (`window.__TAURI_INTERNALS__`), lazily loads `@tauri-apps/plugin-sql`
 *   and reads/writes directly against the `sqlite:use_my_pen.db` schema defined in
 *   `src-tauri/crates/pen_core/src/db.rs`.
 * - In plain Vite dev / browser preview / Vitest jsdom, persists cleanly via
 *   IndexedDB (when available) + `localStorage` fallback (and in-memory fallback if both
 *   are unavailable).
 */

import {
  DEFAULT_PROVIDER_CREDENTIALS,
  DEFAULT_TASK_ROUTING,
  type Annotation,
  type AppSettings,
  type Book,
  type Chapter,
  type CritiqueSummary,
  type InboxItem,
  type OutlineQuestion,
  type Persona,
  type ProviderCredentials,
  type ReferenceNote,
  type RevisionSnapshot,
  type RoundtableDebateEntry,
} from '@/types/domain';
import {
  createDefaultPersonas,
  createSeedWorkspace,
  type WorkspaceSnapshot,
} from './seedData';
import {
  countChineseWords,
  plainTextToTiptapJson,
  tiptapJsonToPlainText,
} from './wordCount';

const DB_URL = 'sqlite:use_my_pen.db';
const WORKSPACE_STORAGE_KEY = 'use_my_pen.workspace.v1';
const CREDENTIALS_STORAGE_KEY = 'use_my_pen.credentials.v1';
const IDB_NAME = 'use_my_pen_local';
const IDB_STORE = 'kv';
const MAX_AUTO_SNAPSHOTS_PER_CHAPTER = 40;

interface SqlDatabaseLike {
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
}

interface SqlBookRow {
  id: string;
  title: string;
  subtitle: string;
  master_outline: string;
  master_beats_json: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface SqlChapterRow {
  id: string;
  book_id: string;
  volume_label: string;
  title: string;
  short_title: string;
  sort_order: number;
  outline_items_json: string;
  content_json: string;
  content_plain: string;
  summary_text: string;
  word_count: number;
  device_id: string;
  version_seq: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface SqlSnapshotRow {
  id: string;
  book_id: string;
  chapter_id: string;
  reason: RevisionSnapshot['reason'];
  content_json: string;
  content_plain: string;
  word_count: number;
  device_label: string;
  created_at: number;
}

interface SqlNoteRow {
  id: string;
  book_id: string;
  category: ReferenceNote['category'];
  title: string;
  body: string;
  source_url: string | null;
  source_label: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface SqlInboxRow {
  id: string;
  book_id: string;
  text: string;
  raw_transcript: string | null;
  via: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface SqlPersonaRow {
  id: string;
  name: string;
  short_name: string;
  role_focus: string;
  system_prompt: string;
  provider: Persona['provider'];
  model: string;
  strictness: Persona['strictness'];
  is_builtin: number;
  updated_at: number;
}

interface SqlAnnotationRow {
  id: string;
  book_id: string;
  chapter_id: string;
  persona_id: string;
  quote: string;
  paragraph_index: number | null;
  issue_type: string;
  critique: string;
  question: string;
  status: Annotation['status'];
  created_at: number;
  updated_at: number;
}

interface SqlCritiqueRow {
  id: string;
  chapter_id: string;
  persona_id: string;
  model_label: string;
  thesis: string;
  roundtable_debate_json: string | null;
  created_at: number;
}

interface SqlKvRow {
  key: string;
  value_json: string;
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function generateId(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

function normalizeSettings(raw?: Partial<AppSettings>): AppSettings {
  const seed = createSeedWorkspace().settings;
  if (!raw || typeof raw !== 'object') {
    return seed;
  }
  return {
    theme: raw.theme === 'charcoal' ? 'charcoal' : 'paper',
    font: raw.font === 'sans' ? 'sans' : 'serif',
    cleanPaper: Boolean(raw.cleanPaper),
    e2eeSyncEnabled: Boolean(raw.e2eeSyncEnabled),
    deviceId: typeof raw.deviceId === 'string' && raw.deviceId.trim() ? raw.deviceId : seed.deviceId,
    deviceLabel:
      typeof raw.deviceLabel === 'string' && raw.deviceLabel.trim()
        ? raw.deviceLabel
        : seed.deviceLabel,
    routing: {
      ...DEFAULT_TASK_ROUTING,
      ...(raw.routing ?? {}),
    },
    firebaseConfig: raw.firebaseConfig ?? seed.firebaseConfig,
  };
}

function normalizeWorkspace(raw: Partial<WorkspaceSnapshot>): WorkspaceSnapshot {
  const books = Array.isArray(raw.books) ? raw.books : [];
  const chapters = Array.isArray(raw.chapters) ? raw.chapters : [];
  const snapshots = Array.isArray(raw.snapshots) ? raw.snapshots : [];
  const notes = Array.isArray(raw.notes) ? raw.notes : [];
  const inbox = Array.isArray(raw.inbox) ? raw.inbox : [];
  const personas =
    Array.isArray(raw.personas) && raw.personas.length > 0
      ? raw.personas
      : createDefaultPersonas();
  const annotations = Array.isArray(raw.annotations) ? raw.annotations : [];
  const critiques = Array.isArray(raw.critiques) ? raw.critiques : [];
  const outlineQuestions = Array.isArray(raw.outlineQuestions) ? raw.outlineQuestions : [];
  const settings = normalizeSettings(raw.settings);

  return {
    books,
    chapters,
    snapshots,
    notes,
    inbox,
    personas,
    annotations,
    critiques,
    outlineQuestions,
    settings,
  };
}

function normalizeCredentials(raw?: Partial<ProviderCredentials> | null): ProviderCredentials {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PROVIDER_CREDENTIALS };
  }
  return {
    deepseekApiKey: typeof raw.deepseekApiKey === 'string' ? raw.deepseekApiKey : '',
    deepseekBaseUrl:
      typeof raw.deepseekBaseUrl === 'string' && raw.deepseekBaseUrl.trim()
        ? raw.deepseekBaseUrl
        : DEFAULT_PROVIDER_CREDENTIALS.deepseekBaseUrl,
    geminiApiKey: typeof raw.geminiApiKey === 'string' ? raw.geminiApiKey : '',
    openaiApiKey: typeof raw.openaiApiKey === 'string' ? raw.openaiApiKey : '',
    openaiBaseUrl:
      typeof raw.openaiBaseUrl === 'string' && raw.openaiBaseUrl.trim()
        ? raw.openaiBaseUrl
        : DEFAULT_PROVIDER_CREDENTIALS.openaiBaseUrl,
  };
}

function openIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openIndexedDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const value = req.result;
        resolve(typeof value === 'string' ? value : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbSet(key: string, value: string): Promise<boolean> {
  const db = await openIndexedDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

function getLocalStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export class LocalStore {
  private sqlitePromise: Promise<SqlDatabaseLike | null> | null = null;
  private memoryFallback = new Map<string, string>();

  private async getSqlite(): Promise<SqlDatabaseLike | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    if (!this.sqlitePromise) {
      this.sqlitePromise = (async () => {
        try {
          const { default: Database } = await import('@tauri-apps/plugin-sql');
          const db = await Database.load(DB_URL);
          await db.execute('PRAGMA foreign_keys = ON');
          return db;
        } catch {
          return null;
        }
      })();
    }
    return this.sqlitePromise;
  }

  private async readBrowserValue(key: string): Promise<string | null> {
    const idbValue = await idbGet(key);
    if (idbValue !== null) {
      return idbValue;
    }

    const storage = getLocalStorageSafe();
    if (storage) {
      try {
        const val = storage.getItem(key);
        if (val !== null) return val;
      } catch {
        // Fall through to memory map.
      }
      // When localStorage is available and empty, do NOT return stale memory values
      // so clearing storage in dev/tests resets cleanly.
      return null;
    }

    return this.memoryFallback.get(key) ?? null;
  }

  private async writeBrowserValue(key: string, value: string): Promise<void> {
    const wroteIdb = await idbSet(key, value);
    const storage = getLocalStorageSafe();
    if (storage) {
      try {
        storage.setItem(key, value);
        return;
      } catch {
        if (wroteIdb) return;
      }
    }
    if (!wroteIdb) {
      this.memoryFallback.set(key, value);
    }
  }

  private async loadWorkspaceFromSqlite(db: SqlDatabaseLike): Promise<WorkspaceSnapshot | null> {
    const kvRows = await db.select<SqlKvRow[]>(
      'SELECT key, value_json FROM app_kv WHERE key IN ($1, $2, $3)',
      ['workspace_initialized', 'app_settings', 'outline_questions'],
    );
    const kvMap = new Map(kvRows.map((row) => [row.key, row.value_json]));

    const bookRows = await db.select<SqlBookRow[]>(
      'SELECT id, title, subtitle, master_outline, master_beats_json, created_at, updated_at, deleted_at FROM books ORDER BY created_at ASC',
    );
    if (bookRows.length === 0 && !kvMap.has('workspace_initialized')) {
      return null;
    }

    const [
      chapterRows,
      snapshotRows,
      noteRows,
      inboxRows,
      personaRows,
      annotationRows,
      critiqueRows,
    ] = await Promise.all([
      db.select<SqlChapterRow[]>(
        `SELECT id, book_id, volume_label, title, short_title, sort_order,
                outline_items_json, content_json, content_plain, summary_text,
                word_count, device_id, version_seq, created_at, updated_at, deleted_at
         FROM chapters ORDER BY sort_order ASC, created_at ASC`,
      ),
      db.select<SqlSnapshotRow[]>(
        `SELECT id, book_id, chapter_id, reason, content_json, content_plain,
                word_count, device_label, created_at
         FROM revision_snapshots ORDER BY created_at DESC`,
      ),
      db.select<SqlNoteRow[]>(
        `SELECT id, book_id, category, title, body, source_url, source_label,
                created_at, updated_at, deleted_at
         FROM notes ORDER BY updated_at DESC`,
      ),
      db.select<SqlInboxRow[]>(
        `SELECT id, book_id, text, raw_transcript, via, created_at, updated_at, deleted_at
         FROM inbox_items ORDER BY created_at DESC`,
      ),
      db.select<SqlPersonaRow[]>(
        `SELECT id, name, short_name, role_focus, system_prompt, provider,
                model, strictness, is_builtin, updated_at
         FROM ai_personas ORDER BY is_builtin DESC, updated_at ASC`,
      ),
      db.select<SqlAnnotationRow[]>(
        `SELECT id, book_id, chapter_id, persona_id, quote, paragraph_index,
                issue_type, critique, question, status, created_at, updated_at
         FROM annotations ORDER BY created_at ASC`,
      ),
      db.select<SqlCritiqueRow[]>(
        `SELECT id, chapter_id, persona_id, model_label, thesis,
                roundtable_debate_json, created_at
         FROM critique_summaries ORDER BY created_at DESC`,
      ),
    ]);

    const books: Book[] = bookRows.map((row) => ({
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      masterOutline: row.master_outline,
      masterBeats: safeJsonParse<string[]>(row.master_beats_json, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.deleted_at != null ? { deletedAt: row.deleted_at } : {}),
    }));

    const chapters: Chapter[] = chapterRows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      volumeLabel: row.volume_label,
      title: row.title,
      shortTitle: row.short_title,
      sortOrder: row.sort_order,
      outlineItems: safeJsonParse<string[]>(row.outline_items_json, []),
      contentJson: row.content_json,
      contentPlain: row.content_plain,
      summaryText: row.summary_text,
      wordCount: row.word_count,
      deviceId: row.device_id,
      versionSeq: row.version_seq,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.deleted_at != null ? { deletedAt: row.deleted_at } : {}),
    }));

    const snapshots: RevisionSnapshot[] = snapshotRows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      chapterId: row.chapter_id,
      reason: row.reason,
      contentJson: row.content_json,
      contentPlain: row.content_plain,
      wordCount: row.word_count,
      deviceLabel: row.device_label,
      createdAt: row.created_at,
    }));

    const notes: ReferenceNote[] = noteRows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      category: row.category,
      title: row.title,
      body: row.body,
      ...(row.source_url ? { sourceUrl: row.source_url } : {}),
      ...(row.source_label ? { sourceLabel: row.source_label } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.deleted_at != null ? { deletedAt: row.deleted_at } : {}),
    }));

    const inbox: InboxItem[] = inboxRows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      text: row.text,
      ...(row.raw_transcript ? { rawTranscript: row.raw_transcript } : {}),
      via: row.via,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.deleted_at != null ? { deletedAt: row.deleted_at } : {}),
    }));

    const personas: Persona[] = personaRows.map((row) => ({
      id: row.id,
      name: row.name,
      shortName: row.short_name,
      roleFocus: row.role_focus,
      systemPrompt: row.system_prompt,
      provider: row.provider,
      model: row.model,
      strictness: row.strictness,
      isBuiltin: row.is_builtin !== 0,
      updatedAt: row.updated_at,
    }));

    const annotations: Annotation[] = annotationRows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      chapterId: row.chapter_id,
      personaId: row.persona_id,
      quote: row.quote,
      ...(row.paragraph_index != null ? { paragraphIndex: row.paragraph_index } : {}),
      issueType: row.issue_type,
      critique: row.critique,
      question: row.question,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    const critiques: CritiqueSummary[] = critiqueRows.map((row) => ({
      id: row.id,
      chapterId: row.chapter_id,
      personaId: row.persona_id,
      modelLabel: row.model_label,
      thesis: row.thesis,
      ...(row.roundtable_debate_json
        ? {
            roundtableDebate: safeJsonParse<RoundtableDebateEntry[]>(
              row.roundtable_debate_json,
              [],
            ),
          }
        : {}),
      createdAt: row.created_at,
    }));

    const outlineQuestions = safeJsonParse<OutlineQuestion[]>(
      kvMap.get('outline_questions'),
      [],
    );
    const settings = normalizeSettings(
      safeJsonParse<Partial<AppSettings>>(kvMap.get('app_settings'), {}),
    );

    return normalizeWorkspace({
      books,
      chapters,
      snapshots,
      notes,
      inbox,
      personas,
      annotations,
      critiques,
      outlineQuestions,
      settings,
    });
  }

  private async deleteMissingRows(
    db: SqlDatabaseLike,
    table: string,
    keepIds: string[],
  ): Promise<void> {
    if (keepIds.length === 0) {
      await db.execute(`DELETE FROM ${table}`);
      return;
    }
    const placeholders = keepIds.map((_, index) => `$${index + 1}`).join(', ');
    await db.execute(`DELETE FROM ${table} WHERE id NOT IN (${placeholders})`, keepIds);
  }

  private async saveWorkspaceToSqlite(db: SqlDatabaseLike, ws: WorkspaceSnapshot): Promise<void> {
    const now = Date.now();

    // 1. Upsert parent entities first to satisfy foreign keys
    for (const book of ws.books) {
      await db.execute(
        `INSERT INTO books (
           id, title, subtitle, master_outline, master_beats_json, status,
           created_at, updated_at, deleted_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           subtitle = excluded.subtitle,
           master_outline = excluded.master_outline,
           master_beats_json = excluded.master_beats_json,
           status = excluded.status,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`,
        [
          book.id,
          book.title,
          book.subtitle,
          book.masterOutline,
          JSON.stringify(book.masterBeats),
          book.deletedAt ? 'deleted' : 'active',
          book.createdAt,
          book.updatedAt,
          book.deletedAt ?? null,
        ],
      );
    }

    for (const ch of ws.chapters) {
      await db.execute(
        `INSERT INTO chapters (
           id, book_id, volume_label, title, short_title, sort_order,
           outline_items_json, outline_text, content_json, content_plain,
           summary_text, word_count, device_id, version_seq,
           created_at, updated_at, deleted_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10,
           $11, $12, $13, $14,
           $15, $16, $17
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
           deleted_at = excluded.deleted_at`,
        [
          ch.id,
          ch.bookId,
          ch.volumeLabel,
          ch.title,
          ch.shortTitle,
          ch.sortOrder,
          JSON.stringify(ch.outlineItems),
          ch.outlineItems.join('\n'),
          ch.contentJson,
          ch.contentPlain,
          ch.summaryText,
          ch.wordCount,
          ch.deviceId,
          ch.versionSeq,
          ch.createdAt,
          ch.updatedAt,
          ch.deletedAt ?? null,
        ],
      );
    }

    // 2. Upsert child tables
    for (const snap of ws.snapshots) {
      await db.execute(
        `INSERT INTO revision_snapshots (
           id, book_id, chapter_id, reason, content_json, content_plain,
           word_count, device_label, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT(id) DO UPDATE SET
           reason = excluded.reason,
           content_json = excluded.content_json,
           content_plain = excluded.content_plain,
           word_count = excluded.word_count,
           device_label = excluded.device_label`,
        [
          snap.id,
          snap.bookId,
          snap.chapterId,
          snap.reason,
          snap.contentJson,
          snap.contentPlain,
          snap.wordCount,
          snap.deviceLabel,
          snap.createdAt,
        ],
      );
    }

    for (const note of ws.notes) {
      await db.execute(
        `INSERT INTO notes (
           id, book_id, category, title, body, source_url, source_label,
           include_in_glossary, include_in_context, created_at, updated_at, deleted_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, 1, $8, $9, $10)
         ON CONFLICT(id) DO UPDATE SET
           book_id = excluded.book_id,
           category = excluded.category,
           title = excluded.title,
           body = excluded.body,
           source_url = excluded.source_url,
           source_label = excluded.source_label,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`,
        [
          note.id,
          note.bookId,
          note.category,
          note.title,
          note.body,
          note.sourceUrl ?? null,
          note.sourceLabel ?? null,
          note.createdAt,
          note.updatedAt,
          note.deletedAt ?? null,
        ],
      );
    }

    for (const item of ws.inbox) {
      await db.execute(
        `INSERT INTO inbox_items (
           id, book_id, text, raw_transcript, via, created_at, updated_at, deleted_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT(id) DO UPDATE SET
           book_id = excluded.book_id,
           text = excluded.text,
           raw_transcript = excluded.raw_transcript,
           via = excluded.via,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`,
        [
          item.id,
          item.bookId,
          item.text,
          item.rawTranscript ?? null,
          item.via,
          item.createdAt,
          item.updatedAt,
          item.deletedAt ?? null,
        ],
      );
    }

    for (const persona of ws.personas) {
      await db.execute(
        `INSERT INTO ai_personas (
           id, name, short_name, role_focus, system_prompt, provider,
           model, strictness, is_builtin, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           short_name = excluded.short_name,
           role_focus = excluded.role_focus,
           system_prompt = excluded.system_prompt,
           provider = excluded.provider,
           model = excluded.model,
           strictness = excluded.strictness,
           is_builtin = excluded.is_builtin,
           updated_at = excluded.updated_at`,
        [
          persona.id,
          persona.name,
          persona.shortName,
          persona.roleFocus,
          persona.systemPrompt,
          persona.provider,
          persona.model,
          persona.strictness,
          persona.isBuiltin ? 1 : 0,
          persona.updatedAt,
        ],
      );
    }

    for (const ann of ws.annotations) {
      await db.execute(
        `INSERT INTO annotations (
           id, book_id, chapter_id, persona_id, quote, paragraph_index,
           issue_type, critique, question, status, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT(id) DO UPDATE SET
           book_id = excluded.book_id,
           chapter_id = excluded.chapter_id,
           persona_id = excluded.persona_id,
           quote = excluded.quote,
           paragraph_index = excluded.paragraph_index,
           issue_type = excluded.issue_type,
           critique = excluded.critique,
           question = excluded.question,
           status = excluded.status,
           updated_at = excluded.updated_at`,
        [
          ann.id,
          ann.bookId,
          ann.chapterId,
          ann.personaId,
          ann.quote,
          ann.paragraphIndex ?? null,
          ann.issueType,
          ann.critique,
          ann.question,
          ann.status,
          ann.createdAt,
          ann.updatedAt,
        ],
      );
    }

    for (const crit of ws.critiques) {
      await db.execute(
        `INSERT INTO critique_summaries (
           id, chapter_id, persona_id, model_label, thesis, roundtable_debate_json, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT(id) DO UPDATE SET
           chapter_id = excluded.chapter_id,
           persona_id = excluded.persona_id,
           model_label = excluded.model_label,
           thesis = excluded.thesis,
           roundtable_debate_json = excluded.roundtable_debate_json`,
        [
          crit.id,
          crit.chapterId,
          crit.personaId,
          crit.modelLabel,
          crit.thesis,
          crit.roundtableDebate ? JSON.stringify(crit.roundtableDebate) : null,
          crit.createdAt,
        ],
      );
    }

    // 3. Prune rows removed from the workspace snapshot (children first, parents last)
    await this.deleteMissingRows(db, 'critique_summaries', ws.critiques.map((c) => c.id));
    await this.deleteMissingRows(db, 'annotations', ws.annotations.map((a) => a.id));
    await this.deleteMissingRows(db, 'revision_snapshots', ws.snapshots.map((s) => s.id));
    await this.deleteMissingRows(db, 'inbox_items', ws.inbox.map((i) => i.id));
    await this.deleteMissingRows(db, 'notes', ws.notes.map((n) => n.id));
    await this.deleteMissingRows(db, 'ai_personas', ws.personas.map((p) => p.id));
    await this.deleteMissingRows(db, 'chapters', ws.chapters.map((c) => c.id));
    await this.deleteMissingRows(db, 'books', ws.books.map((b) => b.id));

    // 4. Persist app settings & outline questions in app_kv
    const kvEntries: Array<[string, string]> = [
      ['workspace_initialized', 'true'],
      ['app_settings', JSON.stringify(ws.settings)],
      ['outline_questions', JSON.stringify(ws.outlineQuestions)],
    ];
    for (const [key, valueJson] of kvEntries) {
      await db.execute(
        `INSERT INTO app_kv (key, value_json, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
        [key, valueJson, now],
      );
    }
  }

  /**
   * Loads the full workspace from Tauri SQLite (native) or browser IndexedDB / localStorage.
   * Seeds and persists the initial `《白露未晞》` workspace on first launch.
   */
  async loadWorkspace(): Promise<WorkspaceSnapshot> {
    const db = await this.getSqlite();
    if (db) {
      try {
        const loaded = await this.loadWorkspaceFromSqlite(db);
        if (loaded) {
          return loaded;
        }
        const seeded = createSeedWorkspace();
        await this.saveWorkspaceToSqlite(db, seeded);
        return seeded;
      } catch {
        // Gracefully fall back to browser storage if SQLite fails.
      }
    }

    const raw = await this.readBrowserValue(WORKSPACE_STORAGE_KEY);
    if (raw) {
      const parsed = safeJsonParse<Partial<WorkspaceSnapshot> | null>(raw, null);
      if (parsed && typeof parsed === 'object') {
        return normalizeWorkspace(parsed);
      }
    }

    const seeded = createSeedWorkspace();
    await this.saveWorkspace(seeded);
    return seeded;
  }

  /**
   * Persists the full workspace snapshot atomically to local storage.
   */
  async saveWorkspace(ws: WorkspaceSnapshot): Promise<void> {
    const normalized = normalizeWorkspace(ws);
    const db = await this.getSqlite();
    if (db) {
      try {
        await this.saveWorkspaceToSqlite(db, normalized);
        return;
      } catch {
        // Fall through to browser persistence fallback.
      }
    }

    await this.writeBrowserValue(WORKSPACE_STORAGE_KEY, JSON.stringify(normalized));
  }

  /**
   * Updates a chapter in the workspace, keeps TipTap JSON / plain-text mirror / CJK word count
   * synchronized, records a revision snapshot (`auto`, `pre_sync`, `conflict`, or `manual`),
   * persists locally, and returns the updated `WorkspaceSnapshot`.
   */
  async saveChapterWithAutoSnapshot(
    ws: WorkspaceSnapshot,
    chapter: Chapter,
    reason: RevisionSnapshot['reason'] = 'auto',
  ): Promise<WorkspaceSnapshot> {
    const now = Date.now();
    const existing = ws.chapters.find((c) => c.id === chapter.id);

    let contentJson = chapter.contentJson;
    let contentPlain = chapter.contentPlain;

    const jsonChanged = existing ? contentJson !== existing.contentJson : Boolean(contentJson);
    const plainChanged = existing ? contentPlain !== existing.contentPlain : Boolean(contentPlain);

    if (jsonChanged && !plainChanged && contentJson) {
      contentPlain = tiptapJsonToPlainText(contentJson);
    } else if (plainChanged && !jsonChanged && contentPlain) {
      contentJson = plainTextToTiptapJson(contentPlain);
    } else if (!contentJson && contentPlain) {
      contentJson = plainTextToTiptapJson(contentPlain);
    } else if (contentJson && !contentPlain) {
      contentPlain = tiptapJsonToPlainText(contentJson);
    }

    const wordCount = countChineseWords(contentPlain);
    const updatedAt =
      chapter.updatedAt && chapter.updatedAt !== existing?.updatedAt ? chapter.updatedAt : now;
    const versionSeq = existing
      ? Math.max(chapter.versionSeq, existing.versionSeq + 1)
      : Math.max(chapter.versionSeq || 1, 1);

    const normalizedChapter: Chapter = {
      ...chapter,
      contentJson,
      contentPlain,
      wordCount,
      deviceId: chapter.deviceId || ws.settings.deviceId,
      versionSeq,
      updatedAt,
    };

    const nextChapters = existing
      ? ws.chapters.map((c) => (c.id === normalizedChapter.id ? normalizedChapter : c))
      : [...ws.chapters, normalizedChapter];

    const latestSameReason = ws.snapshots.find(
      (s) => s.chapterId === normalizedChapter.id && s.reason === reason,
    );

    const shouldCreateSnapshot =
      reason !== 'auto' ||
      !latestSameReason ||
      latestSameReason.contentPlain !== normalizedChapter.contentPlain;

    let nextSnapshots = ws.snapshots;
    if (shouldCreateSnapshot) {
      const snapshot: RevisionSnapshot = {
        id: generateId(`snap_${reason}`),
        bookId: normalizedChapter.bookId,
        chapterId: normalizedChapter.id,
        reason,
        contentJson: normalizedChapter.contentJson,
        contentPlain: normalizedChapter.contentPlain,
        wordCount: normalizedChapter.wordCount,
        deviceLabel: ws.settings.deviceLabel || '本机草稿',
        createdAt: now,
      };

      const combined = [snapshot, ...ws.snapshots];

      // Cap only automatic snapshots per chapter; never prune conflict/manual/pre_sync snapshots.
      let autoCountForChapter = 0;
      nextSnapshots = combined.filter((s) => {
        if (s.chapterId === normalizedChapter.id && s.reason === 'auto') {
          autoCountForChapter += 1;
          return autoCountForChapter <= MAX_AUTO_SNAPSHOTS_PER_CHAPTER;
        }
        return true;
      });
    }

    const nextWs: WorkspaceSnapshot = {
      ...ws,
      chapters: nextChapters,
      snapshots: nextSnapshots,
    };

    await this.saveWorkspace(nextWs);
    return nextWs;
  }

  /**
   * Loads locally stored BYOK API credentials (never synced in plaintext).
   */
  async loadLocalCredentials(): Promise<ProviderCredentials> {
    const db = await this.getSqlite();
    if (db) {
      try {
        const rows = await db.select<SqlKvRow[]>(
          'SELECT key, value_json FROM app_kv WHERE key = $1',
          ['local_credentials'],
        );
        if (rows[0]?.value_json) {
          return normalizeCredentials(
            safeJsonParse<Partial<ProviderCredentials>>(rows[0].value_json, {}),
          );
        }
        return { ...DEFAULT_PROVIDER_CREDENTIALS };
      } catch {
        // Fall through to browser storage.
      }
    }

    const raw = await this.readBrowserValue(CREDENTIALS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PROVIDER_CREDENTIALS };
    }
    return normalizeCredentials(safeJsonParse<Partial<ProviderCredentials>>(raw, {}));
  }

  /**
   * Saves BYOK API credentials strictly to local storage on this device.
   */
  async saveLocalCredentials(creds: ProviderCredentials): Promise<void> {
    const normalized = normalizeCredentials(creds);
    const serialized = JSON.stringify(normalized);

    const db = await this.getSqlite();
    if (db) {
      try {
        await db.execute(
          `INSERT INTO app_kv (key, value_json, updated_at) VALUES ($1, $2, $3)
           ON CONFLICT(key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at = excluded.updated_at`,
          ['local_credentials', serialized, Date.now()],
        );
        return;
      } catch {
        // Fall through to browser storage.
      }
    }

    await this.writeBrowserValue(CREDENTIALS_STORAGE_KEY, serialized);
  }
}

export const localStore = new LocalStore();
