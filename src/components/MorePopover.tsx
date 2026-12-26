import { useState } from 'react';
import type {
  ExportFormat,
  FontMode,
  RevisionSnapshot,
  ThemeMode,
} from '@/types/domain';

interface MorePopoverProps {
  isOpen: boolean;
  theme: ThemeMode;
  font: FontMode;
  currentWordCount: number;
  snapshots: RevisionSnapshot[];
  readAloudSupported: boolean;
  isReadingAloud: boolean;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeFont: (font: FontMode) => void;
  onCreateManualSnapshot: () => void;
  onRestoreSnapshot: (snapshot: RevisionSnapshot) => void;
  onExport: (format: ExportFormat) => void;
  onToggleReadAloud: () => void;
  onClose: () => void;
}

const REASON_LABELS: Record<RevisionSnapshot['reason'], string> = {
  auto: '本机草稿',
  pre_sync: '同步前快照',
  conflict: '冲突副本',
  manual: '手动快照',
};

function formatSnapTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  const date = new Date(ts);
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (isToday) return `${hh}:${mm}`;
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function MorePopover({
  isOpen,
  theme,
  font,
  currentWordCount,
  snapshots,
  readAloudSupported,
  isReadingAloud,
  onChangeTheme,
  onChangeFont,
  onCreateManualSnapshot,
  onRestoreSnapshot,
  onExport,
  onToggleReadAloud,
  onClose,
}: MorePopoverProps) {
  const [previewSnap, setPreviewSnap] = useState<RevisionSnapshot | null>(null);

  const sortedSnapshots = [...snapshots]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 6);

  return (
    <div
      role="menu"
      aria-label="外观、快照、导出与朗读"
      onClick={(e) => e.stopPropagation()}
      className={`glass-popover spring-pop ${
        isOpen ? 'is-open' : 'is-closed'
      } absolute right-0 top-11 w-[276px] rounded-2xl p-2 text-xs z-40`}
    >
      {/* Quick Appearance Switchers (clean native alternative to prototype bar) */}
      <div className="px-2 py-1.5 flex items-center justify-between gap-2">
        <div
          className="inline-flex rounded-full p-0.5"
          style={{ background: 'var(--seg-track)' }}
        >
          <button
            type="button"
            onClick={() => onChangeTheme('paper')}
            className={`tactile px-2.5 py-1 rounded-full ${
              theme === 'paper' ? 'ink font-medium' : 'ink-3'
            }`}
            style={
              theme === 'paper'
                ? { background: 'var(--seg-thumb)', boxShadow: 'var(--seg-thumb-shadow)' }
                : undefined
            }
          >
            宣纸
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme('charcoal')}
            className={`tactile px-2.5 py-1 rounded-full ${
              theme === 'charcoal' ? 'ink font-medium' : 'ink-3'
            }`}
            style={
              theme === 'charcoal'
                ? { background: 'var(--seg-thumb)', boxShadow: 'var(--seg-thumb-shadow)' }
                : undefined
            }
          >
            暖炭
          </button>
        </div>

        <div
          className="inline-flex rounded-full p-0.5"
          style={{ background: 'var(--seg-track)' }}
        >
          <button
            type="button"
            onClick={() => onChangeFont('serif')}
            className={`tactile px-2.5 py-1 rounded-full serif-face ${
              font === 'serif' ? 'ink font-medium' : 'ink-3'
            }`}
            style={
              font === 'serif'
                ? { background: 'var(--seg-thumb)', boxShadow: 'var(--seg-thumb-shadow)' }
                : undefined
            }
          >
            衬线
          </button>
          <button
            type="button"
            onClick={() => onChangeFont('sans')}
            className={`tactile px-2.5 py-1 rounded-full ${
              font === 'sans' ? 'ink font-medium' : 'ink-3'
            }`}
            style={
              font === 'sans'
                ? { background: 'var(--seg-thumb)', boxShadow: 'var(--seg-thumb-shadow)' }
                : undefined
            }
          >
            黑体
          </button>
        </div>
      </div>

      <div className="my-1.5 mx-2" style={{ height: 1, background: 'var(--hairline)' }} />

      {/* Snapshots */}
      <div className="px-2.5 pt-1 pb-1 flex items-center justify-between">
        <span className="ink-3">版本快照</span>
        <button
          type="button"
          onClick={() => {
            onCreateManualSnapshot();
            setPreviewSnap(null);
          }}
          className="ink-2 hover:ink tactile"
        >
          + 存快照
        </button>
      </div>

      <div className="space-y-0.5 max-h-44 overflow-y-auto thin-scroll">
        <div className="px-2.5 py-1.5 rounded-lg flex items-center justify-between ink-2">
          <span>当前草稿</span>
          <span className="mono-num ink-3">{currentWordCount.toLocaleString('zh-CN')}</span>
        </div>

        {sortedSnapshots.map((snap) => {
          const isSelected = previewSnap?.id === snap.id;
          return (
            <button
              key={snap.id}
              type="button"
              onClick={() => setPreviewSnap(isSelected ? null : snap)}
              className={`sidebar-row ${isSelected ? 'is-active' : ''}`}
            >
              <span className="truncate flex items-center gap-1.5">
                {snap.reason === 'conflict' && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: 'var(--vermilion)' }}
                  />
                )}
                <span className="truncate">
                  {formatSnapTime(snap.createdAt)} ·{' '}
                  {snap.reason === 'conflict'
                    ? '冲突副本'
                    : snap.deviceLabel || REASON_LABELS[snap.reason]}
                </span>
              </span>
              <span className="mono-num ink-3 shrink-0">
                {snap.wordCount.toLocaleString('zh-CN')}
              </span>
            </button>
          );
        })}
      </div>

      {previewSnap && (
        <div
          className="mx-1.5 mt-1.5 p-2.5 rounded-xl space-y-2"
          style={{ background: 'var(--sidebar-row-hover)' }}
        >
          <div className="flex items-center justify-between text-[11px] ink-3">
            <span>
              {REASON_LABELS[previewSnap.reason]} · {previewSnap.deviceLabel}
            </span>
            <span className="mono-num">{previewSnap.wordCount} 字</span>
          </div>
          <p className="m-font text-[12px] leading-relaxed ink-2 line-clamp-3">
            {previewSnap.contentPlain || '（空白快照）'}
          </p>
          <div className="flex justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setPreviewSnap(null)}
              className="tactile px-2 py-1 rounded-lg ink-3 hover:ink"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                onRestoreSnapshot(previewSnap);
                setPreviewSnap(null);
                onClose();
              }}
              className="tactile px-2.5 py-1 rounded-lg font-medium"
              style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
            >
              恢复此版本
            </button>
          </div>
        </div>
      )}

      <div className="my-1.5 mx-2" style={{ height: 1, background: 'var(--hairline)' }} />

      {/* Export Chapter */}
      <div className="px-2.5 py-1 ink-3">导出本章</div>
      <div className="grid grid-cols-3 gap-1 px-1.5 pb-1">
        {(['txt', 'md', 'docx'] as const).map((fmt) => (
          <button
            key={fmt}
            type="button"
            onClick={() => {
              onExport(fmt);
              onClose();
            }}
            className="py-1.5 rounded-lg text-center ink hover:opacity-80 tactile uppercase"
            style={{ background: 'var(--sidebar-row-hover)' }}
          >
            {fmt}
          </button>
        ))}
      </div>

      {/* Phase 5 Optional Read-Aloud Proofreading (Zero main-UI bloat) */}
      <div className="my-1.5 mx-2" style={{ height: 1, background: 'var(--hairline)' }} />
      <button
        type="button"
        onClick={() => {
          onToggleReadAloud();
          onClose();
        }}
        className="sidebar-row"
        disabled={!readAloudSupported && !isReadingAloud}
      >
        <span className="flex items-center gap-2">
          <svg
            className="w-3.5 h-3.5 ink-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M19 5a10 10 0 0 1 0 14" />
          </svg>
          <span>{isReadingAloud ? '停止朗读校稿' : '朗读校稿'}</span>
        </span>
        {isReadingAloud ? (
          <span
            className="w-2 h-2 rounded-full rec-dot"
            style={{ background: 'var(--vermilion)' }}
          />
        ) : (
          <span className="ink-3">{readAloudSupported ? '听觉' : '暂不支持'}</span>
        )}
      </button>
    </div>
  );
}
