/**
 * Canonical domain contracts and default configuration constants for `use-my-pen`.
 *
 * Shared single source of truth across `storage-sync`, `ai-voice`, and `ui-studio`.
 * All timestamps (`createdAt`, `updatedAt`, `deletedAt`, `lastSyncedAt`) are Unix epoch
 * milliseconds (`Date.now()`).
 */

/* -------------------------------------------------------------------------- */
/*  UI & Navigation Modes                                                     */
/* -------------------------------------------------------------------------- */

export type ThemeMode = 'paper' | 'charcoal';

export type FontMode = 'serif' | 'sans';

export type SidebarView = 'chapter' | 'master' | 'notes' | 'inbox';

export type InspectorMode = 'review' | 'outline';

export type ExportFormat = 'txt' | 'md' | 'docx';

/* -------------------------------------------------------------------------- */
/*  Core Writing Domain Models (Books, Chapters, Snapshots, Notes, Inbox)     */
/* -------------------------------------------------------------------------- */

export interface Book {
  id: string;
  title: string;
  subtitle: string;
  masterOutline: string;
  masterBeats: string[];
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface Chapter {
  id: string;
  bookId: string;
  volumeLabel: string;
  title: string;
  shortTitle: string;
  sortOrder: number;
  outlineItems: string[];
  /** Serialized TipTap / ProseMirror JSON document string. */
  contentJson: string;
  /** Plain-text mirror kept in sync for search, word count, and AI context. */
  contentPlain: string;
  summaryText: string;
  wordCount: number;
  deviceId: string;
  versionSeq: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export type RevisionSnapshotReason = 'auto' | 'pre_sync' | 'conflict' | 'manual';

export interface RevisionSnapshot {
  id: string;
  bookId: string;
  chapterId: string;
  reason: RevisionSnapshotReason;
  contentJson: string;
  contentPlain: string;
  wordCount: number;
  deviceLabel: string;
  createdAt: number;
}

export type ReferenceNoteCategory = 'character' | 'world' | 'research';

export interface ReferenceNote {
  id: string;
  bookId: string;
  category: ReferenceNoteCategory;
  title: string;
  body: string;
  sourceUrl?: string;
  sourceLabel?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface InboxItem {
  id: string;
  bookId: string;
  text: string;
  rawTranscript?: string;
  via: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

/* -------------------------------------------------------------------------- */
/*  AI Editorial Board, Critique Annotations, Outline Socratic & Chat         */
/* -------------------------------------------------------------------------- */

export type AIProviderId = 'deepseek' | 'gemini' | 'openai';

export type PersonaStrictness = 'harsh' | 'balanced';

export interface Persona {
  id: string;
  name: string;
  shortName: string;
  roleFocus: string;
  systemPrompt: string;
  provider: AIProviderId;
  model: string;
  strictness: PersonaStrictness;
  isBuiltin: boolean;
  updatedAt: number;
}

export type AnnotationStatus = 'open' | 'resolved';

export interface Annotation {
  id: string;
  bookId: string;
  chapterId: string;
  personaId: string;
  quote: string;
  paragraphIndex?: number;
  issueType: string;
  critique: string;
  question: string;
  status: AnnotationStatus;
  createdAt: number;
  updatedAt: number;
}

export interface RoundtableDebateEntry {
  personaId: string;
  name: string;
  modelLabel: string;
  body: string;
}

export interface CritiqueSummary {
  id: string;
  chapterId: string;
  personaId: string;
  modelLabel: string;
  thesis: string;
  roundtableDebate?: Array<{
    personaId: string;
    name: string;
    modelLabel: string;
    body: string;
  }>;
  createdAt: number;
}

export interface OutlineQuestion {
  id: string;
  chapterId: string;
  personaId: string;
  personaName: string;
  question: string;
  suggestedNote: string;
  adopted: boolean;
  createdAt: number;
}

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  role: ChatRole;
  personaId: string;
  modelLabel?: string;
  replyContext?: string;
  content: string;
  createdAt: number;
}

export interface ContextSelection {
  master: boolean;
  notes: boolean;
  prev: boolean;
  current: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Voice Dictation & Three-Tier Polishing                                    */
/* -------------------------------------------------------------------------- */

export type VoiceTier = 'clean' | 'restrained' | 'literary';

export interface VoicePolishingResult {
  rawTranscript: string;
  clean: string;
  restrained: string;
  literary: string;
  glossaryUsed: string[];
  providerLabel: string;
}

/* -------------------------------------------------------------------------- */
/*  Spotlight Research & Web Grounding                                        */
/* -------------------------------------------------------------------------- */

export type ResearchMode = 'web' | 'fast';

export interface ResearchSource {
  title: string;
  url?: string;
}

export interface ResearchResult {
  query: string;
  mode: ResearchMode;
  title: string;
  body: string;
  sources: ResearchSource[];
  providerLabel: string;
  createdAt: number;
}

/* -------------------------------------------------------------------------- */
/*  BYOK Credentials, Model Routing, Firebase, E2EE Vault & Sync State        */
/* -------------------------------------------------------------------------- */

export interface ProviderCredentials {
  deepseekApiKey: string;
  deepseekBaseUrl?: string;
  geminiApiKey: string;
  openaiApiKey: string;
  openaiBaseUrl?: string;
}

export interface TaskModelRouting {
  voiceAsrProvider: 'gemini' | 'openai';
  voiceAsrModel: string;
  voicePolishProvider: AIProviderId;
  voicePolishModel: string;
  researchWebProvider: 'gemini' | 'openai';
  researchWebModel: string;
  researchFastProvider: AIProviderId;
  researchFastModel: string;
}

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

/**
 * Wire-compatible E2EE vault envelope shared identically between
 * Rust (`src-tauri/crates/pen_core/src/crypto.rs`) and browser WebCrypto fallback.
 */
export interface EncryptedVaultPayload {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: number;
}

export interface AppSettings {
  theme: ThemeMode;
  font: FontMode;
  cleanPaper: boolean;
  e2eeSyncEnabled: boolean;
  deviceId: string;
  deviceLabel: string;
  routing: TaskModelRouting;
  firebaseConfig?: FirebaseConfig;
}

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncState {
  status: SyncStatus;
  lastSyncedAt?: number;
  userEmail?: string;
  errorMessage?: string;
  pendingConflicts: number;
}

/* -------------------------------------------------------------------------- */
/*  Default Model IDs & Configuration Constants                               */
/* -------------------------------------------------------------------------- */

/**
 * Current canonical model IDs across BYOK providers.
 * Always use current Gemini models (`gemini-helium`, `gemini-4-neon`, `gemini-transcribe-1`).
 */
export const DEFAULT_MODEL_IDS = {
  gemini: {
    fast: 'gemini-helium',
    deep: 'gemini-4-neon',
    frontier: 'gemini-4-carbon',
    transcribe: 'gemini-transcribe-1',
  },
  deepseek: {
    reasoner: 'deepseek-reasoner',
    chat: 'deepseek-chat',
  },
  openai: {
    chat: 'gpt-4.1',
    fast: 'gpt-4.1-mini',
    transcribe: 'gpt-4o-transcribe',
  },
} as const;

export const DEFAULT_PROVIDER_BASE_URLS = {
  deepseek: 'https://api.deepseek.com',
  openai: 'https://api.openai.com/v1',
} as const;

export const PROVIDER_MODEL_OPTIONS: Record<AIProviderId, ReadonlyArray<{ id: string; label: string }>> = {
  deepseek: [
    { id: DEFAULT_MODEL_IDS.deepseek.reasoner, label: 'DeepSeek Reasoner (R1)' },
    { id: DEFAULT_MODEL_IDS.deepseek.chat, label: 'DeepSeek Chat (V3)' },
  ],
  gemini: [
    { id: DEFAULT_MODEL_IDS.gemini.fast, label: 'Gemini Helium (快速默认 / 联网考据)' },
    { id: DEFAULT_MODEL_IDS.gemini.deep, label: 'Gemini 4 Neon (深度导演审稿)' },
    { id: DEFAULT_MODEL_IDS.gemini.frontier, label: 'Gemini 4 Carbon (旗舰推理)' },
    { id: DEFAULT_MODEL_IDS.gemini.transcribe, label: 'Gemini Transcribe 1 (语音转写)' },
  ],
  openai: [
    { id: DEFAULT_MODEL_IDS.openai.chat, label: 'GPT-4.1' },
    { id: DEFAULT_MODEL_IDS.openai.fast, label: 'GPT-4.1 Mini' },
    { id: DEFAULT_MODEL_IDS.openai.transcribe, label: 'GPT-4o Transcribe (语音转写)' },
  ],
};

export const DEFAULT_TASK_ROUTING: TaskModelRouting = {
  voiceAsrProvider: 'gemini',
  voiceAsrModel: DEFAULT_MODEL_IDS.gemini.transcribe,
  voicePolishProvider: 'deepseek',
  voicePolishModel: DEFAULT_MODEL_IDS.deepseek.chat,
  researchWebProvider: 'gemini',
  researchWebModel: DEFAULT_MODEL_IDS.gemini.fast,
  researchFastProvider: 'deepseek',
  researchFastModel: DEFAULT_MODEL_IDS.deepseek.chat,
};

export const DEFAULT_CONTEXT_SELECTION: ContextSelection = {
  master: true,
  notes: true,
  prev: true,
  current: true,
};

export const DEFAULT_PROVIDER_CREDENTIALS: ProviderCredentials = {
  deepseekApiKey: '',
  deepseekBaseUrl: DEFAULT_PROVIDER_BASE_URLS.deepseek,
  geminiApiKey: '',
  openaiApiKey: '',
  openaiBaseUrl: DEFAULT_PROVIDER_BASE_URLS.openai,
};

export const DEFAULT_SYNC_STATE: SyncState = {
  status: 'local',
  pendingConflicts: 0,
};

/** PBKDF2-SHA256 iteration count matching `src-tauri/crates/pen_core/src/crypto.rs`. */
export const DEFAULT_E2EE_ITERATIONS = 210_000;
