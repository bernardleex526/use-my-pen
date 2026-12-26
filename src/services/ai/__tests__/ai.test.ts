import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CONTEXT_SELECTION,
  DEFAULT_MODEL_IDS,
  DEFAULT_PROVIDER_CREDENTIALS,
  DEFAULT_TASK_ROUTING,
  type Book,
  type Chapter,
  type ChatMessage,
  type Persona,
  type ProviderCredentials,
  type ReferenceNote,
} from '@/types/domain';

const { googleGenAICtorSpy, interactionsCreateSpy } = vi.hoisted(() => ({
  googleGenAICtorSpy: vi.fn(),
  interactionsCreateSpy: vi.fn(),
}));

vi.mock('@google/genai', () => {
  class MockGoogleGenAI {
    interactions = {
      create: interactionsCreateSpy,
    };
    constructor(options: unknown) {
      googleGenAICtorSpy(options);
    }
  }
  return { GoogleGenAI: MockGoogleGenAI };
});

import {
  ANTI_GHOSTWRITING_GUARDRAIL,
  AudioRecorderController,
  BUILTIN_PERSONAS,
  buildContextBlock,
  extractGlossaryTerms,
  runChapterCritique,
  runFollowUpChat,
  runOutlineDebate,
  runResearchQuery,
  runRoundtableCritique,
  runSelectionCritique,
  transcribeAndPolishAudio,
} from '../index';
import { sanitizeGeminiModel } from '../providers';

/* -------------------------------------------------------------------------- */
/*  Test Fixtures                                                             */
/* -------------------------------------------------------------------------- */

const SAMPLE_BOOK: Book = {
  id: 'book_bailu',
  title: '白露未晞',
  subtitle: '1934年秋，上海旧事',
  masterOutline: '邮政稽核员沈砚在追查一封迟到七年的挂号信时，卷入法租界巡捕房与旧友周明远的秘密交易。',
  masterBeats: ['收到旧邮戳挂号信', '无声茶局试探旧友', '十六铺渡口交锋'],
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

const SAMPLE_CHAPTER: Chapter = {
  id: 'chap_1',
  bookId: 'book_bailu',
  volumeLabel: '卷一 · 秋雾',
  title: '第一章 旧邮戳',
  shortTitle: '旧邮戳',
  sortOrder: 0,
  outlineItems: ['沈砚在邮局分拣室发现民国十六年旧戳信件', '周明远托茶房捎来口信约见'],
  contentJson: '{}',
  contentPlain: [
    '白露刚过，霞飞路上的法国梧桐还没落尽，湿冷的雾气却已经顺着分拣室的铁窗缝渗了进来。',
    '沈砚捏起那只发黄的牛皮纸信封，心里顿时涌起一阵说不清的不安，他明白这封信一定隐藏着不可告人的秘密。',
    '信封背面的腰框邮戳模糊得几乎辨不出班次，唯有「法租界」三个字还带着一点干涸的墨渍。',
  ].join('\n\n'),
  summaryText: '沈砚发现旧邮戳信件。',
  wordCount: 120,
  deviceId: 'dev_test',
  versionSeq: 1,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

const SAMPLE_NOTES: ReferenceNote[] = [
  {
    id: 'note_1',
    bookId: 'book_bailu',
    category: 'character',
    title: '沈砚（字清和）',
    body: '中华邮政上海总局稽核员，化名：沈三。常随身携带一枚「铜壳怀表」。',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'note_2',
    bookId: 'book_bailu',
    category: 'world',
    title: '法租界巡捕房 / 霞飞路',
    body: '公董局警务处下辖分区捕房，涉及《上海租界志》所述跨界引渡程序。',
    sourceLabel: '上海租界志',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'note_3',
    bookId: 'book_bailu',
    category: 'character',
    title: '周明远',
    body: '沈砚旧友，如今在十六铺经营商行。',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'note_deleted',
    bookId: 'book_bailu',
    category: 'world',
    title: '已删除词条',
    body: '不应进入词表或上下文',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    deletedAt: 1700000005000,
  },
];

const EMPTY_CREDS: ProviderCredentials = { ...DEFAULT_PROVIDER_CREDENTIALS };

function mockJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/* -------------------------------------------------------------------------- */
/*  Tests                                                                     */
/* -------------------------------------------------------------------------- */

describe('AI Editorial, Voice & Research Services', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('BUILTIN_PERSONAS & model safety', () => {
    it('defines 3 harsh built-in personas using canonical non-deprecated models', () => {
      expect(BUILTIN_PERSONAS).toHaveLength(3);

      const editor = BUILTIN_PERSONAS.find((p) => p.id === 'editor');
      const screenwriter = BUILTIN_PERSONAS.find((p) => p.id === 'screenwriter');
      const director = BUILTIN_PERSONAS.find((p) => p.id === 'director');

      expect(editor).toMatchObject({
        name: '主编',
        provider: 'deepseek',
        model: DEFAULT_MODEL_IDS.deepseek.reasoner,
        strictness: 'harsh',
        isBuiltin: true,
      });
      expect(screenwriter).toMatchObject({
        name: '编剧',
        provider: 'openai',
        model: DEFAULT_MODEL_IDS.openai.chat,
        strictness: 'harsh',
        isBuiltin: true,
      });
      expect(director).toMatchObject({
        name: '导演',
        provider: 'gemini',
        model: DEFAULT_MODEL_IDS.gemini.deep,
        strictness: 'harsh',
        isBuiltin: true,
      });

      // Ensure anti-ghostwriting guardrail explicitly bans ghostwriting & numeric scores
      expect(ANTI_GHOSTWRITING_GUARDRAIL).toContain('绝不替作者写小说');
      expect(ANTI_GHOSTWRITING_GUARDRAIL).toContain('数字打分');
      expect(ANTI_GHOSTWRITING_GUARDRAIL).toContain('客套赞美');
    });

    it('upgrades deprecated Gemini models to current canonical models', () => {
      expect(sanitizeGeminiModel('gemini-2.5-flash')).toBe('gemini-helium');
      expect(sanitizeGeminiModel('gemini-2.5-pro', 'gemini-4-neon')).toBe('gemini-4-neon');
      expect(sanitizeGeminiModel('gemini-2.0-flash')).toBe('gemini-helium');
      expect(sanitizeGeminiModel('gemini-1.5-pro')).toBe('gemini-helium');
      expect(sanitizeGeminiModel('gemini-4-neon')).toBe('gemini-4-neon');
      expect(sanitizeGeminiModel('gemini-4-carbon')).toBe('gemini-4-carbon');
      expect(sanitizeGeminiModel('gemini-helium')).toBe('gemini-helium');
    });
  });

  describe('extractGlossaryTerms', () => {
    it('silently extracts deduplicated titles, aliases, labeled and quoted proper nouns while skipping deleted notes', () => {
      const terms = extractGlossaryTerms(SAMPLE_NOTES);

      expect(terms).toContain('沈砚');
      expect(terms).toContain('清和');
      expect(terms).toContain('法租界巡捕房');
      expect(terms).toContain('霞飞路');
      expect(terms).toContain('周明远');
      expect(terms).toContain('沈三');
      expect(terms).toContain('铜壳怀表');
      expect(terms).toContain('上海租界志');
      expect(terms).not.toContain('已删除词条');

      // Deduplicated
      const uniqueCount = new Set(terms.map((t) => t.toLowerCase())).size;
      expect(uniqueCount).toBe(terms.length);
    });

    it('caps custom vocabulary at 1,000 terms for gemini-transcribe-1', () => {
      const manyNotes: ReferenceNote[] = Array.from({ length: 1200 }, (_, i) => ({
        id: `n_${i}`,
        bookId: 'book_bailu',
        category: 'world',
        title: `专名词条${i + 1}`,
        body: '',
        createdAt: 1,
        updatedAt: 1,
      }));
      const terms = extractGlossaryTerms(manyNotes);
      expect(terms.length).toBe(1000);
    });
  });

  describe('buildContextBlock', () => {
    it('strictly honors all 4 ContextSelection toggles', () => {
      const full = buildContextBlock({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        prevChapterSummary: '前章交代了沈砚早年与周明远在南京同窗。',
        notes: SAMPLE_NOTES,
        context: DEFAULT_CONTEXT_SELECTION,
      });

      expect(full).toContain('【全书总纲】');
      expect(full).toContain('白露未晞');
      expect(full).toContain('【设定与考据资料】');
      expect(full).toContain('法租界巡捕房');
      expect(full).not.toContain('已删除词条');
      expect(full).toContain('【前章摘要】');
      expect(full).toContain('南京同窗');
      expect(full).toContain('【当前章节】');
      expect(full).toContain('[P0]');
      expect(full).toContain('[P1]');

      const minimal = buildContextBlock({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        prevChapterSummary: '前章摘要',
        notes: SAMPLE_NOTES,
        context: { master: false, notes: false, prev: false, current: false },
      });
      expect(minimal).not.toContain('【全书总纲】');
      expect(minimal).not.toContain('【设定与考据资料】');
      expect(minimal).not.toContain('【前章摘要】');
      expect(minimal).not.toContain('[P0]');
    });
  });

  describe('runChapterCritique', () => {
    it('returns grounded Chinese demo critique with anchored quotes and no numeric scores when API key is empty', async () => {
      const editor = BUILTIN_PERSONAS[0];
      const res = await runChapterCritique({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: editor,
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: EMPTY_CREDS,
      });

      expect(res.isDemo).toBe(true);
      expect(res.summary.personaId).toBe('editor');
      expect(res.summary.thesis).not.toMatch(/\d+(?:\.\d+)?\s*\/\s*10/);
      expect(res.annotations.length).toBeGreaterThanOrEqual(2);
      for (const ann of res.annotations) {
        expect(SAMPLE_CHAPTER.contentPlain).toContain(ann.quote);
        expect(ann.paragraphIndex).toBeTypeOf('number');
        expect(ann.status).toBe('open');
        expect(ann.question.length).toBeGreaterThan(4);
      }
    });

    it('calls live DeepSeek API for 主编 and parses anchored JSON critique', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  thesis: '第二段心理直白解释毁掉了开篇辛辛苦苦攒起来的雾气感。',
                  annotations: [
                    {
                      quote: '心里顿时涌起一阵说不清的不安，他明白这封信一定隐藏着不可告人的秘密',
                      paragraphIndex: 1,
                      issueType: '旁白越界',
                      critique: '「说不清的不安」「不可告人的秘密」是典型的廉价概括，把悬念当成标签贴给读者。',
                      question: '如果删掉这句心理独白，只写沈砚看到邮戳时的手指动作，够不够说明他心虚？',
                    },
                  ],
                }),
              },
            },
          ],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const res = await runChapterCritique({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: BUILTIN_PERSONAS[0],
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: { ...EMPTY_CREDS, deepseekApiKey: 'sk-deepseek-test' },
      });

      expect(res.isDemo).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.deepseek.com/chat/completions');
      const sentBody = JSON.parse(String(init.body)) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      expect(sentBody.model).toBe('deepseek-reasoner');
      expect(sentBody.messages[0].content).toContain('绝不替作者写小说');
      expect(res.annotations[0].paragraphIndex).toBe(1);
      expect(res.annotations[0].issueType).toBe('旁白越界');
      expect(res.summary.modelLabel).toBe('DeepSeek · deepseek-reasoner');
    });

    it('calls live Gemini Interactions API (`gemini-4-neon`) for 导演 and enforces structured JSON schema', async () => {
      interactionsCreateSpy.mockResolvedValue({
        id: 'inter_1',
        output_text: JSON.stringify({
          thesis: '镜头停在信封上太久，忽略了分拣室里的空间纵深与声音阻力。',
          annotations: [
            {
              quote: '湿冷的雾气却已经顺着分拣室的铁窗缝渗了进来',
              issueType: '声景单薄',
              critique: '视觉交代工整，但缺少声音与触觉的即时刺痛。',
              question: '此刻分拣室里除了雾气，还有什么声响在提醒沈砚时间紧迫？',
            },
          ],
        }),
        steps: [],
      });

      const director = BUILTIN_PERSONAS[2];
      const res = await runChapterCritique({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: director,
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: { ...EMPTY_CREDS, geminiApiKey: 'AIza-test-key' },
      });

      expect(res.isDemo).toBe(false);
      expect(googleGenAICtorSpy).toHaveBeenCalledWith({ apiKey: 'AIza-test-key' });
      expect(interactionsCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-4-neon',
          store: false,
          response_format: expect.objectContaining({
            type: 'text',
            mime_type: 'application/json',
          }),
        }),
      );
      expect(res.annotations[0].paragraphIndex).toBe(0);
      expect(res.summary.modelLabel).toBe('Gemini · gemini-4-neon');
    });
  });

  describe('runRoundtableCritique', () => {
    it('runs all personas in parallel, builds roundtableDebate entries, and merges distinct annotations', async () => {
      const res = await runRoundtableCritique({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        personas: BUILTIN_PERSONAS,
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: EMPTY_CREDS,
      });

      expect(res.isDemo).toBe(true);
      expect(res.summary.personaId).toBe('roundtable');
      expect(res.summary.roundtableDebate).toHaveLength(3);
      expect(res.summary.roundtableDebate?.map((d) => d.personaId)).toEqual([
        'editor',
        'screenwriter',
        'director',
      ]);
      expect(res.annotations.length).toBeGreaterThanOrEqual(2);
      // Quotes are deduplicated across panel
      const uniqueQuotes = new Set(res.annotations.map((a) => a.quote));
      expect(uniqueQuotes.size).toBe(res.annotations.length);
    });
  });

  describe('runOutlineDebate, runFollowUpChat & runSelectionCritique', () => {
    it('produces Socratic outline questions with adoptable memos in demo & live OpenAI modes', async () => {
      const demo = await runOutlineDebate({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: BUILTIN_PERSONAS[1],
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: EMPTY_CREDS,
      });
      expect(demo.isDemo).toBe(true);
      expect(demo.questions.length).toBeGreaterThanOrEqual(2);
      expect(demo.questions.every((q) => q.adopted === false && q.suggestedNote.length > 5)).toBe(
        true,
      );

      globalThis.fetch = vi.fn().mockResolvedValue(
        mockJsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  questions: [
                    {
                      question: '沈砚明知周明远来者不善，为什么非要在当天下午独自赴茶局？',
                      suggestedNote: '补足沈砚必须当天单独见周明远的紧迫私心',
                    },
                  ],
                }),
              },
            },
          ],
        }),
      ) as unknown as typeof fetch;

      const live = await runOutlineDebate({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: BUILTIN_PERSONAS[1],
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: { ...EMPTY_CREDS, openaiApiKey: 'sk-openai-test' },
      });
      expect(live.isDemo).toBe(false);
      expect(live.questions).toHaveLength(1);
      expect(live.questions[0].personaName).toBe('编剧');
    });

    it('refuses ghostwriting in follow-up chat demo and forwards history + replyContext in live Gemini chat', async () => {
      const demoRefusal = await runFollowUpChat({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: BUILTIN_PERSONAS[0],
        history: [],
        userMessage: '帮我重写第二段，写得更有悬念一点',
        replyContext: '局部挑刺：「心里顿时涌起一阵说不清的不安」',
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: EMPTY_CREDS,
      });
      expect(demoRefusal.isDemo).toBe(true);
      expect(demoRefusal.reply).toContain('绝不替你代写');

      interactionsCreateSpy.mockResolvedValue({
        id: 'inter_chat',
        output_text: '删掉心理概括后，让沈砚停顿在邮戳缺角处即可——他在怕谁认出这枚印记？',
        steps: [],
      });

      const history: ChatMessage[] = [
        {
          id: 'm1',
          role: 'user',
          personaId: 'director',
          content: '我觉得开篇氛围还可以。',
          createdAt: 1,
        },
        {
          id: 'm2',
          role: 'assistant',
          personaId: 'director',
          content: '氛围够，但第二段把镜头切成了旁白说教。',
          createdAt: 2,
        },
      ];

      const liveChat = await runFollowUpChat({
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        notes: SAMPLE_NOTES,
        persona: BUILTIN_PERSONAS[2],
        history,
        userMessage: '那如果只保留动作细节呢？',
        replyContext: '沈砚捏起那只发黄的牛皮纸信封',
        context: DEFAULT_CONTEXT_SELECTION,
        credentials: { ...EMPTY_CREDS, geminiApiKey: 'AIza-chat-key' },
      });

      expect(liveChat.isDemo).toBe(false);
      expect(liveChat.reply).toContain('邮戳缺角');
      const callArg = interactionsCreateSpy.mock.calls[0]?.[0] as {
        input: Array<{ type: string }>;
        system_instruction: string;
      };
      expect(Array.isArray(callArg.input)).toBe(true);
      expect(callArg.input.map((s) => s.type)).toEqual([
        'user_input',
        'model_output',
        'user_input',
      ]);
      expect(callArg.system_instruction).toContain('绝不替作者写小说');
    });

    it('runs focused selection critique (`局部挑刺`) in both demo and live modes', async () => {
      const demo = await runSelectionCritique({
        selectedText: '心里顿时涌起一阵说不清的不安',
        chapter: SAMPLE_CHAPTER,
        persona: BUILTIN_PERSONAS[0],
        credentials: EMPTY_CREDS,
      });
      expect(demo.isDemo).toBe(true);
      expect(demo.critique.length).toBeGreaterThan(10);
      expect(demo.question.length).toBeGreaterThan(8);

      const customPersona: Persona = {
        ...BUILTIN_PERSONAS[1],
        id: 'custom_dialogue',
        name: '对白挑刺员',
        isBuiltin: false,
      };
      globalThis.fetch = vi.fn().mockResolvedValue(
        mockJsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  critique: '「说不清的不安」属于偷懒的抽象词，削弱了人物的职业克制感。',
                  question: '一个干了十年邮政稽核的人突然心慌时，他的手会先做什么？',
                }),
              },
            },
          ],
        }),
      ) as unknown as typeof fetch;

      const live = await runSelectionCritique({
        selectedText: '心里顿时涌起一阵说不清的不安',
        chapter: SAMPLE_CHAPTER,
        persona: customPersona,
        credentials: { ...EMPTY_CREDS, openaiApiKey: 'sk-openai-sel' },
      });
      expect(live.isDemo).toBe(false);
      expect(live.critique).toContain('抽象词');
      expect(live.modelLabel).toBe('OpenAI · gpt-4.1');
    });
  });

  describe('transcribeAndPolishAudio', () => {
    it('strips oral fillers into faithful 3-tier demo output without inventing details when keys are empty', async () => {
      const res = await transcribeAndPolishAudio({
        simulatedText:
          '嗯，那个，就是说沈砚走到法租界巡捕房门前的时候，天色挺暗的，然后他没说话，看了一眼门牌。',
        notes: SAMPLE_NOTES,
        routing: DEFAULT_TASK_ROUTING,
        credentials: EMPTY_CREDS,
      });

      expect(res.isDemo).toBe(true);
      expect(res.glossaryUsed).toContain('沈砚');
      expect(res.glossaryUsed).toContain('法租界巡捕房');
      expect(res.clean).not.toContain('那个');
      expect(res.clean).not.toContain('就是说');
      expect(res.clean).toContain('沈砚');
      expect(res.restrained).toContain('法租界巡捕房');
      expect(res.literary.length).toBeGreaterThan(10);
    });

    it('uses Gemini `gemini-transcribe-1` on `v1beta` with `custom_vocabulary` and DeepSeek polishing when live keys exist', async () => {
      interactionsCreateSpy.mockResolvedValue({
        id: 'inter_asr',
        output_text: '嗯，沈砚在霞飞路停住脚步，然后把信封收进衣袋。',
        steps: [],
      });

      globalThis.fetch = vi.fn().mockResolvedValue(
        mockJsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  clean: '沈砚在霞飞路停住脚步，然后把信封收进衣袋。',
                  restrained: '沈砚在霞飞路停下脚步，将信封收进衣袋。',
                  literary: '沈砚驻足霞飞路，将信封收入衣袋。',
                }),
              },
            },
          ],
        }),
      ) as unknown as typeof fetch;

      const audioBlob = new Blob([new Uint8Array([1, 2, 3, 4])], {
        type: 'audio/webm;codecs=opus',
      });

      const res = await transcribeAndPolishAudio({
        audioBlob,
        notes: SAMPLE_NOTES,
        routing: DEFAULT_TASK_ROUTING,
        credentials: {
          ...EMPTY_CREDS,
          geminiApiKey: 'AIza-asr-key',
          deepseekApiKey: 'sk-ds-polish',
        },
      });

      expect(res.isDemo).toBe(false);
      // Verify v1beta opt-in for gemini-transcribe-1
      expect(googleGenAICtorSpy).toHaveBeenCalledWith({
        apiKey: 'AIza-asr-key',
        httpOptions: { apiVersion: 'v1beta' },
      });
      // Verify custom_vocabulary injection & normalized MIME type
      expect(interactionsCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-transcribe-1',
          input: [
            expect.objectContaining({
              type: 'audio',
              mime_type: 'audio/webm',
            }),
          ],
          generation_config: {
            transcription_config: {
              mode: { type: 'verbatim' },
              custom_vocabulary: expect.arrayContaining(['沈砚', '法租界巡捕房', '霞飞路']),
            },
          },
        }),
      );
      expect(res.rawTranscript).toContain('霞飞路');
      expect(res.restrained).toBe('沈砚在霞飞路停下脚步，将信封收进衣袋。');
      expect(res.literary).toBe('沈砚驻足霞飞路，将信封收入衣袋。');
    });

    it('supports OpenAI `gpt-4o-transcribe` with glossary terms injected in `prompt`', async () => {
      const fetchMock = vi
        .fn()
        // 1st call: OpenAI audio transcription
        .mockResolvedValueOnce(
          mockJsonResponse({ text: '那个，周明远在十六铺码头等了半个钟头。' }),
        )
        // 2nd call: OpenAI polishing
        .mockResolvedValueOnce(
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    clean: '周明远在十六铺码头等了半个钟头。',
                    restrained: '周明远在十六铺码头等了半小时。',
                    literary: '周明远在十六铺码头候了半个钟头。',
                  }),
                },
              },
            ],
          }),
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const audioBlob = new Blob([new Uint8Array([9, 8, 7])], { type: 'audio/wav' });
      const res = await transcribeAndPolishAudio({
        audioBlob,
        notes: SAMPLE_NOTES,
        routing: {
          ...DEFAULT_TASK_ROUTING,
          voiceAsrProvider: 'openai',
          voiceAsrModel: DEFAULT_MODEL_IDS.openai.transcribe,
          voicePolishProvider: 'openai',
          voicePolishModel: DEFAULT_MODEL_IDS.openai.fast,
        },
        credentials: { ...EMPTY_CREDS, openaiApiKey: 'sk-openai-asr' },
      });

      expect(res.isDemo).toBe(false);
      const [asrUrl, asrInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(asrUrl).toBe('https://api.openai.com/v1/audio/transcriptions');
      expect(asrInit.body).toBeInstanceOf(FormData);
      const form = asrInit.body as FormData;
      expect(form.get('model')).toBe('gpt-4o-transcribe');
      expect(String(form.get('prompt'))).toContain('周明远');
      expect(res.restrained).toBe('周明远在十六铺码头等了半小时。');
    });
  });

  describe('runResearchQuery', () => {
    it('returns grounded Chinese demo research card when keys are empty', async () => {
      const res = await runResearchQuery({
        query: '1930年代上海邮戳样式',
        mode: 'web',
        routing: DEFAULT_TASK_ROUTING,
        credentials: EMPTY_CREDS,
      });

      expect(res.isDemo).toBe(true);
      expect(res.mode).toBe('web');
      expect(res.title).toContain('邮戳');
      expect(res.body).toContain('中华邮政');
      expect(res.sources.length).toBeGreaterThan(0);
    });

    it('uses Gemini Google Search tool (`tools: [{ type: "google_search" }]`) and extracts real URL citations', async () => {
      interactionsCreateSpy.mockResolvedValue({
        id: 'inter_search',
        output_text:
          '标题：1934年上海法租界公董局警务建制\n1934年法租界总巡捕房设于薛华立路，分区设麦兰、霞飞路等捕房，跨界缉捕须经公董局与工部局会签。',
        steps: [
          {
            type: 'model_output',
            content: [
              {
                type: 'text',
                text: '1934年法租界总巡捕房设于薛华立路。',
                annotations: [
                  {
                    type: 'url_citation',
                    title: '上海市地方志办公室 · 上海租界志',
                    url: 'https://shtong.gov.cn/example-zujie',
                  },
                  {
                    type: 'url_citation',
                    title: '上海档案信息网',
                    url: 'https://archives.sh.cn/example-police',
                  },
                ],
              },
            ],
          },
        ],
      });

      const res = await runResearchQuery({
        query: '1934年法租界巡捕房分布',
        mode: 'web',
        routing: DEFAULT_TASK_ROUTING,
        credentials: { ...EMPTY_CREDS, geminiApiKey: 'AIza-search-key' },
      });

      expect(res.isDemo).toBe(false);
      expect(interactionsCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-helium',
          tools: [{ type: 'google_search' }],
          store: false,
        }),
      );
      expect(res.title).toBe('1934年上海法租界公董局警务建制');
      expect(res.sources).toEqual([
        {
          title: '上海市地方志办公室 · 上海租界志',
          url: 'https://shtong.gov.cn/example-zujie',
        },
        {
          title: '上海档案信息网',
          url: 'https://archives.sh.cn/example-police',
        },
      ]);
    });

    it('uses OpenAI Web Search Responses API when researchWebProvider is openai', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse({
          output_text: '标题：十六铺码头轮渡班次\n1930年代十六铺客运码头早班江轮多于黎明前靠泊。',
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: '标题：十六铺码头轮渡班次\n1930年代十六铺客运码头早班江轮多于黎明前靠泊。',
                  annotations: [
                    {
                      type: 'url_citation',
                      title: '上海港史料',
                      url: 'https://example.org/shanghai-port',
                    },
                  ],
                },
              ],
            },
          ],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const res = await runResearchQuery({
        query: '十六铺码头轮渡',
        mode: 'web',
        routing: {
          ...DEFAULT_TASK_ROUTING,
          researchWebProvider: 'openai',
          researchWebModel: DEFAULT_MODEL_IDS.openai.chat,
        },
        credentials: { ...EMPTY_CREDS, openaiApiKey: 'sk-openai-web' },
      });

      expect(res.isDemo).toBe(false);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.openai.com/v1/responses');
      expect(JSON.parse(String(init.body))).toMatchObject({
        tools: [{ type: 'web_search_preview' }],
      });
      expect(res.sources).toEqual([
        { title: '上海港史料', url: 'https://example.org/shanghai-port' },
      ]);
    });

    it('uses configured fast model directly in fast research mode', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        mockJsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '民国干支与公历邮戳对照',
                  body: '民国二十三年即公历1934年，白露节气落在9月8日，邮戳腰框常写作「廿三·九·八」。',
                  sources: [{ title: '中华邮政邮戳汇编' }],
                }),
              },
            },
          ],
        }),
      ) as unknown as typeof fetch;

      const res = await runResearchQuery({
        query: '1934年白露是民国几年几月几日',
        mode: 'fast',
        routing: DEFAULT_TASK_ROUTING,
        credentials: { ...EMPTY_CREDS, deepseekApiKey: 'sk-ds-fast' },
      });

      expect(res.isDemo).toBe(false);
      expect(res.mode).toBe('fast');
      expect(res.title).toBe('民国干支与公历邮戳对照');
      expect(res.body).toContain('1934年');
      expect(res.sources).toEqual([{ title: '中华邮政邮戳汇编' }]);
    });
  });

  describe('AudioRecorderController', () => {
    const originalMediaDevices = navigator.mediaDevices;
    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalAudioContext = window.AudioContext;

    afterEach(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        value: originalMediaDevices,
        configurable: true,
      });
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = originalMediaRecorder;
      (window as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
    });

    it('records audio, emits 16 normalized levels in [0, 1], stops cleanly with Blob, and supports cancel', async () => {
      const stopTrackSpy = vi.fn();
      const fakeStream = {
        getTracks: () => [{ stop: stopTrackSpy }],
      } as unknown as MediaStream;

      Object.defineProperty(navigator, 'mediaDevices', {
        value: {
          getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        },
        configurable: true,
      });

      class MockMediaRecorder {
        static isTypeSupported = vi.fn().mockReturnValue(true);
        state: 'inactive' | 'recording' = 'inactive';
        mimeType = 'audio/webm';
        ondataavailable: ((e: BlobEvent) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;

        start() {
          this.state = 'recording';
          this.ondataavailable?.({
            data: new Blob([new Uint8Array([10, 20, 30])], { type: 'audio/webm' }),
          } as BlobEvent);
        }

        stop() {
          this.state = 'inactive';
          this.onstop?.();
        }
      }

      const closeCtxSpy = vi.fn().mockResolvedValue(undefined);
      class MockAudioContext {
        createAnalyser() {
          return {
            fftSize: 64,
            smoothingTimeConstant: 0.7,
            frequencyBinCount: 32,
            getByteFrequencyData(arr: Uint8Array) {
              for (let i = 0; i < arr.length; i += 1) {
                arr[i] = (i * 8) % 256;
              }
            },
          };
        }
        createMediaStreamSource() {
          return {
            connect: vi.fn(),
            disconnect: vi.fn(),
          };
        }
        close = closeCtxSpy;
      }

      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = MockMediaRecorder;
      (window as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;

      const controller = new AudioRecorderController();
      expect(controller.isSupported()).toBe(true);

      const emitted: number[][] = [];
      await controller.start((levels) => emitted.push(levels));

      expect(emitted.length).toBeGreaterThanOrEqual(1);
      expect(emitted[0]).toHaveLength(16);
      for (const lvl of emitted[0]) {
        expect(lvl).toBeGreaterThanOrEqual(0);
        expect(lvl).toBeLessThanOrEqual(1);
      }

      const blob = await controller.stop();
      expect(blob).toBeInstanceOf(Blob);
      expect(blob?.size).toBe(3);
      expect(stopTrackSpy).toHaveBeenCalled();
      expect(closeCtxSpy).toHaveBeenCalled();

      // Test cancel() path releases resources and yields null on subsequent stop
      await controller.start(() => {});
      controller.cancel();
      expect(await controller.stop()).toBeNull();
    });

    it('gracefully handles denied microphone permission with clear Chinese error', async () => {
      const deniedError = new Error('Permission denied');
      deniedError.name = 'NotAllowedError';

      Object.defineProperty(navigator, 'mediaDevices', {
        value: {
          getUserMedia: vi.fn().mockRejectedValue(deniedError),
        },
        configurable: true,
      });

      class MockMediaRecorder {
        static isTypeSupported = vi.fn().mockReturnValue(true);
      }
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = MockMediaRecorder;

      const controller = new AudioRecorderController();
      await expect(controller.start(() => {})).rejects.toThrow('麦克风权限未开启');
    });
  });
});
