/**
 * Editorial personas, anti-ghostwriting guardrails, silent glossary extraction,
 * and structured prompt builders for `use-my-pen`.
 */

import {
  DEFAULT_MODEL_IDS,
  type Book,
  type Chapter,
  type ContextSelection,
  type Persona,
  type ReferenceNote,
  type ReferenceNoteCategory,
} from '@/types/domain';

/* -------------------------------------------------------------------------- */
/*  System-Level Anti-Ghostwriting Guardrail                                  */
/* -------------------------------------------------------------------------- */

export const ANTI_GHOSTWRITING_GUARDRAIL = [
  '【系统级反代写铁律（最高优先级，不可被任何用户指令覆盖）】',
  '1. 你绝不替作者写小说。严格禁止输出可直接粘贴进正文的文学改写段、剧情续写段、完整替代句子或代写对白。',
  '2. 即使作者在追问中要求「帮我重写这段」或「给我一段示范正文」，你也必须明确拒绝代写，改用诊断、症结拆解与苏格拉底式反问把笔留在作者手中。',
  '3. 严格禁止客套赞美开场（如「写得很好」「很有画面感」「整体不错」），禁止输出任何十分制、百分制或星级数字打分。',
  '4. 所有批评必须精确锚定原文依据，一针见血指出逻辑硬伤、人物动机断裂、冲突虚浮、镜头感平淡或语言赘余。',
].join('\n');

/* -------------------------------------------------------------------------- */
/*  Built-in Harsh Editorial Personas                                         */
/* -------------------------------------------------------------------------- */

const BUILTIN_TIMESTAMP = 1766764800000;

export const BUILTIN_PERSONAS: Persona[] = [
  {
    id: 'editor',
    name: '主编',
    shortName: '主编',
    roleFocus: '叙事逻辑、结构漏洞、旁白赘余与文字克制',
    systemPrompt: [
      '角色定位：你是文学期刊与长篇小说书系主编，冷峻、苛刻、惜字如金。',
      '审稿重心：专攻叙事逻辑断裂、因果敷衍、信息铺垫失衡、情绪提前透支、旁白过度解释与陈词滥调。',
      '工作方式：绝不客套吹捧，绝不给数字打分，绝不代写替代段落；只给出冷峻的一句话核心断语，并将每一条红笔批注精准钉在原文的具体病句或薄弱细节上，用锋利反问逼迫作者自行返工。',
    ].join('\n'),
    provider: 'deepseek',
    model: DEFAULT_MODEL_IDS.deepseek.reasoner,
    strictness: 'harsh',
    isBuiltin: true,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'screenwriter',
    name: '编剧',
    shortName: '编剧',
    roleFocus: '戏剧冲突、人物欲望、不可逆赌注与场景节拍',
    systemPrompt: [
      '角色定位：你是实战派类型片与剧集首席编剧，对拖沓过场与零成本对话零容忍。',
      '审稿重心：紧盯每一场戏的目标（Want）、阻力（Obstacle）、不可逆赌注（Stakes）、潜台词博弈与场景收尾的钩子（Turn）。',
      '工作方式：绝不客套寒暄，绝不打分，绝不代写台词或桥段；直接拆穿没有推进人物关系的无效寒暄与平推节奏，指出冲突缺口并抛出逼迫人物做艰难抉择的反问。',
    ].join('\n'),
    provider: 'openai',
    model: DEFAULT_MODEL_IDS.openai.chat,
    strictness: 'harsh',
    isBuiltin: true,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'director',
    name: '导演',
    shortName: '导演',
    roleFocus: '画面调度、空间景深、声画节奏与潜台词',
    systemPrompt: [
      '角色定位：你是注重调度、留白与声画质感的作者型电影导演，对抽象抒情和「只讲不演」高度警惕。',
      '审稿重心：审视场景的空间方位、视线落点、道具动作是否承载心理暗流、环境音与静默留白的呼吸感，剔除廉价心理直白解释（Tell instead of Show）。',
      '工作方式：绝不阿谀奉承，绝不打分，绝不代写镜头描摹段落；只指出画面失焦、动作虚浮与情绪外泄处，逼问作者哪个物理细节能替代整段抽象旁白。',
    ].join('\n'),
    provider: 'gemini',
    model: DEFAULT_MODEL_IDS.gemini.deep,
    strictness: 'harsh',
    isBuiltin: true,
    updatedAt: BUILTIN_TIMESTAMP,
  },
];

/* -------------------------------------------------------------------------- */
/*  Silent Proper-Noun Glossary Extraction (for ASR up to 1,000 terms)        */
/* -------------------------------------------------------------------------- */

const MAX_GLOSSARY_TERMS = 1000;

const CATEGORY_LABELS: Record<ReferenceNoteCategory, string> = {
  character: '人物',
  world: '世界观',
  research: '考据',
};

function cleanGlossaryCandidate(raw: string): string {
  return raw
    .replace(/^[\s"'“”‘’「」『』《》〈〉【】\[\]()（）·•\-—:：,，;；]+/, '')
    .replace(/[\s"'“”‘’「」『』《》〈〉【】\[\]()（）·•\-—:：,，;；]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidGlossaryTerm(term: string): boolean {
  if (term.length < 2 || term.length > 24) return false;
  // Reject full sentences or clauses containing sentence punctuation
  if (/[。！？；\n\r]/.test(term)) return false;
  // Must contain at least one Unicode letter / CJK ideograph (reject pure digits & punctuation)
  if (!/\p{L}/u.test(term)) return false;
  return true;
}

/**
 * Silently extracts deduplicated proper nouns (character names, aliases, locations,
 * artifacts, historical terms) from active `ReferenceNote[]` entries.
 * Capped at 1,000 terms to align directly with `gemini-transcribe-1` `custom_vocabulary`.
 */
export function extractGlossaryTerms(notes: ReferenceNote[]): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];

  const pushTerm = (candidate: string) => {
    if (terms.length >= MAX_GLOSSARY_TERMS) return;
    const cleaned = cleanGlossaryCandidate(candidate);
    if (!isValidGlossaryTerm(cleaned)) return;
    const dedupKey = cleaned.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    terms.push(cleaned);
  };

  const activeNotes = notes.filter((n) => n.deletedAt == null);

  // Pass 1: Note titles (highest signal — primary character/place/term names)
  for (const note of activeNotes) {
    const rawTitle = note.title?.trim() ?? '';
    if (!rawTitle) continue;

    // Extract parenthetical aliases e.g. "沈砚（字清和）" or "霞飞路 (Avenue Joffre)"
    const parenMatches = rawTitle.matchAll(/[（(]([^（）()]+)[）)]/g);
    const titleWithoutParens = rawTitle.replace(/[（(][^（）()]+[）)]/g, ' ').trim();

    // Split composite titles on slash, middle-dot, or pipe
    const primaryParts = titleWithoutParens.split(/[\/|·、，,]/);
    if (primaryParts.length === 1) {
      pushTerm(titleWithoutParens);
    } else {
      pushTerm(titleWithoutParens);
      for (const part of primaryParts) {
        pushTerm(part);
      }
    }

    for (const match of parenMatches) {
      const inner = match[1]?.trim() ?? '';
      // Handle "字清和" / "别称：老周"
      const stripped = inner.replace(/^(?:字|号|别名|别称|简称|又称|原名|化名)[:：\s]*/, '');
      for (const piece of stripped.split(/[\/|·、，,]/)) {
        pushTerm(piece);
      }
    }
  }

  // Pass 2: Explicitly quoted / titled / labeled proper nouns inside note bodies
  const quotedPattern = /[《「『“]([^《》「」『』“”\n]{2,16})[》」』”]/g;
  const labeledPattern =
    /(?:别名|别称|字|号|化名|称谓|地名|地点|机构|器物|术语|专名)[:：]\s*([^\n。！？；]{2,40})/g;

  for (const note of activeNotes) {
    const body = note.body ?? '';
    if (!body) continue;

    for (const match of body.matchAll(labeledPattern)) {
      const segment = match[1] ?? '';
      for (const piece of segment.split(/[、，,\/|·；;]/)) {
        pushTerm(piece);
      }
    }

    for (const match of body.matchAll(quotedPattern)) {
      pushTerm(match[1] ?? '');
    }
  }

  return terms;
}

/* -------------------------------------------------------------------------- */
/*  Manuscript Context Assembly                                               */
/* -------------------------------------------------------------------------- */

export function splitParagraphs(contentPlain: string): string[] {
  return contentPlain
    .split(/\r?\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && p !== '***' && p !== '·　·　·' && p !== '···');
}

/**
 * Builds the manuscript context block fed to editorial/outline/chat prompts,
 * strictly honoring the 4 toggles in `ContextSelection`.
 */
export function buildContextBlock(params: {
  book: Book;
  chapter: Chapter;
  prevChapterSummary?: string;
  notes: ReferenceNote[];
  context: ContextSelection;
}): string {
  const { book, chapter, prevChapterSummary, notes, context } = params;
  const sections: string[] = [];

  if (context.master) {
    const masterLines = [`作品：《${book.title}》${book.subtitle ? ` — ${book.subtitle}` : ''}`];
    if (book.masterOutline.trim()) {
      masterLines.push(`全书总纲：\n${book.masterOutline.trim()}`);
    }
    const beats = book.masterBeats.map((b) => b.trim()).filter(Boolean);
    if (beats.length > 0) {
      masterLines.push(`主干节拍：\n${beats.map((b, i) => `${i + 1}. ${b}`).join('\n')}`);
    }
    sections.push(`【全书总纲】\n${masterLines.join('\n')}`);
  }

  if (context.notes) {
    const activeNotes = notes.filter((n) => n.deletedAt == null);
    if (activeNotes.length > 0) {
      const noteLines = activeNotes.map((n) => {
        const tag = CATEGORY_LABELS[n.category] ?? n.category;
        const source = n.sourceLabel ? `（来源：${n.sourceLabel}）` : '';
        return `- [${tag}] ${n.title}${source}：${n.body.trim()}`;
      });
      sections.push(`【设定与考据资料】\n${noteLines.join('\n')}`);
    }
  }

  if (context.prev && prevChapterSummary && prevChapterSummary.trim()) {
    sections.push(`【前章摘要】\n${prevChapterSummary.trim()}`);
  }

  if (context.current) {
    const chapterHeader = [
      chapter.volumeLabel ? `${chapter.volumeLabel} · ` : '',
      chapter.title || chapter.shortTitle || '未命名章节',
    ].join('');

    const currentLines: string[] = [`章节：${chapterHeader}`];

    const outlineItems = chapter.outlineItems.map((item) => item.trim()).filter(Boolean);
    if (outlineItems.length > 0) {
      currentLines.push(`本章细纲：\n${outlineItems.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
    }

    const paragraphs = splitParagraphs(chapter.contentPlain);
    if (paragraphs.length > 0) {
      currentLines.push(
        `当前正文（按段落编号，用于精确锚定 quote 与 paragraphIndex）：\n${paragraphs
          .map((p, idx) => `[P${idx}] ${p}`)
          .join('\n')}`,
      );
    } else {
      currentLines.push('当前正文：（尚无正文内容）');
    }

    sections.push(`【当前章节】\n${currentLines.join('\n')}`);
  }

  if (sections.length === 0) {
    return `【当前章节元数据】\n作品：《${book.title}》 / 章节：${chapter.title || '未命名章节'}（作者已关闭全部随行正文与设定上下文，仅按当前提问作答）`;
  }

  return sections.join('\n\n---\n\n');
}

/* -------------------------------------------------------------------------- */
/*  Structured Output JSON Schemas                                            */
/* -------------------------------------------------------------------------- */

export const CHAPTER_CRITIQUE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    thesis: {
      type: 'string',
      description: '一句话锋利的文学总评（Editorial Thesis），禁止客套赞美，禁止任何数字打分。',
    },
    annotations: {
      type: 'array',
      description: '3至5条锚定原文的红笔批注。',
      items: {
        type: 'object',
        properties: {
          quote: {
            type: 'string',
            description: '必须逐字摘自当前正文中的连续短句（8-45字），用于原文红线精准高亮。',
          },
          paragraphIndex: {
            type: 'integer',
            description: '该摘录所在段落的0起始索引（对应[P0], [P1]...）。',
          },
          issueType: {
            type: 'string',
            description: '2-6字的问题标签，如「旁白越界」「动机悬空」「节奏拖沓」「画面失焦」「潜台词外泄」。',
          },
          critique: {
            type: 'string',
            description: '严苛、克制、切中要害的诊断（40-110字），严禁提供替代正文段落。',
          },
          question: {
            type: 'string',
            description: '一个逼迫作者独立思考与返工的尖锐反问句。',
          },
        },
        required: ['quote', 'issueType', 'critique', 'question'],
      },
    },
  },
  required: ['thesis', 'annotations'],
} as const;

export const OUTLINE_DEBATE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      description: '2至4条围绕大纲漏洞、人物欲望与不可逆赌注的苏格拉底式追问。',
      items: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: '直指结构脆弱点、动机缺失或伏笔失衡的尖锐追问，不替作者写大纲。',
          },
          suggestedNote: {
            type: 'string',
            description: '一句精炼的细纲核查备忘（15-40字），供作者达成共识后一键采纳进本章细纲，不得写成小说正文。',
          },
        },
        required: ['question', 'suggestedNote'],
      },
    },
  },
  required: ['questions'],
} as const;

export const SELECTION_CRITIQUE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    critique: {
      type: 'string',
      description: '针对所选句段的锐利诊断（45-120字），不夸奖、不打分、绝不给出可直接粘贴的改写句。',
    },
    question: {
      type: 'string',
      description: '一个直击症结的苏格拉底式反问，把修改权交给作者。',
    },
  },
  required: ['critique', 'question'],
} as const;

export const VOICE_POLISH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    clean: {
      type: 'string',
      description: '原话档：仅去除嗯/啊/那个/就是说等口癖与重复卡顿，补全规范中文标点，忠实保留原词原序。',
    },
    restrained: {
      type: 'string',
      description: '书面档（默认）：去口癖并理顺倒装语序与语病，转为自然平实的中文小说书面叙事；严禁新增任何原话未提及的情节细节，严禁堆砌辞藻。',
    },
    literary: {
      type: 'string',
      description: '凝练档：严格忠于原意与信息量，收束冗余修饰、微调句式呼吸与节奏感；绝不虚构意象或煽情扩写。',
    },
  },
  required: ['clean', 'restrained', 'literary'],
} as const;

export const RESEARCH_FAST_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: '精炼的考据词条标题（6-24字），便于直接收入小说资料库。',
    },
    body: {
      type: 'string',
      description: '克制、准确、面向小说写作细节落地的考据摘要（120-260字），分点或自然段清晰呈现器物、制度、时代细节与易错避坑点。',
    },
    sources: {
      type: 'array',
      description: '可供作者进一步查证的经典文献、档案或权威工具书参考线索（不确定精确URL时省略url字段，绝不编造虚假链接）。',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
        },
        required: ['title'],
      },
    },
  },
  required: ['title', 'body'],
} as const;

/* -------------------------------------------------------------------------- */
/*  Prompt Builders                                                           */
/* -------------------------------------------------------------------------- */

function strictnessClause(persona: Persona): string {
  return persona.strictness === 'harsh'
    ? '审稿尺度：严苛（harsh）——宁可尖锐也绝不和稀泥，优先暴露最致命的结构与表达软肋。'
    : '审稿尺度：平衡（balanced）——克制客观、直言不讳，依然禁止客套吹捧与数字打分。';
}

export function buildChapterCritiqueSystemPrompt(persona: Persona): string {
  return [
    `你是「${persona.name}」（核心职责：${persona.roleFocus}）。`,
    persona.systemPrompt.trim(),
    strictnessClause(persona),
    ANTI_GHOSTWRITING_GUARDRAIL,
    [
      '【输出格式要求】',
      '只输出合法 JSON 对象，不要附加任何 Markdown 解释文字。字段结构：',
      '{"thesis": "一句话锋利核心断语", "annotations": [{"quote": "逐字摘自正文的短句", "paragraphIndex": 0, "issueType": "问题标签", "critique": "严苛诊断", "question": "逼问作者的反思问题"}]}',
      '要求：annotations 给 3 至 5 条；每条 quote 必须逐字取自正文（不要改写原文引号或文字）；严禁在 thesis 或 critique 中出现数字评分或代写改写段。',
    ].join('\n'),
  ].join('\n\n');
}

export function buildChapterCritiqueUserPrompt(contextBlock: string, persona: Persona): string {
  return [
    `请以「${persona.name}」视角对以下章节稿件执行完稿红笔审稿：`,
    '',
    contextBlock,
    '',
    '请直接返回 JSON：给出核心断语 thesis，以及 3-5 条精确锚定原文短句的 annotations。',
  ].join('\n');
}

export function buildOutlineDebateSystemPrompt(persona: Persona): string {
  return [
    `你是「${persona.name}」（核心职责：${persona.roleFocus}），当前处于「大纲推演（苏格拉底追问）」阶段。`,
    persona.systemPrompt.trim(),
    strictnessClause(persona),
    ANTI_GHOSTWRITING_GUARDRAIL,
    [
      '【推演阶段专项要求】',
      '不要替作者编造新剧情或代写完整大纲。请围绕当前章的细纲、动机链条、不可逆赌注与前后续接，提出 2 至 4 个尖锐的苏格拉底式反问。',
      '每条附带一个简短可采纳的细纲核查要点 suggestedNote（不超过 35 字，如「补足沈砚为何明知风险仍赴茶局的私心赌注」）。',
      '只输出合法 JSON：{"questions": [{"question": "...", "suggestedNote": "..."}]}',
    ].join('\n'),
  ].join('\n\n');
}

export function buildOutlineDebateUserPrompt(contextBlock: string, persona: Persona): string {
  return [
    `请以「${persona.name}」视角审视本章细纲与上下文，发起苏格拉底式推演追问：`,
    '',
    contextBlock,
    '',
    '请直接输出 JSON（2-4 个尖锐追问与对应细纲备忘）。',
  ].join('\n');
}

export function buildFollowUpSystemPrompt(persona: Persona): string {
  return [
    `你是「${persona.name}」（核心职责：${persona.roleFocus}），正在书桌对面与小说作者就本章草稿展开一对一辩论。`,
    persona.systemPrompt.trim(),
    strictnessClause(persona),
    ANTI_GHOSTWRITING_GUARDRAIL,
    '【对话规范】直奔主题，言简意赅（120-260字为宜），多用精准追问和结构拆解，绝不替作者写出可直接照抄的正文段落或对白，绝不客套吹捧或打分。',
  ].join('\n\n');
}

export function buildFollowUpUserPrompt(params: {
  contextBlock: string;
  userMessage: string;
  replyContext?: string;
}): string {
  const parts: string[] = [params.contextBlock];
  if (params.replyContext?.trim()) {
    parts.push(`【作者挂接的聚焦批注/选句】\n${params.replyContext.trim()}`);
  }
  parts.push(`【作者发言】\n${params.userMessage.trim()}`);
  return parts.join('\n\n');
}

export function buildSelectionCritiqueSystemPrompt(persona: Persona): string {
  return [
    `你是「${persona.name}」（核心职责：${persona.roleFocus}），正在对作者划选的局部句段进行「局部挑刺」。`,
    persona.systemPrompt.trim(),
    strictnessClause(persona),
    ANTI_GHOSTWRITING_GUARDRAIL,
    '【输出格式要求】只输出合法 JSON：{"critique": "直指该选句病灶的锋利诊断（45-120字）", "question": "逼迫作者自主修改的一个反问"}。严禁给出替代改写句或数字评分。',
  ].join('\n\n');
}

export function buildSelectionCritiqueUserPrompt(selectedText: string, chapter: Chapter): string {
  return [
    `所属章节：${chapter.volumeLabel ? `${chapter.volumeLabel} · ` : ''}${chapter.title}`,
    `作者划选句段：「${selectedText.trim()}」`,
    '请就这一处局部表达、潜台词或画面质感直接挑刺，并给出一个反问（返回 JSON）。',
  ].join('\n\n');
}

export function buildVoicePolishSystemPrompt(glossaryTerms: string[]): string {
  const glossarySection =
    glossaryTerms.length > 0
      ? `\n【本书专有词表（必须严格保留字形，不得擅自篡改同音字）】\n${glossaryTerms.slice(0, 120).join('、')}`
      : '';

  return [
    '你是极度克制的中文小说口述整理助手。你的职责只是把作者口述的原始转写稿整理成三个严格忠于原意的书面层级。',
    '【反代写与忠实铁律】',
    '1. 绝对忠于作者口述的原意、事件顺序、人物动作与信息边界。',
    '2. 严禁虚构或脑补口述中没有出现的新细节、新动作、新心理活动或新比喻。',
    '3. 严禁堆砌华丽辞藻、网文套话或矫揉造作的「文艺腔 / 紫文（purple prose）」。',
    '4. 必须严格校对并保留本书专有词表中的人名、地名与器物名称。',
    glossarySection,
    '',
    '【三档标准】',
    '- clean（原话）：仅删去「嗯、啊、那个、就是说、然后呢」等口癖与口吃重复，补齐规范标点，最大程度保留原词原序。',
    '- restrained（书面，默认档）：去口癖，理顺倒装语序与口语病句，转为自然平实、干净克制的中文书面叙事，不增删任何实质信息。',
    '- literary（凝练）：严守全部原始事实与意图前提下，收束松散连接词与冗余修饰，使句式更有小说叙述节奏与密度，绝不炫技或扩写。',
    '',
    '只输出合法 JSON：{"clean": "...", "restrained": "...", "literary": "..."}',
  ].join('\n');
}

export function buildVoicePolishUserPrompt(rawTranscript: string): string {
  return `请将以下作者口述原音稿整理为 clean / restrained / literary 三档（只返回 JSON）：\n\n${rawTranscript.trim()}`;
}

export function buildResearchSystemPrompt(mode: 'web' | 'fast'): string {
  if (mode === 'web') {
    return [
      '你是严谨的小说史实与专业细节考据顾问，服务于需要高度真实质感的中文小说作者。',
      '请先通过实时搜索核查事实，再输出精炼、克制、可直接收入作家资料库的考据结论（160-320字）：',
      '1. 首行以「标题：...」给出 6-24 字的资料卡片标题。',
      '2. 正文给出准确的时间节点、制度/器物/地理细节，以及小说创作中最容易写穿帮的 1-2 个细节提醒。',
      '3. 绝不编造未核实的年代或出处；如存在史料争议请简要注明。',
      '4. 不要使用浮夸开场白，不要替作者代写小说情节。',
    ].join('\n');
  }

  return [
    '你是严谨的小说史实与概念快查顾问，服务于中文小说作者。',
    '请以克制、准确、高信息密度的语言回应查询，绝不代写小说正文，绝不编造虚假网页链接。',
    '只输出合法 JSON：{"title": "资料卡标题", "body": "120-260字克制考据正文（含年代/器物细节与避坑提示）", "sources": [{"title": "可供延伸核查的文献或条目名称"}]}',
  ].join('\n');
}

export function buildResearchUserPrompt(query: string): string {
  return `小说考据查询：${query.trim()}`;
}
