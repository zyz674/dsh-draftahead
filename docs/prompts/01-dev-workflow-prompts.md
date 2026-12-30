# DraftAhead（`dsh-draftahead`）Codex × Antigravity 单分支串行乒乓研发 Prompt 套件

> **使用方式**：按下方「执行总览表」顺序，每推进一个回合就新开一次干净会话，将对应 Prompt 直接复制发送给 **Codex** 或 **Antigravity**。
> 本套件严格采用 **单分支串行乒乓** 模式：同一时间只有一位 Agent 写代码，每次结束输出 `docs/handoff/` 交接单并保持构建通过，下一位 Agent 读取交接单无缝接棒。

---

## 一、从 0 到上架 `dsh-market` 的串行乒乓执行总览表

| 顺序 | 阶段 | 执行 Agent | 使用 Prompt | 关键交付物 / 退出门槛 |
| --- | --- | --- | --- | --- |
| Step 1 | **Phase 0 可行性与源码实探** | **Codex** | [Prompt 0](#prompt-0phase-0dsh-源码实探与零幻觉接口规格codex) | `docs/spec/00-dsh-interface-spec.md`、`docs/handoff/phase-0-codex.md` |
| Step 2 | **架构与契约起草** | **Codex** | [Prompt 1A](#prompt-1a架构设计与契约起草codex) | `docs/spec/01-architecture-and-contracts.md`、`src/shared/contracts.ts`、工程脚手架 |
| Step 3 | **前端与交互契约评审** | **Antigravity** | [Prompt 1B](#prompt-1b前端架构与交互专项评审antigravity) | 补全镜像灰字/IME/设置页方案，正式冻结契约 |
| Step 4 | **Phase 1 核心预测（引擎）** | **Codex** | [Prompt 2](#prompt-2分阶段核心引擎研发模板codex)（选 Phase 1） | Host 插件、`ctx.llm`（关 thinking）、NDJSON 流式、脱敏、Abort 守卫、单测全绿 |
| Step 5 | **Phase 1 核心预测（UI+实测）** | **Antigravity** | [Prompt 3](#prompt-3分阶段前端交互与真实-dsh-浏览器实测模板antigravity)（选 Phase 1） | 空框灰字、`Tab`/`Esc`、在真实 DSH 浏览器完成首次端到端预测采纳 |
| Step 6 | **Phase 2 输入体验（引擎）** | **Codex** | [Prompt 2](#prompt-2分阶段核心引擎研发模板codex)（选 Phase 2） | 草稿续写 Prefix Cache、0~3 候选、`Intl.Segmenter` 分词、独立模型/4 档模式、LRU 缓存 |
| Step 7 | **Phase 2 输入体验（UI+实测）** | **Antigravity** | [Prompt 3](#prompt-3分阶段前端交互与真实-dsh-浏览器实测模板antigravity)（选 Phase 2） | 多行镜像灰字、分平台部分采纳、多候选切换、IME/`/`/`@` 让权、同类插件冲突提示 |
| Step 8 | **Phase 3 个性化记忆（引擎）** | **Codex** | [Prompt 2](#prompt-2分阶段核心引擎研发模板codex)（选 Phase 3） | 三层隔离本地存储、Edit-Diff 采集、离线提炼管线（Prompt B3）、记忆 CRUD API、隔离单测 |
| Step 9 | **Phase 4 产品完善（引擎）** | **Codex** | [Prompt 2](#prompt-2分阶段核心引擎研发模板codex)（选 Phase 4） | 用量/采纳率统计、未知费用兜底、预算熔断、三种隐私模式服务端强校验、AC-13 离线评测集 |
| Step 10 | **Phase 3–4 产品完善（UI+实测）** | **Antigravity** | [Prompt 3](#prompt-3分阶段前端交互与真实-dsh-浏览器实测模板antigravity)（选 Phase 3–4） | 原生 7 分区设置页、记忆卡片管理、隐私透明说明、费用/预算面板、明暗主题与中英 i18n、真机实测 |
| Step 11 | **Phase 5 开源与品牌准备** | **Antigravity** | [Prompt 4A](#prompt-4aphase-5-品牌视觉文档与演示素材antigravity) | Logo、`awesome-dsh-plugin` 光栅 PNG 图标、GitHub 头图、中英文 README、真实运行演示 |
| Step 12 | **Phase 6 全面代码安全审计** | **Codex** | [Prompt 4B](#prompt-4bphase-6-代码安全并发与打包全面审计codex) | 审查全部红线、竞态、卸载清理、离线 Eval 回归、`npm pack --dry-run` 与 CI 配置 |
| Step 13 | **Phase 6 最终真机验收总表** | **Antigravity** | [Prompt 4C](#prompt-4cphase-6-ac-01ac-13-真实证据验收与全新安装演练antigravity) | 从零安装/升级/卸载演练、`docs/release/v1.0.0-verification-report.md` |
| Step 14 | **Phase 7 发布与市场上架准备** | **Codex** 或 **Antigravity** | [Prompt 5](#prompt-5phase-7-开源发布与-awesome-dsh-plugin--dsh-market-上架准备) | 核对发布清单、生成 `awesome-dsh-plugin` PR YAML 草稿与人工最终放行清单 |

---

## 二、可直接复制的各阶段研发 Prompt

### Prompt 0｜Phase 0：DSH 源码实探与零幻觉接口规格（Codex）

```markdown
你正在与 Antigravity 采用「单分支串行乒乓」模式合作开发 DeepSeek Harness 原生扩展插件 `DraftAhead`（中文名：`DraftAhead · 智能输入预测`，仓库名与 npm 包名均为 `dsh-draftahead`，MIT 协议）。

请先完整阅读仓库根目录的 `AGENTS.md` 和 `prd.md`。

### 本次任务（Phase 0：可行性与真实接口核查，严禁编写业务代码）
请对目标版本的 DeepSeek Harness（`deepseek-ai/deepseek-harness`）官方源码及社区生态（含 `dsh-composer-predictions`、`awesome-dsh-plugin`、`dsh-market`）进行静态核查，产出零幻觉的接口规格文档 `docs/spec/00-dsh-interface-spec.md`。

必须核实并记录**目标 DSH 版本/Commit、精确源码文件路径与关键类型符号**：
1. **Cordis 插件与打包挂载规范**：
   - `package.json` 中 `dsh.bundle.patch` 与 `cordis.patch.yml` 的准确格式；
   - Host 模块与 Client 模块的入口声明、加载机制及 `ctx.effect()` 卸载清理方式。
2. **Host 侧核心服务 API**：
   - `ctx.llm`（或实际模型服务）的调用签名、流式读取、`AbortSignal` 取消、如何跟随当前会话模型、如何显式关闭思考/推理模式（thinking/reasoning），以及如何获取真实的 prompt/completion/cached token 用量；
   - `ctx.sessions`（或会话服务）如何读取当前会话的 `SessionEvent` 列表（包括工具调用与输出事件）、如何监听 AI 回复完成状态切换（如 `running: true -> false`）、如何获取当前项目/工作区唯一标识及已授权历史会话；
   - 插件向前端暴露预测与配置接口的官方推荐方式（`ctx.connection` RPC 或鉴权 HTTP 路由，以及 Host/Origin 校验机制）；
   - 插件本地持久化配置文件与本地记忆/统计数据的推荐存储路径。
3. **Client 侧 UI 扩展槽位与交互机制**：
   - 输入框扩展槽位（如 `conversation.input.overlay` 或实际槽位名）提供的 React props 与读写草稿/光标/选区的能力；
   - 如何感知中文 IME 组合态（如 `data-composer-composing`）、DSH 原生 `/` 指令菜单、`@` 文件引用菜单的激活状态；
   - 设置页槽位（如 `settings.section`）的注册方式、原生主题 CSS 变量与 i18n 接入方式；
   - 如何检测并识别环境中已启用的同类预测插件（如 `dsh-composer-predictions` 或内置预测主题）。
4. **分发与市场规范核实**：
   - 核实 `awesome-dsh-plugin` 当前最新的 `data/plugins/<owner>__<repo>.yml` Schema、`category` 枚举与光栅图标校验规则；
   - 使用非侵入方式核实 `npm view dsh-draftahead` 包名可用性。

### 产出与交接要求
1. 写入 `docs/spec/00-dsh-interface-spec.md`（每条结论附源码路径/符号；无法静态确认的显式列入「待运行态实测清单」）。
2. 按 `AGENTS.md` 第 5 节格式写入 `docs/handoff/phase-0-codex.md`，明确指出哪些 PRD 需求存在宿主接口限制或需要调整方案。
```

---

### Prompt 1A｜架构设计与契约起草（Codex）

```markdown
请先完整阅读 `AGENTS.md`、`prd.md`、`docs/spec/00-dsh-interface-spec.md`、`docs/prompts/02-runtime-llm-prompts.md` 和 `docs/handoff/phase-0-codex.md`。

### 本次任务（架构设计与契约起草，暂不实现具体业务逻辑）
严格基于 Phase 0 核实过的真实 DSH 接口，设计 `dsh-draftahead` 的工程架构与共享契约，完成以下交付物：
1. 编写 `docs/spec/01-architecture-and-contracts.md`，必须涵盖：
   - 仓库目录结构与构建产出方案（满足 `dsh.bundle.patch` / `cordis.patch.yml`，普通用户安装后无需手工编译或改宿主）；
   - **核心预测状态机**（Idle / Debouncing / Requesting / Streaming / Ready / Dismissed / Error / BudgetPaused）与并发过期守卫（`requestId` + `sessionId` + `turnId` + `draftSnapshot` + `AbortController`）；
   - **草稿触发策略**：默认停顿 `800ms`（可调）+ 最小触发门槛（有效草稿 ≥ 3 字符且较上次请求发生实质变更）+ Prefix Caching 分层拼装；
   - **NDJSON 流式协议与容错解析**：第 1 条闭合即推送前端、第 2～3 条增量补齐、`{"none":true}` 静默、去重与草稿前后缀重叠裁剪；
   - **思考/推理模型保护**：跟随会话模型时默认显式关闭 thinking/reasoning，以及强制思考模型的同服务商非思考模型映射/提示策略；
   - **三层本地记忆存储 Schema**（Global / Project / Session 隔离 + 反馈事件日志 + 离线批处理规则卡片，强制 `non_authorizing: true`）；
   - **Secret Redaction 本地脱敏**、**Host/Origin 鉴权**、**用量统计、未知费用兜底与预算熔断设计**。
2. 初始化工程脚手架与冻结契约草案：
   - `package.json`（包名 `dsh-draftahead`，MIT 协议，含 `dsh.bundle.patch`）、`tsconfig.json`、`cordis.patch.yml`、测试框架配置；
   - `src/shared/contracts.ts`（定义全部配置 Schema、隐私权限位、分平台默认快捷键、RPC/流式事件契约、记忆卡片与统计数据结构）。

### 约束与交接
- 严禁编造 `00-dsh-interface-spec.md` 中不存在的 DSH API。
- 运行静态类型检查确保脚手架无语法/类型报错。
- 写入 `docs/handoff/phase-arch-codex.md`，明确请 Antigravity 重点评审前端契约与交互边界。
```

---

### Prompt 1B｜前端架构与交互专项评审（Antigravity）

```markdown
请先完整阅读 `AGENTS.md`、`prd.md`、`docs/spec/00-dsh-interface-spec.md`、`docs/spec/01-architecture-and-contracts.md`、`src/shared/contracts.ts` 和 `docs/handoff/phase-arch-codex.md`。

### 本次任务（前端架构与交互专项评审 + 契约最终冻结，暂不写业务功能代码）
请站在前端架构师与深度中文用户视角审校 Codex 的设计方案与 `src/shared/contracts.ts`：
1. **流式与状态契约核查**：确认流式增量推送、第 1 条即刻渲染、多候选角标仅在候选数 > 1 时显示、部分采纳后无缝更新剩余灰字（不触发闪烁/重复请求）所需的字段是否完备。
2. **多行灰字镜像层（Mirror Overlay）设计定稿**：补充多行输入、自动换行、滚动条、明暗主题对比度、字号缩放下的像素对齐方案与异常降级策略，确保绝不遮挡用户输入、不引起布局跳动、不抢焦点。
3. **输入法与快捷键让权矩阵**：细化中文 IME 组合态、DSH 原生 `/` 指令菜单、`@` 文件引用菜单及空候选时 `Tab` 的让权规则；确认默认部分采纳快捷键为 Win/Linux `Ctrl + →`、macOS `Option + →`。
4. **7 分区原生设置页信息架构**：规划常用设置默认展示、高级参数折叠展开的交互结构，确保融入 DSH 原生视觉体系，且隐私数据用途说明与未知费用展示清晰诚实。
5. **同类插件冲突检测交互**：设计检测到共存预测插件时的非阻塞提示文案与一键关闭入口。

如发现 `src/shared/contracts.ts` 有缺口，直接完善并在交接单高亮列出 diff；更新 `docs/spec/01-architecture-and-contracts.md` 并写入 `docs/handoff/phase-arch-antigravity.md`，标明「契约已冻结，Codex 可进入 Phase 1 开发」。
```

---

### Prompt 2｜分阶段核心引擎研发模板（Codex）

> 分别用于 **Step 4（Phase 1）**、**Step 6（Phase 2）**、**Step 8（Phase 3）**、**Step 9（Phase 4）**。发送时保留对应阶段的任务项，删去其余阶段即可。

```markdown
请先完整阅读 `AGENTS.md`、`prd.md`、`docs/spec/01-architecture-and-contracts.md`、`docs/prompts/02-runtime-llm-prompts.md`、`src/shared/contracts.ts` 以及最新的交接报告 `docs/handoff/`。

### 本次任务（Phase [填入 1 / 2 / 3 / 4] — Codex 主攻：Core & Host 引擎 + 自动化测试）
请按冻结契约实现本阶段的 Host/Core 层模块，并在本阶段范围内补齐自动化测试：

- **[若为 Phase 1]**：
  1. Host 侧 Cordis 插件挂载与 `ctx.effect()` 卸载清理；
  2. `SessionEvent` 上下文与明确约束抽取器 + 本地 Secret Redaction 脱敏模块；
  3. 严格按 `02-runtime-llm-prompts.md` 实现 Prompt B1（整句预测）与 `ctx.llm` 跟随会话调用（默认显式关闭 thinking/reasoning、5 秒超时）；
  4. NDJSON 流式解析器（首条即推、`{"none":true}` 静默、去重过滤）与并发过期守卫（`AbortController` + `requestId`/`sessionId`/`turnId`）；
  5. Host/Origin 路由鉴权校验；
  6. 单元测试覆盖：流式解析、过期丢弃、脱敏正则、超时静默降级、关闭插件后停发。

- **[若为 Phase 2]**：
  1. 草稿续写引擎（Prompt B2，复用稳定前缀命中 Prefix Caching；默认 `800ms` 防抖 + ≥ 3 字符且实质变更门槛；草稿前后缀重叠裁剪）；
  2. 0～3 多候选增量补齐与差异度过滤；
  3. 确定性中文语义分词纯函数 `extractNextChunk`（基于 `Intl.Segmenter`，虚词与紧贴标点合并、尾部短文本整段收尾）；
  4. 独立预测模型路由、强制思考模型提示/同服务商非思考降级策略、4 档性能模式（极速/均衡/高质量/自定义）参数映射；
  5. 会话级 LRU 预测缓存（上下文与权限未变时复用，切换会话零串台）；
  6. 单元测试覆盖：中英混排分词、前缀防重裁剪、跨会话并发竞态、LRU 失效边界。

- **[若为 Phase 3]**：
  1. 三层本地持久化记忆库（Global / Project / Session 严格隔离，单项目数据按项目 ID 隔离存储，严禁混入其他项目原始对话）；
  2. 轻量行为反馈事件采集与 `accepted_verbatim` / `accepted_edited`（含 Edit Diff）/ `partial_accepted` / `dismissed_or_ignored` 分类记录；
  3. 离线批处理偏好提炼引擎（Prompt B3，同类改写 ≥ 3 次或空闲批处理触发，禁止单次交互实时反思，输出强制 `non_authorizing: true`，全局与单项目上限默认 15 条）；
  4. 本地记忆查看、编辑、开关、暂停学习、按范围删除与全量清除 API；
  5. 单元测试覆盖：跨项目隔离、单次忽略不固化规则、越权偏好拦截、暂停与全量清除生效。

- **[若为 Phase 4]**：
  1. 每日/每月预测次数、Token（含 cached tokens 若可用）、4 类采纳明细统计引擎；
  2. 模型价格表与诚实费用估算（缺价格或服务商未返用量一律返回 `unknown`，绝不返回 0）；
  3. 预算提醒阈值与超限自动暂停预测熔断器（暂停后正常聊天不受影响）；
  4. 三种隐私模式（严格 / 标准 / 个性化）与逐项权限（草稿、历史、偏好、反馈学习）的**服务端强制拦截校验**（前端绕过也无法携带未授权数据）；
  5. 按 `02-runtime-llm-prompts.md` 第七节在 `tests/eval/` 建立至少 24 条离线黄金评测用例与可运行的评测脚本。

### 质量与交接要求
1. 严格遵守 `AGENTS.md` 7 条红线，跑通 `typecheck`、构建与全部测试。
2. 如有契约变动，更新 `src/shared/contracts.ts` 并在交接单首部高亮说明。
3. 写入 `docs/handoff/phase-[N]-codex.md`，按四级证据汇报结果，并列出 Antigravity 接入本阶段 UI 及真机浏览器实测的具体验证清单。
```

---

### Prompt 3｜分阶段前端交互与真实 DSH 浏览器实测模板（Antigravity）

> 分别用于 **Step 5（Phase 1）**、**Step 7（Phase 2）**、**Step 10（Phase 3–4）**。发送时保留对应阶段的任务项即可。

```markdown
请先完整阅读 `AGENTS.md`、`prd.md`、`docs/spec/01-architecture-and-contracts.md`、`src/shared/contracts.ts` 以及 Codex 刚提交的交接报告 `docs/handoff/phase-[N]-codex.md`。

### 本次任务（Phase [填入 1 / 2 / 3-4] — Antigravity 主攻：Client UI 交互 + 真实 DSH 浏览器实测）

1. **Client 侧 UI 与交互实现**：
   - **[若为 Phase 1]**：
     挂载 DSH 输入框扩展槽位，实现空框灰字预览层、流式首条即刻渲染、`Tab` 完整采纳写入可编辑草稿（严禁触发发送）、`Esc` 忽略、开始打字立即隐藏、切换会话清空旧候选、`ctx.effect()` 卸载清理。
   - **[若为 Phase 2]**：
     实现多行输入框光标末尾续写 Mirror Overlay（精确同步字体、行高、滚动与缩放，不遮挡不抖动）；接入共享中文分词器实现 `Ctrl + →`（macOS `Option + →`）部分采纳；实现 `Alt + ↓ / ↑` 多候选切换（仅多条时展示轻量角标）与 `Ctrl + Alt + Enter` 手动触发；实现中文 IME 组合态、`/` 指令菜单、`@` 文件引用菜单与无候选时的按键让权；实现自定义快捷键映射与同类预测插件冲突检测提示。
   - **[若为 Phase 3–4]**：
     在 DSH 原生设置槽位实现完整 7 分区设置页（常规、模型与性能、个性化、快捷键、用量与预算、隐私与数据、关于；常用默认可见、高级折叠）：
     - 个性化页支持全局/项目偏好规则卡片的查看、手动新增、编辑、单条开关、暂停学习与一键清除；
     - 隐私与数据页明确说明各项权限的数据去向（含「预测在后台自动请求云端模型，偏好存本地不等于离线推理」提示）与关闭后影响；
     - 用量与预算页展示每日/每月统计、4 类采纳口径、费用估算（`unknown` 诚实展示为「未知」而非 0）及预算提醒/暂停状态提示；
     - 全面适配浅/深色主题、中英文 i18n、长文案与缩放布局。

2. **真实 DSH 浏览器实测验收（必须执行）**：
   - 将构建好的插件加载到本地运行的 DeepSeek Harness Web UI 中，使用内置浏览器亲自操作并验证本阶段对应的验收标准（AC）。
   - 记录实际截图、DSH 版本、模型信息与延迟体感；严禁把仅静态检查的项标记为 `[Real DSH]`。

### 交接要求
确保构建与静态检查通过，写入 `docs/handoff/phase-[N]-antigravity.md`，按四级证据汇报（附真机截图路径），并清晰列出发现的需 Codex 修复或配合调整的任何问题。
```

---

### Prompt 4A｜Phase 5：品牌视觉、文档与演示素材（Antigravity）

```markdown
请先完整阅读 `AGENTS.md`、`prd.md` 第 5.2 节与第 7.2 节，以及 `docs/handoff/phase-4-antigravity.md`。

### 本次任务（Phase 5 — 开源门面、品牌视觉与文档体系）
在核心功能已完成内部体验后，为 `DraftAhead`（`dsh-draftahead`）打造一流的开源发布资产与文档（视觉体系沿用统一独立品牌色，一稿高质量核验完成）：
1. **原创品牌视觉素材**（存放至 `assets/`）：
   - `assets/logo.png`（及矢量源稿若需要）：DraftAhead 原创极简科技感 Logo；
   - `assets/market-icon.png`：**专供 `awesome-dsh-plugin` / `dsh-market` 使用的方形光栅图标**（严格 PNG 格式，高对比度小尺寸清晰，禁止 SVG）；
   - `assets/banner.png`：GitHub 项目头图（体现「DraftAhead · Your next thought, one Tab away.」及核心差异化定位）。
2. **中英文开源文档体系**：
   - `README.md`（英文）与 `README.zh-CN.md`（中文）：包含项目定位、与基础预测插件的差异化优势、真实运行演示图/GIF 占位与实拍嵌入、零编译安装步骤（`dsh-market` / `dsh plugin add` / npm）、配置/升级/卸载指南、隐私与安全透明说明（本地脱敏、后台请求边界、未知费用诚实声明）、平台兼容性矩阵（**只如实标注已验证平台，未实测平台标明「待实测」**）与 FAQ；
   - `LICENSE`（MIT）、`CONTRIBUTING.md`、`CHANGELOG.md`（v1.0.0 草案）、`.github/ISSUE_TEMPLATE/`（Bug 反馈与功能建议模板）。
3. **真实运行演示素材**：在本地真实 DSH Web UI 中截取/录制整句预测（含「先给方案别改代码」约束场景）、中文草稿续写+部分采纳、多候选切换及原生设置页的真实演示画面放入 `docs/demos/` 并嵌入 README。

### 交接要求
写入 `docs/handoff/phase-5-antigravity.md`，标明所有已就绪的文档与素材路径，交由 Codex 进行 Phase 6 全面代码与打包审计。
```

---

### Prompt 4B｜Phase 6：代码安全、并发与打包全面审计（Codex）

```markdown
请先完整阅读 `AGENTS.md`、`prd.md` 第 6 节及 `docs/handoff/phase-5-antigravity.md`。

### 本次任务（Phase 6A — Codex 全面代码审计、并发压测与构建打包验收）
请以极其严苛的开源项目安全审计者视角，对整个仓库（包括你和 Antigravity 编写的全部代码）执行发布前深度审计：
1. **7 条红线逐条代码审计**：
   - 确认任何路径下都不可能自动触发发送、执行工具或授权操作；
   - 审计隐私权限开关：关闭草稿/历史/偏好/学习权限后，确认服务端彻底阻断对应数据进入 Payload；
   - 审计 Secret Redaction 覆盖率与 Host/Origin 校验是否存在绕过漏洞；
   - 审计未知价格/缺失用量分支，确认绝无 fallback 到 `0` 的代码路径；
   - 审计 `ctx.effect()` 卸载清理，确认无泄漏的 DOM 节点、window/document 事件监听或未清理定时器。
2. **并发与稳定性回归**：运行全部单元测试、竞态测试与 `tests/eval/` 离线黄金评测集，记录通过率与失败样本分析。
3. **打包、CI 与发布产物检查**：
   - 补全/检查 `.github/workflows/ci.yml`（typecheck、unit test、build）；
   - 检查 `package.json`（包名 `dsh-draftahead`、license `MIT`、`keywords` 含 `dsh-plugin`、`dsh.bundle.patch`、`files` 白名单无测试垃圾或敏感文件）与 `cordis.patch.yml`；
   - 运行完整生产构建与 `npm pack --dry-run`，核对 tarball 产物清单。
4. 修复发现的所有 P0/P1 缺陷，写入 `docs/handoff/phase-6-audit-codex.md`，供 Antigravity 执行最终真机总验收。
```

---

### Prompt 4C｜Phase 6：AC-01～AC-13 真实证据验收与全新安装演练（Antigravity）

```markdown
请先完整阅读 `AGENTS.md`、`prd.md` 第 6 节与 `docs/handoff/phase-6-audit-codex.md`。

### 本次任务（Phase 6B — Antigravity 最终真机验收与证据总表）
1. **独立全新安装演练（AC-01、AC-12）**：
   严格按照 `README.zh-CN.md` 的用户安装文档，使用 Codex 打包出的真实产物在干净的本地 DSH 环境中执行：安装 → 启用 → 使用 → 升级/重载 → 禁用 → 卸载全流程，确认无需修改宿主或自行编译，卸载后 DSH 原有功能 100% 正常。
2. **AC-01～AC-13 逐条实测与记录**：
   - 在真实 DSH 中回归验证每一条 AC，记录真实首字延迟、停顿响应、Token 消耗、样本量及典型失败案例（AC-09、AC-13）；
   - 验证断网/超时/预算触顶下的无阻断聊天体验（AC-10）；
   - 验证明暗主题、中英文、多行输入与缩放不遮挡（AC-11）。
3. **汇总正式验收报告**：
   生成 `docs/release/v1.0.0-verification-report.md`，明确记录测试时的 DSH 版本、OS/浏览器、模型，严格按 `[Real DSH]` / `[Auto Test]` / `[Static]` / `[Unverified]` 分类汇总 AC-01～AC-13；同步复查 `README.md` / `README.zh-CN.md`，确保未实测的桌面平台（例如尚未真机验证的 macOS/Linux）如实标注「待验证」。
```

---

### Prompt 5｜Phase 7：开源发布与 `awesome-dsh-plugin` / `dsh-market` 上架准备

```markdown
请先完整阅读 `prd.md` 第 7.2 节与 `docs/release/v1.0.0-verification-report.md`。

### 本次任务（Phase 7 — 公开发布与市场提交材料最终核验，暂不执行远端推送或 npm publish）
请为我整理并核对 v1.0.0 公开发布前的所有材料与执行清单：
1. 核对 `prd.md` 7.2 发布清单每一项是否已全部满足；列出任何剩余的「待人工操作/验证项」。
2. 核实 `npm view dsh-draftahead` 名称仍可用，并整理好我人工执行发布所需的准确命令序列（Git Tag `v1.0.0`、GitHub Repository topic `dsh-plugin`、GitHub Releases 预构建产物上传、`npm publish`）。
3. 严格对照 `awesome-dsh-plugin` 仓库最新规范，生成可直接提交 PR 的文件草稿 `docs/release/awesome-dsh-plugin-entry.yml`（文件目标路径为 `data/plugins/<我的GitHub用户名>__dsh-draftahead.yml`）：
   - `url`: `https://github.com/<我的GitHub用户名>/dsh-draftahead`
   - `name`: `<我的GitHub用户名>/dsh-draftahead`
   - `category`: 经核实的合法分类（如 `ui`）
   - `icon`: 指向 GitHub 仓库中 `assets/market-icon.png` 的光栅 PNG Raw URL（非 SVG）
   - `description.en`: 单行英文介绍，清晰体现 DraftAhead 差异化能力，严格以英文句号 `.` 结尾
   - `description.zh`: 简洁准确的中文介绍，以中文句号结尾
   同时起草对应的 PR 标题与 PR 正文说明。
4. 输出《v1.0.0 人工最终放行清单》，等我审核无误后再由我亲自或授权执行发布。
```
