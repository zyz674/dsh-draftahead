# Phase 1 Handoff (Antigravity)

> **[Static] `src/shared/contracts.ts` 变更状态：无变更。**
> 本次严格遵守 Step 3 冻结契约与构建红线：未修改 `src/host/`、`src/core/`、`src/shared/`、`build.mjs`、`cordis.patch.yml` 与 `tests/scaffold.test.mjs`；所有 Client 运行时常量仅从 `src/shared/constants.ts` 导入，对 `src/shared/contracts.ts` 仅使用 `import type`；`dist/client.js` 保持零 `zod`、零 `react/jsx-runtime`、单次宿主 `require("react")`。

---

## 1. 本次完成内容

- `[Static]` **Client 零 Zod 运行时基础设施（`src/client/react.ts`、`dsh.ts`、`guards.ts`、`ndjson.ts`、`api.ts`、`i18n.ts`、`store.ts`）**：
  - 通过 `src/client/react.ts` 集中单点导入 `react`，确保 `dist/client.js` 仅调用一次宿主 `require("react")` 且所有 `.tsx` 均编译为 `React.createElement`；
  - 实现零第三方依赖的 `guards.ts` 与增量 UTF-8 流式解码器 `ndjson.ts`（跨单字节中文分块安全解码、严格核验 6 字段 `RequestKey`、按 `index` 顺序接收候选、互斥终帧 `done`/`none`/`error` 校验、缺终帧/乱码/中止立即 `reader.cancel()`）；
  - 实现同源精确 `POST` 客户端 `api.ts`（显式组装 `/predict` 载荷，绝不混入 `TurnAnchor.phase` 或草稿字段；对宿主非 JSON 认证错误静默返回 `failure: null` 且绝不展示响应原文）；
  - 实现插件作用域 `NextCueClientStore`：维护内存态活跃 `lastActiveSessionId`（卸载清空）、跨视图设置失效广播、`enableAndAuthorizeProvider` 严格串行写入（`privacy` → 新 `policyRev` → `line.enabled = true`）、`409 stale` 重读与 Host Loader 重载恢复，以及 `(sessionId, code, provider, model)` 每会话/路由至多一次提示去重。
- `[Static]` **`conversation.input.overlay` 整句预测视图（`src/client/keymap.ts`、`overlay-controller.ts`、`OverlayView.tsx`、`styles.ts`）**：
  - 按官方 `0.4.0-rc.1` 范式通过 `slots.inject('conversation.input.overlay', () => slots.register({ id: 'nextcue-overlay', ... }))` 挂载，并接入 `scope.sessions.scope(sessionId)` 与 `scope.inputTriggers.sessionOf(actx).menu`（含 `pending` 态）及卡片内 `[data-trigger-menu]`；
  - 仅在 `line.enabled && line.nextMessage && privacy.permissions.sessionContext && phase === 'plain' && !claim && draft === ''` 满足时工作；每次挂载生成 `viewId`，观察 `useSession(s => s.running)`，运行态请求 `POST /turn(phase: 'running')`，仅在本视图实际观察到 `running: true → false` 边沿且拿到未晚于下降沿的本轮锚点时自动触发 `POST /predict(mode: 'next_message', trigger: 'completed')`；支持 `Ctrl+Alt+Enter` 空框手动触发（优先复用同视图实时锚点，否则 `phase: 'latest_completed'` + `trigger: 'manual'`，绝不用于自动触发）；
  - 严格限定在 `overlayEl.closest('[data-composer-card]')` 内查找 `[data-composer-input]` 与 `[data-input-scroll]`，配 `MutationObserver` 跟踪 Lexical 根节点更换并自动卸载旧监听、作废旧 guard、重绑新节点；`config.line.enabled === false` 时彻底卸载编辑器键盘与观察器监听；
  - 完整实现编辑器作用域 capture 阶段 `keydown` 让权矩阵：五重中文 IME 防护（`hasAttribute('data-composer-composing')` + 本地组合标志 + `event.isComposing` + `229/Process` + `compositionend` 后 `50ms` 迟到键窗口）、原生 `/` `@` 菜单与 `claim` 让权、运行中 `Escape` 无条件让给原生停止、所有发送键（`Enter`/`Shift+Enter`/`Ctrl+Enter`/`Meta+Enter`）与 `AltGraph` 绝不拦截、空预览时 `Tab`/`Escape` 彻底让权；
  - `Tab` 完整采纳严格复核同编辑器、焦点、折叠选区、原 `originalSpan` 与 `draftRev`，仅调用 `inputActions.insertText(text, originalSpan)`（`dsh.ts` 甚至在类型层剔除了 `setDraft` 与 `submit`）；`Alt+↓/↑` 支持多候选切换不改草稿，`Esc` 忽略，打字/失焦/选区变动/切会话/新轮/撤权立即撤下预览并 abort Fetch 与 reader；
  - 核实并落地官方 `0.4.0-rc.1` 原生占位符防重叠方案：通过 `ctx.effect()` 注入可逆局部样式 `[data-composer-card]:has([data-nextcue-empty-ghost="true"]) [data-composer-placeholder] { opacity: 0 !important; visibility: hidden !important; }`，零宿主 DOM 修改、不遮挡闪烁光标、预览消失或卸载即刻恢复；
  - 对开流前与流内 `provider_unauthorized` / `reasoning_unconfirmed` 展示不抢焦点轻量 `role="status"` 提示条，点名具体 `provider / model` 引导前往「设置 → NextCue」。
- `[Static]` **最小 Phase 1 `settings.section` 启用与授权页（`src/client/SettingsView.tsx`、`src/client/index.ts`）**：
  - 通过 `ctx.effect(() => locale.register('dsh-nextcue', { zh, en }))` 注册中英文基础文案，并挂载单页 `settings.section`（`id: 'nextcue'`）；
  - 提供顶置数据外发透明说明、读取 `/settings` 与 `/models`（携带 `lastActiveSessionId`）展示当前会话服务商/模型与 `reasoningOff` 三态、一键「启用并授权当前服务商」串行引导、总开关与整句开关、服务商授权/撤销、`reasoning_unconfirmed` 时的同服务商非思考/可关思考模型映射授权入口，以及 `canEditLine: false` 只读态、`409 stale` 重读提示和失败报错。
- `[Auto Test]` **补充前端纯逻辑与前后端联调单测（`tests/unit/client.test.mjs`）**：覆盖 NDJSON 单字节中文流与 6 字段校验、中止取消、五重 IME 与菜单/空候选/发送键让权、真 Host `fixture()` 端到端自动边沿/晚到锚点丢弃/手动 `latest_completed`/`Tab` 仅调 `insertText`（零 `setDraft`/`submit`）/失焦中止/路由提示去重、串行启用、`canEditLine: false`、`409 stale` 重读与 Loader 重载恢复，以及构建产物 `dist/client.js` 生命周期零残留测试。

---

## 2. 改动文件与契约变更

| 证据 | 文件 | 变更摘要 |
| --- | --- | --- |
| `[Static]` | `src/client/react.ts` | 集中单点 `import React from 'react'`，保证宿主 `require('react')` 仅执行一次。 |
| `[Static]` | `src/client/dsh.ts` | 经核验的 `0.4.0-rc.1` Client 槽位、输入动作（不含 `setDraft`/`submit`）、`locale`、`inputTriggers` 结构类型。 |
| `[Static]` | `src/client/guards.ts` | 零 Zod 轻量响应与 6 字段 `RequestKey` 帧校验守卫。 |
| `[Static]` | `src/client/ndjson.ts` | 增量 UTF-8 NDJSON 流解码器与严格终帧/取消状态机。 |
| `[Static]` | `src/client/api.ts` | 同源精确 `POST` 客户端与非 JSON 认证错误静默退出处理。 |
| `[Static]` | `src/client/i18n.ts` | Phase 1 中英文词典（`dsh-nextcue`）与回退翻译器。 |
| `[Static]` | `src/client/keymap.ts` | 编辑器作用域五重中文 IME 保护、菜单/运行中 `Esc`/发送键/空预览让权矩阵。 |
| `[Static]` | `src/client/store.ts` | 跨视图设置缓存、活跃 `lastActiveSessionId`、串行启用、Loader 重载 `409 stale` 恢复与提示去重。 |
| `[Static]` | `src/client/overlay-controller.ts` | 可单测的整句预测状态机、`running: true -> false` 边沿与 `Tab` 受版本保护采纳控制。 |
| `[Static]` | `src/client/styles.ts` | 归属 `ctx.effect()` 的可逆样式（含 `[data-composer-placeholder]` 防重叠规则）。 |
| `[Static]` | `src/client/OverlayView.tsx` | `conversation.input.overlay` 灰字镜像、Lexical 根节点更换重绑与轻量状态提示条。 |
| `[Static]` | `src/client/SettingsView.tsx` | Phase 1 最小启用、服务商授权、只读提示与同服务商映射设置页。 |
| `[Static]` | `src/client/index.ts` | 注册 `locale`、`settings.section('nextcue')`、`conversation.input.overlay('nextcue-overlay')` 与清理链。 |
| `[Static]` | `tests/unit/client.test.mjs` | 新增 7 组 Client 单元测试与真实 Host 联调集成测试。 |
| `[Static]` | `package.json`、`package-lock.json` | 仅添加开发期类型依赖 `@types/react@19.1.8`（零运行期打包产物影响）。 |
| `[Static]` | `docs/handoff/phase-1-antigravity.md` | 本交接报告。 |

- **`src/shared/contracts.ts` 是否有变更**：**无**（未修改 `src/shared/`、`src/host/`、`src/core/` 任何文件）。

---

## 3. 四级验证证据

### `[Real DSH]`
- **测试环境**：Windows 11、Node `v22.23.2`、官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI（独立干净隔离 `DSH_HOME = D:\NextCue\.tmp\dsh-rc1-home`，未修改个人 `~/.dsh`），通过 `npm pack` 预构建产物 `dsh-nextcue-0.0.0-arch.0.tgz` 安装至隔离 `web` profile 并经官方 `cordis.patch.yml` 自动挂载。模型后端为本地受控 DeepSeek Messages SSE 接收端（`DEEPSEEK_BASE_URL=http://127.0.0.1:4199/anthropic`、`DEEPSEEK_API_KEY=sk-synthetic-local-test-only`，用于可审计出站载荷核验，**不代表云端真实延迟或计费**）。
- **真机浏览器全链路验收（`http://127.0.0.1:4188`，`0` 条控制台报错，宿主校验最终截图：`C:/Users/lenovo/.gemini/antigravity/brain/770c30e7-e7af-49dd-ad93-6ef9d6eddb69/browser_evidence/c2066b3a-525d-4045-a4fa-167a50437ccd/final_step_100.png`）**：
  1. **初装零外发与设置页一键启用**：初载入仅发起 `POST /api/dsh-nextcue/v1/settings -> 200 OK`（`line.enabled: false`、`authorizedProviders: []`、`canEditLine: true`）。禁用状态下完成第 1 轮真实对话（含合成测试密钥 `sk-testSyntheticKey...`），受控接收端确认**零** `nextcue` 外发请求、输入框无灰字。打开「设置 → NextCue 智能预测」可见顶置数据外发透明说明、自动识别当前会话 `deepseek-official · DeepSeek-V4.1-Flash`（`reasoningOff: supported`）；点击「启用并授权当前服务商（deepseek-official）」后，依次完成 `privacy` 持久化（落盘 `data/dsh-nextcue/web/privacy.json`）与 `configEditor.edit` 更新 `profiles/web/cordis.patch.yml`（保留宿主 `ui-settings-general` 配置键，仅写入 `nextcue` 行）；观测到 `line` 写入触发 Host Loader 重载产生 1 次 `409 Conflict`，Client 自动重读恢复为已启用态并无误报。
  2. **初挂空闲零误触、手动空框、自动边沿与防重叠**：返回已有 1 轮完成记录的空闲对话未自动触发；聚焦空框按 `Ctrl+Alt+Enter` 立即显示第 1 条中文候选灰字，`.nextcue-multi-badge` 显示 `1/2`，原生 `[data-composer-placeholder]` 被可逆样式完全隐藏（零重叠），`Alt+↓` 切换至 `2/2` 不改草稿，`Esc` 忽略后原生占位符恢复。发送第 2 条消息并在焦点保持在输入框时，AI 完成回复后约 **`16ms`**（受控本地接收端）自动触发且仅触发 1 次整句预测。
  3. **`Tab` 采纳零自动发送与撤销**：按 `Tab` 后灰字转为 Lexical 可编辑草稿，等待 1.5s 确认对话轮次未增加、无新请求、零自动发送与零工具调用；按 `Ctrl+Z` 完整撤销回空框。打字 `你好` 及 `insertText("测试")` 均立即隐藏灰字；输入 `/` 正常弹出 DSH 原生 `[data-trigger-menu]` 命令菜单且无灰字干扰。
  4. **出站载荷脱敏与思考关闭核验（受控本地接收端日志 `mock-llm-log.jsonl`）**：全部 4 次真实 DSH `DeepSeekAdapter` 发出的 `nextcue` 请求均核实为 `model: "deepseek-flash"`、`thinking: {"type": "disabled"}`、`output_config: null`、`max_tokens: 200`、`hasTools: false`、`hasRawSyntheticSecret: false`、`hasRedactedPlaceholder: true`（合成密钥已被替换为 `[REDACTED_SECRET]`）。
  5. **真实 DSH `http-bridge` 安全边界与卸载零残留**：对 `http://127.0.0.1:4188/api/dsh-nextcue/v1/settings` 实测无凭据返回 `401 unauthorized`，伪造 `Host: evil.example:4188`、`Origin: https://evil.example`、`Sec-Fetch-Site: cross-site` 均返回 `403 forbidden`。在设置页关闭总开关后，快捷键无反应、第 3 轮普通聊天正常完成且受控接收端零 `nextcue` 请求。从隔离 profile 卸载 `dsh-nextcue` 后重检 `dsh web --dump-config` 确认 `has_nextcue_after_uninstall=False`，带有效登录 Cookie 访问 `/api/dsh-nextcue/v1/settings` 返回 **`404`**，零残留。

### `[Auto Test]`
- Windows，Node `v22.23.2`、npm `10.9.8`。执行 `npm run typecheck && npm test`：**51/51 全部通过（0 失败、0 跳过、0 取消）**，包含原 8 项脚手架门禁 + 36 项 Core/Host 单测 + 新增 7 项 Client 纯逻辑与真 Host 集成单测。
- 打包门禁持续通过：`dist/client.js`（110.0 KB）不含 `zod`、不含 `react/jsx-runtime`，且 `require("react")` 仅执行 1 次、零 `node_modules` 打入前端包。

### `[Static]`
- `npm run typecheck`（`tsc --noEmit`，strict + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` + `verbatimModuleSyntax`）零报错。
- `npm pack --dry-run --ignore-scripts` 仅包含 `cordis.patch.yml`、`dist/client.js`、`dist/host.js`、`package.json` 四份文件（154.5 KB gzipped）。
- 未发现任何 Host 侧接口或鉴权缺陷；实测中 `src/host/http.ts`、`settings.ts`、`turns.ts`、`models.ts`、`predict.ts` 均与真实 DSH `0.4.0-rc.1` `http-bridge` 及 `configEditor` 契合。

### `[Unverified]`
- **真实云端模型实测**：云端 DeepSeek / OpenAI 真实网络首字延迟（1.5s 目标）、真实模型输出是否偶尔夹带空行/围栏/格式偏差、以及真实 Token 用量与账单价格尚未验证（本次仅使用本地受控 DeepSeek 协议接收端验证链路与载荷）。
- **操作系统原生中文输入法（微软拼音 / 搜狗 / 微信输入法）实机按键时序**：五重 IME 防护逻辑与 `50ms` 保护窗已由 `[Auto Test]` 验证，浏览器内验证了非 ASCII `insertText("测试")` 隐藏灰字，但真实 OS IME 候选框选字与迟到 `Enter`/`Tab` 键仍待人工在真实桌面与 Web 环境实测。
- **截图巡检后的两处 CSS 微调视觉复检**：根据真机截图将 `.nextcue-multi-badge` 调整为贴合卡片右上边缘外侧（避免长单行灰字与角标重叠）并为 `.nextcue-btn` 增加 `white-space: nowrap`（防止窄屏下「刷新状态」折行）；该微调已通过 `[Static]` 与 `[Auto Test]`，待下轮真机顺带复看视觉效果。
- **桌面 Electron 载体、macOS / Linux、明暗主题切换与双窗口并排实测**均待后续阶段分平台取证。

---

## 4. 已知风险 / 未解决问题

- `[Real DSH]` **`configEditor.edit` 写入 `line` 触发 Host Fiber 重载导致一次 `409 stale`**：在真实 `dsh-v0.4.0-rc.1` 中，通过设置页修改 `line.enabled` 时，Host 的 `configEditor.edit` 会同步重载插件作用域，使该次 `POST /settings` 返回 `409 stale`（即便磁盘已成功落盘）。Client `store.ts` 已实现 `rereadAfterReload()` 自动重读并比对目标值无感恢复；但后续 Phase 2/4 新增 `line` 字段写入（如 `draftContinuation`、`debounceMs`、`route`）时须持续复用该恢复路径。
- `[Real DSH]` **非聚焦态完成回复时的行为边界**：当前实现严格遵循架构文档 §3.3/§7.1，要求自动触发与采纳时编辑器保持聚焦且选区折叠；在真实 DSH 中按 `Enter` 或点击发送按钮（DSH `keepDraftFocus`）均能保持焦点，但如果用户在 AI 生成期间主动点击消息列表或侧栏使输入框失焦，则回复完成后不会自动拉起灰字（需重新聚焦空框按 `Ctrl+Alt+Enter` 手动触发）。该边界符合防后台无效调用与不抢焦点原则，后续可结合 Phase 2 体验反馈评估。
- `[Static]` **临时验证目录**：本地隔离沙盒位于 `.tmp/dsh-rc1/` 与 `.tmp/dsh-rc1-home/`（已被 `.gitignore` 排除，未入库、未污染用户 `~/.dsh` 或打包产物）。

---

## 5. 下一位 Agent 接手清单

**Phase 1（Host + Core + Client + 真实 DSH `0.4.0-rc.1` Web 端到端闭环）已完成验收，可由用户评估是否补充一次真实云端模型体验，或直接启动 Codex 接棒进入 Phase 2（草稿续写 + 多候选 + 部分采纳 + 独立模型与性能模式 + 自定义快捷键后端校验）。**

1. **Codex Phase 2 主攻任务**：
   - 在 `src/core/` 实现 B2 草稿续写 Prompt（保留边界空格、仅在 `line.draftContinuation && privacy.permissions.draft` 同时满足时放行）、续写最长后缀-前缀重叠裁剪（裁空即丢弃）、基于 `Intl.Segmenter(locale, { granularity: 'word' })` 的中英混排自然短语切分函数 `extractNextChunk`（供前后端/单测共享，零外部词典依赖）；
   - 在 `src/host/` 放开 `mode: 'draft_continuation'`（`phase: 'idle'` 稳定快照锚定，复用严格权限交集、Secret Redaction、`5000ms` 硬截止与思考关闭核验），并实现会话内存局部 LRU 缓存（按数据根、profile、WorkspaceId、会话轮次、授权/策略版本、路由、参数、模板与输入指纹隔离，绝不缓存半截流或原文键）；
   - 如有必要，顺带在真机有云端 API Key 时抽测一次真实云端 DeepSeek 模型输出，确认 NDJSON 是否存在空行容错需求（当前 `src/core/stream.ts` 遇空行按 `invalid_stream` 拒绝，若实测云端偶发空行可评估是否仅忽略纯空行）。
2. **随后交棒 Antigravity（Phase 2 Client）**：
   - 实现模式 B 多行草稿 `800ms` 防抖（≥3 非空白字素实质变更、有内联引用芯片 `occurrences.length > 0` 安全让权）、三层零变更 `Range.getClientRects()` 光标定位 + `text-indent` 首行缩进多行灰字与超界 Safe Hide、部分采纳（`Ctrl+→` / `Option+→`）`pendingSelfInsert` 无缝重绑零闪屏、以及完整设置项联动与真实浏览器复测。
