/**
 * Barrel export for local-first storage, E2EE vault crypto, Firebase sync, and export services.
 */

export {
  countChineseWords,
  plainTextToTiptapJson,
  tiptapJsonToPlainText,
  appendParagraphToTiptapJson,
  isSceneBreakLine,
  parseTiptapDoc,
  SCENE_BREAK_TEXT,
  type TipTapMark,
  type TipTapNode,
  type TipTapDocument,
} from './wordCount';

export {
  createSeedWorkspace,
  createDefaultPersonas,
  type WorkspaceSnapshot,
} from './seedData';

export {
  encryptVault,
  decryptVault,
  encryptVaultTextWithParams,
  decryptVaultText,
} from './crypto';

export { LocalStore, localStore } from './localStore';

export {
  FirebaseSyncService,
  firebaseSync,
  mergeWorkspaces,
  type MergeWorkspacesOptions,
  type MergeWorkspacesResult,
} from './firebaseSync';

export {
  exportChapter,
  buildTxtContent,
  buildMarkdownContent,
  buildDocxBlob,
  sanitizeExportFilename,
} from './exporter';
