# Phase 2 Handoff (Antigravity)

> **[Static] `src/shared/contracts.ts` 变更状态：无变更。**
> 本次严格遵守 Step 3 冻结契约与零依赖前端打包红线：未修改 `src/host/`、`src/core/`、`src/shared/`、`build.mjs`、`cordis.patch.yml`、`package.json` 或 `tests/scaffold.test.mjs`。Client 仅从 `../shared/constants.ts` 导入运行时常量、从 `../shared/chunker.ts` 导入 `extractNextChunk` 与 `countEffectiveGraphemes`，对 `../shared/contracts.ts` 仅使用 `import type`；`dist/client.js` 持续保持零 `zod`、零 `react/jsx-runtime`、单次宿主 `require("react")`。

---

## 1. 本次完成内容

- `[Static]` **Mode B 多行草稿续写、`800ms` 防抖与 `latest_completed` 锚点中止收口（`src/client/api.ts`、`src/client/overlay-controller.ts`、`src/client/OverlayView.tsx`）**：
  - 严格四重权限与输入态门控：仅在 `line.enabled && line.draftContinuation && privacy.permissions.draft && privacy.permissions.sessionContext` 同时成立、`phase === 'plain' && !claim && !running`、编辑器可编辑聚焦且选区折叠于文末、且 **`occurrences.length === 0`**（存在 `@` 内联引用芯片时安全让权、附件绝不展开外发）时启用；
  - 自动停顿触发按 `config.line.debounceMs`（默认 `800ms`）防抖，要求 `countEffectiveGraphemes(draft) >= LIMITS.minDraftChars`（3）且忽略纯空白差异的副本较同视图上次请求发生实质变化，发往 Host 时原样保留 `draft` 及前导/末尾空格；
  - 手动触发（`Ctrl+Alt+Enter`）：空框沿用 Phase 1 整句逻辑并将 `latest_completed` 的 `AbortController` 纳入 `transientAnchorController`，随失焦/切会话/编辑器替换/卸载即时中止；非空草稿在满足四项权限与末尾折叠无芯片条件时越过防抖与 3 字素门槛，发起 `POST /turn(phase: 'idle')` → 复核 `policyRev`/原始 `draft`/原 `originalSpan`/视图代次 → `POST /predict(mode: 'draft_continuation', trigger: 'manual', draft)`（严禁混入 `phase`）；对 `400 invalid` / `403 forbidden` / `409 stale` 静默退出不阻断输入，复用 NDJSON 守卫并保留候选前导/边界空格。
- `[Static]` **三层零编辑器 DOM 变更光标测量、`text-indent` 多行镜像层与 Safe Hide（`src/client/geometry.ts`、`src/client/OverlayView.tsx`、`src/client/styles.ts`）**：
  - 保留 Mode A 空框整句与 `[data-composer-placeholder]` 可逆防重叠规则；
  - 实现只读文末折叠判定 `isCaretCollapsedAtEditorEnd`（排斥文内选区、后续块元素、双 `<br><br>` 与非文本装饰芯片）及三层只读光标测量：① `collapsedRange.getClientRects()` 末有效矩形 → ② 末码点 `[prevOffset, anchorOffset]`（兼容 UTF-16 代理对）取 `{ left: rect.right, top, height }` → ③ 空行块元素内容盒左顶点 / 占位 `<br>` 矩形；
  - 落实 Safe Hide 阈值（光标在 `scrollEl` 视口 `±2px` 内、`caretHeight ∈ [0.5, 2.5] * lineHeight`、`caretX >= contentLeft - 1`；任一不满足或滚动离屏立即隐藏），并在裁剪壳内以 `text-indent: Math.max(0, caretX - contentLeft)px`、`white-space: pre-wrap` 与整行 `maxHeight`（避免单行输入框底部 padding 切出半行残字）渲染零跳动、零抢焦点、`aria-hidden="true"` 灰字。
- `[Static]` **中文语义部分采纳（`Ctrl+→` / macOS `Option+→`）与 `pendingSelfInsert` 同帧无闪屏重绑（`src/client/keymap.ts`、`src/client/overlay-controller.ts`、`src/client/OverlayView.tsx`）**：
  - `keymap.ts` 补齐三平台 `partial` 判定，遵守五重中文 IME 防护、原生 `/` `@` 菜单、运行中 `Esc`、发送键禁区与空预览让权；
  - `acceptPartial()` 复核同编辑器/焦点/末尾折叠/`originalSpan`/`draftRev` 后，调用 `extractNextChunk(remaining)` 取下一短语，同步中止旧流并丢弃其他候选、保留原线缆 `index` 与累计 UTF-16 偏移、登记 `pendingSelfInsert`，仅调用 `inputActions.insertText(chunk, originalSpan)`（绝不调 `setDraft`/`submit`）；返回 `false` 立即放弃回 `Idle`；收到匹配 `(expectedDraft, draftRev > baseDraftRev)` 时于 `useLayoutEffect` 同帧重绑单候选 `Ready` 预览（多候选角标自动隐藏）并吞掉本次防抖（零重复请求），余文为空回 `Idle`，偏离预期或下一帧超时安全作废。
- `[Static]` **Phase 2 设置页扩展与只读同类插件冲突检测（`src/client/conflicts.ts`、`src/client/SettingsView.tsx`、`src/client/index.ts`、`src/client/i18n.ts`、`src/client/dsh.ts`）**：
  - 常规区补齐 `line.draftContinuation` 与独立隐私权限 `privacy.permissions.draft`（串行更新 `policyRev`，严格模式锁定关闭，单边开启时展示清晰提示）、`maxCandidates`（1/2/3）与折叠高级 `debounceMs`；持续复用 `rereadAfterReload()` 恢复 `line` 写入触发的 `409 stale`；
  - 模型与性能区补齐路由模式（`follow_session` / `fixed` 独立模型选择）、4 档性能模式（`fast` / `balanced` / `quality` / `custom`）及折叠 `local.custom` 参数（`inputTokens`、`outputTokens`、可空 `temperature`、`timeoutMs ≤ 5000`），并兼容固定模型的同服务商非思考映射管理；
  - 快捷键区支持按 `windows` / `linux` / `macos` 分平台查看、录制、解绑（`null`）与「恢复当前平台默认」，同步拦截发送键/危险键/单字符无修饰键及同平台自冲突，通过子作用域 `scope.inject(['shortcuts'])` 安全接入宿主 `ctx.shortcuts.describeBinding` 展示非阻断辅助提示；
  - 顶置只读同类插件冲突横幅：仅通过子作用域 `scope.inject(['remote', 'remote:pluginInventory'])` 读取 `ctx.remote.pluginInventory.list()` 与归属 `ctx.effect()` 清理的 `ctx.slots.entriesOfSlot('conversation.input.overlay')` / `subscribe`，排除自身与官方内置 5 个 DSH 覆盖层，诚实区分四类状态（`active_coexistence` / `installed_inactive` / `unknown_overlay` / `unknown_status`），仅提供「关闭 NextCue 自身」与「忽略提示」，零第三方私有探测。
- `[Auto Test]` **扩展前端单测与真 Host 联调测试（`tests/unit/client.test.mjs`）**：新增 5 组 Phase 2 测试，覆盖草稿 800ms 防抖/≥3 字素/纯空白忽略/手动越门槛/`@` 芯片让权/撤权/`latest_completed` 失焦中止、三层光标测量与代理对/空行/Safe Hide/整行裁剪、部分采纳 `pendingSelfInsert` 无缝重绑与吞防抖/失败放弃/偏离作废、自定义快捷键拦截/自冲突/解绑/宿主 `describeBinding` 辅助提示、以及只读插件冲突 4 态与 Cordis 代理抛错防护。

---

## 2. 改动文件与契约变更

| 证据 | 文件 | 变更摘要 |
| --- | --- | --- |
| `[Static]` | `src/client/dsh.ts` | 补充经核验的 `0.4.0-rc.1` 只读 `SlotRegistryService.entriesOfSlot/subscribe`、`RemoteClientService.pluginInventory`、`ShortcutsClientService.describeBinding` 结构类型。 |
| `[Static]` | `src/client/api.ts` | 新增 `buildDraftContinuationPredictPayload` 与 `predictDraftContinuation`，复用 NDJSON 流式消费并保留草稿原始空白、绝不混入 `phase`。 |
| `[Static]` | `src/client/keymap.ts` | 补齐 `partial` 动作与非空手动触发门控，新增快捷键录入规范化、安全校验、同平台自冲突、macOS 提示及宿主 `describeBinding` 桥接。 |
| `[Static]` | `src/client/geometry.ts` | 新增 Mode A / Mode B 零 DOM 变更几何测量模块（三层只读 Range 光标测量、UTF-16 代理对、Safe Hide 阈值与整行 `textMaxHeight` 裁剪）。 |
| `[Static]` | `src/client/conflicts.ts` | 新增严格只读同类插件冲突评估与 `PluginConflictMonitor`（归属 `ctx.effect()` 槽位订阅清理，四类诚实状态，无第三方私有探测）。 |
| `[Static]` | `src/client/overlay-controller.ts` | 升级支持 Mode B `800ms` 防抖、纯空白比较忽略、手动越门槛、`@` 芯片让权、`transientAnchorController` 统一中止与 `acceptPartial()` `pendingSelfInsert` 无缝重绑。 |
| `[Static]` | `src/client/OverlayView.tsx` | 接入 `occurrences`、Mode B `text-indent` 与整行 `maxHeight` 渲染、`useLayoutEffect` 同帧重绑与重测、`partial` 按键分发。 |
| `[Static]` | `src/client/SettingsView.tsx` | 扩展 Phase 2 常规/模型性能/快捷键三大区与顶置只读冲突横幅，保持零假数据。 |
| `[Static]` | `src/client/index.ts` | 通过子作用域 `scope.inject` 安全接入可选 `remote:pluginInventory` 与 `shortcuts`，并将冲突槽位订阅纳入 `ctx.effect()` 回收。 |
| `[Static]` | `src/client/i18n.ts` | 补齐 Phase 2 中英文双语词典并保持键集类型对齐。 |
| `[Static]` | `src/client/styles.ts` | 补充深色 `.nextcue-multi-badge`、分段控件、性能卡片、折叠高级区与快捷键录入样式。 |
| `[Static]` | `tests/unit/client.test.mjs` | 新增 5 组 Phase 2 单元与真 Host 集成测试，并扩展 `dist/client.js` 卸载零残留断言（含槽位订阅回收）。 |
| `[Static]` | `docs/handoff/phase-2-antigravity.md` | 本交接报告。 |

- **`src/shared/contracts.ts` 是否有变更**：**无**（未修改 `src/shared/`、`src/host/`、`src/core/` 任何文件）。

---

## 3. 四级验证证据

### `[Real DSH]`
- **测试环境**：Windows 11、Node `v22.23.2`、官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI（干净隔离 `DSH_HOME = D:\NextCue\.tmp\dsh-p2-home`，经 `npm pack` 预构建包安装至隔离 `web` profile 并由 `dsh.bundle.patch` 挂载）；后端为本地受控 DeepSeek Messages SSE 接收端（`DEEPSEEK_BASE_URL=http://127.0.0.1:4299/anthropic`、`DEEPSEEK_API_KEY=sk-testSyntheticKey9876543210abcdef`，仅用于可审计协议/载荷/交互核验，**不代表云端真实延迟或计费**）。
- **实测发现并当场修复的两处真实 DSH 问题**：
  1. **Cordis 可选服务注入边界**：首轮真机加载时暴露 `Error: cannot get property "remote:pluginInventory" without inject`，导致 `SettingsView` 初始化 `Promise.all` 异常中断。已改为通过子作用域 `scope.inject(['remote', 'remote:pluginInventory'])` 与 `scope.inject(['shortcuts'])` 按需绑定并隔离 `conflictMonitor.refresh()` 异常；复测 **0 条浏览器控制台报错**，干净安装下无误报冲突横幅，且 `shortcuts.describeBinding` 在录制 `Alt+K` 时正确返回非阻断辅助提示（`unsupported-browser`）。
  2. **单行输入框折行半字裁切与刷新闪烁微调**：首轮截图巡检发现单行输入框（`height: 36px`）在灰字折到第 2 行时，第 2 行顶部少量像素探入底部 padding 被裁切，且点击「刷新状态」时冲突横幅短暂闪现 `unknown_status`。已补充整行 `textMaxHeight` 裁剪并在已有 `ready` 快照的刷新期间保留稳态；复测单行暗色主题灰字精确贴齐 1 行高度（`height: 24px`），零半字残影，刷新 8 次轮询均为 0 闪烁（宿主核验最新截图：`C:/Users/lenovo/.gemini/antigravity/brain/5a42f371-7b43-42ad-a25c-5a8f921024b5/browser_evidence/b5bac604-ff30-457d-99e4-f815b0858ff0/final_step_121.png`）。
- **端到端浏览器实测全绿（`http://127.0.0.1:4288`，复测全程 `0` 条控制台报错）**：
  1. **设置页 Phase 2 联动**：一键启用并授权 `deepseek-official`；独立切换 `draftContinuation`（触发需授权提示）与 `privacyDraft`（提示消失），`line` 写入触发的瞬态 `409` 均经 `rereadAfterReload()` 自动恢复落盘；验证切换独立模型 `fixed`（可选 `DeepSeek-V4.1-Flash` / `DeepSeek-V4-Pro`）、性能档位 `fast`/`custom`（保存 `timeoutMs: 4000`）/`balanced`；快捷键区拦截裸 `Enter` 报错、成功录制 `Alt+K` 并展示宿主 `describeBinding` 辅助提示、点击「恢复当前平台默认」恢复 `Ctrl + Alt + Enter`。
  2. **多行中文草稿续写、3 候选切换与滚离 Safe Hide**：输入两行中文草稿（`第一行背景说明，请先看整体结构。` + `Shift+Enter` + `帮我检查这个项目`），停顿 `800ms` 后灰字精准接续在第二行光标后，`.nextcue-multi-badge` 显示 `1/3`；`Alt+↓` / `Alt+↑` 顺畅切换 3 条候选且不修改草稿；追加 10 行使 `[data-input-scroll]` 产生滚动条后将 `scrollTop` 滚回 `0`，光标离开视口瞬间灰字立即隐藏（`ghostCount: 1 -> 0`）。
  3. **中文语义部分采纳、`Tab` 补全、`Ctrl+Z` 撤销与零自动发送**：在 `帮我检查这个项目` 出现 3 条候选后连续按 3 次 `Ctrl+→`，草稿依次演进为 `帮我检查这个项目的代码` → `...代码质量` → `...代码质量和潜在`，第 1 次按后 `.nextcue-multi-badge` 立即隐藏、余文无缝同帧续显；审阅本地接收端日志 `mock-llm-p2-log.jsonl` 确认连续部分采纳期间**零重复请求**（复查暗色主题同文本亦命中 Host 会话 LRU，零额外请求）；随后按 `Tab` 补全完整句子并静候 1.5s 确认对话轮次未增加（**零自动发送、零工具调用**）；按 `Ctrl+Z` 按步干净撤销。
  4. **尾空格英文草稿、明暗主题与缩放**：输入 `check the `（保留尾空格），停顿后准确续显 `login flow and add unit tests for token expiration.`（日志核实 `<draft>check the </draft>` 尾空格原样外发）；在浅色与深色主题（`body[data-ds-dark-theme]`）及窄视口（`1024×640`）复检 `.nextcue-multi-badge` 与 `.nextcue-btn` 均无遮挡、无多余折行。
  5. **`@` 引用芯片让权、`/` 原生菜单、撤权与卸载零残留**：输入 `@` 选入内联引用芯片 `@dsh-nextcue` 后继续键入 ` 帮我检查这个项目`，停顿后零灰字、零外发；输入 `/` 正常呼出原生 `[data-trigger-menu]` 菜单无干扰；关闭 `privacyDraft`（保持 `draftContinuation` 开启）后输入 `撤权测试这个项目`，零灰字、接收端零请求；关闭总开关后普通聊天正常完成；全部 5 次出站 NextCue 请求在接收端日志中均核实 `thinking: {"type":"disabled"}`、`output_config: null`、`hasTools: false`、`hasRawSyntheticSecret: false`、`hasRedactedPlaceholder: true`。从隔离 profile 卸载 `dsh-nextcue` 后核检 `dsh web --dump-config` 无 `nextcue` 条目残留。

### `[Auto Test]`
- Windows、Node `v22.23.2`、npm `10.9.8`，执行 `npm run typecheck && npm test`：**82/82 全部通过（0 失败、0 跳过、0 取消）**，包含 8 项脚手架与打包门禁 + 62 项 Core/Host/Chunker/Cache 单测 + 12 项 Client 单测与真 Host 联调集成测试。

### `[Static]`
- `npm run typecheck`（`tsc --noEmit`）零报错。
- `dist/client.js` 大小 `213926` 字节，SHA-256 为 `37CBB8699FC75FDE7856D3D308F2B38CFB72625F452F7C1F5344E5242211580C`；脚手架门禁确认零 `zod`、零 `react/jsx-runtime`、单次宿主 `require("react")`。
- `npm pack --dry-run --ignore-scripts` 仅包含 `cordis.patch.yml`、`dist/client.js`、`dist/host.js`、`package.json` 四份产物。
- 真机联调未发现 Host 侧缺陷。

### `[Unverified]`
- **真实云端模型延迟、缓存命中率与输出鲁棒性**：本轮真机验证使用本地受控 DeepSeek Messages SSE 接收端，真实云端模型在复杂多行草稿下的首字延迟、停顿衔接质量与真实 Token/计费数据尚未实测。
- **OS 原生中文输入法（微软拼音 / 搜狗 / 微信输入法）实机选字与 50ms 保护窗**：五重 IME 判定已在 `[Auto Test]` 完整覆盖，真实 OS IME 候选框交互仍待人工在真实桌面与浏览器环境实测。
- **非 Windows 平台与 Electron 桌面端**：macOS（`Option+→`、系统桌面切换提醒）与 Linux 的键盘行为，以及 Electron `BrowserWindow` 载体尚未实测。
- **真实第三方同类预测插件共存实机测试**：只读冲突检测的 4 类状态已在 `[Auto Test]` 与干净 DSH（`none`）验证，尚未在真实 DSH 中与第三方预测插件同装实测。

---

## 4. 已知风险 / 未解决问题

- `[Real DSH]` **Host Fiber 重载时的 `409` 瞬态**：每次通过设置页修改归属 `line` 的字段（`enabled`、`draftContinuation`、`route`、`performance` 等）时，DSH `configEditor.edit` 会触发 Host 插件重载并产生一次预期内的 HTTP `409 Conflict`；Client `store.ts` 的 `rereadAfterReload()` 已稳定恢复并落盘，但在浏览器的 Network 面板中可见该次瞬态 `409`。
- `[Static]` **部分采纳对 `POST /feedback` 的上报留待 Phase 3**：当前 Host 尚未注册 `/api/dsh-nextcue/v1/feedback`，故 Phase 2 客户端暂不发送反馈请求以避免产生无意义 `404`；待 Phase 3 Codex 上线 `/feedback` 与记忆存储接口后，Antigravity 将在 `acceptFull` / `acceptPartial` / `dismiss` / 首次 `shown` 接入异步无阻塞反馈上报。
- `[Static]` **单行高度裁剪与多行折行预览权衡**：在单行高度输入框中为避免第 2 行半字探入底部 padding，`.nextcue-ghost-text` 按 `scrollEl` 内可见整行数裁剪 `maxHeight`（绝不撑开输入框引起布局跳动）；长候选在单行输入框中仅显示首行可见部分，按 `Tab` 或 `Ctrl+→` 采纳后输入框随 Lexical 正文自然增高并完整展现后续文字。

---

## 5. 下一位 Agent 接手清单

**Phase 2（Host + Core + Client + 真实 DSH `0.4.0-rc.1` Web 端到端闭环）已完成验收，可交棒 Codex 进入 Phase 3（三层本地记忆、同工作区历史白名单、行为反馈收集与离线提炼 B3）。**

1. **Codex Phase 3 主攻任务**：
   - 在 `src/host/` 与 `src/core/` 实现 `POST /api/dsh-nextcue/v1/memory`（全局/当前项目规则卡片增删改查、按 `WorkspaceId` 隔离、`availableHistorySessions` 仅返回 `{ id, title?, updatedAt? }` 只读元数据、历史白名单授权、按域/全量清除并同步失效缓存与在途提炼）；
   - 实现 `POST /api/dsh-nextcue/v1/feedback` 与行为事件采集，按同会话后续真实 `user/message`（仅 `source.kind === 'user'`）关联四类互斥结果，累计同类改写 ≥ 3 次或空闲批处理调用 B3 离线提炼（全量卡片强制 `non_authorizing: true`，遵守每域上限默认 15 条）；
   - 将获准且脱敏的全局/项目偏好卡片与获准历史摘要按 `01-architecture-and-contracts.md` §4.2 稳定前缀顺序注入 B1 / B2 Prompt（严格模式锁定禁止注入），明确限制永远高于偏好；
   - 补齐 `tests/unit/` 隔离、权限交集、脱敏、提炼门槛与清除验证测试。
2. **随后交棒 Antigravity（Phase 3 Client）**：
   - 在 `SettingsView.tsx` 补齐「个性化」分区（全局/当前项目 Tab、无 `sessionId` 只读引导空态、规则卡片增删改查与暂停学习）与「隐私与数据」分区（三档隐私模式、逐项权限开关、同工作区历史会话白名单勾选）；
   - 在 `overlay-controller.ts` 接入 `POST /feedback`（`shown` / `accept` / `partial` / `dismiss` / `ignore` 异步非阻塞上报）。
