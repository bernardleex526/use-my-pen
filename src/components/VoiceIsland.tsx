import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ProviderCredentials,
  ReferenceNote,
  TaskModelRouting,
  VoicePolishingResult,
  VoiceTier,
} from '@/types/domain';
import { AudioRecorderController, transcribeAndPolishAudio } from '@/services/ai';
import { SlidingSegmented } from './SlidingSegmented';

export type VoiceIslandPhase = 'hidden' | 'recording' | 'processing' | 'preview';

interface VoiceIslandProps {
  openSignal: number;
  notes: ReferenceNote[];
  routing: TaskModelRouting;
  credentials: ProviderCredentials;
  onPhaseChange?: (phase: VoiceIslandPhase) => void;
  onInsertToManuscript: (text: string) => void;
  onSaveToInbox: (payload: { text: string; rawTranscript: string }) => void;
  onNotify: (msg: string) => void;
}

const TIER_OPTIONS: ReadonlyArray<{ value: VoiceTier; label: string }> = [
  { value: 'clean', label: '原话' },
  { value: 'restrained', label: '书面' },
  { value: 'literary', label: '凝练' },
];

const BAR_COUNT = 16;

function formatSeconds(sec: number): string {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function VoiceIsland({
  openSignal,
  notes,
  routing,
  credentials,
  onPhaseChange,
  onInsertToManuscript,
  onSaveToInbox,
  onNotify,
}: VoiceIslandProps) {
  const [phase, setPhase] = useState<VoiceIslandPhase>('hidden');
  const [seconds, setSeconds] = useState(0);
  const [waveLevels, setWaveLevels] = useState<number[]>(() =>
    Array.from({ length: BAR_COUNT }, () => 0.16),
  );
  const [simulatedMic, setSimulatedMic] = useState(false);
  const [tier, setTier] = useState<VoiceTier>('restrained');
  const [result, setResult] = useState<(VoicePolishingResult & { isDemo?: boolean }) | null>(null);

  const recorderRef = useRef<AudioRecorderController | null>(null);
  const timerRef = useRef<number | null>(null);
  const simWaveRef = useRef<number | null>(null);
  const lastSignalRef = useRef(0);

  const updatePhase = useCallback(
    (next: VoiceIslandPhase) => {
      setPhase(next);
      onPhaseChange?.(next);
    },
    [onPhaseChange],
  );

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (simWaveRef.current !== null) {
      window.clearInterval(simWaveRef.current);
      simWaveRef.current = null;
    }
  }, []);

  const startSimulatedWave = useCallback(() => {
    if (simWaveRef.current !== null) window.clearInterval(simWaveRef.current);
    simWaveRef.current = window.setInterval(() => {
      setWaveLevels(
        Array.from({ length: BAR_COUNT }, (_, i) => {
          const centerBias = 1 - Math.abs(i - 7.5) / 9;
          return Math.min(1, Math.max(0.14, 0.16 + Math.random() * 0.72 * (0.45 + centerBias)));
        }),
      );
    }, 110);
  }, []);

  const beginRecording = useCallback(async () => {
    clearTimers();
    setResult(null);
    setSeconds(0);
    setTier('restrained');
    updatePhase('recording');

    timerRef.current = window.setInterval(() => {
      setSeconds((s) => s + 1);
    }, 1000);

    if (!recorderRef.current) {
      recorderRef.current = new AudioRecorderController();
    }

    const controller = recorderRef.current;
    if (controller.isSupported()) {
      try {
        setSimulatedMic(false);
        await controller.start((levels) => {
          if (levels.length === BAR_COUNT) {
            setWaveLevels(levels);
          } else {
            const normalized = Array.from({ length: BAR_COUNT }, (_, idx) => {
              const src = levels[Math.floor((idx / BAR_COUNT) * levels.length)] ?? 0.15;
              return Math.min(1, Math.max(0.12, src));
            });
            setWaveLevels(normalized);
          }
        });
        return;
      } catch {
        // Fallback gracefully when VM / browser has no microphone device or permission denied
        setSimulatedMic(true);
        startSimulatedWave();
        return;
      }
    }

    setSimulatedMic(true);
    startSimulatedWave();
  }, [clearTimers, startSimulatedWave, updatePhase]);

  const closeIsland = useCallback(() => {
    clearTimers();
    try {
      recorderRef.current?.cancel();
    } catch {
      // ignore recorder cancel errors
    }
    updatePhase('hidden');
  }, [clearTimers, updatePhase]);

  const finishRecording = useCallback(async () => {
    clearTimers();
    updatePhase('processing');

    let audioBlob: Blob | null = null;
    if (!simulatedMic && recorderRef.current) {
      try {
        audioBlob = await recorderRef.current.stop();
      } catch {
        audioBlob = null;
      }
    }

    try {
      const polished = await transcribeAndPolishAudio({
        audioBlob: audioBlob ?? undefined,
        notes,
        routing,
        credentials,
      });
      setResult(polished);
      setTier('restrained');
      updatePhase('preview');
    } catch (err) {
      const message = err instanceof Error ? err.message : '语音整理失败';
      onNotify(message);
      updatePhase('hidden');
    }
  }, [clearTimers, simulatedMic, notes, routing, credentials, updatePhase, onNotify]);

  // Open whenever openSignal increments
  useEffect(() => {
    if (openSignal > 0 && openSignal !== lastSignalRef.current) {
      lastSignalRef.current = openSignal;
      void beginRecording();
    }
  }, [openSignal, beginRecording]);

  // Escape key closes Voice Island
  useEffect(() => {
    if (phase === 'hidden') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeIsland();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, closeIsland]);

  useEffect(() => {
    return () => {
      clearTimers();
      try {
        recorderRef.current?.cancel();
      } catch {
        // ignore
      }
    };
  }, [clearTimers]);

  const activeText = result ? result[tier] : '';

  const phaseClass =
    phase === 'recording'
      ? 'is-recording'
      : phase === 'processing'
        ? 'is-processing'
        : phase === 'preview'
          ? 'is-preview'
          : 'is-hidden';

  return (
    <div
      role="dialog"
      aria-label="语音口述与三档润色"
      aria-hidden={phase === 'hidden'}
      className={`voice-island ${phaseClass} absolute mobile-safe-bottom left-1/2 z-40 glass-popover overflow-hidden`}
    >
      {/* Recording Pill */}
      {phase === 'recording' && (
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <span
              className="rec-dot w-2 h-2 rounded-full"
              style={{ background: 'var(--vermilion)' }}
            />
            <span className="mono-num text-xs ink">{formatSeconds(seconds)}</span>
          </div>

          <div
            className="flex-1 flex items-center justify-center gap-[3px] h-6"
            aria-label={simulatedMic ? '模拟声波' : '实时声波'}
          >
            {waveLevels.map((lvl, idx) => (
              <span
                key={`wb-${idx}`}
                className="wave-bar"
                style={{ height: `${(4 + lvl * 18).toFixed(1)}px` }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={closeIsland}
              className="icon-btn"
              title="取消录音"
              aria-label="取消录音"
            >
              <svg
                className="w-3.5 h-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => void finishRecording()}
              className="tactile px-2.5 py-1 rounded-full text-xs font-medium"
              style={{ background: 'var(--vermilion)', color: '#FAF8F3' }}
            >
              完成
            </button>
          </div>
        </div>
      )}

      {/* Processing Pill */}
      {phase === 'processing' && (
        <div className="px-4 py-2.5 flex items-center justify-center gap-2.5 text-xs ink-2">
          <span
            className="rec-dot w-2 h-2 rounded-full"
            style={{ background: 'var(--vermilion)' }}
          />
          <span>正在转写与三档整理……</span>
        </div>
      )}

      {/* Morph Expanded 3-Tier Polishing Sheet */}
      {phase === 'preview' && result && (
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <SlidingSegmented
              options={TIER_OPTIONS}
              value={tier}
              onChange={setTier}
              ariaLabel="润色档位"
            />
            <button
              type="button"
              onClick={closeIsland}
              className="icon-btn"
              title="关闭"
              aria-label="关闭语音预览"
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <p
            className="m-font text-[15.5px] leading-[1.88] ink pt-1 max-h-48 overflow-y-auto thin-scroll"
            style={{ textIndent: '2em' }}
          >
            {activeText}
          </p>

          <details className="text-xs ink-3">
            <summary className="cursor-pointer select-none hover:ink-2 inline-flex items-center gap-1.5">
              <span>查看口述原音稿</span>
              {result.providerLabel && (
                <span className="mono-num opacity-70">· {result.providerLabel}</span>
              )}
            </summary>
            <div className="mt-2 space-y-1.5">
              <p className="leading-relaxed ink-3">「{result.rawTranscript}」</p>
              {result.glossaryUsed.length > 0 && (
                <p className="text-[11px] ink-3 opacity-80">
                  已静默注入词表：{result.glossaryUsed.slice(0, 8).join('、')}
                  {result.glossaryUsed.length > 8 ? ` 等 ${result.glossaryUsed.length} 词` : ''}
                </p>
              )}
            </div>
          </details>

          <div
            className="pt-2.5 flex items-center justify-between text-xs"
            style={{ borderTop: '1px solid var(--hairline)' }}
          >
            <button
              type="button"
              onClick={() => void beginRecording()}
              className="ink-3 hover:ink tactile"
            >
              重录
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onSaveToInbox({
                    text: activeText,
                    rawTranscript: result.rawTranscript,
                  });
                  closeIsland();
                }}
                className="px-3 py-1.5 rounded-full ink-2 hover:ink tactile"
                style={{ background: 'var(--sidebar-row-hover)' }}
              >
                存灵感匣
              </button>
              <button
                type="button"
                onClick={() => {
                  onInsertToManuscript(activeText);
                  closeIsland();
                }}
                className="px-3.5 py-1.5 rounded-full font-medium tactile"
                style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
              >
                插入光标处
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
