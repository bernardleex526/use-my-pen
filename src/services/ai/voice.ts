/**
 * Voice Dictation (MediaRecorder + Web Audio AnalyserNode) & Three-Tier Restraint Polishing:
 * - Automatic silent proper-noun glossary extraction from ReferenceNote[]
 * - Gemini `gemini-transcribe-1` (`v1beta`, `custom_vocabulary` up to 1,000 terms)
 * - OpenAI `gpt-4o-transcribe` (`prompt` vocabulary hint)
 * - Faithful 3-tier polishing (`clean` / `restrained` / `literary`) with zero fabrication
 */

import {
  DEFAULT_MODEL_IDS,
  type ProviderCredentials,
  type ReferenceNote,
  type TaskModelRouting,
  type VoicePolishingResult,
} from '@/types/domain';
import {
  VOICE_POLISH_JSON_SCHEMA,
  buildVoicePolishSystemPrompt,
  buildVoicePolishUserPrompt,
  extractGlossaryTerms,
} from './prompts';
import {
  extractJsonObject,
  formatModelLabel,
  generateProviderText,
  getProviderApiKey,
  hasProviderKey,
  transcribeWithGemini,
  transcribeWithOpenAI,
} from './providers';

/* -------------------------------------------------------------------------- */
/*  Deterministic Faithful Chinese Demo Polisher (Zero-Key Fallback)          */
/* -------------------------------------------------------------------------- */

function ensureTerminalPunctuation(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (/[。！？…」』”]$/.test(trimmed)) return trimmed;
  return `${trimmed}。`;
}

function normalizeChinesePunctuation(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s*([，。！？；：、])\s*/g, '$1')
    .replace(/,{1,}/g, '，')
    .replace(/[，、]{2,}/g, '，')
    .replace(/^([，、。；：]+)/, '')
    .trim();
}

/**
 * Produces three distinct, faithful tiers (`clean`, `restrained`, `literary`) from raw
 * oral Chinese text without inventing plot details or adding purple prose.
 */
function demoPolishTranscript(rawTranscript: string): {
  clean: string;
  restrained: string;
  literary: string;
} {
  const base = rawTranscript.trim();
  if (!base) {
    return { clean: '', restrained: '', literary: '' };
  }

  // Tier 1: `clean` (原话) — strip vocal fillers & stutters, preserve exact phrasing
  const clean = ensureTerminalPunctuation(
    normalizeChinesePunctuation(
      base
        .replace(/(?:嗯+|呃+|啊+|唉+|哦+)[，,、\s]*/g, '')
        .replace(/(?:那个|就是说|怎么说呢|然后呢|对吧|其实吧|你看啊)[，,、\s]*/g, '')
        .replace(/([^\s，。！？]{1,3})[，,\s]+\1(?=[，。！？\s]|$)/g, '$1'),
    ),
  );

  // Tier 2: `restrained` (书面) — calm, plain written prose, zero invented details
  const restrained = ensureTerminalPunctuation(
    normalizeChinesePunctuation(
      clean
        .replace(/然后就?/g, '随后')
        .replace(/一下子就?/g, '骤然')
        .replace(/挺([^，。！？]{1,4})的/g, '颇为$1')
        .replace(/有点儿?/g, '略显')
        .replace(/没说话/g, '未发一言')
        .replace(/看了一眼/g, '瞥了一眼')
        .replace(/心里想/g, '暗忖')
        .replace(/就站在/g, '立在')
        .replace(/其实/g, ''),
    ),
  );

  // Tier 3: `literary` (凝练) — tighten loose connectives while keeping exact meaning
  const literary = ensureTerminalPunctuation(
    normalizeChinesePunctuation(
      restrained
        .replace(/，随后/g, '，继而')
        .replace(/，但是/g, '，却')
        .replace(/但是/g, '却')
        .replace(/因为([^，。]+)，所以/g, '因$1，')
        .replace(/的时候/g, '时')
        .replace(/的时候，/g, '时，')
        .replace(/非常/g, '极')
        .replace(/里面/g, '内')
        .replace(/上面/g, '上')
        .replace(/一直/g, '始终')
        .replace(/，他就/g, '，他便')
        .replace(/，她就/g, '，她便'),
    ),
  );

  return { clean, restrained, literary };
}

function buildDefaultDemoTranscript(glossaryUsed: string[]): string {
  const termA = glossaryUsed[0] ?? '沈砚';
  const termB = glossaryUsed[1] ?? '法租界巡捕房';
  return `嗯，那个，就是说${termA}走到${termB}门前的时候，啊，天色已经挺暗的了，然后他站在台阶下停了一下，没说话，只是把信封折好放回大衣内袋里。`;
}

/* -------------------------------------------------------------------------- */
/*  Transcribe + Three-Tier Polishing Pipeline                                */
/* -------------------------------------------------------------------------- */

interface RawPolishPayload {
  clean?: string;
  restrained?: string;
  literary?: string;
}

export async function transcribeAndPolishAudio(params: {
  audioBlob?: Blob;
  simulatedText?: string;
  notes: ReferenceNote[];
  routing: TaskModelRouting;
  credentials: ProviderCredentials;
}): Promise<VoicePolishingResult & { isDemo?: boolean }> {
  const { audioBlob, simulatedText, notes, routing, credentials } = params;

  // Step 1: Silently extract deduplicated proper-noun glossary (up to 1,000 terms)
  const glossaryUsed = extractGlossaryTerms(notes);

  // Step 2: ASR transcription (live Gemini Transcribe 1 / OpenAI, or simulated/demo fallback)
  let rawTranscript = '';
  let asrLabel = '';
  let usedDemoAsr = false;

  const hasAsrKey = hasProviderKey(routing.voiceAsrProvider, credentials);

  if (audioBlob && hasAsrKey) {
    if (routing.voiceAsrProvider === 'gemini') {
      const asr = await transcribeWithGemini({
        audioBlob,
        model: routing.voiceAsrModel || DEFAULT_MODEL_IDS.gemini.transcribe,
        customVocabulary: glossaryUsed,
        apiKey: getProviderApiKey('gemini', credentials),
      });
      rawTranscript = asr.transcript;
      asrLabel = asr.modelLabel;
    } else {
      const asr = await transcribeWithOpenAI({
        audioBlob,
        model: routing.voiceAsrModel || DEFAULT_MODEL_IDS.openai.transcribe,
        customVocabulary: glossaryUsed,
        apiKey: getProviderApiKey('openai', credentials),
        baseUrl: credentials.openaiBaseUrl,
      });
      rawTranscript = asr.transcript;
      asrLabel = asr.modelLabel;
    }
  } else if (simulatedText && simulatedText.trim()) {
    rawTranscript = simulatedText.trim();
    asrLabel = audioBlob
      ? `${formatModelLabel(routing.voiceAsrProvider, routing.voiceAsrModel, true)}`
      : '模拟口述输入';
    if (audioBlob && !hasAsrKey) {
      usedDemoAsr = true;
    }
  } else {
    rawTranscript = buildDefaultDemoTranscript(glossaryUsed);
    asrLabel = formatModelLabel(routing.voiceAsrProvider, routing.voiceAsrModel, true);
    usedDemoAsr = true;
  }

  if (!rawTranscript.trim()) {
    rawTranscript = buildDefaultDemoTranscript(glossaryUsed);
    usedDemoAsr = true;
  }

  // Step 3: Three-tier restrained polishing (`clean` / `restrained` / `literary`)
  const hasPolishKey = hasProviderKey(routing.voicePolishProvider, credentials);
  const localFallback = demoPolishTranscript(rawTranscript);

  if (!hasPolishKey) {
    const polishLabel = formatModelLabel(
      routing.voicePolishProvider,
      routing.voicePolishModel,
      true,
    );
    return {
      rawTranscript,
      clean: localFallback.clean,
      restrained: localFallback.restrained,
      literary: localFallback.literary,
      glossaryUsed,
      providerLabel: `${asrLabel} → ${polishLabel}`,
      isDemo: true,
    };
  }

  const response = await generateProviderText({
    provider: routing.voicePolishProvider,
    model: routing.voicePolishModel,
    systemInstruction: buildVoicePolishSystemPrompt(glossaryUsed),
    userPrompt: buildVoicePolishUserPrompt(rawTranscript),
    jsonSchema: VOICE_POLISH_JSON_SCHEMA as unknown as Record<string, unknown>,
    expectJson: true,
    credentials,
    fastMode: true,
  });

  const parsed = extractJsonObject<RawPolishPayload>(response.text);

  return {
    rawTranscript,
    clean: parsed?.clean?.trim() || localFallback.clean,
    restrained: parsed?.restrained?.trim() || localFallback.restrained,
    literary: parsed?.literary?.trim() || localFallback.literary,
    glossaryUsed,
    providerLabel: `${asrLabel} → ${response.modelLabel}`,
    isDemo: usedDemoAsr,
  };
}

/* -------------------------------------------------------------------------- */
/*  Browser / Tauri WebView AudioRecorderController                           */
/* -------------------------------------------------------------------------- */

const BAR_COUNT = 16;

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  return PREFERRED_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function formatMicError(err: unknown): Error {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return new Error('麦克风权限未开启，请在系统或浏览器设置中允许麦克风访问，或使用模拟口述体验。');
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return new Error('未检测到可用麦克风设备，请接入麦克风或使用模拟口述体验。');
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return new Error('麦克风正被其他应用占用，无法启动录音。');
  }
  return err instanceof Error ? err : new Error('无法启动录音设备');
}

/**
 * Cross-platform browser / WebView audio recorder producing real-time 16-bar
 * normalized audio levels (`0..1`) via Web Audio `AnalyserNode` and returning
 * an encoded `Blob` on `stop()`.
 */
export class AudioRecorderController {
  private mediaStream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private chunks: Blob[] = [];
  private mimeType = 'audio/webm';
  private rafId: number | null = null;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private isCancelled = false;
  private smoothedLevels: number[] = Array(BAR_COUNT).fill(0);

  isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  async start(onLevels: (levels: number[]) => void): Promise<void> {
    if (!this.isSupported()) {
      throw new Error('当前运行环境不支持浏览器录音 API（MediaRecorder）。');
    }

    // Ensure any previous session is cleanly disposed
    this.cleanupResources();
    this.isCancelled = false;
    this.chunks = [];
    this.smoothedLevels = Array(BAR_COUNT).fill(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.mediaStream = stream;

      const selectedMime = pickSupportedMimeType();
      this.mimeType = selectedMime ?? 'audio/webm';

      const recorder = selectedMime
        ? new MediaRecorder(stream, { mimeType: selectedMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (!this.isCancelled && event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      };

      this.mediaRecorder = recorder;
      this.setupAnalyser(stream, onLevels);
      recorder.start(100);
    } catch (err) {
      this.cleanupResources();
      throw formatMicError(err);
    }
  }

  async stop(): Promise<Blob | null> {
    const recorder = this.mediaRecorder;
    if (!recorder) {
      this.cleanupResources();
      return null;
    }

    if (recorder.state === 'inactive') {
      const blob =
        this.chunks.length > 0 ? new Blob(this.chunks, { type: recorder.mimeType || this.mimeType }) : null;
      this.cleanupResources();
      return blob;
    }

    return new Promise<Blob | null>((resolve) => {
      const finalize = () => {
        const result =
          !this.isCancelled && this.chunks.length > 0
            ? new Blob(this.chunks, { type: recorder.mimeType || this.mimeType })
            : null;
        this.cleanupResources();
        resolve(result);
      };

      recorder.onstop = finalize;
      recorder.onerror = finalize;

      try {
        recorder.stop();
      } catch {
        finalize();
      }
    });
  }

  cancel(): void {
    this.isCancelled = true;
    const recorder = this.mediaRecorder;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors during cancellation
      }
    }
    this.chunks = [];
    this.cleanupResources();
  }

  private setupAnalyser(stream: MediaStream, onLevels: (levels: number[]) => void): void {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      onLevels(Array(BAR_COUNT).fill(0.08));
      return;
    }

    try {
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;

      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);

      this.audioContext = ctx;
      this.analyser = analyser;
      this.sourceNode = source;

      const binCount = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(binCount);

      const sampleTick = () => {
        if (!this.analyser || this.isCancelled) return;
        this.analyser.getByteFrequencyData(dataArray);

        const nextLevels: number[] = [];
        for (let i = 0; i < BAR_COUNT; i += 1) {
          const startBin = Math.floor((i * binCount) / BAR_COUNT);
          const endBin = Math.max(startBin + 1, Math.floor(((i + 1) * binCount) / BAR_COUNT));
          let sum = 0;
          for (let b = startBin; b < endBin && b < binCount; b += 1) {
            sum += dataArray[b] ?? 0;
          }
          const avg = sum / Math.max(1, endBin - startBin);
          const normalized = Math.max(0, Math.min(1, avg / 255));
          // Light temporal smoothing for calm organic bar motion
          const smoothed = this.smoothedLevels[i] * 0.35 + normalized * 0.65;
          const clamped = Number(Math.max(0, Math.min(1, smoothed)).toFixed(4));
          this.smoothedLevels[i] = clamped;
          nextLevels.push(clamped);
        }

        onLevels(nextLevels);
      };

      // Emit an immediate frame so UI waveforms respond without waiting for next paint
      sampleTick();

      if (typeof requestAnimationFrame === 'function') {
        const loop = () => {
          if (!this.analyser || this.isCancelled) return;
          sampleTick();
          this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);
      } else {
        this.timerId = setInterval(sampleTick, 60);
      }
    } catch {
      // If Web Audio fails to initialize (e.g. restricted sandbox), keep recording cleanly
      onLevels(Array(BAR_COUNT).fill(0.08));
    }
  }

  private cleanupResources(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.sourceNode = null;
    }
    this.analyser = null;
    if (this.audioContext) {
      try {
        void this.audioContext.close();
      } catch {
        // Ignore close errors
      }
      this.audioContext = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      this.mediaStream = null;
    }
    this.mediaRecorder = null;
  }
}
