/**
 * Initial literary seed workspace for `use-my-pen` (`《白露未晞》`).
 *
 * Intentionally self-contained (imports only `@/types/domain` and `./wordCount`)
 * so `src/services/storage` has zero circular dependency on `src/services/ai`.
 */

import {
  DEFAULT_MODEL_IDS,
  DEFAULT_TASK_ROUTING,
  type Annotation,
  type AppSettings,
  type Book,
  type Chapter,
  type CritiqueSummary,
  type FirebaseConfig,
  type InboxItem,
  type OutlineQuestion,
  type Persona,
  type ReferenceNote,
  type RevisionSnapshot,
} from '@/types/domain';
import {
  countChineseWords,
  plainTextToTiptapJson,
  tiptapJsonToPlainText,
} from './wordCount';

export interface WorkspaceSnapshot {
  books: Book[];
  chapters: Chapter[];
  snapshots: RevisionSnapshot[];
  notes: ReferenceNote[];
  inbox: InboxItem[];
  personas: Persona[];
  annotations: Annotation[];
  critiques: CritiqueSummary[];
  outlineQuestions: OutlineQuestion[];
  settings: AppSettings;
}

const ANTI_GHOSTWRITING_GUARDRAIL = [
  '你只做诊断、质疑、剖析与讨论，绝不代写小说。',
  '硬性禁止：1. 禁止输出可直接粘贴进正文的改写段、续写段或示例对白；',
  '2. 禁止客套夸奖开场，禁止任何数字打分；',
  '3. 指出隐患后以苏格拉底式反问把笔留在作者手中。',
].join('\n');

/**
 * Returns the 3 canonical built-in editorial personas with anti-ghostwriting guardrails
 * and current default model bindings (`deepseek-reasoner`, `gpt-4.1`, `gemini-4-neon`).
 */
export function createDefaultPersonas(updatedAt: number = Date.now()): Persona[] {
  return [
    {
      id: 'editor',
      name: '主编',
      shortName: '主编',
      roleFocus: '叙事逻辑、结构漏洞、旁白赘余、文字克制',
      systemPrompt: `角色定位：你是严苛的文学期刊主编，专注审视叙事逻辑、结构漏洞、旁白赘余与文字克制。\n${ANTI_GHOSTWRITING_GUARDRAIL}`,
      provider: 'deepseek',
      model: DEFAULT_MODEL_IDS.deepseek.reasoner,
      strictness: 'harsh',
      isBuiltin: true,
      updatedAt,
    },
    {
      id: 'screenwriter',
      name: '编剧',
      shortName: '编剧',
      roleFocus: '戏剧冲突、人物欲望与赌注、场景节拍',
      systemPrompt: `角色定位：你是犀利的电影与剧集编剧，专注拆解戏剧冲突、人物动机、不可逆赌注与场景节拍。\n${ANTI_GHOSTWRITING_GUARDRAIL}`,
      provider: 'openai',
      model: DEFAULT_MODEL_IDS.openai.chat,
      strictness: 'harsh',
      isBuiltin: true,
      updatedAt,
    },
    {
      id: 'director',
      name: '导演',
      shortName: '导演',
      roleFocus: '画面调度、空间景深、声画节奏、潜台词',
      systemPrompt: `角色定位：你是敏锐的作者型导演，专注审视空间调度、景深层次、声音切入、光影触感与潜台词。\n${ANTI_GHOSTWRITING_GUARDRAIL}`,
      provider: 'gemini',
      model: DEFAULT_MODEL_IDS.gemini.deep,
      strictness: 'harsh',
      isBuiltin: true,
      updatedAt,
    },
  ];
}

function readEnvFirebaseConfig(): FirebaseConfig | undefined {
  const env = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
  if (!env) return undefined;

  const apiKey = env.VITE_FIREBASE_API_KEY?.trim() ?? '';
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
  const projectId = env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const appId = env.VITE_FIREBASE_APP_ID?.trim() ?? '';

  if (!apiKey || !authDomain || !projectId || !appId) {
    return undefined;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || undefined,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined,
    appId,
  };
}

function detectDeviceProfile(): { deviceId: string; deviceLabel: string } {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform =
    typeof import.meta !== 'undefined' && import.meta.env?.TAURI_ENV_PLATFORM
      ? import.meta.env.TAURI_ENV_PLATFORM
      : '';

  if (/android/i.test(ua) || platform === 'android') {
    return { deviceId: 'dev-local-android', deviceLabel: 'Android 移动端' };
  }
  if (/macintosh|mac os x/i.test(ua) || platform === 'macos') {
    return { deviceId: 'dev-local-mac', deviceLabel: 'macOS 桌面端' };
  }
  if (/windows/i.test(ua) || platform === 'windows') {
    return { deviceId: 'dev-local-win', deviceLabel: 'Windows 桌面端' };
  }
  return { deviceId: 'dev-local-desktop', deviceLabel: '本机桌面端' };
}

function buildChapter(params: {
  id: string;
  bookId: string;
  volumeLabel: string;
  title: string;
  shortTitle: string;
  sortOrder: number;
  outlineItems: string[];
  rawText: string;
  summaryText: string;
  deviceId: string;
  versionSeq: number;
  createdAt: number;
  updatedAt: number;
}): Chapter {
  const contentJson = plainTextToTiptapJson(params.rawText);
  const contentPlain = tiptapJsonToPlainText(contentJson);

  return {
    id: params.id,
    bookId: params.bookId,
    volumeLabel: params.volumeLabel,
    title: params.title,
    shortTitle: params.shortTitle,
    sortOrder: params.sortOrder,
    outlineItems: params.outlineItems,
    contentJson,
    contentPlain,
    summaryText: params.summaryText,
    wordCount: countChineseWords(contentPlain),
    deviceId: params.deviceId,
    versionSeq: params.versionSeq,
    createdAt: params.createdAt,
    updatedAt: params.updatedAt,
  };
}

/**
 * Creates the rich starter workspace centered on the literary novella `《白露未晞》`.
 */
export function createSeedWorkspace(): WorkspaceSnapshot {
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const bookId = 'book-bailu';
  const volumeLabel = '第一卷 · 寒鸦渡';
  const { deviceId, deviceLabel } = detectDeviceProfile();

  const book: Book = {
    id: bookId,
    title: '白露未晞',
    subtitle: '民国悬疑长篇',
    masterOutline:
      '1933 年深秋，夜班校对沈砚收到一封盖着“三年前已撤销邮戳”的退信，被迫追查父亲在寒鸦渡失踪当夜的伪证链。',
    masterBeats: [
      '起：旧信现身，沈砚在报馆与前副探长周明远之间维持脆弱试探。',
      '转：渡口老舵手留下未干余温的油布包，火漆显出二次重封痕迹。',
      '合：不依赖天降铁证；沈砚必须在保住报馆牌照与揭穿伪证之间亲手舍弃其一。',
    ],
    createdAt: now - 14 * day,
    updatedAt: now - 2 * hour,
  };

  const ch1Text = [
    '十一点半，排字房的铅架慢慢冷下来，屋里只剩校样纸翻动时发出细微的沙沙声。沈砚摘下袖套，指腹在最后一张大样的折角处停了一下——纸边比往常毛糙，像是有人用钝刀裁过。',
    '门房老陈推门进来，搁下一只泛黄的牛皮信封，说傍晚有个穿灰布衫的脚夫放在传达室就走了。沈砚没有先看收件人，目光先落在了右下角那枚缺了一角的圆形邮戳上。',
    '寒鸦渡支局。那个码头的邮政代办所，在三年前那场秋汛之后就已经撤掉了。',
  ].join('\n\n');

  const ch2Text = [
    '周明远倒茶的动作很稳，壶嘴几乎贴着杯沿，茶水却没有溅出一滴。他把推过来的那只青瓷杯转了半圈，才慢声说：“旧东西留久了，字迹会串色。”',
    '“可这封信是昨晚才到的。”沈砚把信封平放在茶盘边沿，没有往前多推半寸。',
    '窗外有电车拐过弯道，铁轨发出干涩的摩擦声。周明远没有看信封，只抬眼扫过沈砚眼下的青影：“听说报馆下个月要换印刷纸？”',
  ].join('\n\n');

  const ch3Text = [
    '秋分过后的江风里已经带着铁锈味。沈砚赶到寒鸦渡时，最后一班摆渡船刚把跳板收上去，船老大朝岸上吐了口浓痰，提着煤油灯钻进了篷布后头。',
    '他站在栈桥尽头等了足足一刻钟。老舵手没有露面，只有湿冷的雾气一层层裹住脚踝。就在他准备转身离开时，目光撞见系缆铁环下面压着一只折得极紧的油布包，棱角坚硬，像是裹着一册巴掌大的薄本子。',
    '沈砚心里顿时升起一股强烈的不安，觉得整件事从头到尾都不太对劲，似乎有一双眼睛正躲在暗处冷冷盯着他。',
    '·　·　·',
    '远处巡捕房的哨声忽然响了两下，尖锐得像把生锈的锥子。他蹲下身伸手去摸那只油布包，布面并没有沾上江水，反而是干的，只带着一点刚从贴身衣袋里掏出来时的余温。',
    '他攥紧油布包，却没有立刻打开，只是顺着栈桥边缘的暗影往石阶上方退了两步，直到耳边只剩下江水拍打木桩的闷响。',
  ].join('\n\n');

  const chapters: Chapter[] = [
    buildChapter({
      id: 'ch1',
      bookId,
      volumeLabel,
      title: '第一章 旧邮戳',
      shortTitle: '旧邮戳',
      sortOrder: 1,
      outlineItems: [
        '夜班校对台收尾，借纸边毛糙建立沈砚的职业敏锐。',
        '无寄件人退信抵达，邮戳指向已撤掉三年的寒鸦渡支局。',
        '章末：信封里仅有半行未干透的钢笔字。',
      ],
      rawText: ch1Text,
      summaryText: '《晨钟报》夜班收尾时，沈砚收到一封盖着已撤销三年的“寒鸦渡支局”旧邮戳的神秘退信。',
      deviceId,
      versionSeq: 2,
      createdAt: now - 10 * day,
      updatedAt: now - 3 * day,
    }),
    buildChapter({
      id: 'ch2',
      bookId,
      volumeLabel,
      title: '第二章 无声茶局',
      shortTitle: '无声茶局',
      sortOrder: 2,
      outlineItems: [
        '午后茶楼试探周明远。',
        '周明远不接信封的话茬，转而点出报馆纸张配额。',
        '双方亮明彼此手里仍有未翻的牌。',
      ],
      rawText: ch2Text,
      summaryText: '茶楼对坐中，沈砚以旧信试探前副探长周明远，周明远却借报馆换纸暗递敲打。',
      deviceId,
      versionSeq: 3,
      createdAt: now - 6 * day,
      updatedAt: now - 2 * day,
    }),
    buildChapter({
      id: 'ch3',
      bookId,
      volumeLabel,
      title: '第三章 渡口来信',
      shortTitle: '渡口来信',
      sortOrder: 3,
      outlineItems: [
        '秋分江雾，沈砚赴寒鸦渡旧栈桥。',
        '老舵手爽约，系缆铁环下压着一只干燥且带余温的油布包。',
        '巡捕房哨声切入，章末停在“拆或不拆”之前。',
      ],
      rawText: ch3Text,
      summaryText: '深秋江雾夜，沈砚赴寒鸦渡旧栈桥未遇老舵手，却在系缆铁环下摸到一只尚带体温的干燥油布包。',
      deviceId,
      versionSeq: 5,
      createdAt: now - 2 * day,
      updatedAt: now - 15 * 60 * 1000,
    }),
  ];

  // Snapshot 1: Android sync snapshot (earlier clean draft before adding the final retreating paragraph)
  const androidDraftText = [
    '秋分过后的江风里已经带着铁锈味。沈砚赶到寒鸦渡时，最后一班摆渡船刚把跳板收上去，船老大朝岸上吐了口浓痰，提着煤油灯钻进了篷布后头。',
    '他站在栈桥尽头等了足足一刻钟。老舵手没有露面，只有湿冷的雾气一层层裹住脚踝。就在他准备转身离开时，目光撞见系缆铁环下面压着一只折得极紧的油布包，棱角坚硬，像是裹着一册巴掌大的薄本子。',
    '·　·　·',
    '远处巡捕房的哨声忽然响了两下，尖锐得像把生锈的锥子。他蹲下身伸手去摸那只油布包，布面并没有沾上江水，反而是干的，只带着一点刚从贴身衣袋里掏出来时的余温。',
  ].join('\n\n');
  const androidDraftJson = plainTextToTiptapJson(androidDraftText);
  const androidDraftPlain = tiptapJsonToPlainText(androidDraftJson);

  // Snapshot 2: Offline conflict protection snapshot (preserved automatically when two devices diverged offline)
  const conflictDraftText = [
    '秋分过后的江风里已经带着铁锈味。沈砚赶到寒鸦渡时，最后一班摆渡船刚把跳板收上去，水面只剩一圈晃散的油灯反光。',
    '他在栈桥尽头等了将近两刻钟。老舵手始终没有现身，倒是潮水涨上来半尺，拍得木桩咚咚发闷。弯腰系鞋带时，他才瞥见铁环下压着一只干燥的油布包。',
    '远处巡捕房换班的铁哨响了两声，沈砚把油布包塞进大衣内袋，转身没入石阶暗影。',
  ].join('\n\n');
  const conflictDraftJson = plainTextToTiptapJson(conflictDraftText);
  const conflictDraftPlain = tiptapJsonToPlainText(conflictDraftJson);

  const snapshots: RevisionSnapshot[] = [
    {
      id: 'snap-android-sync',
      bookId,
      chapterId: 'ch3',
      reason: 'pre_sync',
      contentJson: androidDraftJson,
      contentPlain: androidDraftPlain,
      wordCount: countChineseWords(androidDraftPlain),
      deviceLabel: 'Android · 移动端同步',
      createdAt: now - 4 * hour,
    },
    {
      id: 'snap-conflict-backup',
      bookId,
      chapterId: 'ch3',
      reason: 'conflict',
      contentJson: conflictDraftJson,
      contentPlain: conflictDraftPlain,
      wordCount: countChineseWords(conflictDraftPlain),
      deviceLabel: 'Windows 桌面端 · 离线冲突副本',
      createdAt: now - day,
    },
  ];

  const notes: ReferenceNote[] = [
    {
      id: 'n1',
      bookId,
      category: 'character',
      title: '沈砚',
      body: '《晨钟报》夜班校对，右耳略背，习惯以指腹辨别纸张克重。极少当面发怒。',
      createdAt: now - 12 * day,
      updatedAt: now - 5 * day,
    },
    {
      id: 'n2',
      bookId,
      category: 'character',
      title: '周明远',
      body: '原法租界巡捕房副探长，沈父旧友。说话总留半句，沉默时在权衡利害。',
      createdAt: now - 11 * day,
      updatedAt: now - 4 * day,
    },
    {
      id: 'n3',
      bookId,
      category: 'research',
      title: '法租界巡捕房',
      body: '公董局警务处辖理，夜间戒严设铁栅双哨，巡逻多配铜铁警哨联络邻岗。',
      sourceLabel: '上海市地方志 · 租界警务档案',
      createdAt: now - 8 * day,
      updatedAt: now - 2 * day,
    },
  ];

  const inbox: InboxItem[] = [
    {
      id: 'i1',
      bookId,
      text: '或许在第四章开头，让沈砚发现油布包里的薄册子其实少了最前面两页，撕口和父亲当年的账本正好吻合。',
      rawTranscript:
        '嗯那个，或许在第四章开头，让沈砚发现油布包里的薄册子其实少了最前面两页，撕口正好跟父亲当年那个账本吻合。',
      via: 'Android 口述',
      createdAt: now - 5 * hour,
      updatedAt: now - 5 * hour,
    },
    {
      id: 'i2',
      bookId,
      text: '一句备用台词：“雨没落下来的时候，江面上的雾比灯亮。”',
      rawTranscript: '记一句台词啊，雨没落下来的时候，江面上的雾比灯亮。',
      via: 'Android 口述',
      createdAt: now - day,
      updatedAt: now - day,
    },
  ];

  const personas = createDefaultPersonas(now - 14 * day);

  const annotations: Annotation[] = [
    {
      id: 'c1a1',
      bookId,
      chapterId: 'ch1',
      personaId: 'director',
      quote: '目光先落在了右下角那枚缺了一角的圆形邮戳上',
      paragraphIndex: 1,
      issueType: '镜头感',
      critique: '视点切入利落，但动作链略平，少了台灯昏光与纸面触感之间的距离。',
      question: '他拿到信时，手指有没有刻意避开哪里？',
      status: 'open',
      createdAt: now - 3 * day,
      updatedAt: now - 3 * day,
    },
    {
      id: 'c2a1',
      bookId,
      chapterId: 'ch2',
      personaId: 'screenwriter',
      quote: '只抬眼扫过沈砚眼下的青影',
      paragraphIndex: 2,
      issueType: '节奏',
      critique: '潜台词很好，但威胁落得稍微太快，缺少一个让沈砚误判的缓冲拍。',
      question: '如果他先替沈砚圆一个小难堪，再提换纸，压迫感会不会更沉？',
      status: 'open',
      createdAt: now - 2 * day,
      updatedAt: now - 2 * day,
    },
    {
      id: 'a1',
      bookId,
      chapterId: 'ch3',
      personaId: 'editor',
      quote:
        '沈砚心里顿时升起一股强烈的不安，觉得整件事从头到尾都不太对劲，似乎有一双眼睛正躲在暗处冷冷盯着他。',
      paragraphIndex: 2,
      issueType: '赘余旁白',
      critique: '前两段已凭空栈桥与雾气攒足寒意，这一句抽象心理总结立刻泄了力，像替读者翻译情绪。',
      question: '把这一整句删去后，他身体的哪个微动作能承担这份戒心？',
      status: 'open',
      createdAt: now - 2 * hour,
      updatedAt: now - 2 * hour,
    },
    {
      id: 'a2',
      bookId,
      chapterId: 'ch3',
      personaId: 'screenwriter',
      quote: '老舵手没有露面',
      paragraphIndex: 1,
      issueType: '动机赌注',
      critique: '“等一刻钟”过于从容，读者尚未感知到他赴约前承担的时间压力或风险代价。',
      question: '他口袋里是否正压着明天见报的死线，或者不敢被搜查的东西？',
      status: 'open',
      createdAt: now - 2 * hour + 1000,
      updatedAt: now - 2 * hour + 1000,
    },
    {
      id: 'a3',
      bookId,
      chapterId: 'ch3',
      personaId: 'director',
      quote: '哨声忽然响了两下，尖锐得像把生锈的锥子',
      paragraphIndex: 4,
      issueType: '声画挤碰',
      critique: '比喻略陈旧，且哨声与“余温”挤在同一拍里互相抢戏，冲淡了最锋利的细节。',
      question: '若让哨声先落定、江面死寂，再让他摸到余温，会不会更渗人？',
      status: 'open',
      createdAt: now - 2 * hour + 2000,
      updatedAt: now - 2 * hour + 2000,
    },
  ];

  const critiques: CritiqueSummary[] = [
    {
      id: 'crit-ch3-editor',
      chapterId: 'ch3',
      personaId: 'editor',
      modelLabel: `DeepSeek Reasoner (${DEFAULT_MODEL_IDS.deepseek.reasoner})`,
      thesis:
        '氛围已经立住了，但第三段直白的心理总结明显拖了后腿。“余温”是全章最锋利的细节，不必替读者翻译恐惧。',
      createdAt: now - 2 * hour,
    },
    {
      id: 'crit-ch3-screenwriter',
      chapterId: 'ch3',
      personaId: 'screenwriter',
      modelLabel: `OpenAI GPT-4.1 (${DEFAULT_MODEL_IDS.openai.chat})`,
      thesis:
        '线索抛得干净，但这一场的得失赌注偏低。如果沈砚拿走布包就无法回头，读者还没看见那扇关上的门。',
      createdAt: now - 2 * hour + 1000,
    },
    {
      id: 'crit-ch3-director',
      chapterId: 'ch3',
      personaId: 'director',
      modelLabel: `Gemini 4 Neon (${DEFAULT_MODEL_IDS.gemini.deep})`,
      thesis:
        '开场从煤油灯推到铁环，调度很准；唯独分割线后声音和特写挤在同一段，剪辑呼吸太促。',
      createdAt: now - 2 * hour + 2000,
    },
    {
      id: 'crit-ch3-roundtable',
      chapterId: 'ch3',
      personaId: 'roundtable',
      modelLabel: '三人并行会审',
      thesis: '共识明确：第三段心理旁白应删。分歧落在“余温”之后该提速还是留白。',
      roundtableDebate: [
        {
          personaId: 'editor',
          name: '主编',
          modelLabel: DEFAULT_MODEL_IDS.deepseek.reasoner,
          body: '删掉旁白，让“干布面与余温”独自落地，不必再补一句心理说明。',
        },
        {
          personaId: 'screenwriter',
          name: '编剧',
          modelLabel: DEFAULT_MODEL_IDS.openai.chat,
          body: '主张在摸到余温的瞬间立刻给出第二声哨响或逼近脚步，拉高窒息感。',
        },
        {
          personaId: 'director',
          name: '导演',
          modelLabel: DEFAULT_MODEL_IDS.gemini.deep,
          body: '反对加脚步声。空栈桥配一只带体温的包，寂静本身比追兵更可怕。',
        },
      ],
      createdAt: now - 2 * hour + 3000,
    },
    {
      id: 'crit-ch1-editor',
      chapterId: 'ch1',
      personaId: 'editor',
      modelLabel: `DeepSeek Reasoner (${DEFAULT_MODEL_IDS.deepseek.reasoner})`,
      thesis: '开篇切入克制，指腹辨纸的动作立住了人物职业感；结尾邮戳信息点到即止，但收束略快。',
      createdAt: now - 3 * day,
    },
    {
      id: 'crit-ch2-screenwriter',
      chapterId: 'ch2',
      personaId: 'screenwriter',
      modelLabel: `OpenAI GPT-4.1 (${DEFAULT_MODEL_IDS.openai.chat})`,
      thesis: '茶局表面静水深流，周明远避谈旧信反提印刷纸很有手腕；双方交锋可多留半拍心理博弈。',
      createdAt: now - 2 * day,
    },
  ];

  const outlineQuestions: OutlineQuestion[] = [
    {
      id: 'oq1',
      chapterId: 'ch3',
      personaId: 'screenwriter',
      personaName: '编剧',
      question: '递包人既然刚离开，为何宁可冒风险压在铁环下，也不当面交给沈砚？',
      suggestedNote: '老舵手已被巡捕暗哨盯住，只借系缆瞬间脱手。',
      adopted: false,
      createdAt: now - 3 * hour,
    },
    {
      id: 'oq2',
      chapterId: 'ch3',
      personaId: 'editor',
      personaName: '主编',
      question: '章末停在“拆或不拆”之前，若现在不拆，究竟会错过什么不可逆的机会？',
      suggestedNote: '天亮前报馆就要开印，错过这一夜再无撤版余地。',
      adopted: false,
      createdAt: now - 3 * hour + 1000,
    },
  ];

  const settings: AppSettings = {
    theme: 'paper',
    font: 'serif',
    cleanPaper: false,
    e2eeSyncEnabled: false,
    deviceId,
    deviceLabel,
    routing: { ...DEFAULT_TASK_ROUTING },
    firebaseConfig: readEnvFirebaseConfig(),
  };

  return {
    books: [book],
    chapters,
    snapshots,
    notes,
    inbox,
    personas,
    annotations,
    critiques,
    outlineQuestions,
    settings,
  };
}
