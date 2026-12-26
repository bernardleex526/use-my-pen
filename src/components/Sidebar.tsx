import { useMemo, useState } from 'react';
import type {
  Annotation,
  Book,
  Chapter,
  SidebarView,
  SyncState,
} from '@/types/domain';
import type { DeviceKind } from '@/hooks/useResponsiveDevice';

interface SidebarProps {
  device: DeviceKind;
  isOpen: boolean;
  books: Book[];
  activeBook: Book;
  chapters: Chapter[];
  annotations: Annotation[];
  notesCount: number;
  inboxCount: number;
  activeView: SidebarView;
  activeChapterId: string;
  syncState: SyncState;
  onClose: () => void;
  onSelectBook: (bookId: string) => void;
  onCreateBook: (title: string) => void;
  onSelectView: (view: Exclude<SidebarView, 'chapter'>) => void;
  onSelectChapter: (chapterId: string) => void;
  onCreateChapter: () => void;
  onOpenSettings: () => void;
}

const SYNC_LABELS: Record<SyncState['status'], string> = {
  local: '仅存本机',
  syncing: '正在同步…',
  synced: '已同步',
  offline: '离线暂存',
  error: '同步异常',
};

export function Sidebar({
  device,
  isOpen,
  books,
  activeBook,
  chapters,
  annotations,
  notesCount,
  inboxCount,
  activeView,
  activeChapterId,
  syncState,
  onClose,
  onSelectBook,
  onCreateBook,
  onSelectView,
  onSelectChapter,
  onCreateChapter,
  onOpenSettings,
}: SidebarProps) {
  const [bookMenuOpen, setBookMenuOpen] = useState(false);
  const [newBookTitle, setNewBookTitle] = useState('');

  const openChapterIds = useMemo(() => {
    const set = new Set<string>();
    for (const ann of annotations) {
      if (ann.status === 'open') {
        set.add(ann.chapterId);
      }
    }
    return set;
  }, [annotations]);

  // Preserve chapter sortOrder and group contiguous/named volumes calmly
  const volumeGroups = useMemo(() => {
    const sorted = [...chapters]
      .filter((c) => !c.deletedAt)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const groups: Array<{ volume: string; items: Chapter[] }> = [];
    for (const ch of sorted) {
      const vol = ch.volumeLabel.trim() || '正文卷';
      const last = groups[groups.length - 1];
      if (last && last.volume === vol) {
        last.items.push(ch);
      } else {
        groups.push({ volume: vol, items: [ch] });
      }
    }
    return groups;
  }, [chapters]);

  const syncDotStyle = (): React.CSSProperties => {
    switch (syncState.status) {
      case 'synced':
        return { background: 'var(--sage)' };
      case 'syncing':
        return { background: 'var(--sage)', opacity: 0.65 };
      case 'error':
        return { background: 'var(--vermilion)' };
      default:
        return { background: 'var(--ink-3)', opacity: 0.6 };
    }
  };

  const asideClass =
    device === 'mobile'
      ? `drawer-left-mobile glass-pane-left ${isOpen ? 'is-open' : 'is-closed'}`
      : `drawer-left-desktop glass-pane-left shrink-0 h-full z-30 ${isOpen ? '' : 'is-closed'}`;

  const handleAddBook = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newBookTitle.trim();
    if (!title) return;
    onCreateBook(title);
    setNewBookTitle('');
    setBookMenuOpen(false);
  };

  return (
    <aside aria-label="书目目录" className={asideClass}>
      <div className={device === 'mobile' ? 'w-full h-full flex flex-col' : 'w-[248px] h-full flex flex-col'}>
        {/* Quiet top window header */}
        <div
          data-tauri-drag-region=""
          className="shrink-0 h-12 px-4 flex items-center justify-between"
        >
          <span className="text-[11px] tracking-[0.18em] ink-3 select-none">执笔</span>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn"
            title="收起侧栏"
            aria-label="收起侧栏"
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

        {/* Book Title & Quiet Book Switcher */}
        <div className="px-4 pt-1 pb-3 relative">
          <button
            type="button"
            onClick={() => setBookMenuOpen((prev) => !prev)}
            className="group w-full flex items-center justify-between gap-2 text-left tactile rounded-lg py-0.5"
            title="切换或新建书目"
          >
            <span className="serif-face text-[18px] font-semibold ink tracking-wide truncate">
              {activeBook.title}
            </span>
            <svg
              className={`w-3.5 h-3.5 ink-3 shrink-0 transition-transform duration-200 ${
                bookMenuOpen ? 'rotate-180' : 'opacity-60 group-hover:opacity-100'
              }`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          {bookMenuOpen && (
            <div className="glass-popover mt-2 rounded-2xl p-2 space-y-1 text-xs relative z-20">
              {books
                .filter((b) => !b.deletedAt)
                .map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      onSelectBook(b.id);
                      setBookMenuOpen(false);
                    }}
                    className={`sidebar-row ${b.id === activeBook.id ? 'is-active' : ''}`}
                  >
                    <span className="truncate serif-face text-[13px]">{b.title}</span>
                    {b.id === activeBook.id && <span className="ink-sage">✓</span>}
                  </button>
                ))}
              <form
                onSubmit={handleAddBook}
                className="pt-1.5 mt-1 flex items-center gap-1"
                style={{ borderTop: '1px solid var(--hairline)' }}
              >
                <input
                  type="text"
                  value={newBookTitle}
                  onChange={(e) => setNewBookTitle(e.target.value)}
                  placeholder="新建书名……"
                  className="flex-1 min-w-0 bg-transparent px-2 py-1 text-xs ink outline-none"
                />
                <button
                  type="submit"
                  className="tactile px-2 py-1 rounded-lg ink-2 hover:ink"
                  style={{ background: 'var(--sidebar-row-hover)' }}
                >
                  新建
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Calm Borderless Tree Navigation */}
        <nav className="flex-1 min-h-0 overflow-y-auto thin-scroll px-2.5 pb-4 space-y-5">
          {/* Book-level shortcuts */}
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => onSelectView('master')}
              className={`sidebar-row ${activeView === 'master' ? 'is-active' : ''}`}
            >
              <span className="flex items-center gap-2">
                <svg
                  className="w-3.5 h-3.5 ink-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                >
                  <path d="M4 6h16M4 12h10M4 18h14" />
                </svg>
                <span>总纲</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onSelectView('notes')}
              className={`sidebar-row ${activeView === 'notes' ? 'is-active' : ''}`}
            >
              <span className="flex items-center gap-2">
                <svg
                  className="w-3.5 h-3.5 ink-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                >
                  <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Z" />
                  <path d="M5 17a3 3 0 0 1 3-3h11" />
                </svg>
                <span>资料库</span>
              </span>
              <span className="mono-num text-xs ink-3">{notesCount}</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectView('inbox')}
              className={`sidebar-row ${activeView === 'inbox' ? 'is-active' : ''}`}
            >
              <span className="flex items-center gap-2">
                <svg
                  className="w-3.5 h-3.5 ink-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                >
                  <path d="M4 13h4l2 3h4l2-3h4" />
                  <path d="M5.5 6h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5l2.5-7Z" />
                </svg>
                <span>灵感匣</span>
              </span>
              <span className="mono-num text-xs ink-3">{inboxCount}</span>
            </button>
          </div>

          {/* Hairline + Volumes & Chapters */}
          <div className="pt-3 space-y-4" style={{ borderTop: '1px solid var(--hairline)' }}>
            {volumeGroups.map((group) => (
              <div key={group.volume} className="space-y-1">
                <div className="px-2.5 pb-1 text-xs ink-3 tracking-wide truncate">
                  {group.volume}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((ch) => {
                    const isActive = activeView === 'chapter' && activeChapterId === ch.id;
                    const hasOpen = openChapterIds.has(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => onSelectChapter(ch.id)}
                        className={`sidebar-row ${isActive ? 'is-active' : ''}`}
                      >
                        <span className="truncate">{ch.shortTitle || ch.title}</span>
                        {hasOpen && (
                          <span
                            className="w-[5px] h-[5px] rounded-full shrink-0"
                            style={{ background: 'var(--vermilion)' }}
                            title="有未消化批注"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Quiet + 新章 action */}
            <button
              type="button"
              onClick={onCreateChapter}
              className="sidebar-row ink-3 hover:ink text-xs"
            >
              <span className="flex items-center gap-1.5">
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
                <span>新章</span>
              </span>
            </button>
          </div>
        </nav>

        {/* Quiet Bottom Sync Indicator + Settings & Vault */}
        <div
          className="shrink-0 px-4 py-3 flex items-center justify-between text-xs ink-3"
          style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <span
            className="flex items-center gap-1.5 truncate"
            title={syncState.errorMessage || SYNC_LABELS[syncState.status]}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                syncState.status === 'syncing' ? 'rec-dot' : ''
              }`}
              style={syncDotStyle()}
            />
            <span className="truncate">{SYNC_LABELS[syncState.status]}</span>
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="hover:opacity-80 ink-2 tactile shrink-0"
          >
            设置与密钥
          </button>
        </div>
      </div>
    </aside>
  );
}
