import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_E2EE_ITERATIONS,
  DEFAULT_MODEL_IDS,
  type Chapter,
  type EncryptedVaultPayload,
  type FirebaseConfig,
  type ProviderCredentials,
} from '@/types/domain';
import {
  appendParagraphToTiptapJson,
  buildDocxBlob,
  buildMarkdownContent,
  buildTxtContent,
  countChineseWords,
  createSeedWorkspace,
  decryptVault,
  decryptVaultText,
  encryptVault,
  encryptVaultTextWithParams,
  exportChapter,
  FirebaseSyncService,
  LocalStore,
  localStore,
  mergeWorkspaces,
  plainTextToTiptapJson,
  SCENE_BREAK_TEXT,
  tiptapJsonToPlainText,
} from '../index';

/* -------------------------------------------------------------------------- */
/*  Mock Firebase v11 Modular SDK for Firestore path & vault sync tests       */
/* -------------------------------------------------------------------------- */

const mockState = vi.hoisted(() => ({
  currentUid: 'owner-uid-001',
  currentEmail: 'writer@example.com',
  docs: new Map<string, Record<string, unknown>>(),
  writtenPaths: [] as string[],
  writtenPayloads: [] as Array<{ path: string; data: Record<string, unknown> }>,
  deletedPaths: [] as string[],
}));

vi.mock('firebase/app', () => ({
  getApps: vi.fn(() => []),
  initializeApp: vi.fn((_cfg: unknown, name?: string) => ({ name: name ?? '[DEFAULT]' })),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({
    get currentUser() {
      return mockState.currentUid
        ? { uid: mockState.currentUid, email: mockState.currentEmail }
        : null;
    },
  })),
  signInWithEmailAndPassword: vi.fn(async (_auth: unknown, email: string) => {
    mockState.currentUid = 'owner-uid-001';
    mockState.currentEmail = email;
    return { user: { uid: mockState.currentUid, email } };
  }),
  signOut: vi.fn(async () => {
    mockState.currentUid = '';
  }),
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({ __mockFirestore: true })),
  collection: vi.fn((_db: unknown, ...segments: string[]) => ({
    __kind: 'collection',
    path: segments.join('/'),
  })),
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({
    __kind: 'doc',
    path: segments.join('/'),
  })),
  getDoc: vi.fn(async (ref: { path: string }) => {
    const data = mockState.docs.get(ref.path);
    return {
      exists: () => data !== undefined,
      data: () => data,
    };
  }),
  getDocs: vi.fn(async (colRef: { path: string }) => {
    const prefix = `${colRef.path}/`;
    const matched: Array<{ data: () => Record<string, unknown> }> = [];
    for (const [docPath, data] of mockState.docs.entries()) {
      if (docPath.startsWith(prefix)) {
        const remainder = docPath.slice(prefix.length);
        if (!remainder.includes('/')) {
          matched.push({ data: () => data });
        }
      }
    }
    return { docs: matched };
  }),
  setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
    mockState.docs.set(ref.path, data);
    mockState.writtenPaths.push(ref.path);
    mockState.writtenPayloads.push({ path: ref.path, data });
  }),
  deleteDoc: vi.fn(async (ref: { path: string }) => {
    mockState.docs.delete(ref.path);
    mockState.deletedPaths.push(ref.path);
  }),
  writeBatch: vi.fn(() => {
    const ops: Array<{ path: string; data: Record<string, unknown> }> = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>) => {
        ops.push({ path: ref.path, data });
      },
      commit: async () => {
        for (const op of ops) {
          mockState.docs.set(op.path, op.data);
          mockState.writtenPaths.push(op.path);
          mockState.writtenPayloads.push(op);
        }
      },
    };
  }),
}));

const SAMPLE_FIREBASE_CONFIG: FirebaseConfig = {
  apiKey: 'AIzaSyFakeConfigKey',
  authDomain: 'use-my-pen.firebaseapp.com',
  projectId: 'use-my-pen-private',
  appId: '1:123456:web:abcdef',
};

describe('wordCount & TipTap JSON helpers', () => {
  it('counts CJK ideographs, Latin words, and numbers matching pen_core::db::count_cjk_words', () => {
    expect(countChineseWords('')).toBe(0);
    expect(countChineseWords('   \n\t · · · ·　·　· *** --- ，。！？、“”《》 ')).toBe(0);
    expect(countChineseWords('沈砚推开巡捕房的木门。')).toBe(10);
    expect(countChineseWords('1937年秋，沈砚回到 Shanghai。\n· · ·\n')).toBe(8);
    expect(countChineseWords('Hello, world!')).toBe(2);
    // CJK Extension B surrogate pair (U+20BB7) counts as 1 ideograph, not 2 UTF-16 code units
    expect(countChineseWords('𠮷野家')).toBe(3);
  });

  it('converts plain text to TipTap JSON and round-trips scene breaks accurately', () => {
    const source = [
      '秋分过后的江风里已经带着铁锈味。',
      '***',
      '远处巡捕房的哨声忽然响了两下。',
      '·　·　·',
      '他攥紧油布包，顺着暗影退了两步。',
    ].join('\n\n');

    const jsonStr = plainTextToTiptapJson(source);
    const parsed = JSON.parse(jsonStr) as {
      type: string;
      content: Array<{ type: string; content?: Array<{ text?: string }> }>;
    };

    expect(parsed.type).toBe('doc');
    expect(parsed.content).toHaveLength(5);
    expect(parsed.content[0].type).toBe('paragraph');
    expect(parsed.content[1].type).toBe('horizontalRule');
    expect(parsed.content[2].type).toBe('paragraph');
    expect(parsed.content[3].type).toBe('horizontalRule');
    expect(parsed.content[4].type).toBe('paragraph');

    const roundTripPlain = tiptapJsonToPlainText(jsonStr);
    expect(roundTripPlain).toBe(
      [
        '秋分过后的江风里已经带着铁锈味。',
        SCENE_BREAK_TEXT,
        '远处巡捕房的哨声忽然响了两下。',
        SCENE_BREAK_TEXT,
        '他攥紧油布包，顺着暗影退了两步。',
      ].join('\n\n'),
    );
  });

  it('handles inline marks, hardBreak, empty docs, and paragraph appending cleanly', () => {
    const emptyJson = plainTextToTiptapJson('   ');
    expect(tiptapJsonToPlainText(emptyJson)).toBe('');

    // Appending to an empty placeholder replaces the empty paragraph instead of leaving a blank lead node
    const firstAppend = appendParagraphToTiptapJson(emptyJson, '第一段正文。');
    const firstParsed = JSON.parse(firstAppend) as { content: unknown[] };
    expect(firstParsed.content).toHaveLength(1);
    expect(tiptapJsonToPlainText(firstAppend)).toBe('第一段正文。');

    const secondAppend = appendParagraphToTiptapJson(firstAppend, '第二段正文。');
    expect(tiptapJsonToPlainText(secondAppend)).toBe('第一段正文。\n\n第二段正文。');

    // Formatted doc with bold/italic/hardBreak extracts full plain text
    const richDoc = JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '沈砚', marks: [{ type: 'bold' }] },
            { type: 'text', text: '停住脚步' },
            { type: 'hardBreak' },
            { type: 'text', text: '听见哨声。', marks: [{ type: 'italic' }] },
          ],
        },
      ],
    });
    expect(tiptapJsonToPlainText(richDoc)).toBe('沈砚停住脚步\n听见哨声。');
  });
});

describe('createSeedWorkspace', () => {
  it('builds《白露未晞》with 3 chapters, notes, inbox, open red-pen quotes, critiques, snapshots, and 3 built-in personas', () => {
    const ws = createSeedWorkspace();

    expect(ws.books).toHaveLength(1);
    expect(ws.books[0].title).toBe('白露未晞');
    expect(ws.books[0].masterBeats).toHaveLength(3);

    expect(ws.chapters.map((c) => c.title)).toEqual([
      '第一章 旧邮戳',
      '第二章 无声茶局',
      '第三章 渡口来信',
    ]);
    for (const ch of ws.chapters) {
      expect(ch.wordCount).toBe(countChineseWords(ch.contentPlain));
      expect(ch.wordCount).toBeGreaterThan(50);
    }

    expect(ws.notes.map((n) => n.title)).toEqual(['沈砚', '周明远', '法租界巡捕房']);
    expect(ws.inbox).toHaveLength(2);
    expect(ws.outlineQuestions).toHaveLength(2);

    // 2 initial snapshots: Android sync + conflict backup
    expect(ws.snapshots).toHaveLength(2);
    expect(ws.snapshots.some((s) => s.reason === 'pre_sync' && s.deviceLabel.includes('Android'))).toBe(true);
    expect(ws.snapshots.some((s) => s.reason === 'conflict')).toBe(true);

    // Every initial annotation quote must exist verbatim in its chapter's plain text
    expect(ws.annotations.length).toBeGreaterThanOrEqual(3);
    for (const ann of ws.annotations) {
      const ch = ws.chapters.find((c) => c.id === ann.chapterId);
      expect(ch).toBeDefined();
      expect(ch!.contentPlain).toContain(ann.quote);
    }

    // 3 built-in harsh personas using current models (no legacy Gemini versions)
    expect(ws.personas).toHaveLength(3);
    const byId = new Map(ws.personas.map((p) => [p.id, p]));
    expect(byId.get('editor')?.model).toBe(DEFAULT_MODEL_IDS.deepseek.reasoner);
    expect(byId.get('screenwriter')?.model).toBe(DEFAULT_MODEL_IDS.openai.chat);
    expect(byId.get('director')?.model).toBe(DEFAULT_MODEL_IDS.gemini.deep);
    expect(ws.personas.every((p) => p.strictness === 'harsh' && p.isBuiltin)).toBe(true);

    // Critiques have editorial theses and zero numeric score fields
    expect(ws.critiques.length).toBeGreaterThanOrEqual(4);
    for (const c of ws.critiques) {
      expect(c.thesis.length).toBeGreaterThan(10);
      expect(c.modelLabel).not.toMatch(/gemini-2\.|gemini-1\.5/i);
    }
  });
});

describe('E2EE vault crypto (WebCrypto + Rust pen_core wire compatibility)', () => {
  it('encrypts and decrypts ProviderCredentials with 210,000 PBKDF2-SHA256 iterations and AES-256-GCM', async () => {
    const creds: ProviderCredentials = {
      deepseekApiKey: 'sk-deepseek-测试密钥-001',
      deepseekBaseUrl: 'https://api.deepseek.com',
      geminiApiKey: 'AIzaSy-test-gemini-key',
      openaiApiKey: 'sk-proj-openai-secret',
      openaiBaseUrl: 'https://api.openai.com/v1',
    };
    const passphrase = '纸墨手稿-strong-passphrase-2026!';

    const payload = await encryptVault(creds, passphrase);
    expect(payload.version).toBe(1);
    expect(payload.kdf).toBe('PBKDF2-SHA256');
    expect(payload.iterations).toBe(DEFAULT_E2EE_ITERATIONS);
    expect(payload.updatedAt).toBeGreaterThan(0);

    // Ciphertext must not contain any plaintext key material
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('sk-deepseek');
    expect(serialized).not.toContain('AIzaSy');
    expect(serialized).not.toContain('sk-proj-openai');

    const decrypted = await decryptVault(payload, passphrase);
    expect(decrypted).toEqual(creds);

    // Fresh encryptions must produce distinct random salt, IV, and ciphertext
    const payload2 = await encryptVault(creds, passphrase);
    expect(payload2.saltB64).not.toBe(payload.saltB64);
    expect(payload2.ivB64).not.toBe(payload.ivB64);
    expect(payload2.ciphertextB64).not.toBe(payload.ciphertextB64);
  });

  it('matches Rust pen_core/src/crypto.rs golden vector byte-for-byte', async () => {
    // Exact golden vector from src-tauri/crates/pen_core/src/crypto.rs::webcrypto_golden_vector_matches_byte_for_byte
    const rustGolden: EncryptedVaultPayload = {
      version: 1,
      kdf: 'PBKDF2-SHA256',
      iterations: 210_000,
      saltB64: 'AQIDBAUGBwgJCgsMDQ4PEA==',
      ivB64: 'oaKjpKWmp6ipqqus',
      ciphertextB64:
        'Wg0H7aeAP0iWbjU+b1UgwHHCuETUJhTk8KVMquij0VHze0Ht/LRPn90w000maXEf22WUOODxs9y+I9wjZOF7j8QJ/1VUxcLF',
      updatedAt: 1_735_228_800_000,
    };
    const expectedPlaintext = '{"deepseekApiKey":"sk-ds-123","geminiApiKey":"AIza-456"}';
    const passphrase = 'use-my-pen-webcrypto-test';

    // 1. WebCrypto decrypts Rust payload identically
    const decryptedRaw = await decryptVaultText(rustGolden, passphrase);
    expect(decryptedRaw).toBe(expectedPlaintext);

    const decryptedCreds = await decryptVault(rustGolden, passphrase);
    expect(decryptedCreds.deepseekApiKey).toBe('sk-ds-123');
    expect(decryptedCreds.geminiApiKey).toBe('AIza-456');
    expect(decryptedCreds.openaiApiKey).toBe('');

    // 2. WebCrypto encrypts with identical salt/IV and produces byte-for-byte identical ciphertextB64
    const salt = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    const iv = new Uint8Array([161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172]);
    const reEncrypted = await encryptVaultTextWithParams(
      expectedPlaintext,
      passphrase,
      salt,
      iv,
      DEFAULT_E2EE_ITERATIONS,
      1_735_228_800_000,
    );
    expect(reEncrypted).toEqual(rustGolden);
  });

  it('rejects wrong passphrase, tampered ciphertext, tampered auth tag, tampered IV/salt, and invalid inputs', async () => {
    const creds: ProviderCredentials = {
      deepseekApiKey: 'sk-ds-secret',
      geminiApiKey: '',
      openaiApiKey: '',
    };
    const encrypted = await encryptVault(creds, 'correct-passphrase');

    // Wrong passphrase
    await expect(decryptVault(encrypted, 'wrong-passphrase')).rejects.toThrow(/wrong passphrase|tampered/i);

    // Empty passphrase on encrypt & decrypt
    await expect(encryptVault(creds, '')).rejects.toThrow(/empty/i);
    await expect(decryptVault(encrypted, '')).rejects.toThrow(/empty/i);

    // Tampered ciphertext body bit flip
    const rawCipher = Buffer.from(encrypted.ciphertextB64, 'base64');
    const tamperedBody = Buffer.from(rawCipher);
    tamperedBody[0] ^= 0x01;
    await expect(
      decryptVault({ ...encrypted, ciphertextB64: tamperedBody.toString('base64') }, 'correct-passphrase'),
    ).rejects.toThrow(/wrong passphrase|tampered/i);

    // Tampered trailing 16-byte GCM authentication tag bit flip
    const tamperedTag = Buffer.from(rawCipher);
    tamperedTag[tamperedTag.length - 1] ^= 0x80;
    await expect(
      decryptVault({ ...encrypted, ciphertextB64: tamperedTag.toString('base64') }, 'correct-passphrase'),
    ).rejects.toThrow(/wrong passphrase|tampered/i);

    // Tampered IV
    const badIv = Buffer.from(encrypted.ivB64, 'base64');
    badIv[0] ^= 0xff;
    await expect(
      decryptVault({ ...encrypted, ivB64: badIv.toString('base64') }, 'correct-passphrase'),
    ).rejects.toThrow(/wrong passphrase|tampered/i);

    // Tampered salt
    const badSalt = Buffer.from(encrypted.saltB64, 'base64');
    badSalt[0] ^= 0xff;
    await expect(
      decryptVault({ ...encrypted, saltB64: badSalt.toString('base64') }, 'correct-passphrase'),
    ).rejects.toThrow(/wrong passphrase|tampered/i);

    // Downgraded iterations
    await expect(
      decryptVault({ ...encrypted, iterations: 100 }, 'correct-passphrase'),
    ).rejects.toThrow(/iteration/i);
  });
});

describe('LocalStore local-first persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('seeds on first launch, persists edits, and creates auto/manual snapshots cleanly', async () => {
    const initial = await localStore.loadWorkspace();
    expect(initial.books[0].title).toBe('白露未晞');
    const initialSnapCount = initial.snapshots.length;

    const targetChapter = initial.chapters.find((c) => c.id === 'ch3')!;
    const updatedText = `${targetChapter.contentPlain}\n\n江面尽头亮起一盏孤灯。`;
    const editedChapter: Chapter = {
      ...targetChapter,
      contentPlain: updatedText,
      contentJson: plainTextToTiptapJson(updatedText),
    };

    const afterSave = await localStore.saveChapterWithAutoSnapshot(initial, editedChapter, 'auto');
    expect(afterSave.snapshots).toHaveLength(initialSnapCount + 1);
    expect(afterSave.snapshots[0].reason).toBe('auto');
    expect(afterSave.snapshots[0].chapterId).toBe('ch3');
    expect(afterSave.snapshots[0].contentPlain).toBe(updatedText);

    const updatedInWs = afterSave.chapters.find((c) => c.id === 'ch3')!;
    expect(updatedInWs.wordCount).toBe(countChineseWords(updatedText));
    expect(updatedInWs.versionSeq).toBe(targetChapter.versionSeq + 1);

    // Saving identical content with reason 'auto' does not spam duplicate auto snapshots
    const afterSameSave = await localStore.saveChapterWithAutoSnapshot(afterSave, updatedInWs, 'auto');
    expect(afterSameSave.snapshots).toHaveLength(afterSave.snapshots.length);

    // Explicit manual snapshot is always created
    const afterManual = await localStore.saveChapterWithAutoSnapshot(afterSameSave, updatedInWs, 'manual');
    expect(afterManual.snapshots).toHaveLength(afterSameSave.snapshots.length + 1);
    expect(afterManual.snapshots[0].reason).toBe('manual');

    // Fresh store instance reads back the persisted workspace from storage
    const freshStore = new LocalStore();
    const reloaded = await freshStore.loadWorkspace();
    expect(reloaded.chapters.find((c) => c.id === 'ch3')?.contentPlain).toBe(updatedText);
    expect(reloaded.snapshots).toHaveLength(afterManual.snapshots.length);
  });

  it('persists and reloads local BYOK credentials independently of workspace', async () => {
    const defaults = await localStore.loadLocalCredentials();
    expect(defaults.deepseekApiKey).toBe('');
    expect(defaults.geminiApiKey).toBe('');

    const creds: ProviderCredentials = {
      deepseekApiKey: 'sk-local-ds',
      deepseekBaseUrl: 'https://api.deepseek.com',
      geminiApiKey: 'AIza-local-gemini',
      openaiApiKey: 'sk-local-openai',
      openaiBaseUrl: 'https://api.openai.com/v1',
    };
    await localStore.saveLocalCredentials(creds);

    const reloaded = await new LocalStore().loadLocalCredentials();
    expect(reloaded).toEqual(creds);
  });
});

describe('FirebaseSyncService & non-destructive offline conflict merge', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockState.currentUid = 'owner-uid-001';
    mockState.currentEmail = 'writer@example.com';
    mockState.docs.clear();
    mockState.writtenPaths = [];
    mockState.writtenPayloads = [];
    mockState.deletedPaths = [];
  });

  it('validates Firebase configuration presence accurately', () => {
    const svc = new FirebaseSyncService();
    expect(svc.isConfigured(undefined)).toBe(false);
    expect(svc.isConfigured({ ...SAMPLE_FIREBASE_CONFIG, projectId: '' })).toBe(false);
    expect(svc.isConfigured(SAMPLE_FIREBASE_CONFIG)).toBe(true);
  });

  it('preserves overwritten text as a reason=conflict snapshot when two devices diverge offline', () => {
    const base = createSeedWorkspace();
    const t0 = 1_766_000_000_000;

    // Mac edited offline at t0 + 10s
    const localWs = structuredClone(base);
    localWs.settings.deviceId = 'mac-desktop';
    localWs.settings.deviceLabel = 'MacBook Pro';
    const localCh3 = localWs.chapters.find((c) => c.id === 'ch3')!;
    localCh3.deviceId = 'mac-desktop';
    localCh3.contentPlain = 'Mac 离线修改稿：沈砚站在雨幕里没有抬头。';
    localCh3.contentJson = plainTextToTiptapJson(localCh3.contentPlain);
    localCh3.wordCount = countChineseWords(localCh3.contentPlain);
    localCh3.updatedAt = t0 + 10_000;

    // Android edited offline later at t0 + 25s
    const remoteWs = structuredClone(base);
    remoteWs.settings.deviceId = 'android-pixel';
    remoteWs.settings.deviceLabel = 'Android 手机';
    const remoteCh3 = remoteWs.chapters.find((c) => c.id === 'ch3')!;
    remoteCh3.deviceId = 'android-pixel';
    remoteCh3.contentPlain = 'Android 离线最新稿：沈砚把油布包塞进袖口，听见远处汽笛。';
    remoteCh3.contentJson = plainTextToTiptapJson(remoteCh3.contentPlain);
    remoteCh3.wordCount = countChineseWords(remoteCh3.contentPlain);
    remoteCh3.updatedAt = t0 + 25_000;

    // Remote is newer -> remote wins active draft, Mac draft MUST be preserved in conflict snapshot
    const res1 = mergeWorkspaces(localWs, remoteWs, {
      lastSyncedAt: t0,
      now: t0 + 30_000,
    });
    expect(res1.conflictsCreated).toBe(1);
    expect(res1.merged.chapters.find((c) => c.id === 'ch3')?.contentPlain).toBe(
      remoteCh3.contentPlain,
    );

    const macConflictSnap = res1.merged.snapshots.find(
      (s) => s.reason === 'conflict' && s.contentPlain === localCh3.contentPlain,
    );
    expect(macConflictSnap).toBeDefined();
    expect(macConflictSnap?.chapterId).toBe('ch3');
    expect(macConflictSnap?.wordCount).toBe(countChineseWords(localCh3.contentPlain));
    expect(res1.merged.settings.deviceId).toBe('mac-desktop');

    // Now test reverse: local is newer -> local wins active draft, remote draft preserved in conflict snapshot
    localCh3.updatedAt = t0 + 40_000;
    const res2 = mergeWorkspaces(localWs, remoteWs, {
      lastSyncedAt: t0,
      now: t0 + 50_000,
    });
    expect(res2.conflictsCreated).toBe(1);
    expect(res2.merged.chapters.find((c) => c.id === 'ch3')?.contentPlain).toBe(
      localCh3.contentPlain,
    );
    const androidConflictSnap = res2.merged.snapshots.find(
      (s) => s.reason === 'conflict' && s.contentPlain === remoteCh3.contentPlain,
    );
    expect(androidConflictSnap).toBeDefined();

    // Sequential non-conflicting edit (local unchanged since lastSyncedAt) creates 0 conflicts
    localCh3.updatedAt = t0 - 5_000;
    const res3 = mergeWorkspaces(localWs, remoteWs, {
      lastSyncedAt: t0,
      now: t0 + 60_000,
    });
    expect(res3.conflictsCreated).toBe(0);
    expect(res3.merged.chapters.find((c) => c.id === 'ch3')?.contentPlain).toBe(
      remoteCh3.contentPlain,
    );
  });

  it('syncs strictly under /users/{uid}/..., creates conflict snapshots on syncWorkspace, and syncs E2EE vault without plaintext keys', async () => {
    const svc = new FirebaseSyncService();
    const user = await svc.signIn(SAMPLE_FIREBASE_CONFIG, 'author@pen.test', 'secret-pw');
    expect(user).toEqual({ uid: 'owner-uid-001', email: 'author@pen.test' });

    const localWs = createSeedWorkspace();
    localWs.settings.deviceId = 'mac-1';
    localWs.settings.deviceLabel = 'MacBook';
    const localCh3 = localWs.chapters.find((c) => c.id === 'ch3')!;
    localCh3.deviceId = 'mac-1';
    localCh3.contentPlain = 'Mac 本机版本正文。';
    localCh3.contentJson = plainTextToTiptapJson(localCh3.contentPlain);
    localCh3.updatedAt = 2_000_000;

    // Seed a conflicting newer Android chapter directly into mocked Firestore under /users/{uid}/...
    const remoteCh3: Chapter = {
      ...localCh3,
      deviceId: 'android-2',
      contentPlain: 'Android 云端版本正文，时间戳更新。',
      contentJson: plainTextToTiptapJson('Android 云端版本正文，时间戳更新。'),
      wordCount: countChineseWords('Android 云端版本正文，时间戳更新。'),
      updatedAt: 2_500_000,
    };
    mockState.docs.set(
      `users/owner-uid-001/books/${localCh3.bookId}/chapters/${localCh3.id}`,
      remoteCh3 as unknown as Record<string, unknown>,
    );

    const syncRes = await svc.syncWorkspace(localWs, SAMPLE_FIREBASE_CONFIG);
    expect(syncRes.conflictsCreated).toBe(1);
    expect(syncRes.syncedAt).toBeGreaterThan(0);
    expect(syncRes.merged.chapters.find((c) => c.id === 'ch3')?.contentPlain).toBe(
      remoteCh3.contentPlain,
    );
    expect(
      syncRes.merged.snapshots.some(
        (s) => s.reason === 'conflict' && s.contentPlain === 'Mac 本机版本正文。',
      ),
    ).toBe(true);

    // Every single written Firestore path must stay inside /users/{uid}/... matching firestore.rules
    expect(mockState.writtenPaths.length).toBeGreaterThan(0);
    for (const path of mockState.writtenPaths) {
      expect(path.startsWith('users/owner-uid-001/')).toBe(true);
    }

    // Never write plaintext API keys anywhere in Firestore
    for (const entry of mockState.writtenPayloads) {
      expect(entry.data).not.toHaveProperty('deepseekApiKey');
      expect(entry.data).not.toHaveProperty('geminiApiKey');
      expect(entry.data).not.toHaveProperty('openaiApiKey');
    }

    // E2EE vault push -> pull -> delete under /users/{uid}/vault/api_keys
    const vaultPayload = await encryptVault(
      { deepseekApiKey: 'sk-secret', geminiApiKey: 'AIza-secret', openaiApiKey: '' },
      'vault-pass-2026',
    );
    await svc.pushEncryptedVault(SAMPLE_FIREBASE_CONFIG, vaultPayload);
    expect(mockState.writtenPaths).toContain('users/owner-uid-001/vault/api_keys');

    const pulled = await svc.pullEncryptedVault(SAMPLE_FIREBASE_CONFIG);
    expect(pulled).toEqual(vaultPayload);

    await svc.deleteRemoteVault(SAMPLE_FIREBASE_CONFIG);
    expect(mockState.deletedPaths).toContain('users/owner-uid-001/vault/api_keys');
    expect(await svc.pullEncryptedVault(SAMPLE_FIREBASE_CONFIG)).toBeNull();

    await svc.signOut();
  });
});

describe('Document exporter (TXT, Markdown, DOCX)', () => {
  const sampleChapter: Chapter = (() => {
    const richDoc = JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '秋分过后的江风里已经带着' },
            { type: 'text', text: '铁锈味', marks: [{ type: 'bold' }] },
            { type: 'text', text: '。' },
          ],
        },
        { type: 'horizontalRule' },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '远处巡捕房的哨声忽然响了两下，' },
            { type: 'text', text: '带着余温', marks: [{ type: 'italic' }] },
            { type: 'text', text: '。' },
          ],
        },
      ],
    });
    const plain = tiptapJsonToPlainText(richDoc);
    return {
      id: 'ch3',
      bookId: 'book-bailu',
      volumeLabel: '第一卷 · 寒鸦渡',
      title: '第三章 渡口来信',
      shortTitle: '渡口来信',
      sortOrder: 3,
      outlineItems: [],
      contentJson: richDoc,
      contentPlain: plain,
      summaryText: '',
      wordCount: countChineseWords(plain),
      deviceId: 'dev-1',
      versionSeq: 1,
      createdAt: 1000,
      updatedAt: 2000,
    };
  })();

  it('builds TXT with automatic full-width two-character Chinese indent on prose paragraphs only', () => {
    const txt = buildTxtContent(sampleChapter);
    const blocks = txt.trim().split('\n\n');

    expect(blocks[0]).toBe('第三章 渡口来信');
    expect(blocks[1]).toBe('\u3000\u3000秋分过后的江风里已经带着铁锈味。');
    expect(blocks[2]).toBe(SCENE_BREAK_TEXT);
    expect(blocks[3]).toBe('\u3000\u3000远处巡捕房的哨声忽然响了两下，带着余温。');
  });

  it('builds Markdown preserving chapter title, inline bold/italic marks, and scene breaks', () => {
    const md = buildMarkdownContent(sampleChapter);
    expect(md).toContain('# 第三章 渡口来信');
    expect(md).toContain('> 第一卷 · 寒鸦渡');
    expect(md).toContain('秋分过后的江风里已经带着**铁锈味**。');
    expect(md).toContain('\n\n---\n\n');
    expect(md).toContain('远处巡捕房的哨声忽然响了两下，*带着余温*。');
  });

  it('builds a valid DOCX ZIP blob starting with PK magic bytes', async () => {
    const blob = await buildDocxBlob(sampleChapter);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(1000);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    // Valid ZIP / OOXML magic signature: 'P' (0x50), 'K' (0x4B), 0x03, 0x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    // Verify standard DOCX OOXML structure entry names appear in the ZIP header
    const ascii = new TextDecoder('latin1').decode(bytes);
    expect(ascii).toContain('word/document.xml');
    expect(ascii).toContain('[Content_Types].xml');
  });

  it('exports TXT, MD, and DOCX via exportChapter with accurate filename and byteLength', async () => {
    const txtRes = await exportChapter(sampleChapter, 'txt');
    expect(txtRes.filename).toBe('第三章 渡口来信.txt');
    expect(txtRes.byteLength).toBe(new TextEncoder().encode(buildTxtContent(sampleChapter)).byteLength);

    const mdRes = await exportChapter(sampleChapter, 'md');
    expect(mdRes.filename).toBe('第三章 渡口来信.md');
    expect(mdRes.byteLength).toBe(new TextEncoder().encode(buildMarkdownContent(sampleChapter)).byteLength);

    const docxRes = await exportChapter(sampleChapter, 'docx');
    expect(docxRes.filename).toBe('第三章 渡口来信.docx');
    expect(docxRes.byteLength).toBeGreaterThan(1000);
  });
});
