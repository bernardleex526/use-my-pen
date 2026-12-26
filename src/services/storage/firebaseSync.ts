/**
 * Modular Firebase v11 Auth & Cloud Firestore Sync Engine for `use-my-pen`.
 *
 * Security & data integrity guarantees:
 * 1. Every Firestore read/write lives strictly under `/users/{uid}/...` matching `firestore.rules`.
 * 2. Plaintext API key fields are never written to Firestore; credentials sync exclusively as
 *    client-side AES-256-GCM ciphertext at `/users/{uid}/vault/api_keys`.
 * 3. Non-destructive LWW merge: when two different devices edit the same chapter offline and
 *    their text diverges, the newer version becomes the active draft while the overwritten version
 *    is automatically preserved as a `RevisionSnapshot` with `reason: 'conflict'`.
 */

import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type Auth,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  Annotation,
  Book,
  Chapter,
  CritiqueSummary,
  EncryptedVaultPayload,
  FirebaseConfig,
  InboxItem,
  OutlineQuestion,
  Persona,
  ReferenceNote,
  RevisionSnapshot,
} from '@/types/domain';
import type { WorkspaceSnapshot } from './seedData';
import { countChineseWords } from './wordCount';

const FORBIDDEN_PLAINTEXT_KEYS = new Set([
  'deepseekApiKey',
  'geminiApiKey',
  'openaiApiKey',
]);

const LAST_SYNC_KEY_PREFIX = 'use_my_pen.last_synced_at.';
const MAX_BATCH_OPS = 400;

export interface MergeWorkspacesOptions {
  /** Timestamp of the previous completed sync for this device, if any. */
  lastSyncedAt?: number;
  /** Current timestamp used for newly created conflict snapshots. */
  now?: number;
  /** Optional friendly label for the remote device if not present on remote settings. */
  remoteDeviceLabel?: string;
}

export interface MergeWorkspacesResult {
  merged: WorkspaceSnapshot;
  conflictsCreated: number;
}

function generateConflictSnapshotId(chapterId: string, now: number): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `snap_conflict_${chapterId}_${now}_${rand}`;
}

function stripUndefinedAndSecrets<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedAndSecrets(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val === undefined || FORBIDDEN_PLAINTEXT_KEYS.has(key)) {
        continue;
      }
      out[key] = stripUndefinedAndSecrets(val);
    }
    return out as T;
  }
  return value;
}

function mergeByUpdatedAt<T extends { id: string; updatedAt: number }>(
  localItems: T[],
  remoteItems: T[],
): T[] {
  const map = new Map<string, T>();
  for (const item of localItems) {
    map.set(item.id, item);
  }
  for (const remote of remoteItems) {
    const existing = map.get(remote.id);
    if (!existing || remote.updatedAt > existing.updatedAt) {
      map.set(remote.id, remote);
    }
  }
  return Array.from(map.values());
}

function mergeUniqueById<T extends { id: string }>(
  localItems: T[],
  remoteItems: T[],
  resolveTie?: (local: T, remote: T) => T,
): T[] {
  const map = new Map<string, T>();
  for (const item of localItems) {
    map.set(item.id, item);
  }
  for (const remote of remoteItems) {
    const existing = map.get(remote.id);
    if (!existing) {
      map.set(remote.id, remote);
    } else if (resolveTie) {
      map.set(remote.id, resolveTie(existing, remote));
    }
  }
  return Array.from(map.values());
}

/**
 * Pure deterministic non-destructive LWW workspace merge.
 *
 * Whenever both `local` and `remote` contain a chapter with diverged text
 * (`contentPlain` or `contentJson` differs) authored on different devices (`deviceId` differs),
 * and both sides changed since `lastSyncedAt` (or `lastSyncedAt` is omitted):
 * - The newer `updatedAt` wins as the active chapter draft.
 * - The overwritten draft is automatically preserved as a `RevisionSnapshot` with
 *   `reason: 'conflict'` so zero prose is ever lost.
 */
export function mergeWorkspaces(
  local: WorkspaceSnapshot,
  remote: Partial<WorkspaceSnapshot>,
  options: MergeWorkspacesOptions = {},
): MergeWorkspacesResult {
  const now = options.now ?? Date.now();
  const lastSyncedAt = options.lastSyncedAt;

  const remoteBooks = Array.isArray(remote.books) ? remote.books : [];
  const remoteChapters = Array.isArray(remote.chapters) ? remote.chapters : [];
  const remoteSnapshots = Array.isArray(remote.snapshots) ? remote.snapshots : [];
  const remoteNotes = Array.isArray(remote.notes) ? remote.notes : [];
  const remoteInbox = Array.isArray(remote.inbox) ? remote.inbox : [];
  const remotePersonas = Array.isArray(remote.personas) ? remote.personas : [];
  const remoteAnnotations = Array.isArray(remote.annotations) ? remote.annotations : [];
  const remoteCritiques = Array.isArray(remote.critiques) ? remote.critiques : [];
  const remoteQuestions = Array.isArray(remote.outlineQuestions) ? remote.outlineQuestions : [];

  const mergedSnapshots = mergeUniqueById<RevisionSnapshot>(local.snapshots, remoteSnapshots);
  const localChapterMap = new Map(local.chapters.map((ch) => [ch.id, ch]));
  const remoteChapterMap = new Map(remoteChapters.map((ch) => [ch.id, ch]));
  const allChapterIds = new Set([...localChapterMap.keys(), ...remoteChapterMap.keys()]);

  const mergedChapters: Chapter[] = [];
  let conflictsCreated = 0;

  for (const chapterId of allChapterIds) {
    const localCh = localChapterMap.get(chapterId);
    const remoteCh = remoteChapterMap.get(chapterId);

    if (localCh && !remoteCh) {
      mergedChapters.push(localCh);
      continue;
    }
    if (!localCh && remoteCh) {
      mergedChapters.push(remoteCh);
      continue;
    }
    if (!localCh || !remoteCh) continue;

    const contentDiverged =
      localCh.contentPlain !== remoteCh.contentPlain ||
      localCh.contentJson !== remoteCh.contentJson;
    const differentDevice =
      Boolean(localCh.deviceId) &&
      Boolean(remoteCh.deviceId) &&
      localCh.deviceId !== remoteCh.deviceId;
    const bothChangedSinceSync =
      lastSyncedAt == null ||
      (localCh.updatedAt > lastSyncedAt && remoteCh.updatedAt > lastSyncedAt);

    if (contentDiverged && differentDevice && bothChangedSinceSync) {
      const remoteWins = remoteCh.updatedAt >= localCh.updatedAt;
      const winner = remoteWins ? remoteCh : localCh;
      const loser = remoteWins ? localCh : remoteCh;

      mergedChapters.push(winner);

      const alreadyArchived = mergedSnapshots.some(
        (s) =>
          s.chapterId === loser.id &&
          s.reason === 'conflict' &&
          s.contentPlain === loser.contentPlain,
      );

      if (!alreadyArchived) {
        const baseLabel = remoteWins
          ? local.settings.deviceLabel || localCh.deviceId || '本机'
          : options.remoteDeviceLabel || remote.settings?.deviceLabel || remoteCh.deviceId || '远端设备';
        const conflictSnapshot: RevisionSnapshot = {
          id: generateConflictSnapshotId(loser.id, now + conflictsCreated),
          bookId: loser.bookId,
          chapterId: loser.id,
          reason: 'conflict',
          contentJson: loser.contentJson,
          contentPlain: loser.contentPlain,
          wordCount: countChineseWords(loser.contentPlain),
          deviceLabel: `${baseLabel} · 冲突副本`,
          createdAt: now + conflictsCreated,
        };
        mergedSnapshots.unshift(conflictSnapshot);
        conflictsCreated += 1;
      }
      continue;
    }

    mergedChapters.push(remoteCh.updatedAt > localCh.updatedAt ? remoteCh : localCh);
  }

  mergedChapters.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  mergedSnapshots.sort((a, b) => b.createdAt - a.createdAt);

  const books = mergeByUpdatedAt<Book>(local.books, remoteBooks).sort(
    (a, b) => a.createdAt - b.createdAt,
  );
  const notes = mergeByUpdatedAt<ReferenceNote>(local.notes, remoteNotes).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
  const inbox = mergeByUpdatedAt<InboxItem>(local.inbox, remoteInbox).sort(
    (a, b) => b.createdAt - a.createdAt,
  );
  const personas = mergeByUpdatedAt<Persona>(local.personas, remotePersonas);
  const annotations = mergeByUpdatedAt<Annotation>(local.annotations, remoteAnnotations).sort(
    (a, b) => a.createdAt - b.createdAt,
  );
  const critiques = mergeUniqueById<CritiqueSummary>(local.critiques, remoteCritiques).sort(
    (a, b) => b.createdAt - a.createdAt,
  );
  const outlineQuestions = mergeUniqueById<OutlineQuestion>(
    local.outlineQuestions,
    remoteQuestions,
    (loc, rem) => ({
      ...loc,
      adopted: loc.adopted || rem.adopted,
    }),
  ).sort((a, b) => a.createdAt - b.createdAt);

  return {
    merged: {
      books,
      chapters: mergedChapters,
      snapshots: mergedSnapshots,
      notes,
      inbox,
      personas,
      annotations,
      critiques,
      outlineQuestions,
      // Always preserve local device identity, local Firebase config, and local E2EE preference.
      settings: { ...local.settings },
    },
    conflictsCreated,
  };
}

function getAppName(cfg: FirebaseConfig): string {
  return `use-my-pen:${cfg.projectId.trim()}:${cfg.appId.trim()}`;
}

function readStoredLastSyncedAt(key: string): number | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
  } catch {
    // Ignore storage read failure.
  }
  return undefined;
}

function writeStoredLastSyncedAt(key: string, ts: number): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, String(ts));
    }
  } catch {
    // Ignore storage write failure.
  }
}

export class FirebaseSyncService {
  private activeAuth: Auth | null = null;
  private lastSyncMemory = new Map<string, number>();

  isConfigured(cfg?: FirebaseConfig): boolean {
    if (!cfg) return false;
    return Boolean(
      cfg.apiKey?.trim() &&
        cfg.authDomain?.trim() &&
        cfg.projectId?.trim() &&
        cfg.appId?.trim(),
    );
  }

  private getClient(cfg: FirebaseConfig): { app: FirebaseApp; auth: Auth; db: Firestore } {
    if (!this.isConfigured(cfg)) {
      throw new Error('Firebase 配置不完整，请先填写 apiKey、authDomain、projectId 与 appId');
    }
    const name = getAppName(cfg);
    const existing = getApps().find((a) => a.name === name);
    const app = existing ?? initializeApp(cfg, name);
    const auth = getAuth(app);
    const db = getFirestore(app);
    this.activeAuth = auth;
    return { app, auth, db };
  }

  private requireSignedInUid(auth: Auth): string {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      throw new Error('尚未登录私人 Firebase 账号，请先完成登录');
    }
    return uid;
  }

  async signIn(
    cfg: FirebaseConfig,
    email: string,
    password: string,
  ): Promise<{ uid: string; email: string }> {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      throw new Error('请输入邮箱与密码');
    }
    const { auth } = this.getClient(cfg);
    const credential = await signInWithEmailAndPassword(auth, trimmedEmail, password);
    return {
      uid: credential.user.uid,
      email: credential.user.email ?? trimmedEmail,
    };
  }

  async signOut(): Promise<void> {
    if (this.activeAuth) {
      await firebaseSignOut(this.activeAuth);
    }
  }

  private async commitChunked(
    db: Firestore,
    writes: Array<{ pathSegments: [string, ...string[]]; data: Record<string, unknown> }>,
  ): Promise<void> {
    for (let i = 0; i < writes.length; i += MAX_BATCH_OPS) {
      const slice = writes.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(db);
      for (const op of slice) {
        const ref = doc(db, ...op.pathSegments);
        batch.set(ref, stripUndefinedAndSecrets(op.data), { merge: true });
      }
      await batch.commit();
    }
  }

  /**
   * Synchronizes the local workspace with Cloud Firestore under `/users/{uid}/...`
   * using non-destructive LWW conflict protection.
   */
  async syncWorkspace(
    local: WorkspaceSnapshot,
    cfg: FirebaseConfig,
  ): Promise<{ merged: WorkspaceSnapshot; conflictsCreated: number; syncedAt: number }> {
    const { auth, db } = this.getClient(cfg);
    const uid = this.requireSignedInUid(auth);
    const syncedAt = Date.now();
    const syncKey = `${LAST_SYNC_KEY_PREFIX}${cfg.projectId}.${uid}`;
    const lastSyncedAt = this.lastSyncMemory.get(syncKey) ?? readStoredLastSyncedAt(syncKey);

    // 1. Pull remote books and personas under `/users/{uid}/`
    const [booksSnap, personasSnap] = await Promise.all([
      getDocs(collection(db, 'users', uid, 'books')),
      getDocs(collection(db, 'users', uid, 'personas')),
    ]);

    const remoteBooks: Book[] = booksSnap.docs.map((d) => d.data() as Book);
    const remotePersonas: Persona[] = personasSnap.docs.map((d) => d.data() as Persona);

    const bookIds = new Set<string>([
      ...local.books.map((b) => b.id),
      ...remoteBooks.map((b) => b.id),
    ]);

    const remoteChapters: Chapter[] = [];
    const remoteSnapshots: RevisionSnapshot[] = [];
    const remoteNotes: ReferenceNote[] = [];
    const remoteInbox: InboxItem[] = [];
    const remoteAnnotations: Annotation[] = [];
    const remoteCritiques: CritiqueSummary[] = [];
    const remoteQuestions: OutlineQuestion[] = [];

    for (const bookId of bookIds) {
      const [
        chaptersSnap,
        snapshotsSnap,
        notesSnap,
        inboxSnap,
        annotationsSnap,
        critiquesSnap,
        questionsSnap,
      ] = await Promise.all([
        getDocs(collection(db, 'users', uid, 'books', bookId, 'chapters')),
        getDocs(collection(db, 'users', uid, 'books', bookId, 'snapshots')),
        getDocs(collection(db, 'users', uid, 'books', bookId, 'notes')),
        getDocs(collection(db, 'users', uid, 'books', bookId, 'inbox')),
        getDocs(collection(db, 'users', uid, 'books', bookId, 'annotations')),
        getDocs(collection(db, 'users', uid, 'books', bookId, 'critiques')),
        getDocs(collection(db, 'users', uid, 'books', bookId, 'outline_questions')),
      ]);

      remoteChapters.push(...chaptersSnap.docs.map((d) => d.data() as Chapter));
      remoteSnapshots.push(...snapshotsSnap.docs.map((d) => d.data() as RevisionSnapshot));
      remoteNotes.push(...notesSnap.docs.map((d) => d.data() as ReferenceNote));
      remoteInbox.push(...inboxSnap.docs.map((d) => d.data() as InboxItem));
      remoteAnnotations.push(...annotationsSnap.docs.map((d) => d.data() as Annotation));
      remoteCritiques.push(...critiquesSnap.docs.map((d) => d.data() as CritiqueSummary));
      remoteQuestions.push(...questionsSnap.docs.map((d) => d.data() as OutlineQuestion));
    }

    // 2. Non-destructive LWW merge
    const { merged, conflictsCreated } = mergeWorkspaces(
      local,
      {
        books: remoteBooks,
        chapters: remoteChapters,
        snapshots: remoteSnapshots,
        notes: remoteNotes,
        inbox: remoteInbox,
        personas: remotePersonas,
        annotations: remoteAnnotations,
        critiques: remoteCritiques,
        outlineQuestions: remoteQuestions,
      },
      { lastSyncedAt, now: syncedAt },
    );

    // 3. Push merged state back under `/users/{uid}/...`
    const chapterToBook = new Map<string, string>(
      merged.chapters.map((ch) => [ch.id, ch.bookId]),
    );
    const defaultBookId = merged.books[0]?.id ?? 'book-default';

    const writes: Array<{
      pathSegments: [string, ...string[]];
      data: Record<string, unknown>;
    }> = [];

    for (const book of merged.books) {
      writes.push({
        pathSegments: ['users', uid, 'books', book.id],
        data: book as unknown as Record<string, unknown>,
      });
    }
    for (const ch of merged.chapters) {
      writes.push({
        pathSegments: ['users', uid, 'books', ch.bookId, 'chapters', ch.id],
        data: ch as unknown as Record<string, unknown>,
      });
    }
    for (const snap of merged.snapshots) {
      writes.push({
        pathSegments: ['users', uid, 'books', snap.bookId, 'snapshots', snap.id],
        data: snap as unknown as Record<string, unknown>,
      });
    }
    for (const note of merged.notes) {
      writes.push({
        pathSegments: ['users', uid, 'books', note.bookId, 'notes', note.id],
        data: note as unknown as Record<string, unknown>,
      });
    }
    for (const item of merged.inbox) {
      writes.push({
        pathSegments: ['users', uid, 'books', item.bookId, 'inbox', item.id],
        data: item as unknown as Record<string, unknown>,
      });
    }
    for (const ann of merged.annotations) {
      writes.push({
        pathSegments: ['users', uid, 'books', ann.bookId, 'annotations', ann.id],
        data: ann as unknown as Record<string, unknown>,
      });
    }
    for (const crit of merged.critiques) {
      const bookId = chapterToBook.get(crit.chapterId) ?? defaultBookId;
      writes.push({
        pathSegments: ['users', uid, 'books', bookId, 'critiques', crit.id],
        data: crit as unknown as Record<string, unknown>,
      });
    }
    for (const q of merged.outlineQuestions) {
      const bookId = chapterToBook.get(q.chapterId) ?? defaultBookId;
      writes.push({
        pathSegments: ['users', uid, 'books', bookId, 'outline_questions', q.id],
        data: q as unknown as Record<string, unknown>,
      });
    }
    for (const persona of merged.personas) {
      writes.push({
        pathSegments: ['users', uid, 'personas', persona.id],
        data: persona as unknown as Record<string, unknown>,
      });
    }

    await this.commitChunked(db, writes);

    this.lastSyncMemory.set(syncKey, syncedAt);
    writeStoredLastSyncedAt(syncKey, syncedAt);

    return {
      merged,
      conflictsCreated,
      syncedAt,
    };
  }

  /**
   * Uploads ONLY the client-side encrypted E2EE vault envelope to `/users/{uid}/vault/api_keys`.
   */
  async pushEncryptedVault(cfg: FirebaseConfig, payload: EncryptedVaultPayload): Promise<void> {
    if (payload.version !== 1 || payload.kdf !== 'PBKDF2-SHA256') {
      throw new Error('无效的 E2EE 密钥库密文载荷');
    }
    const { auth, db } = this.getClient(cfg);
    const uid = this.requireSignedInUid(auth);

    const safePayload: EncryptedVaultPayload = {
      version: 1,
      kdf: 'PBKDF2-SHA256',
      iterations: payload.iterations,
      saltB64: payload.saltB64,
      ivB64: payload.ivB64,
      ciphertextB64: payload.ciphertextB64,
      updatedAt: payload.updatedAt,
    };

    await setDoc(doc(db, 'users', uid, 'vault', 'api_keys'), safePayload);
  }

  /**
   * Downloads the client-side encrypted E2EE vault envelope from `/users/{uid}/vault/api_keys`.
   */
  async pullEncryptedVault(cfg: FirebaseConfig): Promise<EncryptedVaultPayload | null> {
    const { auth, db } = this.getClient(cfg);
    const uid = this.requireSignedInUid(auth);
    const snap = await getDoc(doc(db, 'users', uid, 'vault', 'api_keys'));
    if (!snap.exists()) {
      return null;
    }

    const data = snap.data() as Partial<EncryptedVaultPayload>;
    if (
      data.version !== 1 ||
      data.kdf !== 'PBKDF2-SHA256' ||
      typeof data.iterations !== 'number' ||
      typeof data.saltB64 !== 'string' ||
      typeof data.ivB64 !== 'string' ||
      typeof data.ciphertextB64 !== 'string'
    ) {
      return null;
    }

    return {
      version: 1,
      kdf: 'PBKDF2-SHA256',
      iterations: data.iterations,
      saltB64: data.saltB64,
      ivB64: data.ivB64,
      ciphertextB64: data.ciphertextB64,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    };
  }

  /**
   * Deletes the cloud encrypted vault document `/users/{uid}/vault/api_keys`
   * when the user switches back to local-only API key storage.
   */
  async deleteRemoteVault(cfg: FirebaseConfig): Promise<void> {
    const { auth, db } = this.getClient(cfg);
    const uid = this.requireSignedInUid(auth);
    await deleteDoc(doc(db, 'users', uid, 'vault', 'api_keys'));
  }
}

export const firebaseSync = new FirebaseSyncService();
