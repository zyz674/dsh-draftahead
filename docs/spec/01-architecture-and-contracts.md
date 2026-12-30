# DraftAhead · 架构与通信契约

**Step 3 交叉评审定稿（共享契约已最终冻结，Codex 可接棒进入 Phase 1 开发）。** [Static] 基线是官方 `dsh-v0.4.0-rc.1`（`a27af8b2726eccfcbdbffc1c79b5100248bb81bc`），首测用该版本的 Web UI。[Unverified] 尚无真实 DSH 运行证据。以下用「宿主」指 [接口规格 00](00-dsh-interface-spec.md) 核实的接口，用「约定」指 DraftAhead 计划实现的行为。

[PRD](../../prd.md) 定义产品行为，[运行期 Prompt](../prompts/02-runtime-llm-prompts.md) 定义模型输入输出，[共享契约](../../src/shared/contracts.ts) 定义插件自己的字段和校验结构。本阶段两个 `apply` 仍为空（尚未开始 Phase 1 业务实现）。下文路由、授权、事件处理、交互、镜像层、设置页和存储均为已冻结设计。

## 1. 基线和装载

| 版本 | [Static] 适用边界，依据 00 §1 |
| --- | --- |
| `0.4.0-rc.1` | 唯一开发基线。Web 先测。桌面为 Electron `BrowserWindow`，可复用 Web Client，载体须独立取证。 |
| `0.3.0-rc.3` | 已有异步 `readEvents`、`model.current()`、`dshPath`、精确 Fetch、`prepareCall` 及 overlay 插入动作。同名接口不足以保证注册时序、认证链、输入 DOM、键盘顺序或实际服务相同。另核对内核与外壳再测。 |
| `0.2.1-rc.2` | 事件入口、模型引用、路径与鉴权不同。不适配，不引入弃用的同步读取路径。 |

不声明未经测试的 `engines.dsh` 兼容范围。本机其他外壳的包清单不能代替首测。

### 1.1 单包双端与前端打包边界（00 §2）

| 文件或计划目录 | 职责与边界 |
| --- | --- |
| [package.json](../../package.json)、[cordis.patch.yml](../../cordis.patch.yml) | MIT、`type: "module"`。`dsh.bundle.patch` 指向包内补丁，顶层数组用一次 `insert` 插入 `id: draftahead`、`name: dsh-draftahead`。`dsh.client.platform: "web"`。补丁行 id 用于定位，模块 id 用包名。 |
| [build.mjs](../../build.mjs)、[tsconfig.json](../../tsconfig.json) | esbuild 按 `exports` 路径打两份包。TypeScript 严格检查，`tsc` 不发射 JS。 |
| [src/host/index.ts](../../src/host/index.ts) | 包根 `.` → `dist/host.js`，Node ESM。后续在 `apply(ctx, config)` 内接入会话、路由、模型、授权和持久化。 |
| [src/client/index.ts](../../src/client/index.ts) | `./client` → `dist/client.js`。浏览器脚本执行 `window.__ModuleLoader__.load({ id: "dsh-draftahead", factory })`。esbuild 的 CommonJS 代码位于 `factory(require)` 内，banner 显式声明 `const module = { exports: {} };` 与 `const exports = module.exports;` 防御 CJS 辅助写法，并返回 `module.exports`。配置显式锁定 `jsx: 'transform'` 与 `external: ['react']`，确保后续所有 `.tsx` 编译为 `React.createElement` 且仅依赖宿主 `require("react")`，绝不引入 `react/jsx-runtime` 或打包第二份 React（`.tsx` 文件须显式 `import React from 'react'`）。普通 ESM 不能完成登记。 |
| `src/shared/`、后续 `src/core/` | 共享类型、Zod Schema 和常量。后续纯逻辑包括脱敏、Prompt、流解析、切分与记账，不依赖 DOM 或会话写操作。只在需要时打入对应产物。 |
| [tests/scaffold.test.mjs](../../tests/scaffold.test.mjs)、后续 `tests/unit/`、`tests/eval/` | 先用 Node 测试加载器与契约结构，再分别补纯逻辑、模拟集成和离线 Eval。 |

**前端对 `src/shared/contracts.ts` 的导入边界（强制防膨胀规则）**：
1. `src/client/**` 对 `src/shared/contracts.ts` **只允许使用 `import type { ... }`**（`tsconfig.json` 已开启 `verbatimModuleSyntax: true`，类型导入编译后为 0 字节）。
2. `src/client/**` **严禁**在运行时直接值导入 `src/shared/contracts.ts` 中的 Zod `*Schema` 或顶层常量——该文件顶层执行 `z.strictObject(...)` 会导致 esbuild 将整份 `zod` 运行时打入 `dist/client.js`。Client 侧对 HTTP/NDJSON 回包采用轻量纯 JS 守卫函数校验，不内置 Zod。
3. 当 Phase 1–4 Client 需要复用共享运行时常量（如 `PATHS`、`LIMITS`、`DEFAULT_SHORTCUTS`、`PLATFORMS`、`ACTIONS`）时，须通过零第三方依赖的纯常量模块（无 `zod` 导入）共享，或在单测中持续断言 `dist/client.js` 不包含 `zod` 与 `react/jsx-runtime`。

开发环境以本轮 Node 22.23.2 为例，执行 `npm ci`、`npm run typecheck`、`npm test`（先构建）、`npm pack --dry-run`。测试直接读取可擦除类型的 TS。`prepack` 由制包方构建。`files` 显式包含两份 JS 和补丁，npm 另带清单。正式 npm 包、Release 压缩包和供直接安装的 Git 版本都必须交付预构建文件，不能要求用户运行编译命令。当前 `main` 忽略 `dist/`，直接取源码不能作为安装验收。无安装脚本或宿主改造。

### 1.2 可逆生命周期

宿主按 profile 应用补丁。需要服务的作用域用 Cordis `inject` 或 `ctx.inject`，区别于描述包依赖的 `dsh.client.inject`。Host 注册连接路由，Client 挂载会话槽和设置槽。保留 Cordis 对 `ctx.on`、槽和路由的注销链，异步 disposer 由所属作用域回收，不能重复登记或重复释放。

额外监听、编辑器根节点绑定、观察器（`MutationObserver` / `ResizeObserver`）、计时器、请求控制器、rAF 句柄、临时样式和订阅统一归属 `ctx.effect(setup)`，返回清理函数。React 视图卸载也释放本视图资源。重载、禁用、依赖消失或卸载时先作废代次、停止新请求，再 abort、清定时器、撤销订阅与 UI、清内存。重挂从 Idle 开始。DraftAhead 总开关关闭时仍保留设置入口供用户开启，且输入框侧彻底撤销键盘与观察器拦截；DSH 禁用整包时连同设置入口一起撤销。持久记录的主动清除与运行期零残留分开验收。

## 2. 通信与信任链

### 2.1 传输选择（00 §4）

全部自定义入口使用 `ctx.connection.fetch.register`，`methods` 仅 POST，`path` 为下表精确绝对路径，`requestBody` 选有界 `buffered`。入站为小型 JSON，禁用无总量上限的 `streaming` 入站。出站预测由 `fetch(request)` 返回流式 `Response`，`Content-Type: application/x-ndjson`，其余为 JSON。响应禁止缓存。统一入口可复用宿主的 owner 校验和取消语义。当前不再开 RPC 副本。若将来改用 `ctx.connection.rpc.handle`，须显式检查 `peer.principal.kind === 'owner'` 和 endpoint 白名单。

| 精确 POST 路径（DraftAhead 自定义） | `DraftAheadApi` 请求 → 成功响应 | 约束 |
| --- | --- | --- |
| `/api/dsh-draftahead/v1/turn` | `TurnRequest` → `TurnAnchor` | 只返回关联标识，无会话文本。分 `running`（活轮次整句锚点）、`idle`（草稿快照）与 `latest_completed`（空框手动专用最近完成轮次锚点）。 |
| `/api/dsh-draftahead/v1/predict` | `PredictionRequest` → 逐行 `PredictionFrame` | 同一请求只走一条预测流。客户端不能指定 Prompt、模型、工具、价格或授权。 |
| `/api/dsh-draftahead/v1/settings` | `SettingsRequest` → `SettingsSnapshot` | 读投影，写入只接受 `line / local / privacy` 之一及当前 `policyRev`。 |
| `/api/dsh-draftahead/v1/models` | 可选 `sessionId` → `{ current: ModelChoice \| null; choices: ModelChoice[] }` | 返回只读 `provider / model / label? / reasoningOff`，不返回密钥、请求头或凭据。无可核实当前值或未传 `sessionId` 时 `current` 为 `null`。 |
| `/api/dsh-draftahead/v1/memory` | `MemoryRequest` → `MemorySnapshot` | 查看、编辑、开关、删除、按域或全部清除、更新历史白名单。项目由 Host 解析；项目域额外返回当前工作区可选历史会话只读摘要 `availableHistorySessions`（`{ id, title?, updatedAt? }`，严禁含正文）。禁止客户端写入证据和授权性质。 |
| `/api/dsh-draftahead/v1/feedback` | `FeedbackRequest` → `{ recorded }` | 仅上报已展示候选的索引和动作，绑定原请求，不传原文。无隐式学习授权。 |
| `/api/dsh-draftahead/v1/stats` | `{ op: 'read' \| 'clear' }` → `Statistics` | 日、月统计。清除可重建统计不得重置有效预算账本。 |

Web 用同源 Fetch，带 `signal` 逐块读取 `response.body`。插件在开流前拒绝时使用非 2xx 和 `ApiFailure`（经 `ApiFailureSchema` 约束），开流后使用 `PredictionFrame(error)` 终帧。其中 `provider_unauthorized` 与 `reasoning_unconfirmed` **强制携带最小只读路由上下文 `route: ModelRef`（仅 `{ provider, model }`）**，其余错误码严禁附带多余字段。宿主准入错误不保证符合插件 JSON 形状，客户端只看状态并静默退出，不展示响应原文。`AsyncIterable` 表示解码后的帧序列。

### 2.2 按次准入与授权

1. **来源**。共享 `/api` 由宿主以 `auth: 'required'` 保护。先校验 Host 为可解析的回环、绑定 IP 或可信 authority，拒绝 `Sec-Fetch-Site: cross-site`。存在 Origin 时须为 HTTP(S) 且规范化主机和端口相符，拒绝 `null`、畸形及跨源。宿主允许缺 Origin 继续做身份校验，绝不能据此放宽认证。
2. **身份**。凭据须通过宿主认证，精确 Fetch 在分派时只放行 owner，回调只收 `Request`，没有可读取的 peer 参数。来源拒绝或非 owner 通常为 403，缺凭据通常为 401，认证提供方异常可为 503。禁止用回环、同源、`sessionId`、`viewId` 或进程内 `browserPeer` 代替身份。精确 Fetch 不继承 Gateway 的逐方法权限检查。
3. **请求**。再校验内容类型、字节和字段上限、请求结构、允许的操作与当前版本，拒绝未知字段。Host 按入口核对适用条件。预测须通过活动会话、轮次、项目、用户授权、当前模型和预算检查，配置读取不依赖活动会话。owner 不证明窗口焦点或允许外发。写操作按作用域串行，旧版本不得覆盖新设置。`policyRev` 为 Host 生成的不透明版本标识，设置、授权、偏好或关联失效时换代，冲突须重读。
4. **出站**。未授权草稿不离开 Client，Host 仍独立拒绝越权续写。按用途先排除未授权材料，再对所有入选文本做本地确定性 Secret Redaction，拼装后复核整份载荷。对话、工具摘要、草稿、偏好和反馈同样处理。API Key、Bearer、Cookie、私钥、含密连接串、`.env` 敏感赋值替换为 `[REDACTED_SECRET]`。不向开发者服务器中转，无遥测或广告，原文和密钥不进错误、日志、缓存键、统计。不给模型附带非必要会话标识。
5. **撤权**。先阻止继续取材与外发，取消在途任务并清相关缓存。客户端设置变更立即隐藏本地结果，其他视图重新激活时重读策略，渲染和采纳前核对本地版本，无法确认则放弃。不在按键处理中等待网络。跨窗口失效通知的时序待测。已外发的材料无法通过 abort 收回。

[Unverified] 需用受控接收端验证宿主中间件、适配器最终附加字段和脱敏。Electron 要单测相对 URL、Host/Origin、凭据和 owner 身份传递、分块/背压、断开取消。不得猜本地端口、关闭校验或绕过连接层。

## 3. 触发、事件抽取与并发

### 3.1 同视图、同轮次与手动空框放宽规则（00 §3.1–3.2、§6.1）

`PropsRuntime<'conversation.input.overlay'>` 提供当前 `sessionId`。每次活动编辑器挂载生成 `viewId`，观察 `useSession(s => s.running)`。Host 在准入后以 `ctx.sessions.get(id)` 取活跃实例。`SessionId` 只作类型标记，禁止从内存列表猜当前窗口。

**自动整句预测（`trigger: 'completed'`）必须同时满足四项**：同一视图观察到 `running: true → false`，同轮 `turn/end` 的 `event.data.reason.kind === 'completed'`，该轮有未中断的 `assistant/message` 最终公开文本，输入框仍空且处于可编辑 `plain` 无 claim 状态。执行顺序如下：

1. 总开关、整句开关和必要上下文权限均开启，视图观察到运行态时才请求一次 `turn(phase='running')`。Host 用快照核实最新未闭合的 `turn/start`，按活跃会话实例、`data.turn` 和起始 `event.seq` 关联本轮，返回短期不透明 `turnId`。它是 DraftAhead 自有标识，不能假设 Client 有同名宿主字段。锚点只对原视图、会话和版本有效。
2. 同一视图转为空闲后，只有已拿到本轮 `phase='running'` 锚点且可编辑空框才允许自动请求。晚于下降沿的锚点作废。Host 重新读取本轮，核对成功结束、未中断回复和没有后继轮。找不到对应开始、日志尚未收齐或顺序模糊时静默，不能倒查「最近成功轮」补位。代价是极短轮次可能漏报，换取零误触。
3. Host 在发起模型调用前按活跃会话实例与轮次原子去重自动触发，跨窗口也最多一次。初挂 idle、历史回放、切视图、取消、失败、阻塞、截断、中断、仅 `step/end`、仅工具或无公开回复均不补发。窗口切换及活动实例释放后原锚点失效。
4. **手动空框触发（`mode: 'next_message', trigger: 'manual'`）的放宽与安全边界（Step 3 定稿）**：
   - 自动整句绝不放松；但当用户显式按下手动预测快捷键（默认 `Ctrl+Alt+Enter`），且编辑器为空、可编辑、`plain`、无 claim、未运行、未选字、无菜单时，允许覆盖「初挂已空闲 / 刷新页面 / 切换回已完成对话」的场景：
     - 若本视图已持有同轮有效的 `phase='running'` 实时完成锚点，优先直接复用（`trigger: 'manual'` 与自动去重分开）；
     - 若本视图无实时完成边沿锚点，Client 发起 `POST /turn` 且 **`phase: 'latest_completed'`**。Host 核实当前活跃会话无未闭合 `turn/start`（处于空闲态），检查该会话自身实时日志区间（遵守分叉边界 `inheritedEventCount / firstLiveSeq`，排除冷读合成中断闭合）中的**最新一轮**：仅当最新一轮真实完成（`turn/end.reason.kind === 'completed'`）且包含未中断的最终公开 `assistant/message` 时，签发标记为 **manual-only** 的 `turnId`；若最新一轮是中止/失败/截断/中断或会话尚无已完成轮次，Host 返回 `unavailable`，Client 静默不猜测。
   - Host 强制校验：由 `phase: 'latest_completed'` 签发的 `turnId` **仅允许搭配 `mode: 'next_message', trigger: 'manual'`**，若用于 `trigger: 'completed'` 或 `draft_continuation` 一律拒绝（`forbidden`）。该路径同样 100% 强制校验总开关、`nextMessage`、`sessionContext`、`authorizedProviders`、Secret Redaction、思考关闭与预算熔断。
   - 已有非空草稿时按下手动键走 `draft_continuation`（`trigger: 'manual'`），可越过停顿延迟、最小字符数和防重门槛，但仍须满足草稿开关、草稿权限、末尾折叠、无引用芯片歧义、模型授权与预算有效。

**草稿续写**。仅普通可编辑空闲态，总开关、草稿续写开关和草稿权限都满足、且当前草稿不含无法核验坐标的内联引用芯片（见 §7.1）时，在最后一次有效输入后防抖 `800ms`（可调）。自动门槛为至少 3 个有效字符且与同视图上次请求有实质变化。按非空白字素计数，忽略纯空白变化，比较副本不改变原文或后缀空格。末尾折叠、焦点和选区在计时前及到期后都要成立。到期或手动时才请求 `turn(phase='idle')` 绑定稳定快照，Host 核实没有未闭合轮次并记录日志末端，返回的 `turnId` 不能充当整句锚点。发送草稿之前必须对比 `policyRev`，策略已变则先重读设置并丢弃本次请求。未获权限时不上传草稿或其摘要。

### 3.2 只读会话材料

- 活跃会话仅用 `await session.readEvents(fromSeq, toSeqExclusive)`。先记 `session.seq`，按半开区间有界读取，需要核对完整轮次时回溯至该轮开始。按 `event.seq` 去重，截断窗口不足以证明完成时停止。禁用 `eventAt / snapshotEvents / ownEvents`，不拿消息投影代替事件。`session/event` 只能作为失效通知，`session/disposed` 回收状态。恢复 seed 不产生自动成功边沿。
- `event.type` 判别类型。只有 `user/message` 的 `data.source.kind === 'user'` 才可提取用户表达、明确约束或比对实际发送。忽略注入、续跑和 `assistant/attempt`，不抽取私有推理、原始流或中断消息。`tool/call` 的 `callId` 配对 `tool/result` 的 `message.toolCallId`，只取必要进度和错误摘要，结果缺失标未知。工具文本不能授权。
- 项目键 `ProjectKey` 由实际 Host 数据根、profile 和 `ctx.workspaceRegistry.resolveBySession(session.id)` 返回的 `workspace.id` 组成。同目录不同 `WorkspaceId` 分开。归属不明时暂停项目记忆和历史读取。分叉继承区按 `inheritedEventCount / firstLiveSeq` 区分，不能把继承、撤回或压缩前记录自动归到已授权当前会话。
- 冷历史只取「同项目已确认归属 ∩ 用户明确授权 ID ∩ 本次用途允许」的记录。`ctx.sessionPersistence.list` 只在需要时取只读元数据（用于生成 `MemorySnapshot.availableHistorySessions` 的 `{ id, title?, updatedAt? }`，不打开正文）。对核准 id 执行 `await ctx.sessionPersistence.open(id, 'read', { signal })`，从 `handle.read(offset, length, { signal })` 取必要 `.events`，用 `finally` 保证 `await handle.close()`。禁止全库扫正文、恢复会话或打开写句柄。合成中断闭合不算成功。本地历史分析授权不自动授权模型读取。

### 3.3 状态转换与并发不变量

| `PredictionState` | 进入条件 | 允许的下一步 |
| --- | --- | --- |
| `Idle` | 挂载、重置、无可展示候选 | 有效输入到 Debouncing，整句边沿或手动到 Requesting，已触顶到 BudgetPaused。 |
| `Debouncing` | 有效草稿变化，记录 revision | 重输重计时，到期复核后到 Requesting。失效回 Idle，手动取消计时。 |
| `Requesting` | 已绑定 guard，等待第一条完整候选 | 首条到 Streaming，`none` 回 Idle，失败到 Error（携带 `ApiFailure`），触顶到 BudgetPaused。 |
| `Streaming` | 第 1 条即见，已有候选即可采纳 | 追加不重选，`done` 到 Ready。用户可切换、忽略、采纳。错误或畸形终帧撤下预览。 |
| `Ready` | 流正常结束，或部分采纳后只保留已验证余文 | 切换不改草稿，完整采纳回 Idle，部分采纳按重绑流程更新余文，忽略到 Dismissed。 |
| `Dismissed` | Esc 或自行输入使已展示建议失效 | 同一触发不自动重放。新有效草稿到 Debouncing，新边沿或显式手动可重判。 |
| `Error` | 超时、断网、异常、解析失败、服务商未授权或思考无法确认 | 隐藏灰字预览，释放按键，不自动重试。若为 `provider_unauthorized` / `reasoning_unconfirmed`，按每 `(sessionId, code, route)` 至多一次的频率展示轻量非阻塞引导条（见 §6.1）。下一次有效触发重新判定。 |
| `BudgetPaused` | Host 确认预算达到限制 | 自动和手动均停发。周期切换或用户更改限额后由 Host 重判，解除后回 Idle，不补发旧请求。 |

**并发不变量**。每个视图仅保留一个当前请求。`RequestKey` 为 `requestId + viewId + sessionId + turnId + policyRev + draftRev`。`PredictionGuard` 另存精确 `draftSnapshot`、`originalSpan` 和 `AbortController`，三者都只留在 Client。整句从不携带草稿，续写仅允许显式的 `draft` 字段。`turn` 往返期间也须保留本地代次和快照，禁止用晚到锚点为新文本发请求。

- 每次渲染、切换、采纳前校验完整 key、当前请求身份、存活代次、焦点、原文和原 span。单独监听 `selectionchange`，光标离开又返回也作废。开始新轮、输入、失焦、切会话、IME、菜单、模型或授权变化、禁用、卸载都先使旧 guard 失效，再 abort 并撤下旧预览。旧回调不可清除新状态。
- 客户端取消 Fetch 和 reader。Host 把 `Request.signal`、截止时间、会话释放、撤权与作用域释放合并到同一控制器，传给准备与流消费。请求硬上限 `5000ms`，自定义只可缩短，不能由分块重置。即使上游仍排空也丢弃迟到结果。已发生的用量仍按调用记账。

**部分采纳后剩余灰字重绑状态流转（Step 3 定稿，防重防抖、防闪屏）**：
1. **前置核验与切词**：在 `Streaming` 或 `Ready` 态，先校验完整 `guard`（同编辑器、聚焦、末尾折叠选区、当前 span 等于 `guard.originalSpan`、非选字/无菜单/无 claim）。对 `remaining = selected.text.slice(preview.consumed)` 调用共享分词函数 `extractNextChunk(remaining, locale)` 得到 `chunk`（UTF-16 长度 `L = chunk.length`）；若 `L >= remaining.length`（例如余文 ≤ 3 字符被自动收尾），视为采纳完整余文。
2. **同步中止旧流并登记自插入预期**：调用 `inputActions.insertText` **之前**，立即执行 `guard.controller.abort()`（彻底阻止原流第 2/3 条候选晚到或复活），并在当前视图控制器上同步登记 `pendingSelfInsert = { expectedDraft: D0 + chunk, baseDraftRev: R0, newConsumed: C0 + L, selectedCandidate: { index: K, text: fullText }, requestKey }`。
3. **执行受版本保护插入**：调用 `const ok = inputActions.insertText(chunk, guard.originalSpan)`。
   - 若 `ok !== true`：立即清空 `pendingSelfInsert`、作废 guard、回 `Idle`（严禁重新抓 span 强插）。
   - 若 `ok === true`：异步上报 `POST /feedback`（`index: K, action: 'partial'`，绝不阻塞 UI）。若 `C0 + L >= fullText.length`，等待自插入对应的 `draftRev` 到达后直接吞掉该次变更（不启动防抖）并回到 `Idle`。
4. **无缝重绑余文（零闪屏、零重复防抖）**：当 `useInput` 推送更新后的 `(draft: D1, draftRev: R1)` 且 `D1 === expectedDraft && R1 > R0` 时：
   - 命中 `pendingSelfInsert`：清除 `pendingSelfInsert`，**不清空当前预览，不触发 `Debouncing` 定时器**，同时更新本视图 `lastHandledDraft = D1` 防止自身插入触发下一次停顿请求；
   - 立即复核聚焦、末尾折叠选区并调用 `newSpan = inputActions.captureInsertion()`（须满足 `newSpan.draftRev === R1`）；
   - 校验通过则同帧原子切换为新的本地 `Ready` 状态：`guard` 换绑为 `{ ...requestKey, draftRev: R1, originalSpan: newSpan, draftSnapshot: D1, controller: alreadyAbortedController }`，`preview` 缩减为 `{ candidates: [selectedCandidate], selectedIndex: K, consumed: C0 + L }`（丢弃其余候选，**`selectedIndex` 严格保留原线缆序号 `K` 不重编号**；由于 `candidates.length === 1`，多候选角标立即消失）；
   - 若复核失败、或下一帧仍未观察到匹配的 `expectedDraft`（例如用户同时输入或 Lexical 状态分叉），立即清空 `pendingSelfInsert` 并安全退回 `Idle`。

## 4. 模型调用、缓存和流

### 4.1 路由、能力元数据与思考关闭（00 §3.3–3.4）

1. **跟随会话与独立模型**：跟随会话用 `ctx.agents.get(session.id)`，验证 `agent.session === session` 后调用 `agent.model.current()`，只复用 provider/model。不调用 `select`，不读可能滞后的 `requestHeader` 选路。找不到当前选择就静默。独立模式通过 `ctx.llm.listProviders()`、`await ctx.llm.listModels(provider)` 获取候选，并结合 `resolveModelInfo(provider, model, signal)` 核实思考关闭能力，通过 `POST /models` 向前端返回只读 `ModelChoice`（`{ provider, model, label?, reasoningOff }`）：
   - `reasoningOff: 'supported'`：已核实存在 `off` 档位且适配器序列化显式关闭推理（如 DeepSeek 发送 `thinking: { type: 'disabled' }`），可直接用于预测或作为同服务商映射目标 `toModel`；
   - `reasoningOff: 'none'`：已核实为非思考模型，可直接用于预测或作为映射目标 `toModel`；
   - `reasoningOff: 'unconfirmed'`：强制思考无 `off` 档，或适配器/目录无法确认已关闭推理。不可作为映射目标 `toModel`，界面需显式标注并引导配置同服务商映射。
2. **服务商授权与结构化反馈**：启用或明确选定模型时展示外发对象，用户同意的 provider 写入 `privacy.authorizedProviders`。发起预测前 Host 重核授权与实际路由。跟随会话切换至未获准 provider（或固定模型所属 provider 尚未授权）时，Host 拒绝发起推理并返回 **`provider_unauthorized` 携带最小只读 `route: ModelRef`**（`{ provider, model }`），绝不沿用旧 provider 的许可；Client 据此精准引导用户前往设置一键授权该 provider。
3. **关闭思考与同服务商降级**：以 `ctx.llm.prepareCall(config, signal, configure)` 准备单次调用。必要字段 `provider, model`，可用 `temperature, maxTokens`。同步 `configure(controls, modelInfo)` 查找 `modelInfo.reasoning?.efforts` 中 `id === 'off'` 的**实际条目**，返回含该 `reasoningEffort` 的新控制项。不能在回调换路由、传通用 `thinking: false`、猜最低档或靠省略参数关思考。
4. **不可确认时的处理**：同时核对准备结果和适配器语义。没有 `off` 时只有已证实为非思考的模型（`reasoningOff: 'none'`）才可直接调用。强制思考或无法确认时停止该路预测，返回 **`reasoning_unconfirmed` 携带最小只读 `route: ModelRef`**（指向需要配置映射的原模型路由 `{ provider, model }`，便于前端预填 `fromModel`）。仅当存在用户明确批准的同服务商映射 `{ provider, fromModel, toModel }` 时，Host 映射一次到同 provider 的已核实非思考轻量模型并重新准备复核；若映射目标同样不可确认或失败，静默降级或返回该失败路由，绝不跨 provider 回退。
5. **只读流式消费**：以 `for await` 消费 `call.stream({ ...call.config, messages, system, signal })`。不再修改准备后的控制项。消息仅含脱敏文本，省去 `tools / toolHistory`，不启动 Agent 步骤、不写回会话、不发送、审批或改变权限。

### 4.2 Prefix Caching 与候选

| 性能模式 | 输入预算（tokens） | 输出上限 | 候选上限 | 取材顺序 |
| --- | --- | --- | --- | --- |
| `fast` | ≤ 1500 | 120 | 2 | 最近 2 轮、最小进度、明确限制 |
| `balanced` | 2000～3500 | 200 | 3 | 最近 4～6 轮、任务进度及获准偏好 |
| `quality` | 4000～6000 | 260 | 3 | 扩展已授权的轨迹与摘要 |
| `custom` | `local.custom.inputTokens` | `outputTokens` | `line.maxCandidates` | 用户参数与实际模型能力取交集 |

这是 [运行期 Prompt §一](../prompts/02-runtime-llm-prompts.md) 的预算建议。最终候选上限取模式和用户设置较小者，可以返回零条。高质量档的 260 是该规范的单独建议，PRD 的 200 为初步性能目标。不得为填满预算而扩大授权或裁掉仍有效的明确限制。

稳定顺序为 **静态 System → 脱敏会话轨迹与任务状态 → 已授权项目及全局偏好**，末尾才放 B1 整句触发或 B2 原样保留边界空格的脱敏草稿。当前明确限制高于任务进度，高于项目偏好，高于全局风格。偏好和助手追问均不能解除限制。B1/B2 共用相同上下文和偏好序列化，但现有 System 模板不同，不能承诺跨模式命中同一服务商前缀。保留两份模板，不擅改 Prompt。

本地 LRU 限会话内存。按数据根、profile、WorkspaceId、会话与轮次、上下文和授权版本、路由、参数、模板版本、模式及输入的本地不透明指纹区分。仅复用同条件下正常闭合且已过滤的候选，重绑新请求 key，命中也必须重做授权和过期检查。禁止保存原文键、缓存半截流或将本地命中记作新模型用量。

### 4.3 区分三种数据

| 环节 | 输入与行为 |
| --- | --- |
| DSH → Host | `StreamChunk` 只拼 `text-delta.text`，忽略 `reasoning-delta`，`block-end` 不再拼，永不执行 `tool-call-delta`。`usage` 独立处理。`finish` 看 `reason.kind`，仅 `stop` 允许正常闭合。 |
| 模型文本 → Host | 跨块保留残行，按 LF 分隔，容许 CRLF。`ModelLine` 只允许 `{"c":"候选"}` 或 `{"none":true}`。拒绝围栏、解释、空白候选、混合字段和越界数据。正常 stop 时可验最后一条无换行的完整对象，截断残行永不上屏。 |
| Host → Client | UTF-8 NDJSON，每行一个 `PredictionFrame`，重复完整 `RequestKey`。按字节增量解码，保留跨块中文。第一条有效候选立即发 `candidate` 并预览，`index` 从 0 连续增长，后续最多两条，`selectedIndex` 不随追加跳变。仅多条时显示切换提示。 |

Host 先过滤元话术与近重复，续写按「草稿最长后缀 = 候选最长前缀」裁剪，裁空即丢弃，保留必要空格。`none` 为互斥零候选终帧，看到模型显式静默立即结束展示，所有候选被过滤也可发 `none`。已有候选后再见静默属于协议错误。正常有候选以 `done` 结束，`count` 必须等于已发条数。失败以 `error` 结束（`provider_unauthorized` 与 `reasoning_unconfirmed` 必带 `route`）。三种终帧互斥，终帧后不再追加。缺终态、乱码、超限、`max-tokens / tool-calls / aborted / error` 都不能当成功，撤销未采纳预览，不回滚用户已插入的文字。

## 5. 模型用量、统计与预算（00 §3.4）

**只记本次实际预测调用**。按 `requestId` 写一条 `LedgerEntry`，仅取该调用 `type === 'usage'` 的最新 `chunk.usage` 累计快照，覆盖旧快照，不能把多次事件相加、用旧字段填补新缺项或读取聊天的 `assistant/message.usage`。请求已发但拒答、取消或超时也检查实际快照。`finish` 不能替代用量。

| 字段 | 计量规则 |
| --- | --- |
| `inputTokens` | 未缓存输入 |
| `cacheReadTokens / cacheWriteTokens` | 分开计缓存读和写。完整提示输入为未缓存输入加两项缓存。 |
| `outputTokens` | 输出，不能再加 `reasoningTokens` 或 `totalTokens`。 |
| `Reading / Cost` | 缺失、不完整、适配器补零且无法证实的分项为 `'unknown'`。保留可核实分项，依赖缺项的合计同样未知。有可靠单价及完整实测用量才能分项估算，标 `estimated` 和币种。缺价、占位零价或币种不符，费用未知。 |

日、月按 Host 本地日历边界分别汇总，存时间戳与周期标识。混有未知时禁止把已知小计冒充全额，显示「未知 / Unknown」，不得显示 `0`、`¥0` 或 `$0`。有证据的真实零与缺测分开。请求次数按真实预测调用计，含静默，排除缓存命中、准入失败和偏好批处理。

预算可按日、月设置请求数、Token、金额以及提醒比例，`null` 表示该项未设置。共享账本按 profile 串行检查、预留调用次数并结算，项目分区后仍按预算作用域合计，避免并排窗口重复占额。达到提醒比例时提示用户，任一可核实限额已达到即 `BudgetPaused`，拒绝新预测并保留正常聊天。无可靠计量时同期状态显示 `unknown` 并说明限制，仍执行可判定的限额。模型完成后才有真实用量，不能保证最后一次不超支。未决记录不当免费，不因清统计、禁用或重载绕过限额。

## 6. 配置、三层记忆与学习（00 §5）

`ConfigSchema` 是读取投影，禁止整体持久化。分项写入按 `SettingsRequest.section` 选择唯一来源。默认值只在缺省时取，不替代用户已保存的选择。Schema 管形状，Host 还须做逐次授权、关联、字段大小与跨字段检查。

| 唯一来源 | 保存内容与写入规则 |
| --- | --- |
| Loader 行 `line` | 非敏感总开关、整句/续写、延迟、候选上限、模型标识与性能模式。活动条目存在时用 `ctx.get('configEditor')` 的 `edit(entry, (current, inherited) => nextConfig)`，只改自身字段并保留其他键。缺服务设 `canEditLine: false`，写失败不得显示成功，不手改整份 profile。 |
| `config/dsh-draftahead/<profile>/` | `local` 的自定义性能参数、分平台快捷键、暂停学习、卡片上限、预算与提醒。 |
| `data/dsh-draftahead/<profile>/` | `privacy` 的模式、逐项授权、获准 provider 与已许可模型映射，全局卡片，按 WorkspaceId 隔离的历史授权 ID、项目卡片和脱敏反馈，影响限额的持久账本。 |
| `state/dsh-draftahead/<profile>/` | 可重建的统计索引和汇总。清除时记录统计起点，不能从旧账本恢复已清除的展示记录。 |
| Host 会话内存 | `SessionMemory` 保留当前约束、任务进度与必要近轮投影。会话释放时清除，可从授权的活跃日志重建。草稿、候选、请求和 LRU 不写入持久配置。 |

从实际 Host 根和 `ctx.profileContext` 确认当前 profile。分别以 `dshPath({ category, dshHome }, 'dsh-draftahead', profile)` 解析独立目录，Host 自行创建。profile 与 WorkspaceId 作为安全编码后的独立路径段，禁止接收客户端路径或仅用工作目录归并。无法确认根或 profile 时拒绝跨域读写。全局仅指当前数据根和 profile 内通用表达习惯，项目仅用当前 WorkspaceId 工作规则，会话只用本轮所在会话。历史原文不跨项目。

### 6.1 缺省值、首次启用体验与严格模式定稿

- **冻结默认值**：`800ms` 停顿延迟、有效草稿 ≥ 3 字符、硬截止 `5000ms`、最多 3 条候选、同类改写 ≥ 3 次提炼、每域默认上限 15 条；隐私默认 `standard`、模型默认 `follow_session`、性能默认 `balanced`。总开关默认 `line.enabled: false`、`privacy.authorizedProviders: []`；开启后 `nextMessage` 默认可用，`draftContinuation`、历史、学习、模型映射与预算默认关闭。
- **首次安装启用体验（Step 3 定稿，兼顾零未经告知外发与防「插件看似无效」）**：
  1. **坚持默认关闭**：首次安装绝不在用户未明确同意前后台调用云端模型或消耗额度。总开关为 `false` 时，输入框侧保持完全静默与零键位拦截（不抢键、不在每个聊天框叠加常驻横幅）。
  2. **设置页一键启用向导**：打开「设置 → DraftAhead」时，只要 `line.enabled === false` 或 `privacy.authorizedProviders.length === 0`，页面顶部置顶展示非阻塞「首次启用引导卡」：一句话说明后台预测外发边界，自动读取 `POST /models` 展示当前会话服务商（若存在），提供单一主操作按钮「启用并授权当前服务商（`<provider>`）」（按单写者契约串行先写 `privacy` 获取新 `policyRev` 再写 `line.enabled = true`；若 `canEditLine === false` 则保留保存 `privacy` 并明示编辑 `cordis.patch.yml` 的步骤）。
  3. **启用后精准状态反馈（避免静默失灵）**：当用户已开启 `line.enabled === true`，但触发预测时遇到 `provider_unauthorized`（例如新建/切换到了未授权服务商）或 `reasoning_unconfirmed`（当前模型强制思考且无映射），输入框覆盖层按 `(sessionId, code, route.provider, route.model)` 维度**每个会话/路由组合至多展示一次**轻量、不抢焦点、不改编辑器 DOM、打字或按 `Esc` 即隐藏的状态提示条（`role="status"`），明确点名具体 `provider / model` 并引导前往「设置 → DraftAhead」一键授权或配置同服务商映射。
  4. **安装文档同步提示**：Phase 5 中英文 README 安装步骤第 2 步明确写出「安装后默认关闭以保护隐私，请前往设置 → DraftAhead 一键启用并授权服务商」。
- **严格模式锁定决策与产品理由（Step 3 正式确认）**：
  - `strict` 模式在 `PrivacySchema` 与 Host 执法层**直接强制锁定** `globalPreferences: false`、`projectPreferences: false`，以及 `draft / historyAnalysis / historyToModel / feedbackLearning / feedbackToModel: false`（仅保留 `sessionContext` 可开）。
  - **产品与安全理由**：
    1. 为高敏感/保密/NDA 场景提供清晰无歧义的「仅当前会话最小脱敏上下文」边界，杜绝跨会话、跨项目的表达习惯或技术栈偏好卡片被隐式拼入外发 Prompt；
    2. 与 `standard` 模式（默认允许本地偏好、其余逐项按需授权）形成清晰分层，落实 PRD §3.2 严格模式对本地偏好的「限制使用」定位；
    3. 切入严格模式**绝不删除**磁盘上已保存的全局/项目偏好卡片，仅在设置页显示「已锁定关闭（严格模式）」说明，切回标准/个性化模式后可恢复使用。
- **权限交集与无 `sessionId` 打开设置页交互**：
  - `sessionContext` 控制必要上下文；草稿须同时满足 `draftContinuation` 和 `draft`；历史须有 `historyAnalysis` 及当前项目白名单，送模型另需 `historyToModel`；行为学习需要 `feedbackLearning` 且未暂停，送模型另需 `feedbackToModel`。切模式不自动扩权。
  - 由于 `settings.section` 是 `root/list` 槽位（不直接接收 `sessionId`），Client 在内存维护当前窗口最近活跃的 `conversation.input.overlay` 所对应的 `lastActiveSessionId`（仅活跃挂载期内有效，卸载或销毁时清空）。
  - 当打开设置页**存在**活跃 `sessionId` 时：自动传给 `POST /models` 与 `POST /memory(scope='project')`，支持「全局偏好 / 当前项目」切换以及当前工作区历史白名单勾选。
  - 当打开设置页**未传 `sessionId`**（如刚启动 DSH 尚未打开对话、新建空白页、或会话工作区归属不明）时：
    - 「个性化」默认停留在**全局偏好**（完整可读写），**当前项目** Tab 仍可见但置为只读说明空态（提示先打开已关联工作区的对话再管理项目偏好）；
    - 「隐私与数据」中的历史会话白名单置为只读空态并提示「项目归属未确定，已暂停项目记忆与历史白名单读取」，绝不回退为全库列表或跨工作区混显；
    - 「模型与性能」中 `POST /models({})` 返回 `current: null`，清晰提示「未检测到活跃会话（进入对话后自动跟随）」，同时允许浏览 `choices`、授权服务商或切换独立模型。

### 6.2 反馈、提炼与口径

`MemoryCard` 含来源、作用域、规则、开关与更新时间。学习卡片另含依据 `rationale`、`evidence_count`、`confidence`，全部卡片强制 `non_authorizing: true`。人工编辑不能修改证据或把规则变成授权。先执行当前用户约束，任何卡片都不能触发发送、工具、审批或授权升级。

交互期只记必要动作，不调用反思模型。学习授权时才保留 `FeedbackEvent` 和脱敏改写 Diff。同类实质改写累计 ≥ 3 次触发离线提炼，也可空闲时批处理（如累计 10 条反馈）。单次忽略不立规则，空闲不能降低证据门槛。使用 B3 时只给同域脱敏材料，核对外发许可、路由和脱敏后再调用。输出 `Distillation` 为 JSON 对象，核对 `upserts / deprecate_ids` 的范围、来源及非授权标记，合并同义规则，默认全局及每个项目各 ≤ 15 条。暂停、删除和清空须同时失效在途提炼与旧缓存，防止旧结果回写。

统计单位是一次实际出现灰字的建议组，首次绘制后发一次 `shown` 建立待定样本，按 `requestId` 去重。动作只送本机 Host，不上报外部。切换不增加样本，零候选不进入采纳分母。Client 只报可核实的动作，Host 在授权范围内关联同会话后续真实 `user/message`，不读未发送的新草稿。部分采纳优先，四类互斥。

| `Outcome` | 判定 |
| --- | --- |
| `partial_accepted` | 至少一次部分采纳插入成功，之后补全也只记此类。 |
| `accepted_verbatim` | 完整采纳成功，可确认用户原样发送。续写比较原草稿加完整后缀。 |
| `accepted_edited` | 完整采纳后能确认用户改写再发送。仅在学习授权时记录脱敏差异。 |
| `dismissed_or_ignored` | 用户 Esc 忽略或明确自行输入其他内容，之前没有采纳。 |

未发送、无法可靠关联或授权不足时保持待定，`pending` 单列。采纳率分子为前三类，分母为四类已判定样本数，分母为空时显示未知。请求失败、视图销毁、超时和撤权不自动算作忽略。记账、汇总与学习分开处理。

## 7. Client 交互架构定稿（00 §6）

### 7.1 Lexical `contentEditable` 多行灰字镜像层定稿

1. **挂载与严格卡片级作用域**：
   - 在可用 Client 作用域按 `scope.slots.inject('conversation.input.overlay', () => scope.slots.register({ name: 'conversation.input.overlay', id: 'draftahead-overlay', order: ... }, View))` 挂载；无 `sessionId` 的新建页不寻找替代锚点。
   - 通过 `useInput` 观察 `draft / draftRev / phase / claim / occurrences / attachmentIds`，仅在 `line.enabled === true`、`phase === 'plain'`、无 `claim`、聚焦且可编辑时活动。
   - DOM 定位严格限定在当前槽位根节点调用 `overlayEl.closest('[data-composer-card]')` 所得卡片内查找 `[data-composer-input]`（Lexical `contentEditable` 根）与 `[data-input-scroll]`（滚动容器），严禁使用全局 `document.querySelector` 避免分屏串扰。若任一元素缺失、断开或 `clientWidth === 0 || clientHeight === 0`，立即安全隐藏镜像层。
   - **零编辑器 DOM 变更、零抢焦点、零障碍干扰**：灰字镜像完全渲染在 DraftAhead 自身槽位子节点下，绝不向 `[data-composer-input]` 写入任何节点、属性或样式。灰字容器固定设置 `pointer-events: none; user-select: none; -webkit-user-select: none; contain: layout style;` 与 `aria-hidden="true"`，无 `tabIndex`，点击/滚轮/选区/屏幕阅读器完全穿透至 Lexical 原生编辑器。

2. **两种渲染模式的精确几何对齐与降级策略（应对无原生光标像素坐标 API）**：
   - **公共视口裁剪壳**：依据 `scrollEl.getBoundingClientRect()` 相对 `overlayEl`（零高容器）的偏移定位裁剪层（`position: absolute; overflow: hidden`），严格把一切灰字限制在 `[data-input-scroll]` 可见内容区内，绝不溢出遮挡工具栏或撑开输入框引起布局跳动。
   - **公共排版同步**：从 `editorEl`（及当前尾段块元素）通过 `getComputedStyle` 同步 `fontFamily`、`fontSize`、`fontWeight`、`lineHeight`、`letterSpacing`、`wordSpacing`、`tabSize`、`whiteSpace`、`overflowWrap`、`wordBreak`、`direction`、`textAlign` 与内边距，响应 `--dsw-font-family`、`--dsh-content-font-size`、`--dsh-content-font-delta`。
   - **模式 A｜空框整句预览（`mode === 'next_message'`，`draft === ''`）**：
     - 优先读取 `editorEl` 内首个段落块（如 Lexical 空 `<p>`）的 `getBoundingClientRect()` 相对 `overlayEl` 的起笔坐标，缺省回退至 `editorEl` 内容盒原点（`rect.top + paddingTop`、`rect.left + paddingLeft`）。
     - 灰字在裁剪壳内按 `white-space: pre-wrap; overflow-wrap: break-word;` 渲染。
     - **原生占位符防重叠约定**：绝不用不透明背景盖住编辑器（否则会遮挡闪烁光标），也不直接修改宿主 DOM。Phase 1 真机实测确认原生 `conversation.input.placeholder` 在空框聚焦时是否仍显示；若重叠，则通过 `ctx.effect()` 注入可逆的局部样式规则（如按 DraftAhead 自身属性驱动的 `[data-composer-card]:has([data-draftahead-empty-ghost]) <实测占位选择器> { opacity: 0; }`），插件禁用或灰字消失瞬间自动复原，保持零残留；若浏览器/DOM 结构不适用，则安全降级为不遮挡光标的非重叠提示或隐藏。
   - **模式 B｜多行草稿末尾续写（`mode === 'draft_continuation'`，`draft !== ''`）**：
     - **引用芯片与附件安全边界（`U+FFFC`）**：`TokenSpan` 使用 detect 坐标（每个内联引用芯片仅占 1 个 `U+FFFC`），而 `draft` 为剪贴板投影，长度与渲染宽度均不等价。因此当 `occurrences.length > 0`（草稿内存在内联引用芯片）时，v1 默认**安全让权（不触发草稿续写且隐藏内联灰字）**，待真实 DSH 验证芯片坐标映射后再考虑放开；`attachmentIds` 非内联附件绝不展开外发。
     - **三层零变更光标像素测量**：校验 `window.getSelection()` 存在、`isCollapsed === true`、`editorEl.contains(sel.anchorNode)`、且只读末尾 Range（光标至 `editorEl` 末端）无任何剩余文本或非空子节点（允许 Lexical 尾段末尾的占位 `<br>`）。随后按三层顺序取只读光标矩形：
       1. `collapsedRange.getClientRects()` 末尾 `height > 0` 的矩形；
       2. 若为空（常见于文本节点末端或软换行边界），在 `anchorNode` 为 `Text` 且 `anchorOffset > 0` 时测量最后一个码点 `[prevOffset, anchorOffset]`（兼容 UTF-16 代理对）的末矩形，取 `{ left: rect.right, top: rect.top, height: rect.height }`；
       3. 若光标位于新起的空行（如 `Shift+Enter` 后的空 `<p><br></p>`），取所在块元素内容盒左顶点 `{ left: blockRect.left + padLeft, top: blockRect.top + padTop, height: computedLineHeight }`。
     - **防错位/防遮挡安全阈值（Safe Hide）**：校验测得 `(caretX, caretY)` 落在 `scrollEl` 可见视口范围内（容差 `±2px`），且 `caretHeight` 位于 `[0.5 * lineHeight, 2.5 * lineHeight]`、`caretX >= contentLeft - 1`。任意一项不满足、滚动离开光标位置或测量为 `NaN / 0` 时，**立即隐藏灰字**，绝不渲染错位重影覆盖正文。
     - **`text-indent` 首行缩进多行换行渲染**：在 `scrollEl` 裁剪壳内放置与 `editorEl` 等宽（`contentWidth = editorEl.clientWidth - padLeft - padRight`）的灰字块，定位于 `top = caretY - overlayTop`、`left = contentLeft - overlayLeft`，并施加 `text-indent: ${Math.max(0, caretX - contentLeft)}px`。首行灰字从光标右侧精确接续（绝不遮挡同行前文），超宽自动换行或遇到 `\n` 时次行自动回齐左边界 `contentLeft`；超出 `scrollEl` 底部的行由裁剪壳自然裁切，零布局跳动。

3. **动态同步观察器、主题与角标**：
   - 所有观察器均注册在 `ctx.effect()` 与组件卸载清理链内，并通过 `requestAnimationFrame` 合并重测（卸载时 `cancelAnimationFrame`）：
     - `scrollEl` 的 `{ passive: true }` `scroll` 监听；
     - `ResizeObserver` 监听 `editorEl` 与 `scrollEl`（覆盖窗口缩放、侧栏折叠、多行撑高、字号调整）；
     - `window.visualViewport` `resize` 监听（覆盖浏览器缩放 / HiDPI）；
     - `document.fonts?.ready`（覆盖异步字体就绪）；
     - `MutationObserver` 监听 `document.body`（`data-ds-dark-theme / style / class`）与 `document.documentElement`（`style / class`）以响应主题与字体 CSS 变量切换；
     - `document` `selectionchange` 监听（光标一旦离尾即刻作废 guard，即使移回也不复活旧预览）。
   - **主题与色彩对比**：灰字颜色优先使用 `--dsw-alias-label-tertiary`（回退值：浅色 `rgba(128, 128, 128, 0.55)`，深色 `body[data-ds-dark-theme]` 下 `rgba(255, 255, 255, 0.42)`），与正文 `--dsw-alias-label-primary` 形成清晰区分。
   - **多候选角标规则**：**仅当 `preview.candidates.length > 1` 时**在卡片非遮挡角落显示极简只读角标（如 `1/3 · Tab 采纳 · Alt+↓ 切换`，使用 `--dsw-alias-label-secondary` 与 `--dsw-specific-input-major`，`pointer-events: none; aria-hidden="true"`）；单候选、零候选或部分采纳后缩减为单候选时立即隐藏。
   - **受版本保护的采纳**：仅用户显式触发采纳时以原 `guard.originalSpan` 调用 `inputActions.insertText(text, originalSpan)`，返回 `true` 才计成功；拒绝时不改抓新 span 强插；严禁调用 `setDraft`、`submit` 或合成发送键。

### 7.2 输入法、原生菜单与跨平台快捷键最终矩阵

**编辑器作用域监听与 Lexical 根节点更换清理**：
- 所有预测按键监听**严禁**注册到全局 `window` 或 DSH 全局 `ShortcutRegistry`（00 §6.2 已证实 Web `isWebBindingAllowed` 限制裸 `Tab` / `Esc` / 单修饰方向键，且全局抢键会污染输入框外操作）。
- 在当前 `[data-composer-card]` 内通过 `MutationObserver({ childList: true, subtree: true })` 持续追踪 `[data-composer-input]` 与 `[data-input-scroll]` 节点引用；一旦 Lexical 替换编辑器根节点（`nextEditor !== boundEditor` 或旧节点 `!isConnected`），**立即执行**：① 卸载旧节点上的 `keydown`、`compositionstart`、`compositionend`、`blur` 与旧滚动容器 `scroll` / `ResizeObserver`；② 作废当前 `PredictionGuard`、中止在途请求、清空 `isComposing` 状态并回 `Idle`；③ 向新连接节点重新绑定并在 `ctx.effect()` 回收。
- 在当前 `boundEditor` 上采用**编辑器作用域 capture 阶段 `keydown` 监听**：进入回调第一行先按下方让权顺序同步判定，凡命中任意高优让权条件立即 `return`（零修改事件、让 Lexical 与 DSH `keymap.ts` 原生接管）；仅在无任何冲突且命中有效预测动作时执行并调用 `preventDefault()` + `stopPropagation()`。

**严格让权优先级顺序（由高到低）**：

| 优先级 | 触发条件与精确判定信号 | DraftAhead 行为 |
| --- | --- | --- |
| 1. 停用 / 非可编辑态 | `!config.line.enabled`、`phase !== 'plain'`、`claim != null`、编辑器失焦或 `event.defaultPrevented` | 完全让权，不拦截任何按键。 |
| 2. 中文 IME 组合态 | 五重联合判定任一命中：① `editorEl.hasAttribute('data-composer-composing')`（**查属性存在性**，非属性值）；② 绑定在 `editorEl` 的本地 `compositionstart / compositionend` 标志；③ `event.isComposing === true`；④ `event.keyCode === 229 \|\| event.key === 'Process'`；⑤ **`compositionend` 后 `50ms` 迟到按键保护窗**（覆盖宿主 10ms 与 Chromium/Electron 下搜狗/微信/微软拼音迟到 `Enter / Tab / Esc`） | 选字期间不拦任何键、不发请求；`compositionstart` 立即作废并隐藏已有灰字；提交结束并稳定后按新草稿重判。 |
| 3. 原生 `/` `@` 菜单与弹窗 | `actx = scope.sessions.scope(sessionId)` 存在性核验 + `scope.inputTriggers.sessionOf(actx).menu` 订阅 `subscribe` 与 `getSnapshot()`：`menuState.open === true`（**含 pending 态**），或作用域/菜单状态不可判定，或卡片内存在 `[data-trigger-menu]` 辅助信号，或 `claim != null` | 全部让权并隐藏灰字；不调用 `CommandPopup.dismiss()`，不猜测未文档化的 `open` 字段。 |
| 4. 运行中 `Esc` 与发送键红线 | ① `session.running === true` 时的 `Escape` 一律无条件让给原生 `installStopShortcut`；② 裸 `Enter`、`Shift+Enter`、`Ctrl+Enter`、`Meta+Enter`（`Cmd+Enter`）与 `AltGraph`（`event.getModifierState('AltGraph')`）为**绝对禁区** | 严禁拦截或改写发送键；实测中若发现任何组合误触发送，必须立刻停用该键位方案。 |
| 5. 空候选 / 单候选让权 | 无有效预览时：`Tab`、部分采纳键、`Alt+↓/↑`、`Escape` 全部让权；仅有 1 条候选时：`Alt+↓/↑` 让权 | 保持 DSH 与浏览器 100% 原生编辑与焦点切换体验。 |
| 6. 预测交互 | 通过全部 1～5 检查后匹配当前平台已绑定快捷键（见下表） | 执行唯一对应预测动作；绝不抢焦点，绝不触发提交。 |

**三平台默认键位、冲突检测与解绑规则**：

| 动作 (`ShortcutAction`) | Windows | Linux | macOS（展示名） | 生效前提 |
| --- | --- | --- | --- | --- |
| `accept`（完整采纳） | `Tab` | `Tab` | `Tab` | 存在有效预览 |
| `partial`（部分采纳） | `Ctrl+ArrowRight` | `Ctrl+ArrowRight` | `Alt+ArrowRight`（`Option + →`） | 存在有效预览（规避 macOS `Ctrl+→` 切换桌面） |
| `next`（下一条候选） | `Alt+ArrowDown` | `Alt+ArrowDown` | `Alt+ArrowDown`（`Option + ↓`） | 存在有效预览且 `candidates.length > 1` |
| `previous`（上一条候选） | `Alt+ArrowUp` | `Alt+ArrowUp` | `Alt+ArrowUp`（`Option + ↑`） | 存在有效预览且 `candidates.length > 1` |
| `dismiss`（忽略预览） | `Escape` | `Escape` | `Escape` | 存在有效预览且 `!session.running` |
| `manual`（手动预测） | `Ctrl+Alt+Enter` | `Ctrl+Alt+Enter` | `Ctrl+Alt+Enter`（`Control + Option + Return`） | 精确修饰匹配且 `!event.getModifierState('AltGraph')`、`!metaKey`、`!shiftKey`、`!session.running`；DSH `keymap.ts` 遇到 `Alt` 会提前退出提交分支，仍须分平台真机复测确认零误发 |

- **自定义快捷键安全校验与解绑**：
  - 禁止将以下按键保存为 DraftAhead 自定义快捷键（前端录入与 Host `local` 写入双重拒绝）：`Enter`、`Shift+Enter`、`Ctrl+Enter`、`Meta+Enter`、`Backspace`、`Delete`、`Space`、无 `Ctrl/Alt/Meta` 修饰的单打印字符，以及含 `AltGraph` 的组合。
  - 同平台下两个不同动作禁止绑定同一非空组合键（阻止自冲突）；macOS 录入 `Ctrl+ArrowRight` / `Ctrl+ArrowLeft` 时给出非阻塞系统切换桌面冲突提醒。
  - 若宿主提供 `ctx.shortcuts.describeBinding(binding)`，设置页录入时调用其 `issue / conflicts` 仅作**辅助提示**（因 Web 全局注册器规则比编辑器作用域更严，不因此禁止合法的 `Tab` / `Escape` 编辑器绑定）。
  - 任意动作均支持显式解绑为 `null`（「未绑定」），并提供「恢复当前平台默认键位」一键重置。

### 7.3 7 分区单页 `settings.section` 与只读冲突提示定稿

只注册一个 `root/list` 槽位 `settings.section`（`id: 'draftahead'`，可选配套 `settings.section.icon`，通过 owner 的 `close()` 退出）。视觉上严格使用宿主 CSS 变量（`--dsw-alias-label-primary / secondary / tertiary`、`--dsw-specific-input-major`、`--dsw-font-family`）与 `body[data-ds-dark-theme]`；通过 `ctx.locale.register('dsh-draftahead', { zh, en })`（受 `ctx.effect()` 回收）与 `ctx.locale.bind` 提供完整中英文界面（界面语言跟随 DSH，预测语言跟随用户对话表达）。

**页面顶部条件性非阻塞横幅（按需出现）**：
1. **首次启用引导横幅**：`!config.line.enabled` 或 `authorizedProviders.length === 0` 时展示，提供一键「启用并授权当前服务商」或分步引导（见 §6.1）。
2. **同类插件只读冲突横幅**：
   - 仅读取两个公共只读信号（均在 `ctx.effect()` 清理订阅）：
     1. 获准可用时调用 `ctx.remote.pluginInventory.list()`，核对 `moduleName / entryId / enabled / fiberPhase`（对照 00 §6.4 已知包：`dsh-composer-predictions`、`@bosaiting/dsh-composer-predictions`、`@michengai/dsh-codex-ui/composer` / `codex-ui-composer`）；
     2. 订阅 `ctx.slots.entriesOfSlot('conversation.input.overlay')`，核对有效条目 `module / options.id`（如 `composer-predictions`、`bosaiting-composer-predictions`、`codex-ui-composer-prediction`，排除自身及普通菜单）。
   - 严格区分四类诚实状态：「已激活共存（可能存在灰字重叠或 `Tab` 键竞争）」「已安装但未激活」「检测到其他未知输入覆盖层」「检测状态未知（无插件清单权限或加载中）」，绝不因仅安装主题或存在槽位就断言对方正在预测。
   - 写操作**仅允许关闭 DraftAhead 自身**（调用 `settings` 写 `line.enabled = false`；若 `canEditLine === false` 则按钮置灰并提示修改 `cordis.patch.yml`），附带「本次忽略提示」按钮。**严禁**探测或调用第三方私有接口（如 `probeCodexUi`、`reconcilePredictionEngine`），严禁修改其他插件配置或阻断聊天。
3. **行配置只读提示（`canEditLine === false`）**：
   - 当 `SettingsSnapshot.canEditLine === false` 时，顶栏显示明确说明并将所有归属 `line` 的控件统一置为 `disabled` +「配置行只读」徽章，同时明确告知 `local`（快捷键、卡片上限、预算）与 `privacy`（隐私模式、权限、服务商授权）仍可正常保存。
   - 任何写入返回 `stale`（`policyRev` 过期）时自动重拉最新快照并提示重试；返回 `storage_failed` 等失败时回滚界面并诚实报错，绝不假报保存成功。

**7 分区常用 / 高级折叠信息架构（默认展示常用项，高级项采用折叠面板按需展开）**：

| # | 分区（zh / en） | 默认展开（常用） | 折叠区（高级） |
| --- | --- | --- | --- |
| 1 | **常规 / General** | 总开关（`line.enabled`）、回复后整句预测（`line.nextMessage`）、输入停顿续写（`line.draftContinuation`）、候选数量上限（`1 / 2 / 3`）；`canEditLine === false` 时带只读徽章 | 停顿触发延迟（`line.debounceMs`，默认 `800ms`，说明最小触发门槛 ≥ 3 有效字符且实质变更） |
| 2 | **模型与性能 / Models & Performance** | 路由模式（跟随当前会话 / 指定独立模型）；当前会话模型只读状态卡（展示 `label ?? model`、`provider` 与 `reasoningOff` 状态徽章：`支持关闭思考` / `非思考模型` / `无法确认关闭思考`）；4 档性能模式（极速 / 均衡 / 高质量 / 自定义）；当当前或所选模型 `reasoningOff === 'unconfirmed'` 时直接展示「同服务商非思考轻量模型映射」配置卡（仅筛出同 `provider` 且 `reasoningOff !== 'unconfirmed'` 的候选，无可选时诚实提示且不跨服务商） | 自定义参数（`inputTokens`、`outputTokens`、`temperature` 可空、`timeoutMs` 硬上限 ≤ `5000ms`；选 `custom` 时自动展开）；已批准映射列表与撤销入口 |
| 3 | **个性化 / Personalization** | 作用域切换 Tab（**全局偏好** / **当前项目**；无 `sessionId` 或归属不明时项目 Tab 展示清晰只读引导空态）；暂停自动学习开关（`local.learningPaused`）；规则卡片列表（规则内容、来源徽章 `手动 / 历史 / 行为学习`、只读安全标签 `仅风格建议（不可授权操作）`、单条开关、编辑与删除）；「新增手动规则」入口 | 学习卡片只读依据（`rationale`、`evidence_count`、`confidence`，禁止修改）；全局/单项目上限（`maxGlobalRules` / `maxProjectRules`，默认 `15`）；「清除当前作用域」与「清除全部本地记忆」（二次确认） |
| 4 | **快捷键 / Shortcuts** | 平台切换 Tab（默认匹配当前 OS：`Windows / Linux / macOS`）；6 项动作键位录入框、单键解绑（「未绑定」）、自冲突与 `ctx.shortcuts.describeBinding` 辅助冲突提示；「恢复当前平台默认」按钮 | 作用域与让权说明（仅聊天框内生效、严禁绑定发送键、中文选字与 `/` `@` 菜单自动让权） |
| 5 | **用量与预算 / Usage & Budget** | 周期切换（**今日 / 本月**）；预测请求次数；Token 分项（未缓存输入 / 缓存读 / 缓存写 / 输出，缺失分项显示 `未知 / Unknown`）；费用估算（仅可核实完整用量及单价时显示「约 `<币种> <金额>`（估算）」，**任何缺测或无可靠价表一律显示 `未知 / Unknown`，严禁显示 `0`、`¥0`、`$0`**）；4 类互斥采纳明细（原样采纳 / 改写后采纳 / 部分采纳 / 忽略）+ 待定（`pending`）+ 采纳率（分母为 0 显示 `未知 / Unknown`）；预算状态徽章（`未开启 / 正常 / 接近上限 / 已暂停预测 / 无法精确计量`） | 日/月预算配置（币种、请求数、Token、金额、提醒阈值 `alertFraction`）；诚实边界提示（说明服务商在完成后才返用量，无法承诺最后一次绝对不超支；超限暂停预测绝不影响正常聊天）；「清除可重建统计」按钮（提示不重置预算账本） |
| 6 | **隐私与数据 / Privacy & Data** | 顶置数据外发透明告知卡（中英文必显：**「聊天消息由您手动发送，但预测请求可能在后台自动发往您授权的云端服务商；偏好存在本地不等于离线推理；出站前执行本地敏感信息脱敏，绝不经开发者服务器中转。」**）；三种隐私模式（严格 / 标准（默认）/ 个性化，切模式不自动扩权；严格模式明示偏好/草稿/历史/学习已锁定关闭）；逐项权限开关与用途/关闭影响说明；已授权服务商（`authorizedProviders`）查看与一键撤销 | 同工作区历史会话白名单勾选列表（来自 `MemorySnapshot.availableHistorySessions`，仅显示 `{ id, title?, updatedAt? }` 元数据不含正文，勾选与 `historyToModel` 分离授权；无 `sessionId` 或归属不明时只读空态）；本地存储目录说明与全量清除快捷入口 |
| 7 | **关于 / About** | 产品名称（`DraftAhead · 智能输入预测`）、版本、MIT 协议、核心安全承诺摘要（永不自动发送/执行工具、本地脱敏、零遥测） | 使用文档、GitHub 仓库与问题反馈入口（未公开发布前仅显示占位说明，绝不编造外部链接） |

## 8. 契约冻结结论与后续取证

[Static] Step 3 前端架构与交互专项评审已完成，4 处前后端契约缺口与 `build.mjs` 前端防雷加固已合入 `src/shared/contracts.ts`、`build.mjs`、`tests/scaffold.test.mjs` 及本文档，**共享契约现已最终冻结**，详见 [Step 3 交接报告](../handoff/phase-arch-antigravity.md)。Codex 可依此无缝接棒进入 Phase 1 核心引擎研发。

[Unverified] 按 00 §8 分阶段取证。Web 首测优先 AC-01～03、05、08、12，验证安装一次、完成只触发一次、失败/恢复零误触发、手动空框锚定边界、首条可见、空框占位符防重叠、采纳可撤销、零自动发送和零工具执行、禁用恢复原样。其余按 AC-04、06～07、09～11 验证草稿多行 `text-indent` 镜像、部分采纳无缝重绑、IME 50ms 保护窗、`Ctrl+Alt+Enter` 零误发、隔离、模型映射、未知费用、主题与三平台兼容。AC-13 离线 Eval 和授权真实样本分开记录。1.5 秒为目标，记录完成到第一条可见的耗时、模型、网络与样本量。
