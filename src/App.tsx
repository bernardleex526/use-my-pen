import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_CONTEXT_SELECTION,
  DEFAULT_PROVIDER_CREDENTIALS,
  DEFAULT_SYNC_STATE,
  type Annotation,
  type AppSettings,
  type Book,
  type Chapter,
  type ChatMessage,
  type ContextSelection,
  type CritiqueSummary,
  type ExportFormat,
  type FirebaseConfig,
  type InboxItem,
  type InspectorMode,
  type Persona,
  type ProviderCredentials,
  type ReferenceNote,
  type ResearchResult,
  type RevisionSnapshot,
  type SidebarView,
  type SyncState,
  type TaskModelRouting,
} from '@/types/domain';
import {
  BUILTIN_PERSONAS,
  runChapterCritique,
  runFollowUpChat,
  runOutlineDebate,
  runRoundtableCritique,
  runSelectionCritique,
} from '@/services/ai';
import {
  appendParagraphToTiptapJson,
  countChineseWords,
  createSeedWorkspace,
  exportChapter,
  firebaseSync,
  localStore,
  plainTextToTiptapJson,
  tiptapJsonToPlainText,
  type WorkspaceSnapshot,
} from '@/services/storage';
import { useResponsiveDevice } from '@/hooks/useResponsiveDevice';
import { useReadAloud } from '@/hooks/useReadAloud';
import { Sidebar } from '@/components/Sidebar';
import { SplitOutlinePane } from '@/components/SplitOutlinePane';
import { ManuscriptEditor, type ManuscriptEditorHandle } from '@/components/ManuscriptEditor';
import { ResourceViews } from '@/components/ResourceViews';
import { EditorialInspector, type ReplyChipState } from '@/components/EditorialInspector';
import { VoiceIsland, type VoiceIslandPhase } from '@/components/VoiceIsland';
import { SpotlightResearch } from '@/components/SpotlightResearch';
import { MorePopover } from '@/components/MorePopover';
import { SettingsVaultModal } from '@/components/SettingsVaultModal';

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function pickInitialChapter(chapters: Chapter[], bookId: string): Chapter | undefined {
  const active = chapters
    .filter((c) => c.bookId === bookId && !c.deletedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (active.length === 0) return undefined;
  return active.find((c) => c.shortTitle === '渡口来信') ?? active[active.length - 1];
}

export function App() {
  const device = useResponsiveDevice();
  const readAloud = useReadAloud();

  // Workspace & credentials (seeded synchronously for instant calm first paint, then hydrated from localStore)
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => createSeedWorkspace());
  const [hydrated, setHydrated] = useState(false);
  const [credentials, setCredentials] = useState<ProviderCredentials>(DEFAULT_PROVIDER_CREDENTIALS);
  const [syncState, setSyncState] = useState<SyncState>(DEFAULT_SYNC_STATE);

  // Navigation & layout state
  const [activeBookId, setActiveBookId] = useState<string>(() => workspace.books[0]?.id ?? '');
  const [activeView, setActiveView] = useState<SidebarView>('chapter');
  const [activeChapterId, setActiveChapterId] = useState<string>(() => {
    const bId = workspace.books[0]?.id ?? '';
    return pickInitialChapter(workspace.chapters, bId)?.id ?? '';
  });

  const [leftOpen, setLeftOpen] = useState<boolean>(() => device === 'desktop');
  const [rightOpen, setRightOpen] = useState<boolean>(() => device === 'desktop');
  const [splitOutline, setSplitOutline] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  // Editor external sync & ink-settle wash
  const [externalSyncToken, setExternalSyncToken] = useState(0);
  const [flashQuote, setFlashQuote] = useState<string | null>(null);

  // Editorial Inspector state
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>('review');
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>('editor');
  const [activeAnnId, setActiveAnnId] = useState<string | null>(() => {
    const bId = workspace.books[0]?.id ?? '';
    const initCh = pickInitialChapter(workspace.chapters, bId);
    if (!initCh) return null;
    const first = workspace.annotations.find(
      (a) => a.chapterId === initCh.id && a.personaId === 'editor' && a.status === 'open',
    ) ?? workspace.annotations.find((a) => a.chapterId === initCh.id && a.status === 'open');
    return first?.id ?? null;
  });
  const [contextSelection, setContextSelection] =
    useState<ContextSelection>(DEFAULT_CONTEXT_SELECTION);
  const [replyChip, setReplyChip] = useState<ReplyChipState | null>(null);
  const [chatByKey, setChatByKey] = useState<Record<string, ChatMessage[]>>({});
  const [isRunningCritique, setIsRunningCritique] = useState(false);
  const [isRunningOutline, setIsRunningOutline] = useState(false);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [demoCritiqueKeys, setDemoCritiqueKeys] = useState<Set<string>>(() => new Set());

  // Popovers, Modals, Voice Island, Toast
  const [moreOpen, setMoreOpen] = useState(false);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [spotlightPrefill, setSpotlightPrefill] = useState('');
  const [spotlightAutoToken, setSpotlightAutoToken] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceOpenSignal, setVoiceOpenSignal] = useState(0);
  const [voicePhase, setVoicePhase] = useState<VoiceIslandPhase>('hidden');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ManuscriptEditorHandle>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const lastSnapshotLenRef = useRef<Record<string, number>>({});

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 2400);
  }, []);

  const triggerInkFlash = useCallback((text: string) => {
    setFlashQuote(text);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setFlashQuote(null);
    }, 1750);
  }, []);

  // Hydrate workspace & local BYOK credentials from localStore on mount
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const [loadedWs, loadedCreds] = await Promise.all([
          localStore.loadWorkspace(),
          localStore.loadLocalCredentials(),
        ]);
        if (cancelled) return;

        const personas =
          loadedWs.personas && loadedWs.personas.length > 0
            ? loadedWs.personas
            : BUILTIN_PERSONAS;

        const normalizedWs: WorkspaceSnapshot = {
          ...loadedWs,
          personas,
        };

        setWorkspace(normalizedWs);
        setCredentials(loadedCreds);

        const firstBook = normalizedWs.books.find((b) => !b.deletedAt) ?? normalizedWs.books[0];
        if (firstBook) {
          setActiveBookId(firstBook.id);
          const initChapter = pickInitialChapter(normalizedWs.chapters, firstBook.id);
          if (initChapter) {
            setActiveChapterId(initChapter.id);
            const firstOpen = normalizedWs.annotations.find(
              (a) => a.chapterId === initChapter.id && a.status === 'open',
            );
            setActiveAnnId(firstOpen?.id ?? null);
          }
        }
        setExternalSyncToken((t) => t + 1);
      } catch {
        // Keep starter seed workspace seamlessly
      } finally {
        if (!cancelled) setHydrated(true);
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced auto-save to localStore after hydration
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      void localStore.saveWorkspace(workspace);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [workspace, hydrated]);

  // Adjust drawers smoothly on desktop <-> mobile breakpoint transitions
  useEffect(() => {
    if (device === 'mobile') {
      setLeftOpen(false);
      setRightOpen(false);
      setSplitOutline(false);
      setFocusMode(false);
    } else {
      setLeftOpen(true);
      setRightOpen(true);
    }
  }, [device]);

  // Derived active book, chapters, notes, inbox, personas
  const activeBook = useMemo<Book>(() => {
    return (
      workspace.books.find((b) => b.id === activeBookId && !b.deletedAt) ??
      workspace.books.find((b) => !b.deletedAt) ??
      workspace.books[0]
    );
  }, [workspace.books, activeBookId]);

  const bookChapters = useMemo(
    () =>
      workspace.chapters
        .filter((c) => c.bookId === activeBook.id && !c.deletedAt)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [workspace.chapters, activeBook.id],
  );

  const activeChapter = useMemo<Chapter | undefined>(() => {
    return bookChapters.find((c) => c.id === activeChapterId) ?? bookChapters[0];
  }, [bookChapters, activeChapterId]);

  const bookNotes = useMemo(
    () => workspace.notes.filter((n) => n.bookId === activeBook.id && !n.deletedAt),
    [workspace.notes, activeBook.id],
  );

  const bookInbox = useMemo(
    () => workspace.inbox.filter((i) => i.bookId === activeBook.id && !i.deletedAt),
    [workspace.inbox, activeBook.id],
  );

  const bookAnnotations = useMemo(
    () => workspace.annotations.filter((a) => a.bookId === activeBook.id),
    [workspace.annotations, activeBook.id],
  );

  const personas = useMemo(
    () => (workspace.personas.length > 0 ? workspace.personas : BUILTIN_PERSONAS),
    [workspace.personas],
  );

  // Visible annotations shared identically between ManuscriptEditor and EditorialInspector (1-to-1 index parity!)
  const visibleAnnotations = useMemo<Annotation[]>(() => {
    if (!activeChapter) return [];
    const chAnns = workspace.annotations.filter((a) => a.chapterId === activeChapter.id);
    if (selectedPersonaId === 'roundtable') return chAnns;
    const matched = chAnns.filter((a) => a.personaId === selectedPersonaId);
    return matched.length > 0 ? matched : chAnns;
  }, [workspace.annotations, activeChapter, selectedPersonaId]);

  useEffect(() => {
    if (visibleAnnotations.length === 0) {
      if (activeAnnId !== null) setActiveAnnId(null);
      return;
    }
    const stillVisible = visibleAnnotations.some((a) => a.id === activeAnnId);
    if (!stillVisible) {
      const firstOpen = visibleAnnotations.find((a) => a.status === 'open') ?? visibleAnnotations[0];
      setActiveAnnId(firstOpen?.id ?? null);
    }
  }, [visibleAnnotations, activeAnnId]);

  const activeCritiqueSummary = useMemo<CritiqueSummary | null>(() => {
    if (!activeChapter) return null;
    const chCritiques = workspace.critiques
      .filter((c) => c.chapterId === activeChapter.id)
      .sort((a, b) => b.createdAt - a.createdAt);
    return (
      chCritiques.find((c) => c.personaId === selectedPersonaId) ?? null
    );
  }, [workspace.critiques, activeChapter, selectedPersonaId]);

  const activeOutlineQuestions = useMemo(() => {
    if (!activeChapter) return [];
    return workspace.outlineQuestions.filter((q) => q.chapterId === activeChapter.id);
  }, [workspace.outlineQuestions, activeChapter]);

  const activeChapterSnapshots = useMemo(() => {
    if (!activeChapter) return [];
    return workspace.snapshots.filter((s) => s.chapterId === activeChapter.id);
  }, [workspace.snapshots, activeChapter]);

  const hasOpenAnnotations = useMemo(
    () => visibleAnnotations.some((a) => a.status === 'open'),
    [visibleAnnotations],
  );

  const chatKey = `${activeChapter?.id ?? 'none'}::${selectedPersonaId}`;
  const activeChatMessages = chatByKey[chatKey] ?? [];

  const prevChapterSummary = useMemo(() => {
    if (!activeChapter) return undefined;
    const idx = bookChapters.findIndex((c) => c.id === activeChapter.id);
    if (idx <= 0) return undefined;
    const prev = bookChapters[idx - 1];
    return prev.summaryText || prev.contentPlain.slice(0, 320);
  }, [bookChapters, activeChapter]);

  const activePersonaForChat = useMemo<Persona>(() => {
    if (selectedPersonaId === 'roundtable') {
      return personas[0] ?? BUILTIN_PERSONAS[0];
    }
    return personas.find((p) => p.id === selectedPersonaId) ?? personas[0] ?? BUILTIN_PERSONAS[0];
  }, [personas, selectedPersonaId]);

  // Global keyboard shortcuts (⌘K / Ctrl+K, ⌘\ / Ctrl+\, Escape) & outside-click close for MorePopover
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightPrefill('');
        setSpotlightOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setWorkspace((prev) => {
          const nextClean = !prev.settings.cleanPaper;
          showToast(nextClean ? '净纸模式：已隐去红笔批注' : '已恢复显示红笔批注');
          return {
            ...prev,
            settings: { ...prev.settings, cleanPaper: nextClean },
          };
        });
      } else if (e.key === 'Escape') {
        setMoreOpen(false);
      }
    };

    const onClickOutside = (e: MouseEvent) => {
      if (!moreOpen) return;
      if (moreBtnRef.current && moreBtnRef.current.contains(e.target as Node)) return;
      setMoreOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onClickOutside);
    };
  }, [moreOpen, showToast]);

  // Stop read aloud if switching chapters
  useEffect(() => {
    if (readAloud.isSpeaking) {
      readAloud.stop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChapterId]);

  /* ------------------------------------------------------------------------ */
  /*  Layout & Mode Toggles                                                   */
  /* ------------------------------------------------------------------------ */

  const toggleLeftDrawer = () => {
    setFocusMode(false);
    setLeftOpen((prev) => {
      const next = !prev;
      if (device === 'mobile' && next) setRightOpen(false);
      return next;
    });
  };

  const toggleRightDrawer = () => {
    setFocusMode(false);
    setRightOpen((prev) => {
      const next = !prev;
      if (device === 'mobile' && next) setLeftOpen(false);
      return next;
    });
  };

  const toggleSplitOutline = () => {
    if (device === 'mobile') return;
    setSplitOutline((prev) => {
      const next = !prev;
      if (next) setFocusMode(false);
      return next;
    });
  };

  const toggleFocusMode = () => {
    if (device === 'mobile') return;
    setFocusMode((prev) => {
      const next = !prev;
      if (next) {
        setLeftOpen(false);
        setRightOpen(false);
        setSplitOutline(false);
      } else {
        setLeftOpen(true);
        setRightOpen(true);
      }
      return next;
    });
  };

  const toggleCleanPaper = () => {
    const next = !workspace.settings.cleanPaper;
    setWorkspace((prev) => ({
      ...prev,
      settings: { ...prev.settings, cleanPaper: next },
    }));
    showToast(next ? '净纸模式：已隐去红笔批注' : '已恢复显示红笔批注');
  };

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setWorkspace((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const updateRouting = useCallback((patch: Partial<TaskModelRouting>) => {
    setWorkspace((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        routing: { ...prev.settings.routing, ...patch },
      },
    }));
  }, []);

  /* ------------------------------------------------------------------------ */
  /*  Books, Chapters, Manuscript & Snapshots                                 */
  /* ------------------------------------------------------------------------ */

  const handleSelectBook = (bookId: string) => {
    setActiveBookId(bookId);
    const ch = pickInitialChapter(workspace.chapters, bookId);
    if (ch) {
      setActiveChapterId(ch.id);
      setActiveView('chapter');
      const firstOpen = workspace.annotations.find(
        (a) => a.chapterId === ch.id && a.status === 'open',
      );
      setActiveAnnId(firstOpen?.id ?? null);
    } else {
      setActiveView('master');
    }
    if (device === 'mobile') setLeftOpen(false);
  };

  const handleCreateBook = (title: string) => {
    const now = Date.now();
    const newBookId = makeId('book');
    const newChapId = makeId('ch');
    const newBook: Book = {
      id: newBookId,
      title,
      subtitle: '',
      masterOutline: '',
      masterBeats: [],
      createdAt: now,
      updatedAt: now,
    };
    const newChapter: Chapter = {
      id: newChapId,
      bookId: newBookId,
      volumeLabel: '第一卷',
      title: '第一章　起笔',
      shortTitle: '起笔',
      sortOrder: 1,
      outlineItems: [],
      contentJson: plainTextToTiptapJson(''),
      contentPlain: '',
      summaryText: '',
      wordCount: 0,
      deviceId: workspace.settings.deviceId,
      versionSeq: 1,
      createdAt: now,
      updatedAt: now,
    };
    setWorkspace((prev) => ({
      ...prev,
      books: [...prev.books, newBook],
      chapters: [...prev.chapters, newChapter],
    }));
    setActiveBookId(newBookId);
    setActiveChapterId(newChapId);
    setActiveView('chapter');
    setActiveAnnId(null);
    showToast(`已新建书目《${title}》`);
  };

  const handleSelectChapter = (chapterId: string) => {
    setActiveChapterId(chapterId);
    setActiveView('chapter');
    const firstOpen = workspace.annotations.find(
      (a) => a.chapterId === chapterId && a.status === 'open',
    );
    setActiveAnnId(firstOpen?.id ?? null);
    if (device === 'mobile') setLeftOpen(false);
  };

  const handleCreateChapter = () => {
    const now = Date.now();
    const nextOrder =
      bookChapters.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
    const lastVol = bookChapters[bookChapters.length - 1]?.volumeLabel || '第一卷';
    const newId = makeId('ch');
    const newChap: Chapter = {
      id: newId,
      bookId: activeBook.id,
      volumeLabel: lastVol,
      title: `第${nextOrder}章　未命名`,
      shortTitle: `第${nextOrder}章`,
      sortOrder: nextOrder,
      outlineItems: [],
      contentJson: plainTextToTiptapJson(''),
      contentPlain: '',
      summaryText: '',
      wordCount: 0,
      deviceId: workspace.settings.deviceId,
      versionSeq: 1,
      createdAt: now,
      updatedAt: now,
    };
    setWorkspace((prev) => ({
      ...prev,
      chapters: [...prev.chapters, newChap],
    }));
    setActiveChapterId(newId);
    setActiveView('chapter');
    setActiveAnnId(null);
    if (device === 'mobile') setLeftOpen(false);
    showToast('已新建空白章节');
  };

  const handleChapterMetaChange = useCallback(
    (patch: Partial<Pick<Chapter, 'title' | 'shortTitle' | 'volumeLabel'>>) => {
      if (!activeChapter) return;
      const now = Date.now();
      setWorkspace((prev) => ({
        ...prev,
        chapters: prev.chapters.map((c) =>
          c.id === activeChapter.id
            ? { ...c, ...patch, updatedAt: now, versionSeq: c.versionSeq + 1 }
            : c,
        ),
      }));
    },
    [activeChapter],
  );

  const handleChapterContentChange = useCallback(
    (payload: { contentJson: string; contentPlain: string; wordCount: number }) => {
      if (!activeChapter) return;
      const now = Date.now();
      const updatedChapter: Chapter = {
        ...activeChapter,
        contentJson: payload.contentJson,
        contentPlain: payload.contentPlain,
        wordCount: payload.wordCount,
        deviceId: workspace.settings.deviceId,
        versionSeq: activeChapter.versionSeq + 1,
        updatedAt: now,
      };

      const prevSnapLen = lastSnapshotLenRef.current[activeChapter.id] ?? activeChapter.wordCount;
      const shouldAutoSnap = Math.abs(payload.wordCount - prevSnapLen) >= 80;

      setWorkspace((prev) => {
        const nextWs: WorkspaceSnapshot = {
          ...prev,
          chapters: prev.chapters.map((c) => (c.id === activeChapter.id ? updatedChapter : c)),
        };
        if (shouldAutoSnap) {
          lastSnapshotLenRef.current[activeChapter.id] = payload.wordCount;
          const snap: RevisionSnapshot = {
            id: makeId('snap'),
            bookId: updatedChapter.bookId,
            chapterId: updatedChapter.id,
            reason: 'auto',
            contentJson: updatedChapter.contentJson,
            contentPlain: updatedChapter.contentPlain,
            wordCount: updatedChapter.wordCount,
            deviceLabel: prev.settings.deviceLabel || '本机',
            createdAt: now,
          };
          return {
            ...nextWs,
            snapshots: [snap, ...nextWs.snapshots],
          };
        }
        return nextWs;
      });
    },
    [activeChapter, workspace.settings.deviceId],
  );

  const handleUpdateOutlineItems = (items: string[]) => {
    if (!activeChapter) return;
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      chapters: prev.chapters.map((c) =>
        c.id === activeChapter.id ? { ...c, outlineItems: items, updatedAt: now } : c,
      ),
    }));
  };

  const handleCreateManualSnapshot = async () => {
    if (!activeChapter) return;
    try {
      const updated = await localStore.saveChapterWithAutoSnapshot(
        workspace,
        activeChapter,
        'manual',
      );
      setWorkspace(updated);
      showToast('已保存版本快照');
    } catch {
      const snap: RevisionSnapshot = {
        id: makeId('snap'),
        bookId: activeChapter.bookId,
        chapterId: activeChapter.id,
        reason: 'manual',
        contentJson: activeChapter.contentJson,
        contentPlain: activeChapter.contentPlain,
        wordCount: activeChapter.wordCount,
        deviceLabel: workspace.settings.deviceLabel || '本机',
        createdAt: Date.now(),
      };
      setWorkspace((prev) => ({ ...prev, snapshots: [snap, ...prev.snapshots] }));
      showToast('已保存版本快照');
    }
  };

  const handleRestoreSnapshot = (snap: RevisionSnapshot) => {
    if (!activeChapter) return;
    const now = Date.now();
    const safetyBackup: RevisionSnapshot = {
      id: makeId('snap'),
      bookId: activeChapter.bookId,
      chapterId: activeChapter.id,
      reason: 'auto',
      contentJson: activeChapter.contentJson,
      contentPlain: activeChapter.contentPlain,
      wordCount: activeChapter.wordCount,
      deviceLabel: `${workspace.settings.deviceLabel || '本机'} · 恢复前备份`,
      createdAt: now,
    };

    const restoredPlain = snap.contentPlain || tiptapJsonToPlainText(snap.contentJson);
    const restoredJson =
      snap.contentJson && snap.contentJson.trim().startsWith('{')
        ? snap.contentJson
        : plainTextToTiptapJson(restoredPlain);
    const restoredWc = countChineseWords(restoredPlain);

    setWorkspace((prev) => ({
      ...prev,
      snapshots: [safetyBackup, ...prev.snapshots],
      chapters: prev.chapters.map((c) =>
        c.id === activeChapter.id
          ? {
              ...c,
              contentJson: restoredJson,
              contentPlain: restoredPlain,
              wordCount: restoredWc,
              updatedAt: now,
              versionSeq: c.versionSeq + 1,
            }
          : c,
      ),
    }));
    setActiveView('chapter');
    setExternalSyncToken((t) => t + 1);
    showToast('已恢复快照（原草稿已自动备份）');
  };

  const handleExportChapter = async (format: ExportFormat) => {
    if (!activeChapter) return;
    try {
      const res = await exportChapter(activeChapter, format);
      showToast(`已导出 ${res.filename}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败');
    }
  };

  const handleToggleReadAloud = () => {
    if (!activeChapter) return;
    if (readAloud.isSpeaking) {
      readAloud.stop();
      showToast('已停止朗读校稿');
      return;
    }
    if (!readAloud.supported) {
      showToast('当前环境暂不支持语音朗读');
      return;
    }
    const started = readAloud.start(activeChapter.contentPlain);
    if (started) {
      showToast('开始朗读校稿');
    } else {
      showToast('当前章节暂无可朗读正文');
    }
  };

  /* ------------------------------------------------------------------------ */
  /*  Resource Views: Master Outline, Notes, Inbox                            */
  /* ------------------------------------------------------------------------ */

  const handleUpdateBook = (
    patch: Partial<Pick<Book, 'title' | 'subtitle' | 'masterOutline' | 'masterBeats'>>,
  ) => {
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      books: prev.books.map((b) =>
        b.id === activeBook.id ? { ...b, ...patch, updatedAt: now } : b,
      ),
    }));
  };

  const handleAddNote = (
    note: Pick<ReferenceNote, 'category' | 'title' | 'body' | 'sourceLabel' | 'sourceUrl'>,
  ) => {
    const now = Date.now();
    const created: ReferenceNote = {
      id: makeId('note'),
      bookId: activeBook.id,
      ...note,
      createdAt: now,
      updatedAt: now,
    };
    setWorkspace((prev) => ({
      ...prev,
      notes: [created, ...prev.notes],
    }));
    showToast('已存入资料库');
  };

  const handleUpdateNote = (
    id: string,
    patch: Partial<Pick<ReferenceNote, 'category' | 'title' | 'body' | 'sourceLabel' | 'sourceUrl'>>,
  ) => {
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: now } : n)),
    }));
  };

  const handleDeleteNote = (id: string) => {
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === id ? { ...n, deletedAt: now, updatedAt: now } : n)),
    }));
    showToast('已移除词条');
  };

  const handleSaveToInbox = (payload: { text: string; rawTranscript: string }) => {
    const now = Date.now();
    const item: InboxItem = {
      id: makeId('inb'),
      bookId: activeBook.id,
      text: payload.text.trim(),
      rawTranscript: payload.rawTranscript.trim() || undefined,
      via: device === 'mobile' ? 'Android 口述' : '桌面口述',
      createdAt: now,
      updatedAt: now,
    };
    setWorkspace((prev) => ({
      ...prev,
      inbox: [item, ...prev.inbox],
    }));
    showToast('已收入灵感匣');
  };

  const handleAddManualInbox = (text: string) => {
    const now = Date.now();
    const item: InboxItem = {
      id: makeId('inb'),
      bookId: activeBook.id,
      text,
      via: device === 'mobile' ? 'Android 手记' : '桌面手记',
      createdAt: now,
      updatedAt: now,
    };
    setWorkspace((prev) => ({
      ...prev,
      inbox: [item, ...prev.inbox],
    }));
    showToast('已收入灵感匣');
  };

  const appendTextToActiveChapter = (text: string) => {
    if (!activeChapter) return;
    const now = Date.now();
    const nextJson = appendParagraphToTiptapJson(activeChapter.contentJson, text);
    const nextPlain = tiptapJsonToPlainText(nextJson);
    const nextWc = countChineseWords(nextPlain);

    setWorkspace((prev) => ({
      ...prev,
      chapters: prev.chapters.map((c) =>
        c.id === activeChapter.id
          ? {
              ...c,
              contentJson: nextJson,
              contentPlain: nextPlain,
              wordCount: nextWc,
              updatedAt: now,
              versionSeq: c.versionSeq + 1,
            }
          : c,
      ),
    }));
    setExternalSyncToken((t) => t + 1);
    triggerInkFlash(text);
    setTimeout(() => {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }, 90);
  };

  const handleInsertVoiceToManuscript = (text: string) => {
    if (!activeChapter) return;
    if (activeView === 'chapter' && editorRef.current) {
      editorRef.current.insertParagraphAtCursor(text);
      triggerInkFlash(text);
      setTimeout(() => {
        scrollRef.current?.scrollTo({
          top: scrollRef.current.scrollHeight,
          behavior: 'smooth',
        });
      }, 80);
    } else {
      setActiveView('chapter');
      appendTextToActiveChapter(text);
    }
    showToast('已落笔正文');
  };

  const handlePromoteInbox = (id: string) => {
    const item = workspace.inbox.find((i) => i.id === id);
    if (!item || !activeChapter) return;
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      inbox: prev.inbox.map((i) => (i.id === id ? { ...i, deletedAt: now, updatedAt: now } : i)),
    }));
    setActiveView('chapter');
    appendTextToActiveChapter(item.text);
    showToast(`已移入「${activeChapter.shortTitle || activeChapter.title}」末尾`);
  };

  const handleDeleteInbox = (id: string) => {
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      inbox: prev.inbox.map((i) => (i.id === id ? { ...i, deletedAt: now, updatedAt: now } : i)),
    }));
  };

  /* ------------------------------------------------------------------------ */
  /*  Editorial Inspector, Red-Pen Linkage & AI Services                      */
  /* ------------------------------------------------------------------------ */

  const handleSelectAnnotationFromPaper = useCallback(
    (annId: string) => {
      setActiveAnnId(annId);
      setInspectorMode('review');
      setFocusMode(false);
      setRightOpen(true);
      if (device === 'mobile') setLeftOpen(false);
    },
    [device],
  );

  const handleJumpToAnnotation = (annId: string) => {
    setActiveAnnId(annId);
    if (activeView !== 'chapter') {
      setActiveView('chapter');
    }
    if (workspace.settings.cleanPaper) {
      updateSettings({ cleanPaper: false });
    }
    if (device === 'mobile') {
      setRightOpen(false);
    }
    setTimeout(() => {
      editorRef.current?.scrollToAnnotation(annId);
    }, 60);
  };

  const handleToggleResolveAnnotation = (annId: string) => {
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      annotations: prev.annotations.map((a) =>
        a.id === annId
          ? { ...a, status: a.status === 'open' ? 'resolved' : 'open', updatedAt: now }
          : a,
      ),
    }));
  };

  const handleReplyToAnnotation = (ann: Annotation, idx: number) => {
    setReplyChip({
      label: `针对批注 ${idx + 1} · ${ann.issueType}`,
      contextText: `针对批注「${ann.quote}」（${ann.issueType}：${ann.critique}）`,
    });
  };

  const handleCritiqueSelection = (selectedText: string) => {
    const short = selectedText.length > 22 ? `${selectedText.slice(0, 22)}…` : selectedText;
    setInspectorMode('review');
    setFocusMode(false);
    setRightOpen(true);
    if (device === 'mobile') setLeftOpen(false);
    setReplyChip({
      label: `局部挑刺：「${short}」`,
      contextText: `局部挑刺选句：「${selectedText}」`,
      selectedQuote: selectedText,
    });
  };

  const handleResearchSelection = (selectedText: string) => {
    setSpotlightPrefill(selectedText.slice(0, 36));
    setSpotlightAutoToken((t) => t + 1);
    setSpotlightOpen(true);
  };

  const handleRunCritique = async () => {
    if (!activeChapter || isRunningCritique) return;
    setIsRunningCritique(true);
    try {
      if (selectedPersonaId === 'roundtable') {
        const res = await runRoundtableCritique({
          book: activeBook,
          chapter: activeChapter,
          prevChapterSummary,
          notes: bookNotes,
          personas: personas.slice(0, 3),
          context: contextSelection,
          credentials,
        });

        setWorkspace((prev) => ({
          ...prev,
          critiques: [
            res.summary,
            ...prev.critiques.filter(
              (c) => !(c.chapterId === activeChapter.id && c.personaId === 'roundtable'),
            ),
          ],
          annotations: [
            ...res.annotations,
            ...prev.annotations.filter((a) => a.chapterId !== activeChapter.id),
          ],
        }));

        if (res.annotations[0]) {
          setActiveAnnId(res.annotations[0].id);
        }
        setDemoCritiqueKeys((prev) => {
          const next = new Set(prev);
          const k = `${activeChapter.id}::roundtable`;
          if (res.isDemo) next.add(k);
          else next.delete(k);
          return next;
        });
        showToast(res.isDemo ? '圆桌审稿已完成（未配置密钥，展示演示批注）' : '圆桌会审已完成');
      } else {
        const persona = activePersonaForChat;
        const res = await runChapterCritique({
          book: activeBook,
          chapter: activeChapter,
          prevChapterSummary,
          notes: bookNotes,
          persona,
          context: contextSelection,
          credentials,
        });

        setWorkspace((prev) => ({
          ...prev,
          critiques: [
            res.summary,
            ...prev.critiques.filter(
              (c) => !(c.chapterId === activeChapter.id && c.personaId === persona.id),
            ),
          ],
          annotations: [
            ...res.annotations,
            ...prev.annotations.filter(
              (a) => !(a.chapterId === activeChapter.id && a.personaId === persona.id),
            ),
          ],
        }));

        if (res.annotations[0]) {
          setActiveAnnId(res.annotations[0].id);
        }
        setDemoCritiqueKeys((prev) => {
          const next = new Set(prev);
          const k = `${activeChapter.id}::${persona.id}`;
          if (res.isDemo) next.add(k);
          else next.delete(k);
          return next;
        });
        showToast(
          res.isDemo
            ? `${persona.shortName}审稿完成（未配置密钥，展示演示批注）`
            : `${persona.shortName}审稿已完成`,
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '审稿请求失败');
    } finally {
      setIsRunningCritique(false);
    }
  };

  const handleRunOutlineDebate = async () => {
    if (!activeChapter || isRunningOutline) return;
    setIsRunningOutline(true);
    try {
      const res = await runOutlineDebate({
        book: activeBook,
        chapter: activeChapter,
        notes: bookNotes,
        persona: activePersonaForChat,
        context: contextSelection,
        credentials,
      });
      setWorkspace((prev) => ({
        ...prev,
        outlineQuestions: [
          ...res.questions,
          ...prev.outlineQuestions.filter((q) => q.chapterId !== activeChapter.id),
        ],
      }));
      showToast(res.isDemo ? '已生成大纲推演追问（本地演示）' : '已生成新一轮苏格拉底追问');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '大纲推演失败');
    } finally {
      setIsRunningOutline(false);
    }
  };

  const handleAdoptOutlineQuestion = (questionId: string) => {
    if (!activeChapter) return;
    const q = workspace.outlineQuestions.find((item) => item.id === questionId);
    if (!q || q.adopted) return;
    const now = Date.now();

    setWorkspace((prev) => ({
      ...prev,
      outlineQuestions: prev.outlineQuestions.map((item) =>
        item.id === questionId ? { ...item, adopted: true } : item,
      ),
      chapters: prev.chapters.map((c) => {
        if (c.id !== activeChapter.id) return c;
        const alreadyHas = c.outlineItems.includes(q.suggestedNote);
        return {
          ...c,
          outlineItems: alreadyHas ? c.outlineItems : [...c.outlineItems, q.suggestedNote],
          updatedAt: now,
        };
      }),
    }));
    showToast('已采纳至本章细纲');
  };

  const handleQuickSelectionCritique = async (selectedQuote: string) => {
    if (!activeChapter || isSendingChat) return;
    const persona = activePersonaForChat;
    const userMsg: ChatMessage = {
      id: makeId('msg'),
      role: 'user',
      personaId: selectedPersonaId,
      replyContext: `局部挑刺：「${selectedQuote.slice(0, 28)}${selectedQuote.length > 28 ? '…' : ''}」`,
      content: '请针对这句直接挑刺。',
      createdAt: Date.now(),
    };
    setChatByKey((prev) => ({
      ...prev,
      [chatKey]: [...(prev[chatKey] ?? []), userMsg],
    }));
    setReplyChip(null);
    setIsSendingChat(true);

    try {
      const res = await runSelectionCritique({
        selectedText: selectedQuote,
        chapter: activeChapter,
        persona,
        credentials,
      });
      const aiMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'assistant',
        personaId: selectedPersonaId,
        modelLabel:
          res.isDemo && !res.modelLabel.includes('演示')
            ? `${res.modelLabel} · 演示`
            : res.modelLabel,
        content: `${res.critique}\n\n反问：${res.question}`,
        createdAt: Date.now(),
      };
      setChatByKey((prev) => ({
        ...prev,
        [chatKey]: [...(prev[chatKey] ?? []), aiMsg],
      }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : '局部挑刺失败');
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleSendChat = async (text: string) => {
    if (!activeChapter || isSendingChat) return;
    const persona = activePersonaForChat;
    const currentChip = replyChip;
    const userMsg: ChatMessage = {
      id: makeId('msg'),
      role: 'user',
      personaId: selectedPersonaId,
      replyContext: currentChip?.label,
      content: text,
      createdAt: Date.now(),
    };
    const nextHistory = [...activeChatMessages, userMsg];
    setChatByKey((prev) => ({ ...prev, [chatKey]: nextHistory }));
    setReplyChip(null);
    setIsSendingChat(true);

    try {
      const res = await runFollowUpChat({
        book: activeBook,
        chapter: activeChapter,
        notes: bookNotes,
        persona,
        history: nextHistory,
        userMessage: text,
        replyContext: currentChip?.contextText,
        context: contextSelection,
        credentials,
      });
      const aiMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'assistant',
        personaId: selectedPersonaId,
        modelLabel:
          res.isDemo && !res.modelLabel.includes('演示')
            ? `${res.modelLabel} · 演示`
            : res.modelLabel,
        content: res.reply,
        createdAt: Date.now(),
      };
      setChatByKey((prev) => ({
        ...prev,
        [chatKey]: [...(prev[chatKey] ?? []), aiMsg],
      }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : '发送追问失败');
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleSaveResearchNote = (res: ResearchResult) => {
    handleAddNote({
      category: 'research',
      title: res.title,
      body: res.body,
      sourceLabel: res.sources[0]?.title,
      sourceUrl: res.sources[0]?.url,
    });
  };

  /* ------------------------------------------------------------------------ */
  /*  Settings, Personas, Credentials & Firebase Sync                         */
  /* ------------------------------------------------------------------------ */

  const handleSaveCredentials = async (nextCreds: ProviderCredentials) => {
    setCredentials(nextCreds);
    await localStore.saveLocalCredentials(nextCreds);
  };

  const handleUpdatePersona = (personaId: string, patch: Partial<Persona>) => {
    const now = Date.now();
    setWorkspace((prev) => ({
      ...prev,
      personas: prev.personas.map((p) =>
        p.id === personaId ? { ...p, ...patch, updatedAt: now } : p,
      ),
    }));
  };

  const handleCreatePersona = (
    input: Omit<Persona, 'id' | 'isBuiltin' | 'updatedAt'>,
  ) => {
    const created: Persona = {
      ...input,
      id: makeId('persona'),
      isBuiltin: false,
      updatedAt: Date.now(),
    };
    setWorkspace((prev) => ({
      ...prev,
      personas: [...prev.personas, created],
    }));
  };

  const handleDeletePersona = (personaId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      personas: prev.personas.filter((p) => p.id !== personaId || p.isBuiltin),
    }));
    if (selectedPersonaId === personaId) {
      setSelectedPersonaId('editor');
    }
    showToast('已删除自定义视角');
  };

  const handleSignInFirebase = async (cfg: FirebaseConfig, email: string, password: string) => {
    try {
      const user = await firebaseSync.signIn(cfg, email, password);
      setSyncState((prev) => ({
        status: 'syncing',
        userEmail: user.email,
        lastSyncedAt: undefined,
        errorMessage: undefined,
        pendingConflicts: prev.pendingConflicts,
      }));
      try {
        const res = await firebaseSync.syncWorkspace(workspace, cfg);
        setWorkspace(res.merged);
        setExternalSyncToken((t) => t + 1);
        setSyncState((prev) => ({
          status: 'synced',
          userEmail: user.email,
          lastSyncedAt: res.syncedAt,
          errorMessage: undefined,
          pendingConflicts: prev.pendingConflicts + res.conflictsCreated,
        }));
        showToast(
          res.conflictsCreated > 0
            ? `已登录 ${user.email}，同步完成并留存 ${res.conflictsCreated} 份冲突副本`
            : `已登录 ${user.email} 并完成同步`,
        );
      } catch (syncErr) {
        const syncMsg = syncErr instanceof Error ? syncErr.message : '首次同步失败';
        setSyncState((prev) => ({
          status: 'local',
          userEmail: user.email,
          lastSyncedAt: undefined,
          errorMessage: syncMsg,
          pendingConflicts: prev.pendingConflicts,
        }));
        showToast(`已登录 ${user.email}，可稍后点击立即同步`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Firebase 登录失败';
      setSyncState((prev) => ({ ...prev, status: 'error', errorMessage: message }));
      showToast(message);
    }
  };

  const handleSignOutFirebase = async () => {
    await firebaseSync.signOut();
    setSyncState(DEFAULT_SYNC_STATE);
    showToast('已退出云同步账号');
  };

  const handleSyncNow = async () => {
    const cfg = workspace.settings.firebaseConfig;
    if (!cfg || !firebaseSync.isConfigured(cfg)) {
      showToast('请先填写并保存 Firebase 配置');
      return;
    }
    setSyncState((prev) => ({ ...prev, status: 'syncing', errorMessage: undefined }));
    try {
      const res = await firebaseSync.syncWorkspace(workspace, cfg);
      setWorkspace(res.merged);
      setExternalSyncToken((t) => t + 1);
      setSyncState((prev) => ({
        ...prev,
        status: 'synced',
        lastSyncedAt: res.syncedAt,
        pendingConflicts: prev.pendingConflicts + res.conflictsCreated,
      }));
      showToast(
        res.conflictsCreated > 0
          ? `同步完成，已无损留存 ${res.conflictsCreated} 份冲突副本`
          : '云同步完成',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : '同步失败，本地草稿已安全保留';
      setSyncState((prev) => ({ ...prev, status: 'error', errorMessage: message }));
      showToast(message);
    }
  };

  /* ------------------------------------------------------------------------ */
  /*  Render Full-Viewport Native Apple Frosted Glass Studio                  */
  /* ------------------------------------------------------------------------ */

  const anyMobileSheetOpen = device === 'mobile' && (leftOpen || rightOpen);
  const currentWordCount = activeChapter?.wordCount ?? 0;
  const crumbTitle =
    activeView === 'chapter'
      ? activeChapter?.shortTitle || activeChapter?.title || '正文'
      : activeView === 'master'
        ? '总纲'
        : activeView === 'notes'
          ? '资料库'
          : '灵感匣';

  const isDemoActiveCritique = activeChapter
    ? demoCritiqueKeys.has(`${activeChapter.id}::${selectedPersonaId}`)
    : false;

  return (
    <div
      id="app-shell"
      data-theme={workspace.settings.theme}
      data-font={workspace.settings.font}
      data-device={device}
      className="h-screen w-screen overflow-hidden flex relative select-none"
    >
      {/* Mobile Frosted Scrim */}
      {device === 'mobile' && (
        <div
          onClick={() => {
            setLeftOpen(false);
            setRightOpen(false);
          }}
          className={`fixed inset-0 z-20 transition-opacity duration-300 ${
            anyMobileSheetOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          style={{ background: 'var(--scrim)', backdropFilter: 'blur(2px)' }}
        />
      )}

      {/* LEFT SIDEBAR (Ulysses / Apple Notes Calm Borderless Tree) */}
      <Sidebar
        device={device}
        isOpen={leftOpen}
        books={workspace.books}
        activeBook={activeBook}
        chapters={bookChapters}
        annotations={bookAnnotations}
        notesCount={bookNotes.length}
        inboxCount={bookInbox.length}
        activeView={activeView}
        activeChapterId={activeChapter?.id ?? ''}
        syncState={syncState}
        onClose={() => setLeftOpen(false)}
        onSelectBook={handleSelectBook}
        onCreateBook={handleCreateBook}
        onSelectView={(view) => {
          setActiveView(view);
          if (device === 'mobile') setLeftOpen(false);
        }}
        onSelectChapter={handleSelectChapter}
        onCreateChapter={handleCreateChapter}
        onOpenSettings={() => {
          setSettingsOpen(true);
          if (device === 'mobile') setLeftOpen(false);
        }}
      />

      {/* CENTER PAPER STAGE (Recedes with depth scaling on mobile sheet open) */}
      <div
        id="canvas-stage"
        ref={stageRef}
        className={`flex-1 min-w-0 h-full flex relative overflow-hidden paper-canvas select-text ${
          anyMobileSheetOpen ? 'is-receded' : ''
        }`}
      >
        {/* Optional Desktop Split Outline Pane */}
        {device === 'desktop' && activeChapter && (
          <SplitOutlinePane
            isOpen={splitOutline}
            chapter={activeChapter}
            onClose={() => setSplitOutline(false)}
            onUpdateOutlineItems={handleUpdateOutlineItems}
          />
        )}

        {/* Paper Scroll Canvas (flows seamlessly under floating glass chrome) */}
        <div
          ref={scrollRef}
          className="flex-1 min-w-0 h-full overflow-y-auto thin-scroll relative"
        >
          <div className="pointer-events-none sticky top-0 left-0 right-0 h-14 -mb-14 z-10 edge-fade-top" />

          <div className="max-w-[660px] mx-auto px-6 sm:px-11 pt-20 sm:pt-22 pb-36">
            {activeView === 'chapter' && activeChapter ? (
              <ManuscriptEditor
                ref={editorRef}
                chapter={activeChapter}
                externalSyncToken={externalSyncToken}
                annotations={visibleAnnotations}
                activeAnnId={activeAnnId}
                cleanPaper={workspace.settings.cleanPaper}
                flashQuote={flashQuote}
                stageContainerRef={stageRef}
                onChapterMetaChange={handleChapterMetaChange}
                onContentChange={handleChapterContentChange}
                onSelectAnnotation={handleSelectAnnotationFromPaper}
                onCritiqueSelection={handleCritiqueSelection}
                onResearchSelection={handleResearchSelection}
              />
            ) : (
              <ResourceViews
                view={activeView === 'chapter' ? 'master' : activeView}
                book={activeBook}
                notes={bookNotes}
                inbox={bookInbox}
                activeChapterShortTitle={activeChapter?.shortTitle || activeChapter?.title || '当前章'}
                onUpdateBook={handleUpdateBook}
                onAddNote={handleAddNote}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
                onOpenVoiceIsland={() => setVoiceOpenSignal((n) => n + 1)}
                onAddManualInbox={handleAddManualInbox}
                onPromoteInbox={handlePromoteInbox}
                onDeleteInbox={handleDeleteInbox}
              />
            )}
          </div>

          <div className="pointer-events-none sticky bottom-0 left-0 right-0 h-16 -mt-16 z-10 edge-fade-bottom" />
        </div>

        {/* FLOATING TOP-LEFT GLASS CONTROLS */}
        <div className="absolute top-3.5 left-3.5 z-20 flex items-center gap-1.5 select-none">
          <div
            className={`glass-pill rounded-full px-1 py-1 flex items-center gap-0.5 spring-pop ${
              device === 'mobile' || !leftOpen ? 'is-open' : 'is-closed'
            }`}
          >
            <button
              type="button"
              onClick={toggleLeftDrawer}
              className="icon-btn"
              title="展开目录"
              aria-label="展开目录"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M9 4v16" />
              </svg>
            </button>
          </div>

          {device === 'desktop' && !focusMode && (
            <div className="glass-pill rounded-full px-3 py-1.5 text-xs ink-2 flex items-center gap-1.5 max-w-[210px] truncate spring-pop is-open">
              <span className="truncate">{crumbTitle}</span>
              {activeView === 'chapter' && (
                <span className="mono-num ink-3 shrink-0">
                  {currentWordCount.toLocaleString('zh-CN')}
                </span>
              )}
            </div>
          )}
        </div>

        {/* FLOATING TOP-RIGHT GLASS CLUSTER */}
        <div className="absolute top-3.5 right-3.5 z-20 flex items-center gap-1.5 select-none">
          <div className="glass-pill rounded-full px-1.5 py-1 flex items-center gap-0.5">
            {/* Split Outline (desktop only) */}
            {device === 'desktop' && (
              <button
                type="button"
                onClick={toggleSplitOutline}
                className={`icon-btn ${splitOutline ? 'is-active' : ''}`}
                title="并排细纲"
                aria-label="并排细纲"
              >
                <svg
                  className="w-[15px] h-[15px]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                >
                  <rect x="3" y="4" width="18" height="16" rx="3" />
                  <path d="M12 4v16" />
                </svg>
              </button>
            )}

            {/* Clean Paper Toggle (⌘\) */}
            <button
              type="button"
              onClick={toggleCleanPaper}
              className={`icon-btn ${workspace.settings.cleanPaper ? 'is-active' : ''}`}
              title="净纸模式：隐去红笔 (⌘\)"
              aria-label="净纸模式"
            >
              <svg
                className="w-[15px] h-[15px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
                <circle cx="12" cy="12" r="2.6" />
              </svg>
            </button>

            {/* Focus Mode (desktop only) */}
            {device === 'desktop' && (
              <button
                type="button"
                onClick={toggleFocusMode}
                className={`icon-btn ${focusMode ? 'is-active' : ''}`}
                title="专注模式"
                aria-label="专注模式"
              >
                <svg
                  className="w-[15px] h-[15px]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                >
                  <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                </svg>
              </button>
            )}

            {/* More Overflow (Appearance, Snapshots, Export, Read-Aloud) */}
            <button
              ref={moreBtnRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMoreOpen((prev) => !prev);
              }}
              className={`icon-btn ${moreOpen ? 'is-active' : ''}`}
              title="外观、快照、导出与朗读"
              aria-label="更多选项"
            >
              <svg
                className="w-[15px] h-[15px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <circle cx="6" cy="12" r="1" />
                <circle cx="12" cy="12" r="1" />
                <circle cx="18" cy="12" r="1" />
              </svg>
            </button>
          </div>

          {/* Right Inspector Toggle Pill */}
          <button
            type="button"
            onClick={toggleRightDrawer}
            className="glass-pill tactile rounded-full px-3 py-1.5 flex items-center gap-1.5 text-xs ink"
          >
            <span
              className="w-[6px] h-[6px] rounded-full transition-opacity duration-200"
              style={{
                background: 'var(--vermilion)',
                opacity: hasOpenAnnotations ? 1 : 0.22,
              }}
            />
            <span>审稿</span>
          </button>

          {/* Top-Right Overflow Popover */}
          <MorePopover
            isOpen={moreOpen}
            theme={workspace.settings.theme}
            font={workspace.settings.font}
            currentWordCount={currentWordCount}
            snapshots={activeChapterSnapshots}
            readAloudSupported={readAloud.supported}
            isReadingAloud={readAloud.isSpeaking}
            onChangeTheme={(theme) => updateSettings({ theme })}
            onChangeFont={(font) => updateSettings({ font })}
            onCreateManualSnapshot={() => void handleCreateManualSnapshot()}
            onRestoreSnapshot={handleRestoreSnapshot}
            onExport={(fmt) => void handleExportChapter(fmt)}
            onToggleReadAloud={handleToggleReadAloud}
            onClose={() => setMoreOpen(false)}
          />
        </div>

        {/* DESKTOP FLOATING BOTTOM GLASS BAR */}
        {device === 'desktop' && voicePhase === 'hidden' && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 glass-pill rounded-full px-2 py-1.5 flex items-center gap-1 text-xs select-none">
            <span className="mono-num ink-3 pl-2.5 pr-1.5 whitespace-nowrap">
              {currentWordCount.toLocaleString('zh-CN')} 字
            </span>
            <span
              className="w-px h-3.5"
              style={{ background: 'var(--hairline-strong)' }}
            />
            <button
              type="button"
              onClick={() => setVoiceOpenSignal((n) => n + 1)}
              className="tactile flex items-center gap-1.5 px-3 py-1.5 rounded-full font-medium"
              style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
            >
              <svg
                className="w-3.5 h-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
              <span>口述</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSpotlightPrefill('');
                setSpotlightOpen(true);
              }}
              className="tactile flex items-center gap-1.5 px-2.5 py-1.5 rounded-full ink-2 hover:ink"
            >
              <svg
                className="w-3.5 h-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span>考据</span>
              <span className="mono-num ink-3">⌘K</span>
            </button>
          </div>
        )}

        {/* ANDROID / MOBILE LIQUID GLASS FLOATING CAPSULE */}
        {device === 'mobile' && voicePhase === 'hidden' && (
          <div className="absolute mobile-safe-bottom left-1/2 -translate-x-1/2 z-20 glass-pill rounded-full px-2 py-1.5 flex items-center gap-1 select-none">
            <button
              type="button"
              onClick={toggleLeftDrawer}
              className="tactile px-3.5 py-2 rounded-full ink-2 flex items-center justify-center"
              aria-label="目录"
            >
              <svg
                className="w-[18px] h-[18px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <path d="M4 7h16M4 12h11M4 17h14" />
              </svg>
            </button>

            <button
              type="button"
              onClick={() => setVoiceOpenSignal((n) => n + 1)}
              className="tactile mx-0.5 px-5 py-2.5 rounded-full flex items-center gap-1.5 text-xs font-medium"
              style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
              <span>口述</span>
            </button>

            <button
              type="button"
              onClick={toggleRightDrawer}
              className="tactile px-3.5 py-2 rounded-full ink-2 relative flex items-center justify-center"
              aria-label="审稿"
            >
              <svg
                className="w-[18px] h-[18px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              {hasOpenAnnotations && (
                <span
                  className="absolute top-1.5 right-2.5 w-1.5 h-1.5 rounded-full"
                  style={{ background: 'var(--vermilion)' }}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSpotlightPrefill('');
                setSpotlightOpen(true);
              }}
              className="tactile px-3.5 py-2 rounded-full ink-2 flex items-center justify-center"
              aria-label="考据"
            >
              <svg
                className="w-[18px] h-[18px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
            </button>
          </div>
        )}

        {/* DYNAMIC-ISLAND MORPHING VOICE PILL -> 3-TIER POLISHING SHEET */}
        <VoiceIsland
          openSignal={voiceOpenSignal}
          notes={bookNotes}
          routing={workspace.settings.routing}
          credentials={credentials}
          onPhaseChange={setVoicePhase}
          onInsertToManuscript={handleInsertVoiceToManuscript}
          onSaveToInbox={handleSaveToInbox}
          onNotify={showToast}
        />

        {/* SUBTLE FROSTED TOAST */}
        <div
          role="status"
          aria-live="polite"
          className={`glass-popover spring-pop ${
            toastMsg ? 'is-open' : 'is-closed'
          } absolute left-1/2 -translate-x-1/2 bottom-20 z-50 px-4 py-2 rounded-full text-xs ink whitespace-nowrap pointer-events-none select-none`}
        >
          {toastMsg ?? ''}
        </div>
      </div>

      {/* RIGHT EDITORIAL INSPECTOR (Borderless Craft / Apple Pages Margin Notes) */}
      <EditorialInspector
        device={device}
        isOpen={rightOpen}
        mode={inspectorMode}
        personas={personas}
        selectedPersonaId={selectedPersonaId}
        critiqueSummary={activeCritiqueSummary}
        annotations={visibleAnnotations}
        activeAnnId={activeAnnId}
        outlineQuestions={activeOutlineQuestions}
        chatMessages={activeChatMessages}
        contextSelection={contextSelection}
        replyChip={replyChip}
        isRunningCritique={isRunningCritique}
        isRunningOutline={isRunningOutline}
        isSendingChat={isSendingChat}
        isDemoResult={isDemoActiveCritique}
        onClose={() => setRightOpen(false)}
        onChangeMode={setInspectorMode}
        onSelectPersona={setSelectedPersonaId}
        onRunCritique={() => void handleRunCritique()}
        onRunOutlineDebate={() => void handleRunOutlineDebate()}
        onJumpToAnnotation={handleJumpToAnnotation}
        onToggleResolveAnnotation={handleToggleResolveAnnotation}
        onReplyToAnnotation={handleReplyToAnnotation}
        onAdoptOutlineQuestion={handleAdoptOutlineQuestion}
        onToggleContext={(key) =>
          setContextSelection((prev) => ({ ...prev, [key]: !prev[key] }))
        }
        onClearReplyChip={() => setReplyChip(null)}
        onQuickSelectionCritique={(quote) => void handleQuickSelectionCritique(quote)}
        onSendChat={(text) => void handleSendChat(text)}
      />

      {/* SPOTLIGHT ⌘K RESEARCH OVERLAY */}
      <SpotlightResearch
        isOpen={spotlightOpen}
        prefillQuery={spotlightPrefill}
        autoRunToken={spotlightAutoToken}
        routing={workspace.settings.routing}
        credentials={credentials}
        onClose={() => setSpotlightOpen(false)}
        onSaveToNotes={handleSaveResearchNote}
      />

      {/* SETTINGS & E2EE VAULT MODAL */}
      <SettingsVaultModal
        isOpen={settingsOpen}
        settings={workspace.settings}
        credentials={credentials}
        personas={personas}
        syncState={syncState}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onUpdateRouting={updateRouting}
        onSaveCredentials={handleSaveCredentials}
        onUpdatePersona={handleUpdatePersona}
        onCreatePersona={handleCreatePersona}
        onDeletePersona={handleDeletePersona}
        onSignInFirebase={handleSignInFirebase}
        onSignOutFirebase={handleSignOutFirebase}
        onSyncNow={handleSyncNow}
        onNotify={showToast}
      />
    </div>
  );
}

export default App;
