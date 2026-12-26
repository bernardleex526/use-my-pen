import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ProviderCredentials,
  ResearchMode,
  ResearchResult,
  TaskModelRouting,
} from '@/types/domain';
import { runResearchQuery } from '@/services/ai';
import { SlidingSegmented } from './SlidingSegmented';

interface SpotlightResearchProps {
  isOpen: boolean;
  prefillQuery: string;
  autoRunToken: number;
  routing: TaskModelRouting;
  credentials: ProviderCredentials;
  onClose: () => void;
  onSaveToNotes: (result: ResearchResult) => void;
}

const MODE_OPTIONS: ReadonlyArray<{ value: ResearchMode; label: string }> = [
  { value: 'web', label: '联网' },
  { value: 'fast', label: '快查' },
];

const QUICK_PROMPTS = [
  '法租界宵禁警哨',
  '黄浦江末班摆渡',
  '火漆重封特征',
] as const;

export function SpotlightResearch({
  isOpen,
  prefillQuery,
  autoRunToken,
  routing,
  credentials,
  onClose,
  onSaveToNotes,
}: SpotlightResearchProps) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<ResearchMode>('web');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<(ResearchResult & { isDemo?: boolean }) | null>(null);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(() => new Set());

  const inputRef = useRef<HTMLInputElement>(null);
  const lastAutoTokenRef = useRef(0);

  const executeQuery = useCallback(
    async (rawQuery: string, targetMode: ResearchMode) => {
      const cleaned = rawQuery.trim();
      if (!cleaned) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await runResearchQuery({
          query: cleaned,
          mode: targetMode,
          routing,
          credentials,
        });
        setResult(res);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '检索失败，请稍后重试');
      } finally {
        setLoading(false);
      }
    },
    [routing, credentials],
  );

  // Sync prefill and focus when Spotlight opens
  useEffect(() => {
    if (!isOpen) return;
    if (prefillQuery.trim()) {
      setQuery(prefillQuery.trim());
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 55);

    if (autoRunToken > 0 && autoRunToken !== lastAutoTokenRef.current && prefillQuery.trim()) {
      lastAutoTokenRef.current = autoRunToken;
      void executeQuery(prefillQuery.trim(), mode);
    }

    return () => window.clearTimeout(timer);
  }, [isOpen, prefillQuery, autoRunToken, executeQuery, mode]);

  // Escape closes Spotlight
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const handleModeChange = (nextMode: ResearchMode) => {
    setMode(nextMode);
    if (query.trim() && result) {
      void executeQuery(query, nextMode);
    }
  };

  const resultKey = result ? `${result.title}::${result.mode}` : '';
  const isSaved = Boolean(resultKey && savedKeys.has(resultKey));

  const handleSave = () => {
    if (!result || isSaved) return;
    onSaveToNotes(result);
    setSavedKeys((prev) => {
      const next = new Set(prev);
      next.add(resultKey);
      return next;
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="联网考据与资料检索"
      aria-hidden={!isOpen}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`spotlight-backdrop ${
        isOpen ? '' : 'is-closed'
      } fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-20 px-4`}
      style={{ background: 'var(--scrim)', backdropFilter: 'blur(4px)' }}
    >
      <div className="spotlight-panel glass-popover w-full max-w-[540px] rounded-[22px] overflow-hidden">
        {/* Search Input Row */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeQuery(query, mode);
          }}
          className="px-4 py-3 flex items-center gap-3"
          style={{ borderBottom: '1px solid var(--hairline)' }}
        >
          <svg
            className="w-[18px] h-[18px] ink-3 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="查考据、历史细节、术语……"
            className="flex-1 min-w-0 bg-transparent text-[15px] ink outline-none"
          />

          <SlidingSegmented
            options={MODE_OPTIONS}
            value={mode}
            onChange={handleModeChange}
            ariaLabel="考据模式"
            className="shrink-0"
          />
        </form>

        {/* Quick Prompts + Result */}
        <div className="px-4 py-3 space-y-3 max-h-[420px] overflow-y-auto thin-scroll">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 text-xs">
              {QUICK_PROMPTS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setQuery(chip);
                    void executeQuery(chip, mode);
                  }}
                  className="px-2.5 py-1 rounded-full ink-2 hover:ink tactile"
                  style={{ background: 'var(--sidebar-row-hover)' }}
                >
                  {chip}
                </button>
              ))}
            </div>
            {query.trim() && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void executeQuery(query, mode)}
                className="text-xs ink-2 hover:ink tactile shrink-0"
              >
                {loading ? '检索中…' : '回车查询 ↵'}
              </button>
            )}
          </div>

          {loading && (
            <div
              className="pt-3 pb-2 text-xs ink-3 flex items-center gap-2"
              style={{ borderTop: '1px solid var(--hairline)' }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full rec-dot"
                style={{ background: 'var(--sage)' }}
              />
              <span>{mode === 'web' ? '正在联网检索史实与出处……' : '正在快速核对概念……'}</span>
            </div>
          )}

          {errorMsg && !loading && (
            <div
              className="pt-3 text-xs ink-vermilion"
              style={{ borderTop: '1px solid var(--hairline)' }}
            >
              {errorMsg}
            </div>
          )}

          {result && !loading && (
            <div
              className="pt-3 space-y-2.5"
              style={{ borderTop: '1px solid var(--hairline)' }}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="serif-face text-[16px] font-semibold ink">{result.title}</div>
                <span className="mono-num text-[11px] ink-3 shrink-0">
                  {result.providerLabel}
                  {result.isDemo && !result.providerLabel.includes('演示') ? ' · 演示' : ''}
                </span>
              </div>

              <p className="text-[13.5px] leading-[1.82] ink-2 whitespace-pre-wrap">
                {result.body}
              </p>

              {result.mode === 'web' && result.sources.length > 0 ? (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs ink-3 pt-0.5">
                  {result.sources.map((src, idx) =>
                    src.url ? (
                      <a
                        key={`${src.title}-${idx}`}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:ink-2 underline decoration-dotted underline-offset-4"
                      >
                        ↗ {src.title}
                      </a>
                    ) : (
                      <span key={`${src.title}-${idx}`}>↗ {src.title}</span>
                    ),
                  )}
                </div>
              ) : (
                <div className="text-xs ink-3">
                  {result.mode === 'fast' ? '快速模型概念核对' : '联网考据'}
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={handleSave}
                  className="tactile px-3.5 py-1.5 rounded-full text-xs font-medium"
                  style={{
                    background: isSaved ? 'var(--sage-soft)' : 'var(--ink)',
                    color: isSaved ? 'var(--sage)' : 'var(--ink-inv)',
                  }}
                >
                  {isSaved ? '已收入资料库 ✓' : '收入资料库'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
