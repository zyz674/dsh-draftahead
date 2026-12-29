# Phase arch Handoff (Antigravity)

> **[Static] 共享契约最终冻结 · [src/shared/contracts.ts](../../src/shared/contracts.ts) 变更清单与影响范围**
>
> **状态声明：共享契约已最终冻结，Codex 可直接接棒进入 Phase 1 核心引擎研发。**
>
> 本次在 Step 2 草案基础上修订以下 4 处契约缺口（影响 **Host、Client、Core 与单测**，零 Phase 1 业务实现）：
> 1. **授权与思考降级结构化错误上下文**：
>    - `FAILURE_CODES` 新增 `'provider_unauthorized'`，导出 `ROUTE_FAILURE_CODES = ['provider_unauthorized', 'reasoning_unconfirmed']` 与 `RouteFailureCode`；
>    - 新增 `ModelRefSchema` 与 `ApiFailureSchema`：`ApiFailure` 与 `PredictionFrame(type: 'error')` 对 `provider_unauthorized` / `reasoning_unconfirmed` **强制要求**最小只读路由 `{ route: ModelRef }`（仅 `{ provider, model }`，严格拒绝密钥或多余字段），其余错误码严禁携带 `route`；
>    - `PredictionState` 的 `Error` 分支改为 `({ state: 'Error' } & ApiFailure)`，便于前端直接按 `route` 引导一键授权或同服务商映射。
> 2. **模型能力只读元数据**：
>    - 新增 `REASONING_OFF_STATES = ['supported', 'unconfirmed', 'none']`、`ReasoningOffState`、`ModelChoiceSchema` 与 `ModelChoice`（`{ provider, model, label?, reasoningOff }`）；
>    - `NextCueApi.models.response` 从 `{ current: ModelRef | null; choices: ModelRef[] }` 升级为 `{ current: ModelChoice | null; choices: ModelChoice[] }`（结构兼容 `ModelRef`，同时支撑「模型与性能」与同服务商非思考轻量模型映射筛选）。
> 3. **历史会话可选摘要列表**：
>    - 新增 `HistorySessionSummarySchema` 与 `HistorySessionSummary`（`{ id, title?, updatedAt? }`，`z.strictObject` 严禁正文/消息字段）；
>    - `MemorySnapshot` 新增可选字段 `availableHistorySessions?: HistorySessionSummary[]`（仅项目域返回同工作区只读元数据，支撑白名单勾选 UI）。
> 4. **手动空框触发专用轮次锚定相位**：
>    - 新增 `TURN_PHASES = ['running', 'idle', 'latest_completed']`、`TurnPhase` 与 `TurnRequestSchema`；
>    - `TurnRequest.phase` 扩展支持 `'latest_completed'`（仅用于用户显式按下手动快捷键的空框整句触发，Host 签发 manual-only `turnId`，严禁复用于自动完成触发 `trigger: 'completed'`）。

---

## 1. 本次完成内容

- [Static] **补齐 4 处前后端契约缺口并最终冻结 [src/shared/contracts.ts](../../src/shared/contracts.ts)**：完成 `provider_unauthorized` + `route` 错误上下文、`ModelChoice` 能力元数据、`HistorySessionSummary` 历史白名单摘要、`TurnPhase('latest_completed')` 手动空框锚点，以及严格模式锁定 `globalPreferences: false, projectPreferences: false` 的产品理由确认与首次安装默认关闭引导方案定稿。
- [Static] **定稿 Lexical `contentEditable` 多行灰字镜像层（[01-architecture-and-contracts.md §7.1](../spec/01-architecture-and-contracts.md)）**：结合 `00-dsh-interface-spec.md` §6.1（零高 `[data-composer-overlay]`、无原生光标像素 API、`U+FFFC` 芯片），敲定卡片内严格查找、`scrollEl` 视口裁剪壳、空框整句原生占位符防重叠方案、三层零变更 `Range.getClientRects()` 光标定位 + `text-indent` 首行缩进多行换行、超界/错位安全隐藏（Safe Hide）、动态同步观察器、浅/深主题变量、`aria-hidden="true"`，以及部分采纳后 `pendingSelfInsert` 无缝重绑流转（保留原 `selectedIndex` 与 `consumed`、中止旧流防复活、屏蔽自身 `insertText` 防抖与闪屏）。
- [Static] **定稿输入法、原生菜单与三平台快捷键矩阵（§7.2）**：锁定五重中文 IME 联合判别（含 `hasAttribute('data-composer-composing')` 存在性与 `compositionend` 后 `50ms` 迟到键保护窗）、`scope.sessions.scope(sessionId)` + `inputTriggers.sessionOf(actx).menu`（含 pending）+ `claim` 让权、运行中 `Esc` 无条件让给原生停止、空候选 `Tab` 与单候选 `Alt+↓/↑` 让权、发送键与 `AltGraph` 禁区、Lexical 根节点更换的 `MutationObserver` 自动解绑重绑，以及三平台自定义键位冲突与解绑规则。
- [Static] **定稿 7 分区单页 `settings.section` 与只读冲突提示（§6.1、§7.3）**：明确常用/高级折叠信息架构、无 `sessionId` 打开设置页时的全局/项目与历史白名单降级交互、数据外发透明告知、未知费用/用量/采纳率统一展示 `未知 / Unknown`（绝不显示 `0`、`¥0`、`$0`）、`canEditLine: false` 行配置只读态，以及仅允许关闭 NextCue 自身的只读同类插件冲突横幅。
- [Static] **加固前端打包配置（[build.mjs](../../build.mjs)）与导入边界（§1.1）**：浏览器构建显式锁定 `jsx: 'transform'`，并在 `factory(require)` banner 补充 `const exports = module.exports;`；明文约束 `src/client/**` 对 `src/shared/contracts.ts` 仅允许 `import type`，严禁值导入导致 `zod` 打入 `dist/client.js`。
- [Static] 未编写任何 Phase 1 业务功能代码，Host 与 Client 的 `apply` 保持空入口。

## 2. 改动文件与契约变更

| [Static] 文件 | 改动摘要 |
| --- | --- |
| [src/shared/contracts.ts](../../src/shared/contracts.ts) | **有变更（见首部高亮清单）**：新增 `ModelRefSchema`、`REASONING_OFF_STATES`、`ModelChoiceSchema`、`TURN_PHASES`、`TurnRequestSchema`、`ROUTE_FAILURE_CODES`、`ApiFailureSchema`、`HistorySessionSummarySchema`；扩展 `FAILURE_CODES`、`PredictionFrameSchema`、`PredictionState(Error)`、`MemorySnapshot.availableHistorySessions`、`NextCueApi.models.response`。 |
| [docs/spec/01-architecture-and-contracts.md](../spec/01-architecture-and-contracts.md) | 升级为 Step 3 交叉评审定稿（契约冻结版），补齐前端导入边界、手动空框 `latest_completed`、部分采纳重绑状态流转、首次启用体验与严格模式锁定理由、无 `sessionId` 设置页交互、Lexical 多行灰字镜像层、IME/菜单/三平台键位矩阵及 7 分区单页设置规范。 |
| [build.mjs](../../build.mjs) | 浏览器构建显式锁定 `jsx: 'transform'`，banner 增加 `const exports = module.exports;`。 |
| [tests/scaffold.test.mjs](../../tests/scaffold.test.mjs) | 补充 `build.mjs` `jsx: 'transform'` 与 `dist/client.js`（含 `const exports = module.exports;`、不含 `react/jsx-runtime` 与 `zod`）静态断言，以及 2 组新契约单测（覆盖 `provider_unauthorized`/`reasoning_unconfirmed` 路由上下文、`HistorySessionSummarySchema` 防正文泄漏、`ModelChoiceSchema` 与 `TurnRequestSchema`）。 |
| [docs/handoff/phase-arch-antigravity.md](phase-arch-antigravity.md) | 本交接报告。 |

## 3. 四级验证证据

- `[Real DSH]` 无。本阶段为 Step 3 架构评审与契约冻结，未启动 DSH 进程、未安装插件或执行浏览器实测。
- `[Auto Test]` Windows，Node `v22.23.2`、npm `10.9.8`。执行 `npm test`（内含 `npm run build`）：**8/8 全部通过，0 失败，0 跳过**。新增覆盖：
  - `dist/client.js` 含 `const exports = module.exports;`、无 `react/jsx-runtime`、无 `zod`，且 `build.mjs` 锁定 `jsx: 'transform'`；
  - `ApiFailureSchema` 与 `PredictionFrameSchema(error)` 对 `provider_unauthorized` / `reasoning_unconfirmed` 强制校验 `route: ModelRef` 并拒绝多余字段（如 `apiKey`），同时拒绝一般错误码携带 `route`；
  - `HistorySessionSummarySchema` 拒绝正文泄漏字段（如 `content`）与纯空白标题；
  - `ModelChoiceSchema` 校验 `reasoningOff` 三态并拒绝多余敏感字段（如 `headers`）；
  - `TurnRequestSchema` 校验 `running / idle / latest_completed` 三相位。
- `[Static]` `npm run typecheck`（`tsc --noEmit`，strict + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` + `verbatimModuleSyntax`）零报错通过。
- `[Unverified]` 真实 DSH `0.4.0-rc.1` 环境下空框原生 `conversation.input.placeholder` 与 `[data-composer-overlay]` 的层叠关系、Lexical 内联引用芯片（`U+FFFC`）精确坐标映射、中文输入法 `50ms` 迟到键窗口、`Ctrl+Alt+Enter` 三平台零误发、Electron 传输与撤权时序均待 Phase 1/2 真机实测取证。

## 4. 已知风险 / 未解决问题

- `[Static]` **前端复用共享常量时的零依赖拆分时机**：当前 `src/shared/contracts.ts` 顶层引入 `zod`，故前端仅允许 `import type`。Phase 1/2 当 Client 需要共享 `PATHS` / `LIMITS` / `DEFAULT_SHORTCUTS` 等运行时常量时，Codex 与 Antigravity 须将其抽离至无 `zod` 依赖的纯常量模块（并注意兼顾 `tsconfig.json` 与 Node 22 直接执行 `.test.mjs` 的扩展名解析），保持 `tests/scaffold.test.mjs` 中「`dist/client.js` 不含 `zod`」门禁持续为绿。
- `[Unverified]` **空框灰字与原生 Placeholder 视觉重叠**：方案已预留可逆 `:has([data-nextcue-empty-ghost])` 局部样式策略，但原生占位元素精确 DOM 选择器须在 Phase 1 真实 DSH Web UI 中核实；绝不采用盖住闪烁光标的不透明遮罩或直接修改 Lexical 节点。
- `[Unverified]` **含内联引用芯片（`occurrences.length > 0`）的草稿续写**：因 `TokenSpan`（`U+FFFC`）与剪贴板 `draft` 坐标及像素宽度不等价，v1 先采用安全让权策略，待 Phase 2 真机核验后再决定是否扩展。
- `[Unverified]` **`Ctrl+Alt+Enter` 在 macOS / Linux Web 与桌面端的实际行为**：静态源码确认 DSH `keymap.ts` 遇到 `Alt` 会退出提交分支，但仍须分平台实测确认无系统拦截且绝对零误触发送。

## 5. 下一位 Agent 接手清单

**请用户启动 Codex 接棒进入 Step 4（Phase 1：核心预测 Host/Core 引擎 + 自动化测试）。** 共享契约与架构文档已最终冻结，Codex 可严格对照 [src/shared/contracts.ts](../../src/shared/contracts.ts)、[01-architecture-and-contracts.md](../spec/01-architecture-and-contracts.md) 与 [02-runtime-llm-prompts.md](../prompts/02-runtime-llm-prompts.md) 执行：

1. **Host 插件入口与生命周期**：在 `src/host/index.ts` 实现 Cordis 挂载、依赖注入、`ctx.effect()` 卸载清理及精确 POST 路由（`ctx.connection.fetch.register`，`buffered` 入站 + owner 准入与请求体/字段严格校验）。
2. **`/turn` 三相位锚定与 `/predict` 整句管线**：
   - 实现 `phase: 'running'`（实时边沿整句锚点，支持 `trigger: 'completed'` 且跨窗口原子去重）与 `phase: 'latest_completed'`（手动空框专用，签发 manual-only `turnId` 并严禁复用于 `trigger: 'completed'`）；`phase: 'idle'` 供后续草稿续写使用。
   - 实现 `SessionEvent` 只读上下文与明确约束抽取（仅采信 `source.kind === 'user'`，跳过私有推理与中断消息）及本地确定性 Secret Redaction（`[REDACTED_SECRET]`）。
3. **模型调用与结构化错误反馈**：
   - 实现跟随会话路由（`agent.model.current()`）、`ctx.llm.prepareCall` 显式查找 `off` 档关闭思考与 `5000ms` 硬超时取消。
   - 当目标服务商未在 `privacy.authorizedProviders` 时返回 `provider_unauthorized` + `{ route: { provider, model } }`；当无法确认关闭思考且无有效同服务商映射时返回 `reasoning_unconfirmed` + `{ route: { provider, model } }`。
   - 实现 `/models` 返回 `ModelChoice`（含 `label?` 与 `reasoningOff: 'supported' | 'unconfirmed' | 'none'`）及 `/settings` 最小读写投影（含 `canEditLine` 与 `policyRev`）。
4. **NDJSON 流式协议与并发守卫**：
   - 严格区分 DSH `StreamChunk`、`ModelLine`（`{"c":...}` / `{"none":true}`）与 `PredictionFrame`，首条有效候选即推，去重与去元话术过滤，完整 `RequestKey` 回传，断开/超时/撤权合并 `AbortController`。
5. **自动化测试**：补充 Phase 1 单元测试（覆盖流式解析、跨块中文、`{"none":true}`、`provider_unauthorized`/`reasoning_unconfirmed` 路由回包、`latest_completed` 禁止用于自动触发、Secret Redaction、超时静默与撤权中止），确保 `npm run typecheck && npm test` 全绿后交棒 Antigravity 进入 Step 5（Phase 1 UI + 真实 DSH 浏览器实测）。
