# NextCue · 架构与通信契约

**Step 2 冻结草案，待 Step 3 Antigravity 交叉评审。** [Static] 基线是官方 `dsh-v0.4.0-rc.1`（`a27af8b2726eccfcbdbffc1c79b5100248bb81bc`），首测用该版本的 Web UI。[Unverified] 尚无真实 DSH 运行证据。以下用「宿主」指 [接口规格 00](00-dsh-interface-spec.md) 核实的接口，用「约定」指 NextCue 计划实现的行为。

[PRD](../../prd.md) 定义产品行为，[运行期 Prompt](../prompts/02-runtime-llm-prompts.md) 定义模型输入输出，[共享契约](../../src/shared/contracts.ts) 定义插件自己的字段和校验结构。本阶段两个 `apply` 为空。下文路由、授权、事件处理、交互和存储均为设计，没有启用服务、读取会话或调用模型。

## 1. 基线和装载

| 版本 | [Static] 适用边界，依据 00 §1 |
| --- | --- |
| `0.4.0-rc.1` | 唯一开发基线。Web 先测。桌面为 Electron `BrowserWindow`，可复用 Web Client，载体须独立取证。 |
| `0.3.0-rc.3` | 已有异步 `readEvents`、`model.current()`、`dshPath`、精确 Fetch、`prepareCall` 及 overlay 插入动作。同名接口不足以保证注册时序、认证链、输入 DOM、键盘顺序或实际服务相同。另核对内核与外壳再测。 |
| `0.2.1-rc.2` | 事件入口、模型引用、路径与鉴权不同。不适配，不引入弃用的同步读取路径。 |

不声明未经测试的 `engines.dsh` 兼容范围。本机其他外壳的包清单不能代替首测。

### 1.1 单包双端（00 §2）

| 文件或计划目录 | 职责与边界 |
| --- | --- |
| [package.json](../../package.json)、[cordis.patch.yml](../../cordis.patch.yml) | MIT、`type: "module"`。`dsh.bundle.patch` 指向包内补丁，顶层数组用一次 `insert` 插入 `id: nextcue`、`name: dsh-nextcue`。`dsh.client.platform: "web"`。补丁行 id 用于定位，模块 id 用包名。 |
| [build.mjs](../../build.mjs)、[tsconfig.json](../../tsconfig.json) | esbuild 按 `exports` 路径打两份包。TypeScript 严格检查，`tsc` 不发射 JS。 |
| [src/host/index.ts](../../src/host/index.ts) | 包根 `.` → `dist/host.js`，Node ESM。后续在 `apply(ctx, config)` 内接入会话、路由、模型、授权和持久化。 |
| [src/client/index.ts](../../src/client/index.ts) | `./client` → `dist/client.js`。浏览器脚本执行 `window.__ModuleLoader__.load({ id: "dsh-nextcue", factory })`。esbuild 的 CommonJS 代码位于 `factory(require)` 内，返回 `module.exports`。`react` 外置，工厂用宿主 `require("react")`，不打包第二份 React。普通 ESM 不能完成登记。 |
| `src/shared/`、后续 `src/core/` | 共享类型、Zod Schema 和常量。后续纯逻辑包括脱敏、Prompt、流解析、切分与记账，不依赖 DOM 或会话写操作。只在需要时打入对应产物。 |
| [tests/scaffold.test.mjs](../../tests/scaffold.test.mjs)、后续 `tests/unit/`、`tests/eval/` | 先用 Node 测试加载器与结构，再分别补纯逻辑、模拟集成和离线 Eval。 |

开发环境以本轮 Node 22.23.2 为例，执行 `npm ci`、`npm run typecheck`、`npm test`（先构建）、`npm pack --dry-run`。测试直接读取可擦除类型的 TS。`prepack` 由制包方构建。`files` 显式包含两份 JS 和补丁，npm 另带清单。正式 npm 包、Release 压缩包和供直接安装的 Git 版本都必须交付预构建文件，不能要求用户运行编译命令。当前 `main` 忽略 `dist/`，直接取源码不能作为安装验收。无安装脚本或宿主改造。

### 1.2 可逆生命周期

宿主按 profile 应用补丁。需要服务的作用域用 Cordis `inject` 或 `ctx.inject`，区别于描述包依赖的 `dsh.client.inject`。Host 注册连接路由，Client 挂载会话槽和设置槽。保留 Cordis 对 `ctx.on`、槽和路由的注销链，异步 disposer 由所属作用域回收，不能重复登记或重复释放。

额外监听、编辑器根节点绑定、观察器、计时器、请求控制器、临时样式和订阅统一归属 `ctx.effect(setup)`，返回清理函数。React 视图卸载也释放本视图资源。重载、禁用、依赖消失或卸载时先作废代次、停止新请求，再 abort、清定时器、撤销订阅与 UI、清内存。重挂从 Idle 开始。NextCue 总开关关闭时仍保留设置入口供用户开启，DSH 禁用整包时连同设置入口一起撤销。持久记录的主动清除与运行期零残留分开验收。

## 2. 通信与信任链

### 2.1 传输选择（00 §4）

全部自定义入口使用 `ctx.connection.fetch.register`，`methods` 仅 POST，`path` 为下表精确绝对路径，`requestBody` 选有界 `buffered`。入站为小型 JSON，禁用无总量上限的 `streaming` 入站。出站预测由 `fetch(request)` 返回流式 `Response`，`Content-Type: application/x-ndjson`，其余为 JSON。响应禁止缓存。统一入口可复用宿主的 owner 校验和取消语义。当前不再开 RPC 副本。若将来改用 `ctx.connection.rpc.handle`，须显式检查 `peer.principal.kind === 'owner'` 和 endpoint 白名单。

| 精确 POST 路径（NextCue 自定义） | `NextCueApi` 请求 → 成功响应 | 约束 |
| --- | --- | --- |
| `/api/dsh-nextcue/v1/turn` | `TurnRequest` → `TurnAnchor` | 只返回关联标识，无会话文本。分 `running` 整句锚点与 `idle` 草稿快照。 |
| `/api/dsh-nextcue/v1/predict` | `PredictionRequest` → 逐行 `PredictionFrame` | 同一请求只走一条预测流。客户端不能指定 Prompt、模型、工具、价格或授权。 |
| `/api/dsh-nextcue/v1/settings` | `SettingsRequest` → `SettingsSnapshot` | 读投影，写入只接受 `line / local / privacy` 之一及当前 `policyRev`。 |
| `/api/dsh-nextcue/v1/models` | 可选 `sessionId` → `current / choices` | 只返回 provider、model 标识，不返回密钥、请求头或凭据。无可核实当前值时为 `null`。 |
| `/api/dsh-nextcue/v1/memory` | `MemoryRequest` → `MemorySnapshot` | 查看、编辑、开关、删除、按域或全部清除、更新历史白名单。项目由 Host 解析。禁止客户端写入证据和授权性质。 |
| `/api/dsh-nextcue/v1/feedback` | `FeedbackRequest` → `recorded` | 仅上报已展示候选的索引和动作，绑定原请求，不传原文。无隐式学习授权。 |
| `/api/dsh-nextcue/v1/stats` | `read / clear` → `Statistics` | 日、月统计。清除可重建统计不得重置有效预算账本。 |

Web 用同源 Fetch，带 `signal` 逐块读取 `response.body`。插件在开流前拒绝时使用非 2xx 和 `ApiFailure`，开流后使用 `error` 终帧。宿主准入错误不保证符合插件 JSON 形状，客户端只看状态并静默退出，不展示响应原文。`AsyncIterable` 表示解码后的帧序列。

### 2.2 按次准入与授权

1. **来源**。共享 `/api` 由宿主以 `auth: 'required'` 保护。先校验 Host 为可解析的回环、绑定 IP 或可信 authority，拒绝 `Sec-Fetch-Site: cross-site`。存在 Origin 时须为 HTTP(S) 且规范化主机和端口相符，拒绝 `null`、畸形及跨源。宿主允许缺 Origin 继续做身份校验，绝不能据此放宽认证。
2. **身份**。凭据须通过宿主认证，精确 Fetch 在分派时只放行 owner，回调只收 `Request`，没有可读取的 peer 参数。来源拒绝或非 owner 通常为 403，缺凭据通常为 401，认证提供方异常可为 503。禁止用回环、同源、`sessionId`、`viewId` 或进程内 `browserPeer` 代替身份。精确 Fetch 不继承 Gateway 的逐方法权限检查。
3. **请求**。再校验内容类型、字节和字段上限、请求结构、允许的操作与当前版本，拒绝未知字段。Host 按入口核对适用条件。预测须通过活动会话、轮次、项目、用户授权、当前模型和预算检查，配置读取不依赖活动会话。owner 不证明窗口焦点或允许外发。写操作按作用域串行，旧版本不得覆盖新设置。`policyRev` 为 Host 生成的不透明版本标识，设置、授权、偏好或关联失效时换代，冲突须重读。
4. **出站**。未授权草稿不离开 Client，Host 仍独立拒绝越权续写。按用途先排除未授权材料，再对所有入选文本做本地确定性 Secret Redaction，拼装后复核整份载荷。对话、工具摘要、草稿、偏好和反馈同样处理。API Key、Bearer、Cookie、私钥、含密连接串、`.env` 敏感赋值替换为 `[REDACTED_SECRET]`。不向开发者服务器中转，无遥测或广告，原文和密钥不进错误、日志、缓存键、统计。不给模型附带非必要会话标识。
5. **撤权**。先阻止继续取材与外发，取消在途任务并清相关缓存。客户端设置变更立即隐藏本地结果，其他视图重新激活时重读策略，渲染和采纳前核对本地版本，无法确认则放弃。不在按键处理中等待网络。跨窗口失效通知的时序待测。已外发的材料无法通过 abort 收回。

[Unverified] 需用受控接收端验证宿主中间件、适配器最终附加字段和脱敏。Electron 要单测相对 URL、Host/Origin、凭据和 owner 身份传递、分块/背压、断开取消。不得猜本地端口、关闭校验或绕过连接层。

## 3. 触发、事件抽取与并发

### 3.1 同视图、同轮次（00 §3.1–3.2、§6.1）

`PropsRuntime<'conversation.input.overlay'>` 提供当前 `sessionId`。每次活动编辑器挂载生成 `viewId`，观察 `useSession(s => s.running)`。Host 在准入后以 `ctx.sessions.get(id)` 取活跃实例。`SessionId` 只作类型标记，禁止从内存列表猜当前窗口。

**整句必须同时满足四项**。同一视图观察到 `running: true → false`，同轮 `turn/end` 的 `event.data.reason.kind === 'completed'`，该轮有未中断的 `assistant/message` 最终公开文本，输入框仍空。执行顺序如下。

1. 总开关、整句开关和必要上下文权限均开启，视图观察到运行态时才请求一次 `turn(phase=running)`。Host 用快照核实最新未闭合的 `turn/start`，按活跃会话实例、`data.turn` 和起始 `event.seq` 关联本轮，返回短期不透明 `turnId`。它是 NextCue 自有标识，不能假设 Client 有同名宿主字段。锚点只对原视图、会话和版本有效。
2. 同一视图转为空闲后，只有已拿到本轮锚点且可编辑空框才允许请求。晚于下降沿的锚点作废。Host 重新读取本轮，核对成功结束、未中断回复和没有后继轮。找不到对应开始、日志尚未收齐或顺序模糊时静默，不能倒查「最近成功轮」补位。代价是极短轮次可能漏报。
3. Host 在发起模型调用前按活跃会话实例与轮次原子去重自动触发，跨窗口也最多一次。初挂 idle、历史回放、切视图、取消、失败、阻塞、截断、中断、仅 `step/end`、仅工具或无公开回复均不补发。窗口切换及活动实例释放后原锚点失效。
4. 手动键不伪造完成边沿。按本轮严格整句条件，空框手动只允许重用同视图最近一次仍有效的成功边沿，`trigger: 'manual'` 与自动去重分开。已有草稿时手动可越过停顿、最小长度和去重门槛，仍须非空、末尾折叠、权限与模型预算有效。初挂空闲时手动空框的取舍留 Step 3 复核。

**草稿续写**。仅普通可编辑空闲态，开关和草稿权限都满足时，在最后一次有效输入后防抖 `800ms`（可调）。自动门槛为至少 3 个有效字符且与同视图上次请求有实质变化。草案按非空白字素计数，忽略纯空白变化，比较副本不改变原文或后缀空格。末尾折叠、焦点和选区在计时前及到期后都要成立。到期或手动时才请求 `turn(phase=idle)` 绑定稳定快照，Host 核实没有未闭合轮次并记录日志末端，返回的 `turnId` 不能充当成功边沿。发送草稿之前必须对比 `policyRev`，策略已变则先重读设置并丢弃本次请求。未获权限时不上传草稿或其摘要。

### 3.2 只读会话材料

- 活跃会话仅用 `await session.readEvents(fromSeq, toSeqExclusive)`。先记 `session.seq`，按半开区间有界读取，需要核对完整轮次时回溯至该轮开始。按 `event.seq` 去重，截断窗口不足以证明完成时停止。禁用 `eventAt / snapshotEvents / ownEvents`，不拿消息投影代替事件。`session/event` 只能作为失效通知，`session/disposed` 回收状态。恢复 seed 不产生成功边沿。
- `event.type` 判别类型。只有 `user/message` 的 `data.source.kind === 'user'` 才可提取用户表达、明确约束或比对实际发送。忽略注入、续跑和 `assistant/attempt`，不抽取私有推理、原始流或中断消息。`tool/call` 的 `callId` 配对 `tool/result` 的 `message.toolCallId`，只取必要进度和错误摘要，结果缺失标未知。工具文本不能授权。
- 项目键 `ProjectKey` 由实际 Host 数据根、profile 和 `ctx.workspaceRegistry.resolveBySession(session.id)` 返回的 `workspace.id` 组成。同目录不同 `WorkspaceId` 分开。归属不明时暂停项目记忆和历史读取。分叉继承区按 `inheritedEventCount / firstLiveSeq` 区分，不能把继承、撤回或压缩前记录自动归到已授权当前会话。
- 冷历史只取「同项目已确认归属 ∩ 用户明确授权 ID ∩ 本次用途允许」的记录。`ctx.sessionPersistence.list` 只在需要时取元数据。对核准 id 执行 `await ctx.sessionPersistence.open(id, 'read', { signal })`，从 `handle.read(offset, length, { signal })` 取必要 `.events`，用 `finally` 保证 `await handle.close()`。禁止全库扫正文、恢复会话或打开写句柄。合成中断闭合不算成功。本地历史分析授权不自动授权模型读取。

### 3.3 状态转换

| `PredictionState` | 进入条件 | 允许的下一步 |
| --- | --- | --- |
| `Idle` | 挂载、重置、无可展示候选 | 有效输入到 Debouncing，整句边沿或手动到 Requesting，已触顶到 BudgetPaused。 |
| `Debouncing` | 有效草稿变化，记录 revision | 重输重计时，到期复核后到 Requesting。失效回 Idle，手动取消计时。 |
| `Requesting` | 已绑定 guard，等待第一条完整候选 | 首条到 Streaming，`none` 回 Idle，失败到 Error，触顶到 BudgetPaused。 |
| `Streaming` | 第 1 条即见，已有候选即可采纳 | 追加不重选，`done` 到 Ready。用户可切换、忽略、采纳。错误或畸形终帧撤下预览。 |
| `Ready` | 流正常结束，或部分采纳后只保留已验证余文 | 切换不改草稿，完整采纳回 Idle，部分采纳更新余文，忽略到 Dismissed。 |
| `Dismissed` | Esc 或自行输入使已展示建议失效 | 同一触发不自动重放。新有效草稿到 Debouncing，新边沿或显式手动可重判。 |
| `Error` | 超时、断网、异常、解析失败或模型不可用 | 隐藏预览，释放按键，不自动重试。下一次有效触发重新判定。 |
| `BudgetPaused` | Host 确认预算达到限制 | 自动和手动均停发。周期切换或用户更改限额后由 Host 重判，解除后回 Idle，不补发旧请求。 |

**并发不变量**。每个视图仅保留一个当前请求。`RequestKey` 为 `requestId + viewId + sessionId + turnId + policyRev + draftRev`。`PredictionGuard` 另存精确 `draftSnapshot`、`originalSpan` 和 `AbortController`，三者都只留在 Client。整句从不携带草稿，续写仅允许显式的 `draft` 字段。`turn` 往返期间也须保留本地代次和快照，禁止用晚到锚点为新文本发请求。

- 每次渲染、切换、采纳前校验完整 key、当前请求身份、存活代次、焦点、原文和原 span。单独监听选区移动，光标离开又返回也作废。开始新轮、输入、失焦、切会话、IME、菜单、模型或授权变化、禁用、卸载都先使旧 guard 失效，再 abort 并撤下旧预览。旧回调不可清除新状态。
- 客户端取消 Fetch 和 reader。Host 把 `Request.signal`、截止时间、会话释放、撤权与作用域释放合并到同一控制器，传给准备与流消费。请求硬上限 `5000ms`，自定义只可缩短，不能由分块重置。即使上游仍排空也丢弃迟到结果。已发生的用量仍按调用记账。
- 完整采纳立即结束本次交互。部分采纳中止旧流，丢掉其他候选，保留选中项的原始 `index`、文本及 `consumed`（已插入的 UTF-16 码元数）。`selectedIndex` 引用原序号，不因数组缩短而重编号。仅在确认为本次插入的预期文本、revision 与位置后，为余文建立新的本地 guard。原请求的所有回包继续失效。不得因自身插入重新防抖或重复播出已采纳片段。

## 4. 模型调用、缓存和流

### 4.1 路由与思考（00 §3.3–3.4）

1. 跟随会话用 `ctx.agents.get(session.id)`，验证 `agent.session === session` 后调用 `agent.model.current()`，只复用 provider/model。不调用 `select`，不读可能滞后的 `requestHeader` 选路。找不到当前选择就静默。独立模式通过 `ctx.llm.listProviders()`、`await ctx.llm.listModels(provider)` 展示可选项，`resolveModelInfo(provider, model, signal)` 核实能力。启用或明确选定模型时展示外发对象，用户同意的 provider 写入 `privacy.authorizedProviders`。发起前重核授权与实际路由。跟随会话切到未获准 provider 时暂停并提示，不能沿用旧 provider 的许可。
2. 以 `ctx.llm.prepareCall(config, signal, configure)` 准备单次调用。必要字段 `provider, model`，可用 `temperature, maxTokens`。同步 `configure(controls, modelInfo)` 查找 `modelInfo.reasoning?.efforts` 中 `id === 'off'` 的**实际条目**，返回含该 `reasoningEffort` 的新控制项。不能在回调换路由、传通用 `thinking: false`、猜最低档或靠省略参数关思考。
3. 同时核对准备结果和适配器语义。00 的 DeepSeek 序列化在 off 时写禁用标记，其他适配器可能仅省略参数。没有 off 时只有已证实为非思考的模型才可直接走非思考路径。强制思考或无法确认时停止该路预测，提示 `reasoning_unconfirmed`。仅按用户明确批准的 `{ provider, fromModel, toModel }` 映射一次到同 provider 的已核实非思考轻量模型，重新准备并复核。失败静默，不跨 provider 回退。
4. 以 `for await` 消费 `call.stream({ ...call.config, messages, system, signal })`。不再修改准备后的控制项。消息仅含脱敏文本，省去 `tools / toolHistory`，不启动 Agent 步骤、不写回会话、不发送、审批或改变权限。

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

Host 先过滤元话术与近重复，续写按「草稿最长后缀 = 候选最长前缀」裁剪，裁空即丢弃，保留必要空格。`none` 为互斥零候选终帧，看到模型显式静默立即结束展示，所有候选被过滤也可发 `none`。已有候选后再见静默属于协议错误。正常有候选以 `done` 结束，`count` 必须等于已发条数。失败以 `error` 结束。三种终帧互斥，终帧后不再追加。缺终态、乱码、超限、`max-tokens / tool-calls / aborted / error` 都不能当成功，撤销未采纳预览，不回滚用户已插入的文字。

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
| `config/dsh-nextcue/<profile>/` | `local` 的自定义性能参数、分平台快捷键、暂停学习、卡片上限、预算与提醒。 |
| `data/dsh-nextcue/<profile>/` | `privacy` 的模式、逐项授权、获准 provider 与已许可模型映射，全局卡片，按 WorkspaceId 隔离的历史授权 ID、项目卡片和脱敏反馈，影响限额的持久账本。 |
| `state/dsh-nextcue/<profile>/` | 可重建的统计索引和汇总。清除时记录统计起点，不能从旧账本恢复已清除的展示记录。 |
| Host 会话内存 | `SessionMemory` 保留当前约束、任务进度与必要近轮投影。会话释放时清除，可从授权的活跃日志重建。草稿、候选、请求和 LRU 不写入持久配置。 |

从实际 Host 根和 `ctx.profileContext` 确认当前 profile。分别以 `dshPath({ category, dshHome }, 'dsh-nextcue', profile)` 解析独立目录，Host 自行创建。profile 与 WorkspaceId 作为安全编码后的独立路径段，禁止接收客户端路径或仅用工作目录归并。无法确认根或 profile 时拒绝跨域读写。全局仅指当前数据根和 profile 内通用表达习惯，项目仅用当前 WorkspaceId 工作规则，会话只用本轮所在会话。历史原文不跨项目。

### 6.1 缺省值与权限交集

- 已锁定 `800ms`、有效草稿 ≥ 3、硬截止 `5000ms`、最多 3 条、同类改写 ≥ 3、每域默认 15 条。草案采用标准隐私、跟随会话、均衡模式。总开关暂定关闭，用户开启后整句默认可用。续写、历史、学习、模型映射和预算默认未开。此选择避免未告知时发起后台推理，待 Step 3 复核。
- `sessionContext` 控制必要上下文。`globalPreferences / projectPreferences` 各自门控。严格模式草案禁用本地偏好、草稿、历史和反馈。标准及个性化都只能在明确授权范围内使用，切模式不自动增权。当前会话必要上下文不可用时不请求。
- 草稿须同时满足 `draftContinuation` 和 `draft`。历史须有 `historyAnalysis` 及当前项目白名单，送模型另需 `historyToModel`。行为学习需要 `feedbackLearning` 且未暂停，送模型另需 `feedbackToModel`。原始记录与已批准偏好分别受控，禁止借摘要绕过撤权。设置页在授权前说明后台请求、数据用途、目标服务商和关闭效果。本地存储不代表推理离线。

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

## 7. Client 契约与 Step 3 审校点（00 §6）

### 7.1 编辑器与采纳

1. 在可用的 Client 作用域按 `scope.slots.inject(slotName, () => scope.slots.register(options, View))` 挂载 `conversation.input.overlay`（list/session），使用独立 id。没有 `sessionId` 的新建页不寻找替代锚点。通过 `useInput` 观察 `draft / draftRev / phase / claim / occurrences / attachmentIds`，仅 `plain`、无 claim、可编辑且活动时工作。
2. Lexical `contentEditable` 位于同一 `[data-composer-card][data-composer-session]`。仅在卡片内定位 `[data-composer-input]`、`[data-input-scroll]` 和零高 overlay。镜像层只绘制灰字，跟随计算字体、行高、宽度、换行、内边距、滚动和缩放。不可截获指针、参与输入或修改 Lexical 节点。不能可靠定位就隐藏。预览和切换都不改草稿。
3. 请求时用 `inputActions.captureInsertion()` 存 `originalSpan = { start, end, draftRev }`。预览及按键时重新读取只用于比较。DOM 选区须真实存在、位于同一编辑器、已折叠且在文末。缺选区时捕获可能回落到末尾，移动选区也可能不变更 revision。`TokenSpan` 用 detect 坐标，引用芯片只占一个 `U+FFFC`，剪贴板投影的 `draft.length` 不能证明末尾。附件和芯片不得自动展开外发。不能验证坐标或安全纯文本时放弃。
4. 仅用户显式采纳可调用 `inputActions.insertText(text, originalSpan)`，返回 `true` 才记成功。拒绝时不改抓新 span 强插。禁止 `setDraft`、`submit`、合成发送键及任何自动发送路径。部分采纳按 `Intl.Segmenter(locale, { granularity: 'word' })` 切词，前导空白连首词，中文虚词向后合并，吸附紧随标点，余文 ≤ 3 字符则一并采纳。余文按 §3.3 重新绑定，必须保留原文、引用及可撤销性。

### 7.2 键位与让权

`DEFAULT_SHORTCUTS` 使用 DOM 键名，macOS 的 `Alt` 显示为 Option。按平台保存自定义组合，`null` 为解绑。仅对当前编辑器根做可撤销处理。Web `ShortcutRegistry` 对裸 Tab、Esc、单修饰方向键及不同平台的组合有限制，不能全局抢键。`ctx.shortcuts.describeBinding` 的问题与冲突只作辅助。禁止将发送键重绑为预测。

| 优先级（由高到低） | 行为 |
| --- | --- |
| IME | 查 `data-composer-composing` **属性存在性**、组合事件、`event.isComposing`、229、组合结束后的迟到按键。选字时不拦截、不请求，结束后按新草稿重判。 |
| 菜单、claim、弹窗 | 确认 `actx = scope.sessions.scope(sessionId)` 后取 `scope.inputTriggers.sessionOf(actx).menu`，订阅 `subscribe` 并读 `getSnapshot()`。`open` 含 pending，`/`、`@` 等菜单优先。状态不明、失焦、已消费或有 claim 则让权。不要猜其他弹窗有 `open` 或调用 `dismiss()`。 |
| 宿主运行及提交 | 运行中 Esc 一律让给原生停止。保留 Enter、Ctrl/Cmd+Enter、AltGraph、正常编辑和无候选时的原有行为。 |
| 预测 | Tab 完整采纳，Windows/Linux Ctrl+→、macOS Option+→ 部分采纳，Alt+↓ / ↑ 仅在多条时切换，Esc 隐藏有效预览。Ctrl+Alt+Enter 手动请求单独做安全校验。仅确定有适用操作才处理，不抢焦点。 |

### 7.3 设置与冲突

只注册一个 root/list `settings.section`，独立 id、动态标签、`locale`，通过 owner 的 `close()` 退出。常用项先展示，高级项折叠。用宿主主题变量（如 `--dsw-alias-label-tertiary`）、编辑器计算样式和 `body[data-ds-dark-theme]`。通过 `ctx.locale.register` 及 `ctx.locale.bind` 提供 zh/en，预测语言跟随用户实际表达。

| 单页分区 | 绑定内容 |
| --- | --- |
| 常规 | 总开关、整句、续写、延迟、候选上限，显示保存失败或只读状态 |
| 模型与性能 | 当前/独立模型、四档性能、高级参数、思考不可确认与映射许可 |
| 个性化 | 全局和当前项目卡片、来源、开关、编辑、暂停学习与清除 |
| 快捷键 | 分平台键位、冲突与解绑 |
| 用量与预算 | 日/月、四类明细及分母、待定、Token、未知费用、提醒和暂停 |
| 隐私与数据 | 三种模式、逐项权限、历史 ID 范围、外发服务商和清理影响 |
| 关于 | 版本、文档、GitHub 和反馈入口，未发布前不编造地址 |

只读冲突信号限定为获准的 `ctx.remote.pluginInventory.list()` 和 `ctx.slots.entriesOfSlot('conversation.input.overlay')`。前者看 `moduleName / entryId / enabled / fiberPhase`，后者看有效项 `module / options.id`，排除自身。对照 00 §6.4 中两个独立预测包和 Codex UI composer。只报告可能冲突及依据，允许关闭 NextCue 自身。清单缺失、无权限或加载中标未知，普通菜单、仅安装主题或已登记槽不证明正在预测。禁止调用第三方私有状态或协调接口、修改其他插件、阻塞聊天。

## 8. 交叉评审与后续取证

[Static] Step 3 由 Antigravity 评审并决定最终冻结，重点见 [本轮交接](../handoff/phase-arch-codex.md)。协议字段变更需同步类型、文档与交接首部。评审完成前不进入 Phase 1。

[Unverified] 按 00 §8 分阶段取证。Web 首测优先 AC-01～03、05、08、12，验证安装一次、完成只触发一次、失败/恢复零误触发、首条可见、采纳可撤销、零自动发送和零工具执行、禁用恢复原样。其余按 AC-04、06～07、09～11 验证草稿、键位、隔离、模型、用量、主题与平台。AC-13 离线 Eval 和授权真实样本分开记录。1.5 秒为目标，记录完成到第一条可见的耗时、模型、网络与样本量。
