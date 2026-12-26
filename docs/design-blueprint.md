# `use-my-pen` 设计蓝图（v2）

> 一款克制、轻便、本地优先、跨 Windows / macOS / Android 的小说写作软件。  
> 核心主张：**AI 不替你写一个字。它只是坐在你书桌对面的严苛编辑、编剧与导演，顺手帮你把口述整理成书面语、帮你考据史实。**

---

## 1. 产品愿景、核心原则与 v2 精简决策

### 1.1 反代写宣言
- **作者永远拥有笔**：系统级 Prompt 与 UI 交互双层约束，禁止 AI 在审稿或润色流程中擅自扩写剧情、编造对白或提供“一键替换为 AI 改写段”按钮。
- **严苛而非讨好**：评审视角默认拒绝空洞夸奖与数字打分，只给出锋利的文学总评与指向具体句段的页边批注，直指逻辑硬伤、人物动机断裂、戏剧张力缺失、镜头感平淡与语言冗余。
- **把复杂留在后台**：作者面前只有干净的宣纸稿纸、自动两字缩进与浮于纸面之上的克制磨砂玻璃控件；专有词表提取、上下文拼装、离线增量队列与端到端加密全部静默完成。

### 1.2 v2 核心迭代决策（4 删 + 4 增）

在审定 Apple / Ulysses / Craft 气质的 v2「纸墨与磨砂玻璃」原型后，产品界面执行 **4 项克制删减** 与 **4 项高频新增**：

#### 刻意删减（4 Cuts）
1. **删去 AI 评分条与数字打分卡片**：取消类似“逻辑 7.5 / 节奏 8.0”的仪表盘式打分。文学批改应是主编的一句核心断语（Editorial Thesis）配精准页边批注，而非冷冰冰的量化绩效表。
2. **隐藏主界面常驻 Token 计数器与上下文胶囊行**：不再在主画布或侧栏顶部平铺一排胶囊与数字统计。四个随行上下文开关（`总纲` / `设定与资料` / `前章摘要` / `当前正文`）统一收纳于右栏输入框左侧的紧凑 `+` 磨砂玻璃气泡菜单中，默认全开、按需点选。
3. **取消左栏硬三标签切换（章节 / 大纲 / 资料）**：改为 Ulysses / Apple Notes 风格的无边框纵深书目树——顶部为书级快捷入口（`总纲`、`资料库`、`灵感匣`），一条极细分割线之下即为干净的分卷与章节列表（仅在有未消化批注的章节右侧点亮一枚 5px 朱砂红微点）；每章的独立细纲不再占用目录切换，而是通过桌面端顶栏「并排细纲」开关呼出对照。
4. **删去自解释教学文案与手动 ASR 词表开关**：界面不堆砌功能提示与空洞引导语；凡收入 `资料库` 的人物、地名、世界观与考据词条均**自动静默馈入**语音识别专有词表，彻底移除逐条手动勾选。

#### 精准新增（4 Additions）
1. **划词悬浮磨砂玻璃气泡（Selection Glass Popover）**：在正文选中任意句段，上方轻弹 Bear / Craft 风格玻璃胶囊，仅提供四项高频动作：`B`（加粗）、`I`（斜体）、`局部挑刺`（将选句直接带入右栏审稿输入框发起精准诊断）、`考据`（将选词预填并唤起 `⌘K` 联网检索）。
2. **灵感匣（Inbox）**：承接通勤或深夜的零碎口述与残句。手机端与桌面端录音润色后，除「插入光标处」外可一键「存灵感匣」，无需打断章节结构；回到写作流时点击「移入当前章」，残句自动落入当前章末尾并呈现柔和墨韵入场动效。
3. **一键「净纸模式」（Clean Paper，`⌘\` / 顶栏眼睛图标）**：修稿沉浸时一键让正文中的所有朱砂红点线与角标编号柔和淡出（不删除批注数据，仅恢复纯净宣纸与普通文本光标）；再次点击或在右栏点选某条批注时自动恢复显现。
4. **Phase 5 可选「朗读校稿」（Read-Aloud Proofreading）**：静默收纳于右上角 `···` 溢出磨砂菜单内（主界面零视觉占位），用于完稿后借听觉捕捉拗口长句、标点断句失衡与用词重复。

### 1.3 极简克制边界（Explicit Non-Goals）
| 保留 | 刻意不做 |
| --- | --- |
| 无边框书目树（总纲 / 资料库 / 灵感匣 + 分卷章节）与并排细纲 | 复杂关系图谱、时间轴甘特图、思维导图、硬三栏标签页 |
| 自动两字缩进与舒适段距、划词极简气泡（`B` / `I` / `局部挑刺` / `考据`）、场景分割线 | Word 式满屏工具栏、页眉页脚、艺术字、排版模板 |
| 锋利核心总评 + 原文红笔批注 + 净纸模式（`⌘\`） | AI 数字打分条、彩虹屁夸奖、一键 AI 改写/续写正文 |
| 自动静默词表注入、实时字数、自动与冲突快照、导出 TXT / MD / DOCX | 手动 ASR 词表勾选框、常驻 Token 仪表盘、教学式引导废话 |
| Windows / macOS / Android 原生轻量安装包 | 社区广场、打卡排行、iOS 端（首期不做）、网页会员逆向抓包 |

---

## 2. 信息架构与内容模型

### 2.1 无边框书目树结构（Ulysses / Apple Notes 风格）
```text
书目 (Book)
├── 书级快捷入口（无边框顶区）
│   ├── 总纲 (Master Outline：全书主干命题与核心剧情节拍)
│   ├── 资料库 (Reference Notes：人物 / 世界观 / 考据卡片 —— 静默自动注入 ASR 词表与审稿上下文)
│   └── 灵感匣 (Inbox：跨端随手口述与残句暂存，支持一键「移入当前章」)
├── ── Hairline 极细分割线 ──
└── 分卷与章节正文 (Volumes & Chapters)
    ├── 可选轻量分卷标题（仅作静默分组，不增加层级负担；有未消化批注仅显示 5px 朱砂微点）
    ├── 本章细纲（桌面端顶栏「并排细纲」开关呼出，与正文舒展并排对照）
    ├── 正文（TipTap / ProseMirror 文档，JSON + 纯文本镜像双存）
    └── 版本快照 & 同步冲突副本（revision_snapshots，收纳于右上角 ··· 磨砂菜单）
```

### 2.2 编辑器无感中文排版规范
- **零手动设置排版**：所有正文段落自动应用 `text-indent: 2em` 中文首行缩进、段距 `0.85em`、舒展行高 `1.98`（移动端 `1.92`）与微字距 `0.018em`，回车换行后新段自动缩进。
- **场景分割线**：输入 `***` 后回车或通过快捷方式插入居中克制分割符（`·　·　·`），分割线后首段同样遵循自动缩进规范。
- **最少格式控制**：顶栏零格式按钮；仅在选中文本时浮现磨砂玻璃气泡，提供 **加粗（`B`）**、*斜体（`I`）*、`局部挑刺` 与 `考据`。
- **净纸模式（`⌘\`）**：一键淡隐全部朱砂红笔下划线与上标序号，让改稿回归纯纸体验。
- **静默字数与溢出菜单**：
  - 中文实时字数静默停驻于底部居中磨砂条左侧与左上角面包屑胶囊，过滤空白与装饰符，支持等宽对齐（`tabular-nums`）。
  - 右上角 `···` 磨砂气泡收纳：**版本快照**（本机自动草稿、跨端同步快照、离线冲突副本一键预览/恢复）、**导出本章**（TXT / Markdown / 标准中文两字缩进 DOCX），以及 Phase 5 可选的 **朗读校稿**。

---

## 3. 核心功能闭环详述

### 3.1 灵动岛式语音口述与三档克制润色流

#### 交互与形变流程
1. **唤起录音（灵动岛形态）**：桌面端轻点底部居中玻璃条「口述」，Android 端单手拇指轻点底部悬浮胶囊正中主按钮。底部中央弹出药丸状磨砂录音岛（宽 `256px`、全圆角），内含朱砂红呼吸点、等宽计时器、16 根实时声波柱，以及取消与「完成」按钮。
2. **资料库词表静默注入**：开始转写时，系统静默聚合本书 `资料库` 中所有人物、地名、世界观与考据标题/术语（去重后最多支持 1,000 词条），直接注入 ASR 专有词表——无需任何手动开关，避免把“沈砚”听成“沉雁”、把“法租界巡捕房”听成错别字。
3. **平滑展开三档润色玻璃卡**：点击「完成」后，药丸由底部弹簧曲线平滑变形展开为磨砂玻璃预览卡（宽 `min(468px, calc(100% - 24px))`，圆角 `22px`）：
   - 顶部滑动胶囊提供**三档一键实时切换**：
     1. `原话`（仅去口癖原话）：去除“嗯、啊、那个、就是说”等口癖并补全标点，几乎保留原词原序。
     2. **`书面`（克制书面化，默认）**：去口癖、理顺倒装语序与语病、将口语转为自然平实的书面叙事；**绝不新增剧情细节，绝不堆砌华丽辞藻**。
     3. `凝练`（轻度文风修饰）：严守原意与信息量前提下，收束冗余修饰、微调句式节奏，提升小说叙事密度。
   - 居中展示带首行缩进的衬线体预览段，下方提供默认折叠的 `<details>`「查看口述原音稿」供核对。
4. **双去向落稿**：底部提供 `重录`、**`存灵感匣`**（暂存至本书灵感匣，适合通勤碎片构思）与 **`插入光标处`**（无缝落入正文光标处并伴随 `1600ms` 淡淡朱砂晕染的 `ink-settle` 落纸动效）。

#### 引擎与当前模型选型
- **ASR 识别层**：默认使用 Google Gemini **`gemini-transcribe-1`**（通过 `@google/genai` SDK `v1beta` 调用，原生支持多达 **1,000 条 `custom_vocabulary`** 专有词表与 93 种语言高精度转写）；备用 OpenAI **`gpt-4o-transcribe`**（通过 `prompt` 注入词表）。三端识别体验完全一致，无需额外注册国内语音厂商账号。
- **润色层**：选用低延迟、中文语感克制的文本模型——默认推荐 DeepSeek **`deepseek-chat`** 或 Gemini **`gemini-helium`**，确保说完 2–4 秒内完成三档整理并展开预览卡。

```mermaid
sequenceDiagram
    participant U as 作者 (桌面 / Android)
    participant DB as 本地 SQLite (资料库)
    participant ASR as gemini-transcribe-1 (v1beta) / gpt-4o-transcribe
    participant LLM as deepseek-chat / gemini-helium
    participant ED as 正文编辑器 / 灵感匣

    U->>DB: 静默提取本书资料库专有词条 (去重, ≤1000 词)
    U->>ASR: 发送录音 + custom_vocabulary 专有词表
    ASR-->>U: 返回高精度原始转写文本
    U->>LLM: 请求三档克制书面化整理 (附反代写系统约束)
    LLM-->>U: 返回 原话 / 书面 / 凝练 三档结果
    U->>U: 灵动岛平滑展开预览卡，滑动切换三档并对比原音稿
    U->>ED: 点击「插入光标处」落纸，或「存灵感匣」暂存
```

---

### 3.2 AI 严苛评审团（主编 / 编剧 / 导演 / 圆桌 + 自定义视角）

#### BYOK 直连与默认模型路由
仅接入官方标准 **DeepSeek API**、**Gemini API**、**OpenAI API**（高级设置支持自定义 OpenAI 兼容 Base URL），绝不做网页会员逆向封装。默认任务路由如下：

| 角色 / 任务 | 默认模型 | 职责定位 |
| --- | --- | --- |
| `主编`（Editor） | DeepSeek **`deepseek-reasoner`** | 叙事逻辑、结构漏洞、旁白赘余、文字克制 |
| `编剧`（Screenwriter） | OpenAI **`gpt-4.1`** | 戏剧冲突、人物欲望与赌注、场景节拍 |
| `导演`（Director） | Gemini **`gemini-4-neon`** | 画面调度、空间景深、声画节奏、潜台词 |
| `圆桌`（Roundtable） | 上述多角色并行 | 并行独立审稿，呈现共识与视角分歧，把决定权留给作者 |
| `语音识别 (ASR)` | Gemini **`gemini-transcribe-1`**（`v1beta`） / 备用 OpenAI **`gpt-4o-transcribe`** | 自动注入资料库 `custom_vocabulary` 的跨端语音转写 |
| `语音润色` | DeepSeek **`deepseek-chat`** / Gemini **`gemini-helium`** | 三档克制书面化整理 |
| `联网考据` | Gemini **`gemini-helium`**（Google Search Grounding） / 备用 OpenAI Web Search | 实时联网核查史实细节与可点击出处 |
| `快速知识问答` | DeepSeek **`deepseek-chat`** / Gemini **`gemini-helium`** | 极速概念核对 |

作者可随时在「设置与密钥」中修改任意角色的绑定模型，或新建自定义审稿视角（如“民国器物顾问”“对白挑刺员”）。

#### 无边框页边审稿与双阶段交互
1. **审稿模式（完稿诊断 + 红笔定位）**：
   - **顶部核心断语（Editorial Thesis）**：摒弃一切数字打分条，以斜体衬线给出一段一针见血的文学总评与模型标识；切换至 `圆桌` 时，清晰并列各角色共识与分歧（如编剧主张拉高冲突密度，导演主张保留空镜寂静）。
   - **无边框页边批注（Margin Notes）**：采用 Apple Pages / Craft 风格无卡片边框排版，激活时左侧浮现 2px 朱砂竖线与极淡底晕。每条批注结构化返回 `{ quote, paragraphIndex, issueType, critique, question }`，与正文中的朱砂红点线及上标序号双向联动。
   - **极简闭环操作**：每条批注仅提供 **`追问`**（将当前批注作为轻量 Chip 挂入底部输入框继续辩论）与 **`已消化 / 恢复`**（褪去或恢复正文红线），**绝不提供“一键改写”按钮**。
   - **划词局部挑刺**：在正文选中任意一句点击浮标「局部挑刺」，右侧自动展开并在输入框挂上 `局部挑刺：「...」` 上下文标签，快速针对单句切磋。
2. **推演模式（大纲阶段苏格拉底追问）**：
   - 不替作者代写大纲，围绕动机合理性、不可逆赌注与伏笔回收抛出尖锐追问与提炼备忘；讨论达成共识后点击 **`采纳`**，将提炼要点一键追加至「本章细纲」并同步刷新并排细纲面板。
3. **收纳式上下文开关（隐藏 Token 噪声）**：
   - 底部追问输入框左侧设一枚紧凑 `+` 按钮，点击轻弹磨砂玻璃气泡，内含 `总纲` / `设定与资料` / `前章摘要` / `当前正文` 四项勾选（默认全开），静默控本、绝不侵占正文视野。

#### 防替写 System Prompt 约束规范
```text
角色定位：你是 {persona_name}（{persona_focus}）。你只做诊断、质疑、剖析与讨论，绝不代写小说。

硬性禁止：
1. 禁止输出可粘贴进正文的文学改写段、续写段或示例对白（除非作者明确仅询问语法错别字纠偏）。
2. 禁止使用客套赞美开场，禁止输出任何百分制/十分制数字打分。
3. 禁止替作者决定剧情走向；指出隐患时给出冲突维度或苏格拉底式反问，把笔留在作者手中。

输出要求（完稿批注 JSON）：
返回一句话核心断语（thesis）及若干条精确锚定原文短句（quote）的批注，每条包含问题标签（issueType）、严苛诊断（critique）与一个逼迫作者独立思考的反问（question）。
```

---

### 3.3 Spotlight 式 `⌘K` 联网考据与资料库闭环
- **唤起方式**：快捷键 `⌘K` / `Ctrl+K`、桌面底栏「考据」、Android 底部悬浮胶囊搜索图标，或在正文划词气泡点击「考据」（自动预填所选词句）。
- **磨砂玻璃 Spotlight 浮窗**：居中悬浮于柔化暗幕之上（最大宽 `540px`，圆角 `22px`），关闭后正文光标与滚动位置毫发无损。
- **双模式滑动切换**：
  - `联网`（默认）：调用 Gemini **`gemini-helium`**（开启 Google Search Grounding）或 OpenAI Web Search，返回精炼考据结论与可追溯来源。
  - `快查`：调用已配快速文本模型直接核对常识概念。
- **一键入库闭环**：结果右下角点击 **`收入资料库`**，卡片立即写入本书 `资料库`，并在后续自动静默参与 `gemini-transcribe-1` 专有词表与 AI 审稿上下文。

---

### 3.4 灵感匣与 Phase 5 朗读校稿
- **灵感匣（Inbox）**：专为散步、通勤或睡前灵光一现而设。口述润色后一键「存灵感匣」按时间倒序归档（记录时间与来源设备，如 `Android 口述`），回到章节正文时点击「移入当前章」即可将残句追加至当前章末尾。
- **朗读校稿（Phase 5 可选）**：收纳于右上角 `···` 溢出菜单底部，主界面零常驻图标。优先调用系统原生轻量语音引擎（或可选接入 `gemini-3.8-flash-lite-tts`），以平和播报语速逐段朗读当前章节，辅助耳朵抓出眼熟忽略的重复词与呼吸断层。

---

## 4. 「纸墨手稿 · 苹果磨砂玻璃」v2 设计系统规范

> 视觉意象：**柔和宣纸铺满桌案，macOS / Craft 般通透的磨砂玻璃浮层轻悬其上，配以炭墨文字与极克制的朱砂红笔。**

### 4.1 精确色彩令牌（宣纸日间 `paper` / 暖炭夜间 `charcoal`）

| 语义令牌 | 宣纸日间 (`paper`) | 暖炭夜间 (`charcoal`) | 用途说明 |
| --- | --- | --- | --- |
| `--ambient-bg` | `#EFE9DF → #DED7CB` 径向渐变 | `#1C1A17 → #0B0A09` 径向渐变 | 窗口外微暖桌面环境衬底 |
| `--paper-bg` / `--window-bg` | `#FAF8F3` | `#191816` | 主稿纸画布底色（叠加 `20px` 极细 `--grain-dot` 纸纹） |
| `--sidebar-bg` | `rgba(241, 236, 227, 0.68)` | `rgba(29, 27, 24, 0.72)` | 左侧目录树 / 并排细纲半透明毛玻璃底色 |
| `--inspector-bg` | `rgba(248, 245, 239, 0.72)` | `rgba(26, 24, 21, 0.76)` | 右侧审稿抽屉半透明毛玻璃底色 |
| `--glass-bg` | `rgba(252, 250, 246, 0.76)` | `rgba(36, 33, 29, 0.74)` | 顶/底悬浮胶囊、划词气泡玻璃层 |
| `--glass-strong-bg` | `rgba(253, 251, 248, 0.86)` | `rgba(41, 38, 33, 0.86)` | Spotlight 浮窗、上下文气泡、录音预览卡、Android 抽屉 |
| `--glass-border` | `rgba(34, 32, 29, 0.085)` | `rgba(255, 255, 255, 0.09)` | 玻璃外框极细边界 |
| `--glass-specular` | `inset 0 1px 0 rgba(255,255,255,0.88), inset 0 0 0 0.5px rgba(255,255,255,0.55)` | `inset 0 1px 0 rgba(255,255,255,0.13), inset 0 0 0 0.5px rgba(255,255,255,0.05)` | 苹果风格顶部镜面高光内沿（Specular Rim） |
| `--ink` | `#22201D` | `#E5E0D7` | 正文与标题主墨色 |
| `--ink-2` | `#5D574E` | `#ACA497` | 批注正文、次级文本、图标 |
| `--ink-3` | `#8D8579` | `#7A7368` | 字数、时间戳、分卷题头、占位提示 |
| `--hairline` | `rgba(34, 32, 29, 0.08)` | `rgba(255, 250, 240, 0.075)` | 极细分割线（替代生硬卡片边框） |
| `--vermilion` | `#B53B2B` | `#DE614E` | **唯一彩色强调**：红笔批注、5px 未读微点、录音呼吸态与波形 |
| `--vermilion-soft` | `rgba(181, 59, 43, 0.085)` | `rgba(222, 97, 78, 0.13)` | 激活批注的高亮底晕与新段落落纸微晕 |
| `--sage` | `#38584B` | `#8FA99C` | 极克制黛绿辅助态（已同步圆点、上下文勾选、大纲采纳） |

> **朱砂红使用纪律**：绝不将朱砂红用于大面积底色或装饰图标；它严格仅承载「编辑红笔批注」与「正在录音」两类信号。

### 4.2 磨砂玻璃质感与通透层级规范
- **悬浮玻璃胶囊（`.glass-pill`）**：`backdrop-filter: blur(28px) saturate(185%)`，搭配顶部 1px 镜面高光（`--glass-specular`）与柔和环境阴影（`--glass-shadow`）。
- **高阶浮窗与弹出卡（`.glass-popover`）**：`backdrop-filter: blur(36px) saturate(195%)`，用于 Spotlight `⌘K`、灵动岛预览卡、划词菜单、`+` 上下文气泡、`···` 快照导出气泡及 Android 底部上拉抽屉。
- **左右半透明边栏（`.glass-pane-left` / `.glass-pane-right`）**：`backdrop-filter: blur(30px) saturate(175%)`，macOS 上配合透明标题栏（Overlay Titlebar）呈现原生毛玻璃窗体融合感。
- **纸面穿流渐变遮罩**：正文滚动区顶部与底部设 `sticky` 柔和渐隐遮罩（`.edge-fade-top` / `.edge-fade-bottom`），让文字在悬浮玻璃控件下方顺滑淡入淡出，无生硬截断线。

### 4.3 弹簧动效与触感反馈规范
- **核心缓动曲线**：
  - `--ease-spring: cubic-bezier(0.32, 0.72, 0, 1)`：用于桌面抽屉展开/收起（`340ms`）、灵动岛形变（`420ms`）、Spotlight 浮窗（`340ms`）与移动端抽屉滑出（`380–420ms`）。
  - `--ease-bouncy: cubic-bezier(0.22, 1.12, 0.36, 1)`：用于滑动分段控件滑块（`.seg-thumb`，`320ms`）与划词悬浮气泡弹出（`220ms`）。
- **防折行抖动策略**：桌面左栏（`248px`）、并排细纲（`268px`）与右栏（`336px`）在宽度过渡动画期间内部容器锁定固定列宽，避免收放抽屉时文字重排闪烁。
- **触感按压**：可交互控件统一 `.tactile:active { transform: scale(0.965) }`，小图标按钮 `scale(0.92)`。
- **灵动岛形变**：录音态药丸（`256px` 全圆角）与润色态预览卡（`min(468px, calc(100% - 24px))`、`22px` 圆角）以 `center bottom` 为原点连续形变，无生硬弹窗切换。
- **Android 景深后退（Depth-Scaling Sheet Presentation）**：当移动端左侧抽屉或底部审稿 Sheet（顶部 `26px` 圆角 + 顶部抓手条）滑出时，底层稿纸画布（`#canvas-stage.is-receded`）以 `420ms var(--ease-spring)` 柔和缩放后退（`scale(0.958) translateY(8px)`、`border-radius: 18px`、`filter: brightness(0.95)`），建立清晰的空间层次感。

### 4.4 字体栈与排版度量
- **文学衬线体（默认）**：`"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif`
- **清朗黑体（一键切换）**：`"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif`
- **等宽辅助（字数 / 计时 / 模型标识）**：`ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace`（开启 `font-variant-numeric: tabular-nums`）
- **核心度量**：
  - 正文字号：桌面端 `17.5px`（支持 `16–19px` 调节），Android 端 `16.5px`
  - 行高：桌面端 `1.98`，Android 端 `1.92`
  - 首行缩进：`2em`（全自动无感）；段落间距：`0.85em`；字距：`0.018em`
  - 正文栏宽上限：`max-width: 660px`（约 34–38 汉字/行）

### 4.5 跨端统一布局骨架
- **桌面端（Windows / macOS）**：
  - **左栏（`248px`，可平滑折叠）**：无边框书目树（`总纲` / `资料库` / `灵感匣` → 分割线 → 分卷章节），底角静默显示 `● 已同步` 与「设置与密钥」。
  - **可选并排细纲（`268px`，默认收起）**：顶栏一键开关，贴附于稿纸左侧对照本章细纲。
  - **居中宣纸画布**：左上悬浮目录展开按钮与章节面包屑字数胶囊；右上悬浮组合玻璃胶囊（并排细纲 / 净纸模式 `⌘\` / 专注模式 / `···` 快照导出与朗读校稿）+ `审稿` 开关胶囊；底部居中悬浮静默条（`字数 | 口述 | 考据 ⌘K`）。
  - **右栏（`336px`，可平滑折叠）**：`审稿 / 推演` 模式切换 + 滑动四视角分段控件（`主编 / 编剧 / 导演 / 圆桌`）+ 核心断语与无边框页边批注流 + 底部极简输入框（含 `+` 随行上下文气泡）。
- **手机端 / 平板（Android）**：
  - 完全继承同一套宣纸/暖炭色彩令牌与排版尺度。
  - 左栏为 `274px` 左侧滑出玻璃抽屉，右栏为占高 `72%` 的圆角底部上拉磨砂 Sheet（带顶缘抓手），触发时主稿纸自动呈现景深后退动效。
  - 底部居中悬浮单手拇指热区胶囊：`[目录]` · **`[口述 主按钮]`** · `[审稿(带朱砂微点)]` · `[考据]`。

---

## 5. 技术架构与数据同步方案

### 5.1 Tauri 2 总体架构
选用 **Tauri 2（Rust 核心 + React / TypeScript 前端）**，以单套 UI 与设计令牌打包出轻量原生应用，同时保留纯浏览器降级层（IndexedDB + WebCrypto）便于日常前端快速开发与单元测试：
- **Windows**：`.msi` / `.exe`（约 10–15MB）
- **macOS**：`.dmg`（透明叠加标题栏，约 10–15MB）
- **Android**：`.apk`（支持手机与平板，单手胶囊与景深抽屉）

Rust 原生层按职责拆分为纯逻辑无 GUI 依赖的 `src-tauri/crates/pen_core`（涵盖 E2EE 加密、SQLite 迁移/冲突快照、词表去重提取与中文计字，可在无 GTK/WebKit 的 Linux CI 环境独立运行 `cargo test`）与 Tauri 2 壳层 `src-tauri/`（桥接系统对话框、文件系统导出、SQLite 插件与移动端入口）。

```mermaid
flowchart TB
    subgraph UI["前端共享层 (React + TypeScript + TipTap / ProseMirror)"]
        Editor["无感排版编辑器\n(自动缩进 · 净纸模式 · 划词气泡 · 红笔锚点)"]
        Shell["纸墨磨砂玻璃壳\n(无边框书目树 · 并排细纲 · 页边审稿)"]
        VoiceUI["灵动岛语音与三档润色卡\n(插入正文 / 存灵感匣)"]
        SpotlightUI["⌘K Spotlight 联网考据窗"]
        Theme["v2 纸墨与磨砂玻璃设计令牌\n(宣纸日间 / 暖炭夜间)"]
    end

    subgraph Core["Tauri 2 Rust 原生层 (src-tauri + pen_core)"]
        SQLite["本地 SQLite 仓储\n(离线读写 · 冲突副本快照)"]
        Crypto["客户端 E2EE 模块\n(PBKDF2-SHA256 210k + AES-256-GCM)"]
        Glossary["资料库词表静默提取器"]
        SyncEngine["增量同步引擎\n(updatedAt Delta · 断网队列)"]
        Exporter["导出引擎\n(TXT / MD / DOCX)"]
    end

    subgraph Cloud["云端与外部 API (按需直连)"]
        FBAuth["Firebase Auth\n(单人私有账号锁定)"]
        Firestore["Cloud Firestore\n(结构化增量同步 + 仅存密钥密文)"]
        AIProviders["BYOK 官方直连\nDeepSeek · Gemini (helium/4-neon/transcribe-1) · OpenAI"]
    end

    UI --> Core
    SQLite --> SyncEngine
    SQLite --> Glossary
    SyncEngine --> FBAuth
    SyncEngine --> Firestore
    UI --> AIProviders
```

### 5.2 本地 SQLite 表结构与 Firestore 集合映射

| 本地 SQLite 表 | Firestore 路径（均挂于 `/users/{uid}/` 下） | 核心字段 |
| --- | --- | --- |
| `books` | `books/{bookId}` | `id`, `title`, `subtitle`, `masterOutline`, `masterBeats`, `createdAt`, `updatedAt`, `deletedAt` |
| `chapters` | `books/{bookId}/chapters/{chapterId}` | `id`, `bookId`, `volumeLabel`, `title`, `shortTitle`, `sortOrder`, `outlineItems`, `contentJson`, `contentPlain`, `summaryText`, `wordCount`, `deviceId`, `versionSeq`, `createdAt`, `updatedAt`, `deletedAt` |
| `revision_snapshots` | `books/{bookId}/snapshots/{snapId}` | `id`, `bookId`, `chapterId`, `reason` (`auto`/`pre_sync`/`conflict`/`manual`), `contentJson`, `contentPlain`, `wordCount`, `deviceLabel`, `createdAt` |
| `notes` | `books/{bookId}/notes/{noteId}` | `id`, `bookId`, `category` (`character`/`world`/`research`), `title`, `body`, `sourceUrl`, `sourceLabel`, `createdAt`, `updatedAt`, `deletedAt`（全量静默注入 ASR 词表，无手动勾选字段） |
| `inbox_items` | `books/{bookId}/inbox/{itemId}` | `id`, `bookId`, `text`, `rawTranscript`, `via`, `createdAt`, `updatedAt`, `deletedAt` |
| `ai_personas` | `personas/{personaId}` | `id`, `name`, `shortName`, `roleFocus`, `systemPrompt`, `provider`, `model`, `strictness`, `isBuiltin`, `updatedAt` |
| `annotations` | `books/{bookId}/annotations/{annId}` | `id`, `bookId`, `chapterId`, `personaId`, `quote`, `paragraphIndex`, `issueType`, `critique`, `question`, `status` (`open`/`resolved`), `createdAt`, `updatedAt` |
| `critique_summaries` | `books/{bookId}/critiques/{summaryId}` | `id`, `chapterId`, `personaId`, `modelLabel`, `thesis`, `roundtableDebate`, `createdAt` |
| `sync_outbox` / `app_kv` | 仅本机（密钥密文同步至 `vault/api_keys`） | 离线变更待推队列、本机偏好与加密密钥库载荷 |

### 5.3 私人化 Firebase 安全规则、复合索引与同步冲突保护
- **单人私有安全边界（[`firestore.rules`](../firestore.rules)）**：
  - Firebase Auth 控制台**关闭公开注册**，仅保留作者本人账户。
  - `firestore.rules` 将 `/users/{uid}/**` 严格锁定为 `request.auth != null && request.auth.uid == uid`（规则内置清晰注释，首次登录后可一键硬绑定 `OWNER_UID` 实现双层纵深锁死），同时在规则层拦截任何明文 API Key 字段写入，并默认拒绝其余全部路径。
- **增量同步复合索引（[`firestore.indexes.json`](../firestore.indexes.json)）**：
  - 预置 `chapters`、`notes`、`annotations`、`inbox`、`snapshots`、`critiques` 的复合索引，覆盖 `bookId + updatedAt` 增量同步、`chapterId + status + createdAt` 未消化批注筛选与 `chapterId + reason + createdAt` 冲突快照查询。
- **非破坏性冲突保护（零丢稿保证）**：
  - 所有编辑先毫秒级落本地 SQLite 并记入 `sync_outbox`，联网后基于 `updatedAt` 增量推送与拉取。
  - 当同一章节在离线多端同时修改并汇合时：主稿采用最新时间戳（LWW）保持流畅可写，**被覆盖设备的本地版本自动写入一条 `reason = "conflict"` 的冲突副本快照**，作者随时可在右上角 `···` 快照列表中查看比对或一键恢复。

### 5.4 API Key 客户端端到端加密（E2EE）方案
Rust 原生模块（`pen_core::crypto`）与浏览器 WebCrypto 降级实现共享 **100% 字节级兼容的密文格式**：
1. 首次启用密钥云同步时，作者设定一条个人**同步口令**（口令绝不上传）。
2. 本机使用 **`PBKDF2-SHA256`（`210,000` 次迭代）** + 随机 16 字节 Salt 派生 256-bit 密钥。
3. 使用 **`AES-256-GCM`**（随机 12 字节 IV）对 `{ deepseekApiKey, geminiApiKey, openaiApiKey, ... }` JSON 加密，云端 `/users/{uid}/vault/api_keys` 仅存密文载荷：
   ```json
   {
     "version": 1,
     "kdf": "PBKDF2-SHA256",
     "iterations": 210000,
     "saltB64": "...",
     "ivB64": "...",
     "ciphertextB64": "...",
     "updatedAt": 1766764800000
   }
   ```
4. 新设备首次登录输入一次同步口令即可解密并留存本机安全凭据存储；若在设置中关闭同步（切换为「仅本机存储」），客户端立即删除云端密文文档。

### 5.5 GitHub Actions 三端自动构建方案
仓库已配置 [`.github/workflows/release.yml`](../.github/workflows/release.yml)，支持推送 `v*` 标签或手动 `workflow_dispatch` 触发：
- **前置校验**：运行前端类型检查、单元测试与 Rust `pen_core` 单元测试。
- **`windows-latest`**：构建 Tauri 2 Windows `.msi` / `.exe` 安装包。
- **`macos-latest`**：构建 Tauri 2 macOS `.dmg` 安装包。
- **`ubuntu-latest`**：配置 Java 17、Android SDK / NDK 与 Rust Android 目标架构，构建并签名 Android `.apk`。
- **自动发布草稿**：汇总三端产物上传至仓库 **Draft GitHub Release**，三台设备可直接下载更新。

---

## 6. 分阶段落地路线图

| 阶段 | 核心交付 | 验收标志 |
| --- | --- | --- |
| **Phase 0（已审定）** | v2「纸墨与磨砂玻璃」交互原型 + 4 删 4 增最终蓝图 | 确认宣纸/暖炭视觉、弹簧动效、无边框书目树与全部核心闭环 |
| **Phase 1：写作底座** | Tauri 2 + `pen_core` + React + SQLite + TipTap 无感缩进编辑器 + 无边框书目树 + 灵感匣 + 并排细纲 + 净纸模式 + 快照与 TXT/MD/DOCX 导出 | 离线顺畅写完一章、随时切净纸模式并导出标准中文缩进 DOCX |
| **Phase 2：AI 评审团与考据** | BYOK 直连（DeepSeek / Gemini `gemini-helium` & `gemini-4-neon` / OpenAI）、分角色路由、划词局部挑刺、红笔定位批注、圆桌会审、`⌘K` 联网考据一键入库 | 批注点击双向联动、零打分零代写；考据卡片一键入库并静默生效 |
| **Phase 3：语音润色流** | 跨端录音采集、资料库词表自动静默注入、`gemini-transcribe-1` (`v1beta`) / `gpt-4o-transcribe` ASR、灵动岛变形三档润色卡（插入正文 / 存灵感匣） | 手机与桌面说完 3–5 秒内平滑展开三档预览，专有名词识别准确 |
| **Phase 4：云同步与 E2EE** | Firebase Auth 单人锁、`firestore.rules` + 复合索引、增量同步队列、非破坏性冲突副本保护、PBKDF2 + AES-256-GCM E2EE 密钥库 | 多端离线同时改稿后联网零丢稿合并，并清晰留存冲突副本 |
| **Phase 5：三端打包与细节打磨** | GitHub Actions 自动产出 Win/Mac/Android 安装包、移动端触控与景深抽屉调优、以及收纳于 `···` 菜单的可选「朗读校稿」 | 三台真实设备安装登录，日常无感流转写作与听觉校稿 |
