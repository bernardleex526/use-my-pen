import { useState } from 'react';
import type { Chapter } from '@/types/domain';

interface SplitOutlinePaneProps {
  isOpen: boolean;
  chapter: Chapter;
  onClose: () => void;
  onUpdateOutlineItems: (items: string[]) => void;
}

/**
 * Calm optional desktop split outline pane docked immediately to the left of the paper.
 * Allows writers to review, edit, reorder or add chapter beats beside the live manuscript.
 */
export function SplitOutlinePane({
  isOpen,
  chapter,
  onClose,
  onUpdateOutlineItems,
}: SplitOutlinePaneProps) {
  const [draftBeat, setDraftBeat] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftBeat.trim();
    if (!cleaned) return;
    onUpdateOutlineItems([...chapter.outlineItems, cleaned]);
    setDraftBeat('');
  };

  const handleRemove = (index: number) => {
    onUpdateOutlineItems(chapter.outlineItems.filter((_, idx) => idx !== index));
  };

  const handleEdit = (index: number, value: string) => {
    const next = chapter.outlineItems.map((item, idx) => (idx === index ? value : item));
    onUpdateOutlineItems(next);
  };

  return (
    <div
      aria-label="本章细纲"
      className={`split-outline-desktop glass-pane-left shrink-0 h-full z-10 ${
        isOpen ? '' : 'is-closed'
      }`}
    >
      <div className="w-[268px] h-full flex flex-col pt-14 px-5 pb-6 overflow-y-auto thin-scroll">
        <div className="flex items-center justify-between mb-4">
          <span className="text-xs font-medium ink-3 tracking-widest">本章细纲</span>
          <button
            type="button"
            onClick={onClose}
            className="text-xs ink-3 hover:ink tactile"
          >
            收起
          </button>
        </div>

        <div className="serif-face text-[15px] font-semibold ink mb-3">
          {chapter.shortTitle || chapter.title}
        </div>

        <div className="space-y-3 text-[13px] leading-relaxed ink-2 flex-1">
          {chapter.outlineItems.length === 0 ? (
            <p className="text-xs ink-3 leading-relaxed">
              暂未记入细纲。可在此随手写下节拍，或在右栏「推演」中采纳要点。
            </p>
          ) : (
            chapter.outlineItems.map((item, idx) => (
              <div key={`${chapter.id}-beat-${idx}`} className="group flex items-start gap-2.5">
                <span className="mono-num text-xs ink-3 shrink-0 pt-1">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <textarea
                  value={item}
                  onChange={(e) => handleEdit(idx, e.target.value)}
                  rows={Math.max(2, Math.ceil(item.length / 15))}
                  aria-label={`细纲第 ${idx + 1} 条`}
                  className="flex-1 min-w-0 bg-transparent text-[13px] leading-[1.7] ink-2 outline-none resize-none focus:ink"
                />
                <button
                  type="button"
                  onClick={() => handleRemove(idx)}
                  className="opacity-0 group-hover:opacity-70 hover:!opacity-100 ink-3 hover:ink-vermilion text-xs pt-1 shrink-0 tactile"
                  title="移除此条"
                  aria-label="移除细纲条目"
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={handleAdd}
          className="pt-4 mt-4 flex items-center gap-1.5"
          style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <input
            type="text"
            value={draftBeat}
            onChange={(e) => setDraftBeat(e.target.value)}
            placeholder="+ 记一条本章细纲……"
            className="flex-1 min-w-0 bg-transparent text-xs ink outline-none py-1"
          />
          {draftBeat.trim() && (
            <button
              type="submit"
              className="tactile text-xs px-2 py-0.5 rounded-full ink-sage"
              style={{ background: 'var(--sage-soft)' }}
            >
              加入
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
