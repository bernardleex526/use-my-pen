import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Annotation,
  ChatMessage,
  ContextSelection,
  CritiqueSummary,
  InspectorMode,
  OutlineQuestion,
  Persona,
} from '@/types/domain';
import type { DeviceKind } from '@/hooks/useResponsiveDevice';
import { SlidingSegmented } from './SlidingSegmented';

export interface ReplyChipState {
  label: string;
  contextText: string;
  selectedQuote?: string;
}

interface EditorialInspectorProps {
  device: DeviceKind;
  isOpen: boolean;
  mode: InspectorMode;
  personas: Persona[];
  selectedPersonaId: string; // persona.id or 'roundtable'
  critiqueSummary: CritiqueSummary | null;
  annotations: Annotation[];
  activeAnnId: string | null;
  outlineQuestions: OutlineQuestion[];
  chatMessages: ChatMessage[];
  contextSelection: ContextSelection;
  replyChip: ReplyChipState | null;
  isRunningCritique: boolean;
  isRunningOutline: boolean;
  isSendingChat: boolean;
  isDemoResult: boolean;
  onClose: () => void;
  onChangeMode: (mode: InspectorMode) => void;
  onSelectPersona: (personaId: string) => void;
  onRunCritique: () => void;
  onRunOutlineDebate: () => void;
  onJumpToAnnotation: (annotationId: string) => void;
  onToggleResolveAnnotation: (annotationId: string) => void;
  onReplyToAnnotation: (annotation: Annotation, index: number) => void;
  onAdoptOutlineQuestion: (questionId: string) => void;
  onToggleContext: (key: keyof ContextSelection) => void;
  onClearReplyChip: () => void;
  onQuickSelectionCritique: (selectedQuote: string) => void;
  onSendChat: (text: string) => void;
}

const CONTEXT_ITEMS: ReadonlyArray<{ key: keyof ContextSelection; label: string }> = [
  { key: 'master', label: '总纲' },
  { key: 'notes', label: '设定与资料' },
  { key: 'prev', label: '前章摘要' },
  { key: 'current', label: '当前正文' },
];

export function EditorialInspector({
  device,
  isOpen,
  mode,
  personas,
  selectedPersonaId,
  critiqueSummary,
  annotations,
  activeAnnId,
  outlineQuestions,
  chatMessages,
  contextSelection,
  replyChip,
  isRunningCritique,
  isRunningOutline,
  isSendingChat,
  isDemoResult,
  onClose,
  onChangeMode,
  onSelectPersona,
  onRunCritique,
  onRunOutlineDebate,
  onJumpToAnnotation,
  onToggleResolveAnnotation,
  onReplyToAnnotation,
  onAdoptOutlineQuestion,
  onToggleContext,
  onClearReplyChip,
  onQuickSelectionCritique,
  onSendChat,
}: EditorialInspectorProps) {
  const [ctxOpen, setCtxOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const ctxPopoverRef = useRef<HTMLDivElement>(null);
  const ctxBtnRef = useRef<HTMLButtonElement>(null);

  // Split personas: first 3 built-in/primary personas + roundtable in main segmented bar;
  // any extra custom personas in a quiet subtle pill strip below.
  const { primaryOptions, customPersonas } = useMemo(() => {
    const primary = personas.slice(0, 3);
    const extra = personas.slice(3);
    return {
      primaryOptions: [
        ...primary.map((p) => ({ value: p.id, label: p.shortName || p.name })),
        { value: 'roundtable', label: '圆桌' },
      ],
      customPersonas: extra,
    };
  }, [personas]);

  const isPrimarySelected = primaryOptions.some((o) => o.value === selectedPersonaId);

  // Focus composer when replyChip is set (e.g., from 追问 or 局部挑刺)
  useEffect(() => {
    if (replyChip && isOpen) {
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [replyChip, isOpen]);

  // Scroll active margin note into view when selected from manuscript
  useEffect(() => {
    if (!activeAnnId || !isOpen || mode !== 'review') return;
    const el = document.getElementById(`mnote-${activeAnnId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeAnnId, isOpen, mode]);

  // Scroll chat bottom when new messages arrive
  useEffect(() => {
    if (chatMessages.length > 0 && bodyRef.current) {
      bodyRef.current.scrollTo({
        top: bodyRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [chatMessages.length]);

  // Close context popover on outside click or Escape
  useEffect(() => {
    if (!ctxOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        ctxPopoverRef.current &&
        !ctxPopoverRef.current.contains(target) &&
        ctxBtnRef.current &&
        !ctxBtnRef.current.contains(target)
      ) {
        setCtxOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxOpen(false);
    };
    document.addEventListener('click', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('click', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [ctxOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) {
      if (replyChip?.selectedQuote && !isSendingChat) {
        onQuickSelectionCritique(replyChip.selectedQuote);
      }
      return;
    }
    if (isSendingChat) return;
    onSendChat(cleaned);
    setDraft('');
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }
  };

  const handleAutoGrow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  };

  const asideClass =
    device === 'mobile'
      ? `drawer-right-mobile glass-popover ${isOpen ? 'is-open' : 'is-closed'}`
      : `drawer-right-desktop glass-pane-right shrink-0 h-full z-30 ${isOpen ? '' : 'is-closed'}`;

  const activeBusy = mode === 'review' ? isRunningCritique : isRunningOutline;

  return (
    <aside aria-label="审稿与推演" className={asideClass}>
      <div className={device === 'mobile' ? 'w-full h-full flex flex-col' : 'w-[336px] h-full flex flex-col'}>
        {/* Mobile Grabber Handle */}
        {device === 'mobile' && (
          <div
            onClick={onClose}
            className="shrink-0 pt-2.5 pb-1 flex justify-center cursor-pointer"
          >
            <div
              className="w-9 h-1 rounded-full"
              style={{ background: 'var(--hairline-strong)' }}
            />
          </div>
        )}

        {/* Header: 审稿 / 推演 + Refresh + Close */}
        <div className="shrink-0 h-12 px-4 flex items-center justify-between">
          <div className="flex items-center gap-4 text-[13px]">
            <button
              type="button"
              onClick={() => onChangeMode('review')}
              className={`tactile ${mode === 'review' ? 'font-medium ink' : 'ink-3 hover:ink-2'}`}
            >
              审稿
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('outline')}
              className={`tactile ${mode === 'outline' ? 'font-medium ink' : 'ink-3 hover:ink-2'}`}
            >
              推演
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={activeBusy}
              onClick={mode === 'review' ? onRunCritique : onRunOutlineDebate}
              className="tactile px-2.5 py-1 rounded-full text-xs ink-2 hover:ink disabled:opacity-50"
              style={{ background: 'var(--sidebar-row-hover)' }}
              title={mode === 'review' ? '对当前章发起新一轮审稿' : '围绕本章细纲发起苏格拉底推演'}
            >
              {activeBusy
                ? mode === 'review'
                  ? '审稿中…'
                  : '推演中…'
                : mode === 'review'
                  ? '重新审稿'
                  : '发起推演'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="icon-btn"
              title="收起审稿栏"
              aria-label="收起审稿栏"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Sliding Persona Switcher */}
        <div className="shrink-0 px-4 pb-3 space-y-2">
          <SlidingSegmented
            options={primaryOptions}
            value={isPrimarySelected ? selectedPersonaId : null}
            onChange={onSelectPersona}
            ariaLabel="评审视角"
            fullWidth
          />

          {customPersonas.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {customPersonas.map((p) => {
                const active = selectedPersonaId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPersona(p.id)}
                    className={`tactile px-2.5 py-0.5 rounded-full text-[11.5px] ${
                      active ? 'ink font-medium' : 'ink-3 hover:ink-2'
                    }`}
                    style={{
                      background: active
                        ? 'var(--sidebar-row-active)'
                        : 'var(--sidebar-row-hover)',
                    }}
                  >
                    {p.shortName || p.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable Editorial Margin Stream (ZERO numeric scores!) */}
        <div
          ref={bodyRef}
          className="flex-1 min-h-0 overflow-y-auto thin-scroll px-4 pb-4 space-y-4 text-[13px]"
        >
          {mode === 'outline' ? (
            <>
              {outlineQuestions.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-xs ink-3 leading-relaxed">
                    尚未对本章细纲展开苏格拉底追问。
                  </p>
                  <button
                    type="button"
                    disabled={isRunningOutline}
                    onClick={onRunOutlineDebate}
                    className="tactile px-3.5 py-1.5 rounded-full text-xs font-medium"
                    style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                  >
                    {isRunningOutline ? '推演中…' : '发起推演'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {outlineQuestions.map((q) => (
                    <div key={q.id} className="margin-note space-y-2">
                      <div className="text-xs ink-3">{q.personaName} · 追问</div>
                      <p className="leading-[1.75] ink">{q.question}</p>
                      <div className="pt-1 flex items-center justify-between gap-2 text-xs">
                        <span className="ink-3 line-clamp-2 flex-1">{q.suggestedNote}</span>
                        <button
                          type="button"
                          onClick={() => onAdoptOutlineQuestion(q.id)}
                          disabled={q.adopted}
                          className={`shrink-0 font-medium tactile ${
                            q.adopted ? 'ink-3 cursor-default' : 'ink-sage hover:opacity-80'
                          }`}
                        >
                          {q.adopted ? '已采纳 ✓' : '采纳'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Editorial Thesis Header (No Score Bars!) */}
              {critiqueSummary ? (
                <div
                  className="pb-4 space-y-2.5"
                  style={{ borderBottom: '1px solid var(--hairline)' }}
                >
                  <p className="serif-face italic text-[14.5px] leading-[1.82] ink">
                    {critiqueSummary.thesis}
                  </p>

                  {selectedPersonaId === 'roundtable' &&
                    critiqueSummary.roundtableDebate &&
                    critiqueSummary.roundtableDebate.length > 0 && (
                      <div className="space-y-2.5 pt-1">
                        {critiqueSummary.roundtableDebate.map((entry) => (
                          <div
                            key={`${entry.personaId}-${entry.name}`}
                            className="space-y-0.5 pl-3"
                            style={{ borderLeft: '1.5px solid var(--hairline-strong)' }}
                          >
                            <div className="text-xs ink-3">
                              <span className="ink-2 font-medium">{entry.name}</span> ·{' '}
                              <span className="mono-num">{entry.modelLabel}</span>
                            </div>
                            <p className="text-[12.5px] leading-[1.7] ink-2">{entry.body}</p>
                          </div>
                        ))}
                      </div>
                    )}

                  <div className="flex items-center justify-between text-xs ink-3">
                    <span className="mono-num">{critiqueSummary.modelLabel}</span>
                    {isDemoResult && !critiqueSummary.modelLabel.includes('演示') && (
                      <span className="opacity-75">本地演示</span>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  className="pb-4 space-y-3"
                  style={{ borderBottom: '1px solid var(--hairline)' }}
                >
                  <p className="text-xs ink-3 leading-relaxed">
                    尚未以当前视角审阅本章。
                  </p>
                  <button
                    type="button"
                    disabled={isRunningCritique}
                    onClick={onRunCritique}
                    className="tactile px-3.5 py-1.5 rounded-full text-xs font-medium"
                    style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                  >
                    {isRunningCritique ? '正在审稿…' : '开始审稿'}
                  </button>
                </div>
              )}

              {/* Borderless Margin Red-Pen Entries (Strictly NO one-click rewrite!) */}
              <div className="space-y-1.5">
                {annotations.map((ann, idx) => {
                  const isResolved = ann.status === 'resolved';
                  const isActive = !isResolved && activeAnnId === ann.id;
                  return (
                    <div
                      key={ann.id}
                      id={`mnote-${ann.id}`}
                      className={`margin-note ${isActive ? 'is-active' : ''} ${
                        isResolved ? 'opacity-45' : ''
                      } space-y-1.5`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <button
                          type="button"
                          onClick={() => onJumpToAnnotation(ann.id)}
                          className="flex items-center gap-1.5 font-medium ink hover:opacity-80 tactile"
                        >
                          <span className="mono-num ink-vermilion">{idx + 1}</span>
                          <span>{ann.issueType}</span>
                        </button>
                        <span className="ink-3">{isResolved ? '已消化' : ''}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onJumpToAnnotation(ann.id)}
                        className="block w-full text-left text-xs ink-3 line-clamp-1 hover:ink-2 transition-colors cursor-pointer"
                      >
                        「{ann.quote}」
                      </button>

                      <p className="text-[12.5px] leading-[1.72] ink-2">{ann.critique}</p>
                      <p className="text-[12.5px] leading-[1.7] ink pt-0.5">{ann.question}</p>

                      <div className="flex items-center gap-4 pt-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => onReplyToAnnotation(ann, idx)}
                          className="ink-3 hover:ink tactile"
                        >
                          追问
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleResolveAnnotation(ann.id)}
                          className="ink-3 hover:ink-sage tactile"
                        >
                          {isResolved ? '恢复' : '已消化'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Follow-up Editorial Discussion Stream */}
          {chatMessages.length > 0 && (
            <div
              className="pt-3 space-y-2.5"
              style={{ borderTop: '1px solid var(--hairline)' }}
            >
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`text-[12.5px] leading-[1.72] ${
                    msg.role === 'user' ? 'pl-6 text-right ink-2' : 'pr-3 ink'
                  }`}
                >
                  {msg.role === 'assistant' && msg.modelLabel && (
                    <div className="text-xs ink-3 mono-num mb-0.5">{msg.modelLabel}</div>
                  )}
                  <span
                    className={
                      msg.role === 'user'
                        ? 'inline-block text-left px-3 py-1.5 rounded-2xl whitespace-pre-wrap'
                        : 'whitespace-pre-wrap'
                    }
                    style={
                      msg.role === 'user'
                        ? { background: 'var(--sidebar-row-active)' }
                        : undefined
                    }
                  >
                    {msg.replyContext && msg.role === 'user' && (
                      <span className="block text-[11px] ink-3 mb-0.5">
                        {msg.replyContext}
                      </span>
                    )}
                    {msg.content}
                  </span>
                </div>
              ))}
              {isSendingChat && (
                <div className="text-xs ink-3 py-1">正在思考回应……</div>
              )}
            </div>
          )}
        </div>

        {/* Minimal Composer with Tucked `+` Context Glass Popover */}
        <div
          className="shrink-0 p-3 relative"
          style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <div
            ref={ctxPopoverRef}
            className={`glass-popover spring-pop ${
              ctxOpen ? 'is-open' : 'is-closed'
            } absolute left-3 bottom-16 w-48 rounded-2xl p-2 text-xs z-40`}
          >
            <div className="px-2 py-1 ink-3">随行上下文</div>
            {CONTEXT_ITEMS.map((item) => {
              const checked = contextSelection[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onToggleContext(item.key)}
                  className="sidebar-row"
                >
                  <span>{item.label}</span>
                  <span className={checked ? 'ink-sage' : 'ink-3'}>
                    {checked ? '✓' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          {replyChip && (
            <div
              className="mb-2 px-2.5 py-1 rounded-full text-xs flex items-center justify-between gap-2"
              style={{ background: 'var(--sidebar-row-hover)' }}
            >
              <span className="ink-2 truncate">{replyChip.label}</span>
              <div className="flex items-center gap-2 shrink-0">
                {replyChip.selectedQuote && (
                  <button
                    type="button"
                    disabled={isSendingChat}
                    onClick={() => onQuickSelectionCritique(replyChip.selectedQuote!)}
                    className="ink-vermilion hover:opacity-80 font-medium tactile"
                  >
                    直接挑刺
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClearReplyChip}
                  className="ink-3 hover:ink tactile"
                >
                  取消
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="flex items-end gap-1.5 rounded-2xl px-2.5 py-1.5"
            style={{
              background: 'var(--sidebar-row-hover)',
              border: '1px solid var(--hairline)',
            }}
          >
            <button
              ref={ctxBtnRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCtxOpen((prev) => !prev);
              }}
              className={`icon-btn shrink-0 mb-0.5 ${ctxOpen ? 'is-active' : ''}`}
              title="随行上下文范围"
              aria-label="随行上下文范围"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>

            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                handleAutoGrow(e.target);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              placeholder={
                replyChip?.selectedQuote
                  ? '输入追问，或直接回车挑刺……'
                  : '追问或反驳……'
              }
              className="flex-1 min-w-0 max-h-24 resize-none bg-transparent text-[12.5px] leading-relaxed ink outline-none py-1.5"
            />

            <button
              type="submit"
              disabled={isSendingChat || (!draft.trim() && !replyChip?.selectedQuote)}
              className="tactile w-7 h-7 mb-0.5 rounded-full shrink-0 flex items-center justify-center disabled:opacity-40"
              style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
              aria-label="发送"
            >
              <svg
                className="w-3.5 h-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 19V5M6 11l6-6 6 6" />
              </svg>
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
