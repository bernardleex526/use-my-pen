/**
 * AI Editorial Board services:
 * - Single-persona chapter critique (sharp thesis + anchored red-pen annotations, zero scores)
 * - Parallel multi-persona roundtable critique (consensus & perspective tension)
 * - Socratic outline debate (non-ghostwriting interrogation + adoptable outline memos)
 * - Multi-turn editorial follow-up chat with anti-ghostwriting guardrails
 * - Sentence/selection-level focused critique (`局部挑刺`)
 */

import type {
  Annotation,
  Book,
  Chapter,
  ChatMessage,
  ContextSelection,
  CritiqueSummary,
  OutlineQuestion,
  Persona,
  ProviderCredentials,
  ReferenceNote,
  RoundtableDebateEntry,
} from '@/types/domain';
import {
  BUILTIN_PERSONAS,
  CHAPTER_CRITIQUE_JSON_SCHEMA,
  OUTLINE_DEBATE_JSON_SCHEMA,
  SELECTION_CRITIQUE_JSON_SCHEMA,
  buildChapterCritiqueSystemPrompt,
  buildChapterCritiqueUserPrompt,
  buildContextBlock,
  buildFollowUpSystemPrompt,
  buildFollowUpUserPrompt,
  buildOutlineDebateSystemPrompt,
  buildOutlineDebateUserPrompt,
  buildSelectionCritiqueSystemPrompt,
  buildSelectionCritiqueUserPrompt,
  splitParagraphs,
} from './prompts';
import {
  extractJsonObject,
  formatModelLabel,
  generateProviderText,
  hasProviderKey,
} from './providers';

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter += 1;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

/* -------------------------------------------------------------------------- */
/*  Text Anchoring & Anti-Score Sanitization Helpers                          */
/* -------------------------------------------------------------------------- */

function stripOuterQuotes(text: string): string {
  return text.trim().replace(/^[「『“"'《]+/, '').replace(/[」』”"'》]+$/, '').trim();
}

/**
 * Strips accidental numeric score snippets (e.g. "8.5/10", "评分：85分") if a model
 * ignores instructions, enforcing the zero-score literary review discipline.
 */
function stripAccidentalScores(text: string): string {
  return text
    .replace(/(?:综合)?(?:评分|打分|得分)[：:]\s*\d+(?:\.\d+)?(?:\s*\/\s*\d+|\s*分)?[。；，,\s]*/g, '')
    .replace(/\b\d+(?:\.\d+)?\s*\/\s*(?:10|100)\b\s*分?/g, '')
    .trim();
}

interface AnchorMatch {
  quote: string;
  paragraphIndex?: number;
}

function locateQuoteInManuscript(
  contentPlain: string,
  rawQuote: string,
  hintedParagraphIndex?: number,
): AnchorMatch {
  const paragraphs = splitParagraphs(contentPlain);
  const cleaned = stripOuterQuotes(rawQuote);
  if (!cleaned || paragraphs.length === 0) {
    return { quote: cleaned || rawQuote.trim(), paragraphIndex: hintedParagraphIndex };
  }

  // 1. Check hinted paragraph first
  if (
    typeof hintedParagraphIndex === 'number' &&
    hintedParagraphIndex >= 0 &&
    hintedParagraphIndex < paragraphs.length &&
    paragraphs[hintedParagraphIndex].includes(cleaned)
  ) {
    return { quote: cleaned, paragraphIndex: hintedParagraphIndex };
  }

  // 2. Exact match across all paragraphs
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (paragraphs[i].includes(cleaned)) {
      return { quote: cleaned, paragraphIndex: i };
    }
  }

  // 3. Substring fallback (first 10-14 non-whitespace chars) to keep TipTap anchor live
  const probe = cleaned.slice(0, Math.min(12, cleaned.length));
  if (probe.length >= 6) {
    for (let i = 0; i < paragraphs.length; i += 1) {
      const idx = paragraphs[i].indexOf(probe);
      if (idx !== -1) {
        const end = Math.min(paragraphs[i].length, idx + Math.max(cleaned.length, 24));
        const snapped = paragraphs[i].slice(idx, end).trim();
        return { quote: snapped, paragraphIndex: i };
      }
    }
  }

  return {
    quote: cleaned,
    paragraphIndex:
      typeof hintedParagraphIndex === 'number' &&
      hintedParagraphIndex >= 0 &&
      hintedParagraphIndex < paragraphs.length
        ? hintedParagraphIndex
        : undefined,
  };
}

/**
 * Extracts crisp sentence anchors directly from any live manuscript for zero-key demo mode
 * so red-pen highlights work accurately on both starter chapters and freshly written drafts.
 */
function pickManuscriptQuotes(contentPlain: string, maxCount = 3): AnchorMatch[] {
  const paragraphs = splitParagraphs(contentPlain);
  const picks: AnchorMatch[] = [];

  for (let pIdx = 0; pIdx < paragraphs.length && picks.length < maxCount; pIdx += 1) {
    const para = paragraphs[pIdx];
    const sentences = para
      .split(/(?<=[。！？；])/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 8);

    const candidate = sentences.find((s) => s.length >= 10 && s.length <= 42) ?? sentences[0] ?? para;
    const clipped = candidate.length > 40 ? candidate.slice(0, 38).trim() : candidate;
    if (clipped.length >= 6) {
      picks.push({ quote: clipped, paragraphIndex: pIdx });
    }
  }

  if (picks.length === 0) {
    picks.push({ quote: '当前章节正文尚未成段', paragraphIndex: 0 });
  }
  return picks;
}

/* -------------------------------------------------------------------------- */
/*  Grounded Chinese Demo Generators (Zero-Key Graceful Fallback)             */
/* -------------------------------------------------------------------------- */

interface RawCritiqueItem {
  quote?: string;
  paragraphIndex?: number;
  issueType?: string;
  critique?: string;
  question?: string;
}

interface RawCritiquePayload {
  thesis?: string;
  annotations?: RawCritiqueItem[];
}

function buildDemoChapterCritique(params: {
  book: Book;
  chapter: Chapter;
  persona: Persona;
}): { summary: CritiqueSummary; annotations: Annotation[]; isDemo: true } {
  const { book, chapter, persona } = params;
  const now = Date.now();
  const quotes = pickManuscriptQuotes(chapter.contentPlain, 3);
  const title = chapter.title || chapter.shortTitle || '本章';
  const modelLabel = formatModelLabel(persona.provider, persona.model, true);

  type TemplateItem = { issueType: string; critique: string; question: string };
  let thesis: string;
  let templates: TemplateItem[];

  if (persona.id === 'editor') {
    thesis = `《${title}》的气氛起得够稳，但叙述者在关键转折处替读者把话说尽了——情绪一旦被旁白点破，原本克制的暗流立刻泄气。`;
    templates = [
      {
        issueType: '旁白越界',
        critique: '这一句在读者自己察觉异样之前先下了结论，等于把本该留在停顿里的怀疑直接摊平。',
        question: '如果删掉句中解释动机的半截，只靠前后的反常动作，读者能否自己嗅出不对劲？',
      },
      {
        issueType: '节奏泄压',
        critique: '此处信息密度偏松，修饰语重复交代了前文已经立住的氛围，拖慢了推向下一节点的步伐。',
        question: '这句话究竟推进了哪一条新事实，还是仅仅在重复同一种冷清气氛？',
      },
      {
        issueType: '逻辑缺环',
        critique: '人物此刻的反应跨度略大，缺少一个足够扎手的触发物来证明他为何非现在表态不可。',
        question: '如果对手此刻什么都没多说，这一步转折还能成立吗？',
      },
    ];
  } else if (persona.id === 'screenwriter') {
    thesis = `《${title}》像是一场礼貌的试探，而不是各怀鬼胎的对弈——人物彼此藏得太安全，观众看不到谁会在这一场里真正失血。`;
    templates = [
      {
        issueType: '赌注偏轻',
        critique: '这一回合双方都在打太极，缺少一条「说错一句话就会立刻暴露底牌」的硬性压力线。',
        question: '如果主角在这句之后转身离场，他会失去什么不可挽回的东西？',
      },
      {
        issueType: '对白顺拐',
        critique: '话面与潜台词贴得太近，缺少错位回避或反客为主的攻防节拍，戏剧张力被提前消化。',
        question: '对方真正不敢被戳破的那层顾忌是什么，他会怎么借题发挥把它岔开？',
      },
      {
        issueType: '场尾失钩',
        critique: '段落收束过于平稳，没有给下一场留下必须立刻追看的新债务或新误判。',
        question: '落幕前能不能让一个看似微小的细节打破双方刚刚达成的脆弱平衡？',
      },
    ];
  } else if (persona.id === 'director') {
    thesis = `《${title}》听得出心事，但镜头站位太游离——空间层次、器物阻力与视线落点还没咬合，几处心理暗流只停留在纸面概念。`;
    templates = [
      {
        issueType: '画面失焦',
        critique: '这一句偏抽象概括，摄影机找不到具体的视线锚点或手部动作，读完留不下可辨识的视觉残影。',
        question: '若把整句内心独白静音，镜头对准哪一个器物或细微停顿能让观众读出同一股寒意？',
      },
      {
        issueType: '声景单薄',
        critique: '场景里的环境声与静默切分不够利落，人物动作与周边空气像是彼此隔绝的。',
        question: '此刻屋里或窗外有什么微弱声响，恰好能衬出两人之间的冷场？',
      },
      {
        issueType: '调度平推',
        critique: '人物在空间里的距离始终没变，心理压迫感缺少由远及近或背身回避的物理调度支撑。',
        question: '谁先打破了桌案两侧的安全距离，另一个人又往哪边退了半寸？',
      },
    ];
  } else {
    thesis = `从「${persona.roleFocus}」视角审视，《${title}》已有骨架，但几处核心衔接仍靠作者意志硬推，经不起细究。`;
    templates = [
      {
        issueType: '立据不足',
        critique: `按「${persona.roleFocus}」的标准，这一句缺少足够的文本内支撑，显得像作者在场外替人物代言。`,
        question: '如果必须用前文埋过的具体线索来兑现这一句，它应该回扣到哪里？',
      },
      {
        issueType: '张力稀释',
        critique: '此处收束偏快，把原本值得放大审视的摩擦一笔带过，削弱了整章的余震。',
        question: '你愿不愿意在这里多停一拍，让矛盾真正撞响一次再往下走？',
      },
      {
        issueType: '视角漂移',
        critique: '叙述焦距在这里轻微晃动，读者的代入重心被短暂打断。',
        question: '这一刻我们究竟该站在谁的感官盲区里看这场变故？',
      },
    ];
  }

  const annotations: Annotation[] = quotes.map((anchor, index) => {
    const tpl = templates[index % templates.length];
    return {
      id: makeId('ann'),
      bookId: book.id,
      chapterId: chapter.id,
      personaId: persona.id,
      quote: anchor.quote,
      paragraphIndex: anchor.paragraphIndex,
      issueType: tpl.issueType,
      critique: tpl.critique,
      question: tpl.question,
      status: 'open',
      createdAt: now + index,
      updatedAt: now + index,
    };
  });

  const summary: CritiqueSummary = {
    id: makeId('crit'),
    chapterId: chapter.id,
    personaId: persona.id,
    modelLabel,
    thesis,
    createdAt: now,
  };

  return { summary, annotations, isDemo: true };
}

/* -------------------------------------------------------------------------- */
/*  1. Single-Persona Chapter Critique                                        */
/* -------------------------------------------------------------------------- */

export async function runChapterCritique(params: {
  book: Book;
  chapter: Chapter;
  prevChapterSummary?: string;
  notes: ReferenceNote[];
  persona: Persona;
  context: ContextSelection;
  credentials: ProviderCredentials;
}): Promise<{ summary: CritiqueSummary; annotations: Annotation[]; isDemo?: boolean }> {
  const { book, chapter, prevChapterSummary, notes, persona, context, credentials } = params;

  if (!hasProviderKey(persona.provider, credentials)) {
    return buildDemoChapterCritique({ book, chapter, persona });
  }

  const contextBlock = buildContextBlock({
    book,
    chapter,
    prevChapterSummary,
    notes,
    context,
  });

  const response = await generateProviderText({
    provider: persona.provider,
    model: persona.model,
    systemInstruction: buildChapterCritiqueSystemPrompt(persona),
    userPrompt: buildChapterCritiqueUserPrompt(contextBlock, persona),
    jsonSchema: CHAPTER_CRITIQUE_JSON_SCHEMA as unknown as Record<string, unknown>,
    expectJson: true,
    credentials,
  });

  const parsed = extractJsonObject<RawCritiquePayload>(response.text);
  const now = Date.now();
  const rawThesis =
    parsed?.thesis?.trim() ||
    response.text.split(/\n+/).find((line) => line.trim().length > 8)?.trim() ||
    `「${persona.name}」已完成本章审稿，请重点核查下列红笔批注。`;

  const thesis = stripAccidentalScores(rawThesis);
  const rawItems = Array.isArray(parsed?.annotations) ? parsed.annotations : [];

  const annotations: Annotation[] = rawItems
    .filter((item) => Boolean(item && (item.quote || item.critique)))
    .slice(0, 6)
    .map((item, idx) => {
      const anchor = locateQuoteInManuscript(
        chapter.contentPlain,
        item.quote?.trim() || '',
        typeof item.paragraphIndex === 'number' ? item.paragraphIndex : undefined,
      );
      return {
        id: makeId('ann'),
        bookId: book.id,
        chapterId: chapter.id,
        personaId: persona.id,
        quote: anchor.quote || pickManuscriptQuotes(chapter.contentPlain, 1)[0].quote,
        paragraphIndex: anchor.paragraphIndex,
        issueType: (item.issueType?.trim() || '结构隐患').slice(0, 12),
        critique: stripAccidentalScores(item.critique?.trim() || '此处表达与叙事意图存在错位，建议返工收紧。'),
        question: item.question?.trim() || '若删除此处的解释性词句，人物动机是否依然成立？',
        status: 'open',
        createdAt: now + idx,
        updatedAt: now + idx,
      };
    });

  // Ensure at least one anchored annotation even if an unusual model returned prose-only text
  if (annotations.length === 0) {
    const fallbackAnchor = pickManuscriptQuotes(chapter.contentPlain, 1)[0];
    annotations.push({
      id: makeId('ann'),
      bookId: book.id,
      chapterId: chapter.id,
      personaId: persona.id,
      quote: fallbackAnchor.quote,
      paragraphIndex: fallbackAnchor.paragraphIndex,
      issueType: '审稿聚焦',
      critique: stripAccidentalScores(response.text.slice(0, 160) || '请复核此处的逻辑衔接与表达克制度。'),
      question: '这段文字删去三分之一修饰后，核心冲突会不会更清晰？',
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
  }

  const summary: CritiqueSummary = {
    id: makeId('crit'),
    chapterId: chapter.id,
    personaId: persona.id,
    modelLabel: response.modelLabel,
    thesis,
    createdAt: now,
  };

  return { summary, annotations, isDemo: false };
}

/* -------------------------------------------------------------------------- */
/*  2. Parallel Multi-Persona Roundtable Critique                             */
/* -------------------------------------------------------------------------- */

export async function runRoundtableCritique(params: {
  book: Book;
  chapter: Chapter;
  prevChapterSummary?: string;
  notes: ReferenceNote[];
  personas: Persona[];
  context: ContextSelection;
  credentials: ProviderCredentials;
}): Promise<{ summary: CritiqueSummary; annotations: Annotation[]; isDemo?: boolean }> {
  const { book, chapter, prevChapterSummary, notes, context, credentials } = params;
  const panel = params.personas.length > 0 ? params.personas : BUILTIN_PERSONAS;

  const results = await Promise.all(
    panel.map(async (persona) => {
      const outcome = await runChapterCritique({
        book,
        chapter,
        prevChapterSummary,
        notes,
        persona,
        context,
        credentials,
      });
      return { persona, ...outcome };
    }),
  );

  const allDemo = results.every((r) => r.isDemo === true);
  const now = Date.now();

  const roundtableDebate: RoundtableDebateEntry[] = results.map(({ persona, summary, annotations }) => {
    const leadIssue = annotations[0]?.issueType;
    const leadQuestion = annotations[0]?.question;
    const body = leadQuestion
      ? `${summary.thesis}${leadIssue ? `（焦点：${leadIssue}）` : ''} 追问：${leadQuestion}`
      : summary.thesis;
    return {
      personaId: persona.id,
      name: persona.name,
      modelLabel: summary.modelLabel,
      body,
    };
  });

  // Interleave annotations round-robin across personas, deduplicating identical quotes
  const mergedAnnotations: Annotation[] = [];
  const seenQuotes = new Set<string>();
  const maxPerPanel = 6;
  const maxDepth = Math.max(...results.map((r) => r.annotations.length), 0);

  for (let depth = 0; depth < maxDepth && mergedAnnotations.length < maxPerPanel; depth += 1) {
    for (const r of results) {
      if (mergedAnnotations.length >= maxPerPanel) break;
      const ann = r.annotations[depth];
      if (!ann) continue;
      const key = ann.quote.trim();
      if (seenQuotes.has(key)) continue;
      seenQuotes.add(key);
      mergedAnnotations.push(ann);
    }
  }

  const personaNames = panel.map((p) => p.name).join(' / ');
  const issueTags = Array.from(new Set(mergedAnnotations.map((a) => a.issueType))).slice(0, 3);
  const thesis =
    issueTags.length > 0
      ? `圆桌共识聚焦于「${issueTags.join('、')}」：三位评审虽对节奏与留白各有分歧，但一致认为本章关键转折处仍留有作者替人物过早兜底的痕迹，取舍权交回作者。`
      : `圆桌 ${panel.length} 位评审已并行完成审稿，请对照各方分歧自主裁定修改方向。`;

  const modelLabel = allDemo
    ? `圆桌会审 · ${personaNames}（演示）`
    : `圆桌会审 · ${results.map((r) => r.summary.modelLabel).join(' / ')}`;

  const summary: CritiqueSummary = {
    id: makeId('crit_rt'),
    chapterId: chapter.id,
    personaId: 'roundtable',
    modelLabel,
    thesis,
    roundtableDebate,
    createdAt: now,
  };

  return {
    summary,
    annotations: mergedAnnotations,
    isDemo: allDemo,
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Outline Socratic Debate (`推演模式`)                                    */
/* -------------------------------------------------------------------------- */

interface RawOutlinePayload {
  questions?: Array<{
    question?: string;
    suggestedNote?: string;
  }>;
}

function buildDemoOutlineDebate(params: {
  chapter: Chapter;
  persona: Persona;
}): { questions: OutlineQuestion[]; isDemo: true } {
  const { chapter, persona } = params;
  const now = Date.now();
  const title = chapter.title || chapter.shortTitle || '本章';
  const firstBeat = chapter.outlineItems.find((i) => i.trim().length > 0)?.trim();

  const items: Array<{ question: string; suggestedNote: string }> =
    persona.id === 'screenwriter'
      ? [
          {
            question: firstBeat
              ? `围绕细纲「${firstBeat}」：主角在这场交锋里押上的不可逆赌注究竟是什么？若此刻退缩，代价够不够痛？`
              : `《${title}》这一章里，主角究竟押上了什么不可逆的赌注？如果他推迟一天行动，局面会立刻恶化吗？`,
            suggestedNote: '明确本章不可逆赌注与时间紧迫性，堵死主角安全退场通道',
          },
          {
            question: '对手在这一章里有没有自己独立的算盘，还是仅仅作为「递线索的工具人」站在主角对面？',
            suggestedNote: '为对手补一条与主角诉求错位的私心目标，制造真正攻防',
          },
          {
            question: '本章结尾留给下一章的究竟是一个悬而未决的动作钩子，还是仅仅把场面收平了？',
            suggestedNote: '在章末埋下打破当前脆弱平衡的新变量或错误判断',
          },
        ]
      : persona.id === 'director'
        ? [
            {
              question: firstBeat
                ? `细纲「${firstBeat}」打算落在什么物理空间里演？这个空间本身能否自带压迫感或遮蔽关系？`
                : `《${title}》的核心场面选在什么空间发生？环境光线、声响与器物能否替人物说出一半潜台词？`,
              suggestedNote: '敲定核心场面的空间调度与一枚反复承载心理暗流的道具',
            },
            {
              question: '这一章里哪一刻应该彻底「停掉对白」，只留动作与环境声让观众自己品出转折？',
              suggestedNote: '在关键试探处预留无台词停顿，用动作与环境声替代直白解释',
            },
          ]
        : [
            {
              question: firstBeat
                ? `对照细纲「${firstBeat}」：这条转折在前文或资料库里有没有足够隐蔽的先兆，避免读者觉得是作者临时加戏？`
                : `《${title}》的因果链条是否经得起倒推——人物做出这个决定，究竟是性格必然，还是为了凑下一章的情节？`,
              suggestedNote: '核对核心转折的前文伏笔锚点，剔除「为情节服务」的硬转折',
            },
            {
              question: '如果把这一章拆掉一半篇幅，哪一条信息是全书绝对不能缺的骨头，哪一条只是惯性铺陈？',
              suggestedNote: '标出本章唯一不可删减的核心信息增量，压实过渡段',
            },
            {
              question: '本章结束后，人物对世界的认知或彼此信任度到底发生了什么实质偏移？',
              suggestedNote: '在细纲末尾写清人物关系或认知的净变化量',
            },
          ];

  return {
    questions: items.map((item, idx) => ({
      id: makeId('oq'),
      chapterId: chapter.id,
      personaId: persona.id,
      personaName: persona.name,
      question: item.question,
      suggestedNote: item.suggestedNote,
      adopted: false,
      createdAt: now + idx,
    })),
    isDemo: true,
  };
}

export async function runOutlineDebate(params: {
  book: Book;
  chapter: Chapter;
  notes: ReferenceNote[];
  persona: Persona;
  context: ContextSelection;
  credentials: ProviderCredentials;
}): Promise<{ questions: OutlineQuestion[]; isDemo?: boolean }> {
  const { book, chapter, notes, persona, context, credentials } = params;

  if (!hasProviderKey(persona.provider, credentials)) {
    return buildDemoOutlineDebate({ chapter, persona });
  }

  const contextBlock = buildContextBlock({
    book,
    chapter,
    notes,
    context,
  });

  const response = await generateProviderText({
    provider: persona.provider,
    model: persona.model,
    systemInstruction: buildOutlineDebateSystemPrompt(persona),
    userPrompt: buildOutlineDebateUserPrompt(contextBlock, persona),
    jsonSchema: OUTLINE_DEBATE_JSON_SCHEMA as unknown as Record<string, unknown>,
    expectJson: true,
    credentials,
  });

  const parsed = extractJsonObject<RawOutlinePayload>(response.text);
  const now = Date.now();
  const rawQuestions = Array.isArray(parsed?.questions) ? parsed.questions : [];

  const questions: OutlineQuestion[] = rawQuestions
    .filter((q) => Boolean(q?.question?.trim()))
    .slice(0, 4)
    .map((q, idx) => ({
      id: makeId('oq'),
      chapterId: chapter.id,
      personaId: persona.id,
      personaName: persona.name,
      question: stripAccidentalScores(q.question!.trim()),
      suggestedNote: (q.suggestedNote?.trim() || '在细纲中补足此处的因果支点与人物赌注').slice(0, 60),
      adopted: false,
      createdAt: now + idx,
    }));

  if (questions.length === 0) {
    questions.push({
      id: makeId('oq'),
      chapterId: chapter.id,
      personaId: persona.id,
      personaName: persona.name,
      question: stripAccidentalScores(response.text.slice(0, 200)) || '这一章的核心阻力与人物私心是否已经对齐？',
      suggestedNote: '复核本章核心冲突与因果支点',
      adopted: false,
      createdAt: now,
    });
  }

  return { questions, isDemo: false };
}

/* -------------------------------------------------------------------------- */
/*  4. Multi-Turn Editorial Follow-Up Chat                                    */
/* -------------------------------------------------------------------------- */

export async function runFollowUpChat(params: {
  book: Book;
  chapter: Chapter;
  notes: ReferenceNote[];
  persona: Persona;
  history: ChatMessage[];
  userMessage: string;
  replyContext?: string;
  context: ContextSelection;
  credentials: ProviderCredentials;
}): Promise<{ reply: string; modelLabel: string; isDemo?: boolean }> {
  const { book, chapter, notes, persona, history, userMessage, replyContext, context, credentials } =
    params;

  if (!hasProviderKey(persona.provider, credentials)) {
    const modelLabel = formatModelLabel(persona.provider, persona.model, true);
    const trimmedMsg = userMessage.trim();
    const asksForGhostwriting = /(?:帮我重写|替我写|直接改写|续写一段|给我写一段)/.test(trimmedMsg);
    const focusLabel = replyContext?.trim() ? `针对你挂接的「${replyContext.trim().slice(0, 42)}」，` : '';

    if (asksForGhostwriting) {
      return {
        reply: `${focusLabel}笔必须留在你自己手里，我绝不替你代写替代段落。真正卡住你的不是词藻，而是信息暴露的次序——先问自己：这一句里你到底想让人物「藏住什么」，又想让读者从哪个失态的动作里「漏看出一角」？把解释性形容词全划掉，用两三个具体动作自己重写一遍，再拿来给我挑刺。`,
        modelLabel,
        isDemo: true,
      };
    }

    return {
      reply: `${focusLabel}顺着你刚才的思路往下追一层：你之所以觉得这里需要补解释，往往说明前文埋下的动作阻力还不够硬。以「${persona.name}」的眼光看，别急着加字圆场，反过来试着删掉最直白的那半句——问自己两个问题：第一，如果对方此刻装作没听懂，对话会往哪个更危险的方向滑？第二，有没有一个落在桌面器物或停顿里的细节，能替你把这层潜台词稳稳托住？`,
      modelLabel,
      isDemo: true,
    };
  }

  const contextBlock = buildContextBlock({
    book,
    chapter,
    notes,
    context,
  });

  const recentHistory = history.slice(-10).map((msg) => ({
    role: msg.role,
    content: msg.replyContext
      ? `[聚焦上下文：${msg.replyContext}]\n${msg.content}`
      : msg.content,
  }));

  const response = await generateProviderText({
    provider: persona.provider,
    model: persona.model,
    systemInstruction: buildFollowUpSystemPrompt(persona),
    userPrompt: buildFollowUpUserPrompt({
      contextBlock,
      userMessage,
      replyContext,
    }),
    history: recentHistory,
    expectJson: false,
    credentials,
  });

  return {
    reply: stripAccidentalScores(response.text) || '请把你对这一处的真实意图再说得更尖锐一些。',
    modelLabel: response.modelLabel,
    isDemo: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Focused Selection Critique (`局部挑刺`)                                 */
/* -------------------------------------------------------------------------- */

interface RawSelectionPayload {
  critique?: string;
  question?: string;
}

export async function runSelectionCritique(params: {
  selectedText: string;
  chapter: Chapter;
  persona: Persona;
  credentials: ProviderCredentials;
}): Promise<{ critique: string; question: string; modelLabel: string; isDemo?: boolean }> {
  const { selectedText, chapter, persona, credentials } = params;
  const excerpt = selectedText.trim();

  if (!hasProviderKey(persona.provider, credentials)) {
    const modelLabel = formatModelLabel(persona.provider, persona.model, true);
    const shortExcerpt = excerpt.length > 26 ? `${excerpt.slice(0, 26)}…` : excerpt;
    return {
      critique: `「${shortExcerpt}」这一处的问题不在文法，而在力道分散：叙述者急于向读者传达判断，反而把本该留给人物沉默或动作去承担的张力提前说破了。`,
      question: `如果把这句里最直接点明情绪或结论的词划掉，你能改用哪一个落在现场的物理细节让读者自己悟出来？`,
      modelLabel,
      isDemo: true,
    };
  }

  const response = await generateProviderText({
    provider: persona.provider,
    model: persona.model,
    systemInstruction: buildSelectionCritiqueSystemPrompt(persona),
    userPrompt: buildSelectionCritiqueUserPrompt(excerpt, chapter),
    jsonSchema: SELECTION_CRITIQUE_JSON_SCHEMA as unknown as Record<string, unknown>,
    expectJson: true,
    credentials,
    fastMode: persona.provider === 'gemini',
  });

  const parsed = extractJsonObject<RawSelectionPayload>(response.text);
  const critique = stripAccidentalScores(
    parsed?.critique?.trim() ||
      response.text.trim() ||
      '这一句的信息密度与叙事视角存在轻微松动，建议收紧表达。',
  );
  const question =
    parsed?.question?.trim() ||
    '如果删掉这句里最具解释意味的修饰成分，核心潜台词能否独自站住？';

  return {
    critique,
    question,
    modelLabel: response.modelLabel,
    isDemo: false,
  };
}
