/**
 * Official BYOK provider adapters for DeepSeek, Gemini (`@google/genai` Interactions API),
 * and OpenAI (Chat Completions, Responses Web Search, and Audio Transcriptions).
 */

import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_MODEL_IDS,
  DEFAULT_PROVIDER_BASE_URLS,
  type AIProviderId,
  type ProviderCredentials,
  type ResearchSource,
} from '@/types/domain';

/* -------------------------------------------------------------------------- */
/*  Provider Helpers & Gemini Model Deprecation Guard                         */
/* -------------------------------------------------------------------------- */

const DEPRECATED_GEMINI_PATTERNS: RegExp[] = [
  /^gemini-1\.5(?:-|$)/i,
  /^gemini-2\.0(?:-|$)/i,
  /^gemini-2\.5(?:-|$)/i,
  /^gemini-3-pro(?:-|$)/i,
  /^gemini-3\.5-flash$/i,
  /^gemini-3\.7-flash$/i,
  /^gemini-4-argon$/i,
];

/**
 * Ensures deprecated Gemini models (`gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`, etc.)
 * are never sent to the Gemini API, upgrading them to current canonical models.
 */
export function sanitizeGeminiModel(
  model: string | undefined,
  fallback: string = DEFAULT_MODEL_IDS.gemini.fast,
): string {
  const trimmed = (model ?? '').trim();
  if (!trimmed) return fallback;
  if (DEPRECATED_GEMINI_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return fallback;
  }
  return trimmed;
}

export function sanitizeGeminiTranscribeModel(model: string | undefined): string {
  const trimmed = (model ?? '').trim();
  if (!trimmed) return DEFAULT_MODEL_IDS.gemini.transcribe;
  if (
    trimmed === 'gemini-3.5-transcribe' ||
    DEPRECATED_GEMINI_PATTERNS.some((pattern) => pattern.test(trimmed))
  ) {
    return DEFAULT_MODEL_IDS.gemini.transcribe;
  }
  return trimmed;
}

export function getProviderApiKey(
  provider: AIProviderId,
  credentials: ProviderCredentials,
): string {
  switch (provider) {
    case 'deepseek':
      return (credentials.deepseekApiKey ?? '').trim();
    case 'gemini':
      return (credentials.geminiApiKey ?? '').trim();
    case 'openai':
      return (credentials.openaiApiKey ?? '').trim();
  }
}

export function hasProviderKey(
  provider: AIProviderId,
  credentials: ProviderCredentials,
): boolean {
  return getProviderApiKey(provider, credentials).length > 0;
}

export function formatModelLabel(
  provider: AIProviderId,
  model: string,
  isDemo = false,
): string {
  const providerName =
    provider === 'deepseek' ? 'DeepSeek' : provider === 'gemini' ? 'Gemini' : 'OpenAI';
  const resolvedModel =
    provider === 'gemini'
      ? sanitizeGeminiModel(model, DEFAULT_MODEL_IDS.gemini.fast)
      : model.trim();
  const base = `${providerName} · ${resolvedModel}`;
  return isDemo ? `${base}（演示）` : base;
}

function normalizeBaseUrl(rawUrl: string | undefined, fallback: string): string {
  const value = (rawUrl ?? '').trim();
  return (value || fallback).replace(/\/+$/, '');
}

/* -------------------------------------------------------------------------- */
/*  Robust JSON & Media Helpers                                               */
/* -------------------------------------------------------------------------- */

/**
 * Extracts and parses a JSON object from raw model text, tolerating fenced code blocks
 * or accidental prose wrappers around the JSON payload.
 */
export function extractJsonObject<T>(raw: string): T | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Direct parse
  try {
    const parsed = JSON.parse(trimmed) as T;
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Fall through to extraction heuristics
  }

  // 2. Markdown ```json ... ``` fence
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim()) as T;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Fall through
    }
  }

  // 3. First balanced-ish outer `{ ... }` slice
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = trimmed.slice(firstBrace, lastBrace + 1);
    try {
      const parsed = JSON.parse(slice) as T;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      return null;
    }
  }

  return null;
}

export function normalizeAudioMimeType(rawMime?: string): string {
  const cleaned = (rawMime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!cleaned) return 'audio/webm';
  if (cleaned === 'audio/mp4' || cleaned === 'audio/x-m4a') return 'audio/m4a';
  if (cleaned === 'audio/x-wav' || cleaned === 'audio/wave') return 'audio/wav';
  return cleaned;
}

function extensionForAudioMime(mimeType: string): string {
  switch (mimeType) {
    case 'audio/wav':
      return 'wav';
    case 'audio/mp3':
    case 'audio/mpeg':
      return 'mp3';
    case 'audio/ogg':
    case 'audio/opus':
      return 'ogg';
    case 'audio/m4a':
    case 'audio/aac':
      return 'm4a';
    case 'audio/flac':
      return 'flac';
    default:
      return 'webm';
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return uint8ArrayToBase64(new Uint8Array(buffer));
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('无法读取录音二进制数据'));
    reader.readAsDataURL(blob);
  });
}

function extractHostname(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

function extractInteractionText(interaction: {
  output_text?: string;
  steps?: Array<{
    type: string;
    content?: Array<{ type: string; text?: string }>;
  }>;
}): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const parts: string[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const item of step.content ?? []) {
      if (item.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
        parts.push(item.text);
      }
    }
  }
  return parts.join('\n').trim();
}

function extractMarkdownLinks(text: string): ResearchSource[] {
  const seen = new Set<string>();
  const sources: ResearchSource[] = [];
  const regex = /\[([^\]\n]{2,80})\]\((https?:\/\/[^\s)]+)\)/g;
  for (const match of text.matchAll(regex)) {
    const title = match[1]?.trim();
    const url = match[2]?.trim();
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ title, url });
  }
  return sources;
}

/* -------------------------------------------------------------------------- */
/*  Unified Text / Structured Generation Across DeepSeek, Gemini, OpenAI      */
/* -------------------------------------------------------------------------- */

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProviderTextRequest {
  provider: AIProviderId;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  history?: ChatTurn[];
  jsonSchema?: Record<string, unknown>;
  expectJson?: boolean;
  credentials: ProviderCredentials;
  fastMode?: boolean;
}

export interface ProviderTextResponse {
  text: string;
  modelLabel: string;
}

async function callGeminiText(params: ProviderTextRequest): Promise<ProviderTextResponse> {
  const apiKey = getProviderApiKey('gemini', params.credentials);
  if (!apiKey) {
    throw new Error('未配置 Gemini API Key');
  }

  const fallbackModel = params.fastMode
    ? DEFAULT_MODEL_IDS.gemini.fast
    : DEFAULT_MODEL_IDS.gemini.deep;
  const safeModel = sanitizeGeminiModel(params.model, fallbackModel);

  const ai = new GoogleGenAI({ apiKey });

  const history = (params.history ?? []).filter((turn) => turn.content.trim().length > 0);
  const input =
    history.length > 0
      ? [
          ...history.map((turn) =>
            turn.role === 'user'
              ? {
                  type: 'user_input' as const,
                  content: [{ type: 'text' as const, text: turn.content }],
                }
              : {
                  type: 'model_output' as const,
                  content: [{ type: 'text' as const, text: turn.content }],
                },
          ),
          {
            type: 'user_input' as const,
            content: [{ type: 'text' as const, text: params.userPrompt }],
          },
        ]
      : params.userPrompt;

  const interaction = await ai.interactions.create({
    model: safeModel,
    system_instruction: params.systemInstruction,
    input,
    store: false,
    ...(params.fastMode ? { generation_config: { thinking_level: 'low' as const } } : {}),
    ...(params.expectJson && params.jsonSchema
      ? {
          response_format: {
            type: 'text' as const,
            mime_type: 'application/json' as const,
            schema: params.jsonSchema,
          },
        }
      : params.expectJson
        ? {
            response_format: {
              type: 'text' as const,
              mime_type: 'application/json' as const,
            },
          }
        : {}),
  });

  const text = extractInteractionText(interaction);
  return {
    text,
    modelLabel: formatModelLabel('gemini', safeModel),
  };
}

async function callOpenAICompatibleChat(
  params: ProviderTextRequest,
): Promise<ProviderTextResponse> {
  const isDeepSeek = params.provider === 'deepseek';
  const apiKey = getProviderApiKey(params.provider, params.credentials);
  if (!apiKey) {
    throw new Error(`未配置 ${isDeepSeek ? 'DeepSeek' : 'OpenAI'} API Key`);
  }

  const baseUrl = isDeepSeek
    ? normalizeBaseUrl(params.credentials.deepseekBaseUrl, DEFAULT_PROVIDER_BASE_URLS.deepseek)
    : normalizeBaseUrl(params.credentials.openaiBaseUrl, DEFAULT_PROVIDER_BASE_URLS.openai);

  const model =
    params.model.trim() ||
    (isDeepSeek ? DEFAULT_MODEL_IDS.deepseek.chat : DEFAULT_MODEL_IDS.openai.chat);

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: params.systemInstruction },
    ...(params.history ?? [])
      .filter((turn) => turn.content.trim().length > 0)
      .map((turn) => ({ role: turn.role, content: turn.content })),
    { role: 'user', content: params.userPrompt },
  ];

  const isReasoner = /reasoner|^o1|^o3|^o4/i.test(model);
  const body: Record<string, unknown> = {
    model,
    messages,
  };

  // DeepSeek Chat & standard OpenAI chat models support strict JSON object mode
  if (params.expectJson && !isReasoner) {
    body.response_format = { type: 'json_object' };
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `${isDeepSeek ? 'DeepSeek' : 'OpenAI'} 接口请求失败（HTTP ${response.status}）：${errText.slice(0, 200)}`,
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };

  const text = data.choices?.[0]?.message?.content?.trim() ?? '';
  return {
    text,
    modelLabel: formatModelLabel(params.provider, model),
  };
}

export async function generateProviderText(
  params: ProviderTextRequest,
): Promise<ProviderTextResponse> {
  if (params.provider === 'gemini') {
    return callGeminiText(params);
  }
  return callOpenAICompatibleChat(params);
}

/* -------------------------------------------------------------------------- */
/*  Web Search Grounding (Gemini Google Search & OpenAI Web Search)           */
/* -------------------------------------------------------------------------- */

export async function runGeminiWebSearch(params: {
  model: string;
  systemInstruction: string;
  query: string;
  apiKey: string;
}): Promise<{ text: string; sources: ResearchSource[]; modelLabel: string }> {
  const safeModel = sanitizeGeminiModel(params.model, DEFAULT_MODEL_IDS.gemini.fast);
  const ai = new GoogleGenAI({ apiKey: params.apiKey.trim() });

  const interaction = await ai.interactions.create({
    model: safeModel,
    system_instruction: params.systemInstruction,
    input: params.query,
    tools: [{ type: 'google_search' }],
    store: false,
  });

  const text = extractInteractionText(interaction);
  const sources: ResearchSource[] = [];
  const seenUrls = new Set<string>();

  for (const step of interaction.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const item of step.content ?? []) {
      if (item.type !== 'text') continue;
      for (const ann of item.annotations ?? []) {
        if (ann.type !== 'url_citation') continue;
        const url = ann.url?.trim();
        const title = ann.title?.trim() || extractHostname(url) || '参考来源';
        const dedupKey = url ?? title;
        if (seenUrls.has(dedupKey)) continue;
        seenUrls.add(dedupKey);
        sources.push(url ? { title, url } : { title });
      }
    }
  }

  if (sources.length === 0) {
    for (const link of extractMarkdownLinks(text)) {
      const key = link.url ?? link.title;
      if (!seenUrls.has(key)) {
        seenUrls.add(key);
        sources.push(link);
      }
    }
  }

  return {
    text,
    sources,
    modelLabel: `${formatModelLabel('gemini', safeModel)} · Google Search`,
  };
}

export async function runOpenAIWebSearch(params: {
  model: string;
  systemInstruction: string;
  query: string;
  apiKey: string;
  baseUrl?: string;
}): Promise<{ text: string; sources: ResearchSource[]; modelLabel: string }> {
  const baseUrl = normalizeBaseUrl(params.baseUrl, DEFAULT_PROVIDER_BASE_URLS.openai);
  const model = params.model.trim() || DEFAULT_MODEL_IDS.openai.chat;

  const response = await fetch(`${baseUrl}/responses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model,
      instructions: params.systemInstruction,
      input: params.query,
      tools: [{ type: 'web_search_preview' }],
    }),
  });

  // Fallback for OpenAI-compatible proxies that do not expose `/responses`
  if (response.status === 404 || response.status === 405) {
    const fallback = await callOpenAICompatibleChat({
      provider: 'openai',
      model,
      systemInstruction: params.systemInstruction,
      userPrompt: params.query,
      credentials: {
        deepseekApiKey: '',
        geminiApiKey: '',
        openaiApiKey: params.apiKey,
        openaiBaseUrl: params.baseUrl,
      },
    });
    return {
      text: fallback.text,
      sources: extractMarkdownLinks(fallback.text),
      modelLabel: `${fallback.modelLabel} · Web`,
    };
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenAI Web Search 请求失败（HTTP ${response.status}）：${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as {
    output_text?: string;
    output?: Array<{
      type?: string;
      content?: Array<{
        type?: string;
        text?: string;
        annotations?: Array<{
          type?: string;
          title?: string;
          url?: string;
        }>;
      }>;
    }>;
  };

  const textParts: string[] = [];
  const sources: ResearchSource[] = [];
  const seenUrls = new Set<string>();

  for (const outputItem of data.output ?? []) {
    for (const part of outputItem.content ?? []) {
      if (typeof part.text === 'string' && part.text.trim()) {
        textParts.push(part.text.trim());
      }
      for (const ann of part.annotations ?? []) {
        if (ann.type !== 'url_citation') continue;
        const url = ann.url?.trim();
        const title = ann.title?.trim() || extractHostname(url) || '参考来源';
        const dedupKey = url ?? title;
        if (seenUrls.has(dedupKey)) continue;
        seenUrls.add(dedupKey);
        sources.push(url ? { title, url } : { title });
      }
    }
  }

  const text = (data.output_text?.trim() || textParts.join('\n').trim());
  if (sources.length === 0) {
    sources.push(...extractMarkdownLinks(text));
  }

  return {
    text,
    sources,
    modelLabel: `${formatModelLabel('openai', model)} · Web Search`,
  };
}

/* -------------------------------------------------------------------------- */
/*  Dedicated Speech-to-Text ASR (Gemini Transcribe 1 v1beta & OpenAI)        */
/* -------------------------------------------------------------------------- */

export async function transcribeWithGemini(params: {
  audioBlob: Blob;
  model: string;
  customVocabulary: string[];
  apiKey: string;
}): Promise<{ transcript: string; modelLabel: string }> {
  const safeModel = sanitizeGeminiTranscribeModel(params.model);
  const ai = new GoogleGenAI({
    apiKey: params.apiKey.trim(),
    httpOptions: { apiVersion: 'v1beta' },
  });

  const base64Data = await blobToBase64(params.audioBlob);
  const mimeType = normalizeAudioMimeType(params.audioBlob.type);
  const vocab = params.customVocabulary.slice(0, 1000);

  const interaction = await ai.interactions.create({
    model: safeModel,
    input: [
      {
        type: 'audio',
        data: base64Data,
        mime_type: mimeType,
      },
    ],
    generation_config: {
      transcription_config: {
        mode: { type: 'verbatim' },
        ...(vocab.length > 0 ? { custom_vocabulary: vocab } : {}),
      },
    },
  });

  const transcript = extractInteractionText(interaction);
  return {
    transcript,
    modelLabel: `Gemini · ${safeModel}`,
  };
}

export async function transcribeWithOpenAI(params: {
  audioBlob: Blob;
  model: string;
  customVocabulary: string[];
  apiKey: string;
  baseUrl?: string;
}): Promise<{ transcript: string; modelLabel: string }> {
  const baseUrl = normalizeBaseUrl(params.baseUrl, DEFAULT_PROVIDER_BASE_URLS.openai);
  const model = params.model.trim() || DEFAULT_MODEL_IDS.openai.transcribe;
  const mimeType = normalizeAudioMimeType(params.audioBlob.type);
  const ext = extensionForAudioMime(mimeType);

  const formData = new FormData();
  formData.append('file', params.audioBlob, `dictation.${ext}`);
  formData.append('model', model);
  formData.append('language', 'zh');

  if (params.customVocabulary.length > 0) {
    const hint = `专有名词与人名地名参考：${params.customVocabulary.slice(0, 80).join('、')}。`;
    formData.append('prompt', hint);
  }

  const response = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey.trim()}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenAI 语音转写失败（HTTP ${response.status}）：${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as { text?: string };
  return {
    transcript: (data.text ?? '').trim(),
    modelLabel: `OpenAI · ${model}`,
  };
}
