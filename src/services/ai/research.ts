/**
 * Spotlight (`⌘K`) Research & Web Grounding service:
 * - `web` mode: Gemini Google Search (`tools: [{ type: 'google_search' }]`) or OpenAI Web Search
 * - `fast` mode: Direct low-latency conceptual lookup (DeepSeek / Gemini / OpenAI)
 * - Graceful zero-key Chinese literary/historical demo fallback (`isDemo: true`)
 */

import {
  DEFAULT_MODEL_IDS,
  type ProviderCredentials,
  type ResearchMode,
  type ResearchResult,
  type ResearchSource,
  type TaskModelRouting,
} from '@/types/domain';
import {
  RESEARCH_FAST_JSON_SCHEMA,
  buildResearchSystemPrompt,
  buildResearchUserPrompt,
} from './prompts';
import {
  extractJsonObject,
  formatModelLabel,
  generateProviderText,
  getProviderApiKey,
  hasProviderKey,
  runGeminiWebSearch,
  runOpenAIWebSearch,
} from './providers';

/* -------------------------------------------------------------------------- */
/*  Output Parsers & Demo Grounded References                                 */
/* -------------------------------------------------------------------------- */

function parseTitledResearchText(rawText: string, fallbackQuery: string): {
  title: string;
  body: string;
} {
  const cleaned = rawText.trim();
  if (!cleaned) {
    return {
      title: fallbackQuery.trim().slice(0, 28) || '考据摘要',
      body: '未检索到明确条目，请尝试补充年代、地域或器物专名重新查询。',
    };
  }

  const lines = cleaned.split(/\r?\n/);
  const firstLine = lines[0]?.trim() ?? '';
  const titleMatch = firstLine.match(/^(?:#{1,3}\s*)?(?:标题|词条|主题)[：:]\s*(.+)$/);
  if (titleMatch?.[1]) {
    const title = titleMatch[1].trim().replace(/^[《「『“]+|[》」』”]+$/g, '');
    const body = lines.slice(1).join('\n').trim() || cleaned;
    return { title: title.slice(0, 36), body };
  }

  const headingMatch = firstLine.match(/^#{1,3}\s+(.+)$/);
  if (headingMatch?.[1]) {
    const title = headingMatch[1].trim();
    const body = lines.slice(1).join('\n').trim() || cleaned;
    return { title: title.slice(0, 36), body };
  }

  return {
    title: fallbackQuery.trim().slice(0, 28) || '考据摘要',
    body: cleaned,
  };
}

interface RawFastResearchPayload {
  title?: string;
  body?: string;
  sources?: Array<{ title?: string; url?: string }>;
}

function buildDemoResearchResult(params: {
  query: string;
  mode: ResearchMode;
  routing: TaskModelRouting;
}): ResearchResult & { isDemo: true } {
  const { query, mode, routing } = params;
  const trimmed = query.trim();
  const now = Date.now();

  const providerLabel =
    mode === 'web'
      ? `${formatModelLabel(
          routing.researchWebProvider,
          routing.researchWebModel ||
            (routing.researchWebProvider === 'gemini'
              ? DEFAULT_MODEL_IDS.gemini.fast
              : DEFAULT_MODEL_IDS.openai.chat),
          true,
        )} · 联网考据`
      : `${formatModelLabel(
          routing.researchFastProvider,
          routing.researchFastModel || DEFAULT_MODEL_IDS.deepseek.chat,
          true,
        )} · 快查`;

  // Tailored grounded scholarly demos for common Republican-era / literary queries
  if (/邮戳|邮局|寄信|平信|挂号|海关邮政|中华邮政/.test(trimmed)) {
    return {
      query: trimmed,
      mode,
      title: '1930年代上海邮戳与挂号信实务',
      body: [
        '1930年代中华邮政在沪推行干支与民国纪年并行的圆形日戳（三格腰框戳）：上弧为地名（如「上海」），中栏腰框标民国年份、月、日与投递班次（如「廿三·九·十·午」），下弧常附英文地名「SHANGHAI」或支局编号。',
        '写作避坑：法租界内霞飞路、公馆马路等支局收寄挂号信时，除加盖支局圆戳外，还需贴编号挂号签条并由邮差领回执；普通平信不会出现封蜡火漆，只有保价信、外交邮袋或银行机密函件才使用火漆印封。',
      ].join('\n\n'),
      sources: [
        { title: '上海市档案馆：《民国时期上海邮政史料汇编》' },
        { title: '《中国邮政邮戳图鉴（民国卷）》' },
      ],
      providerLabel,
      createdAt: now,
      isDemo: true,
    };
  }

  if (/巡捕房|法租界|霞飞路|捕房|安南巡捕/.test(trimmed)) {
    return {
      query: trimmed,
      mode,
      title: '上海法租界巡捕房建制与街区管辖',
      body: [
        '上海法租界警务由法租界公董局警务处（俗称总巡捕房，设于薛华立路 / 建国中路）统辖，下设麦兰、卢家湾、霞飞路（宝建路）等分区捕房。一线巡街配置法籍警官、华籍巡捕与俗称「安南巡捕」的越籍巡警，配发警哨、短警棍与号牌。',
        '写作避坑：法租界与公共租界（英美工部局）司法与警务彼此独立，跨界抓人必须经「会审/引渡」或持对方捕房签认的拘票，华探私下越界办案极易引发管辖冲突；夜间十点后冷巷巡夜多听胶底鞋声与铜哨，而非现代警笛。',
      ].join('\n\n'),
      sources: [
        { title: '《上海租界志·警务篇》（上海社会科学院出版社）' },
        { title: '上海法租界公董局年报（1932–1936）' },
      ],
      providerLabel,
      createdAt: now,
      isDemo: true,
    };
  }

  if (/渡口|轮渡|黄浦江|十六铺|外白渡桥/.test(trimmed)) {
    return {
      query: trimmed,
      mode,
      title: '民国黄浦江轮渡与十六铺码头作息',
      body: [
        '1930年代黄浦江两岸往来以市轮渡（东昌路—北京东路、东沟等航线）及私营舢板为主，木壳蒸汽渡轮清晨五时许开航，晚间约九至十时收班；十六铺码头则昼夜停靠长江与浙东班轮，货栈苦力与报关行天未亮即已喧闹。',
        '写作避坑：深秋白露后江面晨雾浓重，渡轮常鸣低沉汽笛缓行，码头石阶因潮汐返潮极滑；乘市轮渡购铜元或角票，而非纸质对号船票，只有江轮客舱才按房舱、官舱、统舱查验船票。',
      ].join('\n\n'),
      sources: [
        { title: '《上海港史（古近代部分）》' },
        { title: '《上海内河航运志·黄浦江轮渡》' },
      ],
      providerLabel,
      createdAt: now,
      isDemo: true,
    };
  }

  return {
    query: trimmed,
    mode,
    title: `${trimmed.slice(0, 22)}${trimmed.length > 22 ? '…' : ''} · 考据线索`,
    body: [
      `围绕「${trimmed}」，当前处于离线演示模式（尚未配置对应模型 API Key）。配置 Gemini（推荐 gemini-helium 开启 Google Search 联网）或 DeepSeek / OpenAI 密钥后，此处将返回经实时核查的年代节点、器物形制与可点击溯源链接。`,
      '写作核查建议：落笔前请重点确认三项易穿帮细节——（1）该称谓或器物是否在故事设定年份前已实际通行；（2）地域俗称与官方文书叫法是否混淆；（3）涉及光线、气味、票据或交通耗时的物理尺度是否前后一致。',
    ].join('\n\n'),
    sources: [
      { title: '配置 Gemini / OpenAI API Key 后自动附带实时联网出处' },
    ],
    providerLabel,
    createdAt: now,
    isDemo: true,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Research Query Entrypoint                                          */
/* -------------------------------------------------------------------------- */

export async function runResearchQuery(params: {
  query: string;
  mode: ResearchMode;
  routing: TaskModelRouting;
  credentials: ProviderCredentials;
}): Promise<ResearchResult & { isDemo?: boolean }> {
  const { mode, routing, credentials } = params;
  const query = params.query.trim();

  if (!query) {
    return buildDemoResearchResult({ query: '空白查询', mode, routing });
  }

  if (mode === 'web') {
    const provider = routing.researchWebProvider;
    if (!hasProviderKey(provider, credentials)) {
      return buildDemoResearchResult({ query, mode, routing });
    }

    const systemInstruction = buildResearchSystemPrompt('web');
    const userPrompt = buildResearchUserPrompt(query);

    if (provider === 'gemini') {
      const result = await runGeminiWebSearch({
        model: routing.researchWebModel || DEFAULT_MODEL_IDS.gemini.fast,
        systemInstruction,
        query: userPrompt,
        apiKey: getProviderApiKey('gemini', credentials),
      });

      const { title, body } = parseTitledResearchText(result.text, query);
      return {
        query,
        mode: 'web',
        title,
        body,
        sources: result.sources,
        providerLabel: result.modelLabel,
        createdAt: Date.now(),
        isDemo: false,
      };
    }

    const result = await runOpenAIWebSearch({
      model: routing.researchWebModel || DEFAULT_MODEL_IDS.openai.chat,
      systemInstruction,
      query: userPrompt,
      apiKey: getProviderApiKey('openai', credentials),
      baseUrl: credentials.openaiBaseUrl,
    });

    const { title, body } = parseTitledResearchText(result.text, query);
    return {
      query,
      mode: 'web',
      title,
      body,
      sources: result.sources,
      providerLabel: result.modelLabel,
      createdAt: Date.now(),
      isDemo: false,
    };
  }

  // `fast` mode: direct low-latency model query (DeepSeek / Gemini / OpenAI)
  const fastProvider = routing.researchFastProvider;
  if (!hasProviderKey(fastProvider, credentials)) {
    return buildDemoResearchResult({ query, mode: 'fast', routing });
  }

  const response = await generateProviderText({
    provider: fastProvider,
    model:
      routing.researchFastModel ||
      (fastProvider === 'gemini'
        ? DEFAULT_MODEL_IDS.gemini.fast
        : fastProvider === 'openai'
          ? DEFAULT_MODEL_IDS.openai.fast
          : DEFAULT_MODEL_IDS.deepseek.chat),
    systemInstruction: buildResearchSystemPrompt('fast'),
    userPrompt: buildResearchUserPrompt(query),
    jsonSchema: RESEARCH_FAST_JSON_SCHEMA as unknown as Record<string, unknown>,
    expectJson: true,
    credentials,
    fastMode: true,
  });

  const parsed = extractJsonObject<RawFastResearchPayload>(response.text);
  if (parsed?.body?.trim()) {
    const sources: ResearchSource[] = Array.isArray(parsed.sources)
      ? parsed.sources
          .filter((s) => Boolean(s?.title?.trim()))
          .map((s) =>
            s.url?.trim()
              ? { title: s.title!.trim(), url: s.url.trim() }
              : { title: s.title!.trim() },
          )
      : [];

    return {
      query,
      mode: 'fast',
      title: parsed.title?.trim() || query.slice(0, 28),
      body: parsed.body.trim(),
      sources,
      providerLabel: response.modelLabel,
      createdAt: Date.now(),
      isDemo: false,
    };
  }

  const fallbackParsed = parseTitledResearchText(response.text, query);
  return {
    query,
    mode: 'fast',
    title: fallbackParsed.title,
    body: fallbackParsed.body,
    sources: [],
    providerLabel: response.modelLabel,
    createdAt: Date.now(),
    isDemo: false,
  };
}
