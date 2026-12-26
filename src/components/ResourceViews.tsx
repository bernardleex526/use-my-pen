import { useMemo, useState } from 'react';
import type {
  Book,
  InboxItem,
  ReferenceNote,
  ReferenceNoteCategory,
  SidebarView,
} from '@/types/domain';

interface ResourceViewsProps {
  view: Exclude<SidebarView, 'chapter'>;
  book: Book;
  notes: ReferenceNote[];
  inbox: InboxItem[];
  activeChapterShortTitle: string;
  onUpdateBook: (patch: Partial<Pick<Book, 'title' | 'subtitle' | 'masterOutline' | 'masterBeats'>>) => void;
  onAddNote: (note: Pick<ReferenceNote, 'category' | 'title' | 'body' | 'sourceLabel' | 'sourceUrl'>) => void;
  onUpdateNote: (id: string, patch: Partial<Pick<ReferenceNote, 'category' | 'title' | 'body' | 'sourceLabel' | 'sourceUrl'>>) => void;
  onDeleteNote: (id: string) => void;
  onOpenVoiceIsland: () => void;
  onAddManualInbox: (text: string) => void;
  onPromoteInbox: (id: string) => void;
  onDeleteInbox: (id: string) => void;
}

const CATEGORY_LABELS: Record<ReferenceNoteCategory, string> = {
  character: '人物',
  world: '世界观',
  research: '考据',
};

function formatCalmTime(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (isToday) return `今日 ${hh}:${mm}`;

  const yesterday = new Date(now.getTime() - 86_400_000);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return `昨日 ${hh}:${mm}`;

  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`;
}

export function ResourceViews({
  view,
  book,
  notes,
  inbox,
  activeChapterShortTitle,
  onUpdateBook,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onOpenVoiceIsland,
  onAddManualInbox,
  onPromoteInbox,
  onDeleteInbox,
}: ResourceViewsProps) {
  // Master outline local add input
  const [newBeat, setNewBeat] = useState('');

  // Reference notes state
  const [categoryFilter, setCategoryFilter] = useState<'all' | ReferenceNoteCategory>('all');
  const [addingNote, setAddingNote] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteForm, setNoteForm] = useState<{
    category: ReferenceNoteCategory;
    title: string;
    body: string;
    sourceLabel: string;
    sourceUrl: string;
  }>({
    category: 'character',
    title: '',
    body: '',
    sourceLabel: '',
    sourceUrl: '',
  });

  // Inbox manual entry state
  const [addingManualInbox, setAddingManualInbox] = useState(false);
  const [manualInboxText, setManualInboxText] = useState('');

  const visibleNotes = useMemo(() => {
    const active = notes.filter((n) => !n.deletedAt);
    if (categoryFilter === 'all') return active;
    return active.filter((n) => n.category === categoryFilter);
  }, [notes, categoryFilter]);

  const activeInbox = useMemo(
    () => inbox.filter((i) => !i.deletedAt).sort((a, b) => b.createdAt - a.createdAt),
    [inbox],
  );

  /* ----------------------------- 总纲 VIEW ----------------------------- */
  if (view === 'master') {
    const handleAddBeat = (e: React.FormEvent) => {
      e.preventDefault();
      const text = newBeat.trim();
      if (!text) return;
      onUpdateBook({ masterBeats: [...book.masterBeats, text] });
      setNewBeat('');
    };

    return (
      <section className="space-y-8">
        <header>
          <div className="text-xs tracking-[0.2em] ink-3 mb-2">全书主干</div>
          <h1 className="m-font text-[26px] sm:text-[28px] font-semibold ink">总纲</h1>
        </header>

        <div className="space-y-3">
          <input
            type="text"
            value={book.subtitle}
            onChange={(e) => onUpdateBook({ subtitle: e.target.value })}
            placeholder="一句话题记或副题……"
            aria-label="副题"
            className="w-full bg-transparent text-xs tracking-wide ink-3 outline-none"
          />
          <textarea
            value={book.masterOutline}
            onChange={(e) => onUpdateBook({ masterOutline: e.target.value })}
            rows={4}
            placeholder="写下全书核心命题、人物困境与不可逆的命运主轴……"
            aria-label="全书主干命题"
            className="w-full bg-transparent m-font text-[17px] sm:text-[17.5px] leading-[1.95] ink outline-none resize-y"
          />
        </div>

        <div className="space-y-4 pt-6" style={{ borderTop: '1px solid var(--hairline)' }}>
          <div className="text-xs tracking-[0.18em] ink-3">结构节拍</div>
          <div className="space-y-3">
            {book.masterBeats.map((beat, idx) => (
              <div key={`mbeat-${idx}`} className="group flex items-start gap-3">
                <span className="mono-num text-xs ink-3 pt-2 shrink-0">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <textarea
                  value={beat}
                  onChange={(e) => {
                    const next = book.masterBeats.map((b, i) => (i === idx ? e.target.value : b));
                    onUpdateBook({ masterBeats: next });
                  }}
                  rows={Math.max(2, Math.ceil(beat.length / 32))}
                  aria-label={`结构节拍 ${idx + 1}`}
                  className="flex-1 min-w-0 bg-transparent m-font text-[16px] leading-[1.9] ink-2 focus:ink outline-none resize-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdateBook({
                      masterBeats: book.masterBeats.filter((_, i) => i !== idx),
                    })
                  }
                  className="opacity-0 group-hover:opacity-70 hover:!opacity-100 ink-3 hover:ink-vermilion text-xs pt-2 shrink-0 tactile"
                  title="删除节拍"
                >
                  移除
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddBeat} className="pt-2 flex items-center gap-2">
            <input
              type="text"
              value={newBeat}
              onChange={(e) => setNewBeat(e.target.value)}
              placeholder="+ 追加一条全书节拍……"
              className="flex-1 min-w-0 bg-transparent text-sm ink-2 outline-none py-1.5"
            />
            {newBeat.trim() && (
              <button
                type="submit"
                className="tactile px-3 py-1 rounded-full text-xs font-medium"
                style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
              >
                加入
              </button>
            )}
          </form>
        </div>
      </section>
    );
  }

  /* ----------------------------- 资料库 VIEW ----------------------------- */
  if (view === 'notes') {
    const startCreate = () => {
      setEditingNoteId(null);
      setNoteForm({
        category: categoryFilter === 'all' ? 'character' : categoryFilter,
        title: '',
        body: '',
        sourceLabel: '',
        sourceUrl: '',
      });
      setAddingNote(true);
    };

    const startEdit = (note: ReferenceNote) => {
      setAddingNote(false);
      setEditingNoteId(note.id);
      setNoteForm({
        category: note.category,
        title: note.title,
        body: note.body,
        sourceLabel: note.sourceLabel ?? '',
        sourceUrl: note.sourceUrl ?? '',
      });
    };

    const submitNoteForm = (e: React.FormEvent) => {
      e.preventDefault();
      if (!noteForm.title.trim() || !noteForm.body.trim()) return;
      const payload = {
        category: noteForm.category,
        title: noteForm.title.trim(),
        body: noteForm.body.trim(),
        sourceLabel: noteForm.sourceLabel.trim() || undefined,
        sourceUrl: noteForm.sourceUrl.trim() || undefined,
      };
      if (editingNoteId) {
        onUpdateNote(editingNoteId, payload);
        setEditingNoteId(null);
      } else {
        onAddNote(payload);
        setAddingNote(false);
      }
    };

    return (
      <section className="space-y-8">
        <header className="flex items-end justify-between gap-4">
          <div>
            <div className="text-xs tracking-[0.2em] ink-3 mb-2">人物、世界观与考据</div>
            <h1 className="m-font text-[26px] sm:text-[28px] font-semibold ink">资料库</h1>
          </div>
          <button
            type="button"
            onClick={startCreate}
            className="tactile px-3.5 py-1.5 rounded-full text-xs font-medium"
            style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
          >
            新词条
          </button>
        </header>

        {/* Subtle Category Filter */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ['all', '全部'],
              ['character', '人物'],
              ['world', '世界观'],
              ['research', '考据'],
            ] as const
          ).map(([key, label]) => {
            const active = categoryFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                className={`tactile px-3 py-1 rounded-full ${active ? 'ink font-medium' : 'ink-3 hover:ink-2'}`}
                style={{
                  background: active ? 'var(--sidebar-row-active)' : 'transparent',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Inline Creation Form */}
        {addingNote && (
          <form
            onSubmit={submitNoteForm}
            className="glass-popover rounded-2xl p-4 space-y-3 text-xs"
          >
            <div className="flex items-center gap-2">
              {(['character', 'world', 'research'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setNoteForm((prev) => ({ ...prev, category: cat }))}
                  className={`tactile px-2.5 py-1 rounded-full ${
                    noteForm.category === cat ? 'ink font-medium' : 'ink-3'
                  }`}
                  style={{
                    background:
                      noteForm.category === cat ? 'var(--sidebar-row-active)' : 'var(--sidebar-row-hover)',
                  }}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={noteForm.title}
              onChange={(e) => setNoteForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="词条名称（如人物名、地名、器物）"
              className="calm-input"
              autoFocus
            />
            <textarea
              value={noteForm.body}
              onChange={(e) => setNoteForm((prev) => ({ ...prev, body: e.target.value }))}
              rows={3}
              placeholder="设定要点或考据摘要……"
              className="calm-input resize-y leading-relaxed"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={noteForm.sourceLabel}
                onChange={(e) => setNoteForm((prev) => ({ ...prev, sourceLabel: e.target.value }))}
                placeholder="出处名称（可选）"
                className="calm-input"
              />
              <input
                type="url"
                value={noteForm.sourceUrl}
                onChange={(e) => setNoteForm((prev) => ({ ...prev, sourceUrl: e.target.value }))}
                placeholder="来源链接 https://（可选）"
                className="calm-input"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAddingNote(false)}
                className="tactile px-3 py-1.5 rounded-full ink-3 hover:ink"
              >
                取消
              </button>
              <button
                type="submit"
                className="tactile px-3.5 py-1.5 rounded-full font-medium"
                style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
              >
                保存词条
              </button>
            </div>
          </form>
        )}

        {/* Hairline-divided Calm Notes List */}
        <div>
          {visibleNotes.length === 0 ? (
            <p className="text-sm ink-3 py-8">此分类下暂无词条。</p>
          ) : (
            visibleNotes.map((note, idx) => {
              const isEditing = editingNoteId === note.id;
              return (
                <div
                  key={note.id}
                  className="py-5 space-y-1.5 group"
                  style={idx > 0 ? { borderTop: '1px solid var(--hairline)' } : undefined}
                >
                  {isEditing ? (
                    <form onSubmit={submitNoteForm} className="space-y-2.5 text-xs">
                      <div className="flex items-center gap-2">
                        {(['character', 'world', 'research'] as const).map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setNoteForm((prev) => ({ ...prev, category: cat }))}
                            className={`tactile px-2.5 py-1 rounded-full ${
                              noteForm.category === cat ? 'ink font-medium' : 'ink-3'
                            }`}
                            style={{
                              background:
                                noteForm.category === cat
                                  ? 'var(--sidebar-row-active)'
                                  : 'var(--sidebar-row-hover)',
                            }}
                          >
                            {CATEGORY_LABELS[cat]}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={noteForm.title}
                        onChange={(e) => setNoteForm((prev) => ({ ...prev, title: e.target.value }))}
                        className="calm-input"
                      />
                      <textarea
                        value={noteForm.body}
                        onChange={(e) => setNoteForm((prev) => ({ ...prev, body: e.target.value }))}
                        rows={3}
                        className="calm-input resize-y leading-relaxed"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={noteForm.sourceLabel}
                          onChange={(e) =>
                            setNoteForm((prev) => ({ ...prev, sourceLabel: e.target.value }))
                          }
                          placeholder="出处名称（可选）"
                          className="calm-input"
                        />
                        <input
                          type="url"
                          value={noteForm.sourceUrl}
                          onChange={(e) =>
                            setNoteForm((prev) => ({ ...prev, sourceUrl: e.target.value }))
                          }
                          placeholder="来源链接（可选）"
                          className="calm-input"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingNoteId(null)}
                          className="tactile px-3 py-1 rounded-full ink-3 hover:ink"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          className="tactile px-3.5 py-1 rounded-full font-medium"
                          style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                        >
                          完成
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-baseline justify-between gap-3">
                        <h2 className="serif-face text-[17px] font-semibold ink">{note.title}</h2>
                        <div className="flex items-center gap-3 text-xs">
                          <span className="ink-3">{CATEGORY_LABELS[note.category]}</span>
                          <button
                            type="button"
                            onClick={() => startEdit(note)}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 ink-3 hover:ink tactile"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteNote(note.id)}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 ink-3 hover:ink-vermilion tactile"
                          >
                            删除
                          </button>
                        </div>
                      </div>
                      <p className="text-[14.5px] leading-[1.85] ink-2 whitespace-pre-wrap">
                        {note.body}
                      </p>
                      {(note.sourceLabel || note.sourceUrl) && (
                        <div className="text-xs ink-3 pt-1">
                          {note.sourceUrl ? (
                            <a
                              href={note.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:ink-2 underline decoration-dotted underline-offset-4"
                            >
                              ↗ {note.sourceLabel || note.sourceUrl}
                            </a>
                          ) : (
                            <span>↗ {note.sourceLabel}</span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  }

  /* ----------------------------- 灵感匣 VIEW ----------------------------- */
  const handleManualInboxSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualInboxText.trim();
    if (!cleaned) return;
    onAddManualInbox(cleaned);
    setManualInboxText('');
    setAddingManualInbox(false);
  };

  return (
    <section className="space-y-8">
      <header className="flex items-end justify-between gap-4">
        <div>
          <div className="text-xs tracking-[0.2em] ink-3 mb-2">随手口述与残句</div>
          <h1 className="m-font text-[26px] sm:text-[28px] font-semibold ink">灵感匣</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAddingManualInbox((prev) => !prev)}
            className="tactile px-3 py-1.5 rounded-full text-xs ink-2 hover:ink"
            style={{ background: 'var(--sidebar-row-hover)' }}
          >
            手记
          </button>
          <button
            type="button"
            onClick={onOpenVoiceIsland}
            className="tactile px-3.5 py-1.5 rounded-full text-xs font-medium"
            style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
          >
            记一段
          </button>
        </div>
      </header>

      {addingManualInbox && (
        <form
          onSubmit={handleManualInboxSubmit}
          className="glass-popover rounded-2xl p-4 space-y-3 text-xs"
        >
          <textarea
            value={manualInboxText}
            onChange={(e) => setManualInboxText(e.target.value)}
            rows={3}
            placeholder="记下一句台词、一个意象或一段零碎构思……"
            className="calm-input m-font text-[15px] leading-relaxed resize-y"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddingManualInbox(false)}
              className="tactile px-3 py-1.5 rounded-full ink-3 hover:ink"
            >
              取消
            </button>
            <button
              type="submit"
              className="tactile px-3.5 py-1.5 rounded-full font-medium"
              style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
            >
              收入灵感匣
            </button>
          </div>
        </form>
      )}

      <div>
        {activeInbox.length === 0 ? (
          <p className="text-sm ink-3 py-8">灵感匣空空如也。散步或构思时，随时点「记一段」留存。</p>
        ) : (
          activeInbox.map((item, idx) => (
            <div
              key={item.id}
              className="py-5 space-y-2 group"
              style={idx > 0 ? { borderTop: '1px solid var(--hairline)' } : undefined}
            >
              <div className="flex items-center justify-between gap-3 text-xs ink-3">
                <span className="mono-num">
                  {formatCalmTime(item.createdAt)} · {item.via}
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => onPromoteInbox(item.id)}
                    className="ink-2 hover:ink font-medium tactile"
                    title={`移入「${activeChapterShortTitle}」末尾`}
                  >
                    移入当前章
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteInbox(item.id)}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 ink-3 hover:ink-vermilion tactile"
                  >
                    删除
                  </button>
                </div>
              </div>
              <p className="m-font text-[16.5px] leading-[1.9] ink whitespace-pre-wrap">
                {item.text}
              </p>
              {item.rawTranscript && item.rawTranscript !== item.text && (
                <details className="text-xs ink-3 pt-1">
                  <summary className="cursor-pointer select-none hover:ink-2">查看口述原音稿</summary>
                  <p className="mt-1.5 leading-relaxed ink-3">{item.rawTranscript}</p>
                </details>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
