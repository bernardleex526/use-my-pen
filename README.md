# use-my-pen

> 一款克制、轻便、本地优先、跨 Windows / macOS / Android 的小说写作软件。  
> **AI 不替你写一个字。** 它只是坐在你书桌对面的严苛主编、编剧与导演，顺手帮你把口述整理成书面语、帮你考据史实。

---

## 核心理念与特性

- **纸墨手稿 × 苹果磨砂玻璃**：宣纸日间（`paper`）与暖炭夜间（`charcoal`）双主题、文学衬线/清朗黑体一键切换、全自动中文首行两字缩进与黄金行宽。
- **极简无边框书目树**：顶部收纳 `总纲` / `资料库` / `灵感匣`，极细分割线之下为分卷章节列表（仅以 5px 朱砂红点提示未消化批注）；桌面端支持一键并排对照「本章细纲」。
- **反代写严苛评审团**：内置 `主编`、`编剧`、`导演` 与多模型并行 `圆桌` 会审，摒弃打分条与彩虹屁，只给一句话核心断语与定位到原文短句的朱砂红笔批注（仅提供「追问」与「已消化」，绝无“一键代写”）。支持一键 **`净纸模式`（`⌘\`）** 临时隐去全部红笔。
- **划词微交互与 Spotlight 考据**：正文划词浮现磨砂气泡（`B` / `I` / `局部挑刺` / `考据`）；随时 `⌘K` / `Ctrl+K` 呼出联网考据窗，一键收入 `资料库`。
- **灵动岛式口述与灵感匣**：点击口述展开波形录音岛，完成后平滑变形为三档克制书面化预览卡（`原话` / `书面` / `凝练`），自动静默注入 `资料库` 专有词表，可一键落入正文光标处或暂存 `灵感匣`。
- **本地优先与零丢稿同步**：编辑毫秒落本地 SQLite，联网后按 `updatedAt` 增量同步至个人私有 Firestore；离线多端冲突自动保留「冲突副本」快照，API Key 经 `PBKDF2-SHA256 + AES-256-GCM` 客户端端到端加密（E2EE）后才可同步。

完整视觉规范与架构说明见 [`docs/design-blueprint.md`](./docs/design-blueprint.md)。

---

## 本地开发与测试

### 环境要求
- **Node.js** 22+ 与 **pnpm**
- **Rust**（稳定版，用于 Tauri 2 原生打包与 `pen_core` 单元测试）

### 常用命令

```bash
# 1. 安装前端依赖
pnpm install

# 2. 启动前端开发服务器（纯浏览器下也可完整体验，自动降级为本地存储 + WebCrypto）
pnpm dev

# 3. TypeScript 类型检查与前端单元测试
pnpm typecheck
pnpm test

# 4. 运行纯 Rust 核心库单元测试（零 GTK/WebKit 系统依赖，任何 Linux/macOS/Win 均可运行）
cargo test --manifest-path src-tauri/crates/pen_core/Cargo.toml

# 5. 启动 Tauri 2 原生桌面开发窗口
pnpm tauri dev
```

---

## Firebase 单人私有云同步配置

本软件默认面向个人私有使用，采用 **单人锁定 Firebase Auth + Firestore** 架构：

1. 前往 [Firebase Console](https://console.firebase.google.com/) 创建新项目。
2. 开启 **Authentication → Sign-in method → Email/Password**，在 **Users** 中手动添加你本人唯一账号，并关闭/限制公开自助注册。
3. 开启 **Cloud Firestore**（建议选择离你最近的区域）。
4. 部署仓库根目录已备好的安全规则与复合索引：
   - 打开 [`firestore.rules`](./firestore.rules)，建议按文件顶部注释将 `OWNER_UID` 硬编码为你本人的 Firebase Auth UID（双层锁死，同时规则层自动拒绝任何明文 API Key 写入）。
   - 使用 Firebase CLI 部署规则与 [`firestore.indexes.json`](./firestore.indexes.json)：
     ```bash
     firebase deploy --only firestore:rules,firestore:indexes
     ```
5. 在 Firebase 项目设置中注册一个 Web App，获取 `apiKey`、`authDomain`、`projectId`、`appId` 等配置，填入软件左下角「设置与密钥 → 云同步」即可登录并开启三端增量同步。

---

## BYOK API 密钥与默认模型路由

`use-my-pen` 采用 **BYOK（自带官方 API Key）直连模式**，不经过第三方中转服务器：

| 提供商 | 默认绑定任务与推荐模型 | 说明 |
| --- | --- | --- |
| **DeepSeek API** | `主编`（`deepseek-reasoner`）· `语音润色 / 快查`（`deepseek-chat`） | 支持在高级设置自定义兼容 Base URL |
| **Gemini API** | `导演`（`gemini-4-neon`）· `联网考据`（`gemini-helium` + Google Search Grounding）· `语音识别 ASR`（`gemini-transcribe-1`，`v1beta`） | `gemini-transcribe-1` 自动静默注入资料库词表（最高 1,000 词） |
| **OpenAI API** | `编剧`（`gpt-4.1`）· 备用语音识别（`gpt-4o-transcribe`）· 备用联网考据 | 支持在高级设置自定义兼容 Base URL |

### API Key 端到端加密（E2EE）
- 开启「API Key 端到端加密同步」时，密钥会在本机以用户自设**同步口令**经 `PBKDF2-SHA256`（210,000 次迭代）+ `AES-256-GCM` 加密，仅向 `/users/{uid}/vault/api_keys` 写入密文 JSON，口令永不上传。
- 也可在设置中一键切换为 **「仅本机存储」**，自动清除云端密文。

---

## GitHub Actions 三端自动构建与发布

仓库已配置 [`.github/workflows/release.yml`](./.github/workflows/release.yml)，免去在多台设备重复配置跨平台编译环境的麻烦：

- **自动触发**：推送 `v*` 标签即可触发三端并行构建：
  ```bash
  git tag v0.1.0
  git push origin v0.1.0
  ```
- **手动触发**：在 GitHub 仓库 **Actions → Release Multi-Platform Bundles → Run workflow** 手动启动，并可自定义草稿版本号。
- **自动产出**（汇总至仓库 **Draft GitHub Release**）：
  - **Windows**（`windows-latest`）：`.msi` / `.exe` 安装包
  - **macOS**（`macos-latest`）：`.dmg` 镜像包
  - **Android**（`ubuntu-latest`，Java 17 + Android SDK 34 / NDK 26 + Rust Android Targets）：`.apk` 安装包

> **Android 正式签名（可选）**：如希望每次发布的 APK 使用固定签名以便覆盖升级，请在仓库 **Settings → Secrets and variables → Actions** 配置以下四项 Secret：
> `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`。  
> 未配置时，工作流会自动生成临时签名并产出可直接侧载体验的 `*-sideload.apk`。

---

## 仓库目录概览

```text
use-my-pen/
├── docs/design-blueprint.md       # v2 完整产品与视觉设计蓝图
├── src/                           # React + TypeScript + TipTap 前端与服务层
├── src-tauri/                     # Tauri 2 原生壳与纯 Rust 核心库 (crates/pen_core)
├── firestore.rules                # Firebase 单人私有安全规则（拦截明文密钥）
├── firestore.indexes.json         # Firestore 增量同步与查询复合索引
└── .github/workflows/release.yml  # Windows / macOS / Android 自动打包工作流
```
