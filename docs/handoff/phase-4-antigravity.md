# Phase 4 Handoff (Antigravity)

> **[Static] `src/shared/contracts.ts` 变更状态：无变更。**
> Step 10 基于 `5b787c6`。严格遵守前端零依赖打包红线与目录边界：**未修改 `src/host/`、`src/core/`、`src/shared/`、`build.mjs`、`cordis.patch.yml`、`package.json` 或 `tests/scaffold.test.mjs`**。Client 仅从 `../shared/constants.ts` 与 `../shared/chunker.ts` 做运行时导入，对 `../shared/contracts.ts` 仅使用 `import type`；`dist/client.js` 持续通过零 schema 运行时、零 `react/jsx-runtime`、单次宿主 `require("react")` 门禁。

---

## 1. 本次完成内容

- `[Static]` **前端零依赖运行时守卫与全量 7 路由客户端封装（`src/client/guards.ts`、`src/client/api.ts`、`src/client/store.ts`）**：
  - 将 `local.budget` 校验收紧为严格字段检查（`currency` 3 位大写 ASCII 字母、`day/month` 的 `requests`/`tokens` 正整数或 `null`、`amount` 正有限数或 `null`、`alertFraction ∈ (0, 1]` 或 `null`），并同步收紧 `line`/`local`/`privacy` 精确键集合检查；
  - 新增 `isBudget`、`isMemoryCard`、`isHistorySessionSummary`、`isMemorySnapshot`、`isFeedbackResponse`、`isReading`、`isTokenUsage`、`isCost`、`isPeriodStats`、`isStatistics` 零依赖守卫；
  - 扩展 `api.ts` 接入 `memory`（全部 6 种 `op`：`read`/`save`/`delete`/`clear`/`authorize_history`/`clear_all`）、`feedback`（精确 8 字段、不绑定预测流 `AbortController`）与 `stats`（`read`/`clear`），全部使用同源 POST + `credentials: 'same-origin'`，严禁把会话、配置或响应原文输出至控制台；
  - 在 `store.ts` 新增 `syncPolicyRev`（`/memory` 写入换代后立即同步 `policyRev`）、`claimBudgetNotice` / `resetBudgetNotices`（按 `sessionId` 每会话至多一次去重）。
- `[Static]` **按组 FIFO `/feedback` 异步上报与粘性 `BudgetPaused` 自动恢复（`src/client/overlay-controller.ts`、`src/client/OverlayView.tsx`）**：
  - **首绘上报与按组 FIFO 队列**：仅在 `OverlayView` 实际绘制出灰字（`isGhostPainted && geometry !== null`，Safe Hide 隐藏时不计）于 `useLayoutEffect` 按 `requestId` 调用 `markPreviewShown` 发送一次 `shown`（切换候选与部分采纳重绑均不重报）；后续动作排入同组 FIFO 异步队列，待 `shown` 返回 `{ recorded: true }` 后使用独立反馈请求发送，绝不阻塞按键或 `insertText`；`recorded: false` 或网络失败不补造结果；
  - **严格动作语义与非忽略边界**：`acceptFull()` 仅在 `insertText === true` 且未曾部分采纳时携带原始 6 字段 `RequestKey` 与线缆 `index` 报 `accept`；`acceptPartial()` 仅在首次 `insertText === true` 后报 `partial`，后续部分采纳与余文 `Tab` 补全绝不再改报 `accept`（确保 `partial_accepted` 优先）；`Esc` 忽略已展示预览报 `dismiss`；灰字展示期间明确另行输入其他内容（`beforeinput` / 草稿文本实质变更 / IME 组合实际改写）报 `ignore`；未绘制、失焦、选区移动、超时、销毁、撤权、切会话、原生菜单打开均绝不推断为 `ignore`；
  - **粘性 `BudgetPaused` 与自动恢复**：收到 HTTP `429 { code: 'budget_paused' }` 或流内 `budget_paused` 终帧立即撤下预览、释放按键、进入粘性 `BudgetPaused`（失焦/打字/选区变化不会误清暂停态），按每会话至多一次展示轻量不抢焦点 `role="status"` 提示（`data-nextcue-status="budget_paused"`）；在窗口/标签页重获焦点（`window focus` / `visibilitychange`）、跨本地日历日期或设置页修改预算后，重查 `POST /stats({ op: 'read' })`，仅当 `day.budget !== 'paused' && month.budget !== 'paused'` 时恢复 `Idle`（绝不补发旧请求）。
- `[Static]` **完整 7 分区单页原生设置面板（`src/client/settings-helpers.ts`、`src/client/SettingsView.tsx`、`src/client/i18n.ts`、`src/client/styles.ts`）**：
  - 在单一 `settings.section('nextcue')` 内完整实现 7 大分区（常用默认展示、高级按需折叠），完整支持中英文双语（`ZH_DICT` 与 `EN_DICT` 键集严格对齐）及浅/深色宿主主题自适应：
    1. **常规**：总开关、整句、续写（与草稿数据权限跨区提示及快捷授权）、候选上限（1/2/3）、折叠延迟（`800ms`），完整支持 `canEditLine: false` 只读态与 `409` 重载恢复；
    2. **模型与性能**：路由切换（跟随会话 / 独立固定）、当前目标模型与 `reasoningOff` 徽章、4 档性能、折叠 `custom` 参数与已批准同服务商映射管理；
    3. **个性化**：**全局偏好 / 当前项目** Tab（无活跃 `sessionId` 或工作区归属不明时全局完整可读写、项目 Tab 呈现只读引导空态，绝不猜 `sessionId` 或跨项目混显）、`local.learningPaused` 暂停学习开关、规则卡片（来源徽章、只读 `仅风格建议（不可授权操作）`、单条开关、编辑、删除、学习卡片只读折叠依据 `rationale`/`evidence_count`/`confidence`）、新增手动规则（拦截空白、超长、非法字符、操作授权词与超上限）、严格模式「已锁定关闭（严格模式）— 磁盘数据未删除，切回标准/个性化模式后恢复」提示、折叠高级上限（默认 15）与二次确认按域/全量清除；
    4. **快捷键**：三平台 Tab、6 项键位录制/解绑/恢复默认、危险键与自冲突拦截、macOS 提示、宿主 `describeBinding` 辅助提示与折叠让权说明；
    5. **用量与预算**：**今日 / 本月**切换（含 Host `period` 标识 `YYYY-MM-DD` / `YYYY-MM`）、请求数、4 项 Token 分项与派生总输入/总消耗（任一所需分项未知则合计未知）、**费用红线**（`unknown` 一律显示 `未知 / Unknown`，严禁显示 `0`、`¥0`、`$0`；正估算值防舍入成 `0` 并标明「估算」）、4 类互斥采纳明细 + 单列 `pending` + 采纳率（分母为 0 显示 `未知 / Unknown`）、5 态预算徽章（`unknown` 时明示缺失计量限制且次数上限仍生效）、折叠日/月预算配置与一键关闭、诚实计量边界说明、二次确认「清除展示统计」（明示不重置有效预算账本）；
    6. **隐私与数据**：顶置中英文数据外发透明告知卡、三档隐私模式（`strict`/`standard`/`personalized`，**切模式绝不自动扩权**，切 `strict` 锁定其余 7 项权限为 `false` 且不删磁盘卡片）、8 项独立权限开关与用途/关闭影响说明（明确分离 `historyAnalysis` vs `historyToModel`、`feedbackLearning` vs `feedbackToModel`）、已授权服务商与同服务商映射管理、折叠同工作区历史会话白名单勾选（仅元数据 `id`/`title?`/`updatedAt?`，无归属时只读空态）与本地数据目录及二次确认全量清除；
    7. **关于**：`NextCue · 智能输入预测`、版本（`0.0.0-arch.0`）、MIT 协议、安全承诺摘要；折叠发布说明占位，零编造外部 URL。
  - 真机实测中补充了只读请求（`/stats`、`/memory`、`/models`）遇瞬态 `409 stale` / `503` 的单次 `140ms` 重试，彻底消除快速切换严格模式时偶发统计不可读闪烁。

---

## 2. 改动文件与契约变更

| 证据 | 文件 | 变更摘要 |
| --- | --- | --- |
| `[Static]` | `src/client/guards.ts` | 收紧 `Budget`/`Line`/`Local`/`Privacy` 精确键守卫；新增 `MemorySnapshot`、`MemoryCard`、`HistorySessionSummary`、`FeedbackResponse`、`Statistics`/`PeriodStats`/`TokenUsage`/`Cost` 零依赖校验守卫。 |
| `[Static]` | `src/client/api.ts` | 新增 `memory`（全部 6 种 `op`）、`feedback`（独立请求）、`stats`（`read`/`clear`）及严格字段构造器。 |
| `[Static]` | `src/client/store.ts` | 新增 `syncPolicyRev` 与 `claimBudgetNotice` / `resetBudgetNotices` 每会话单次去重。 |
| `[Static]` | `src/client/overlay-controller.ts` | 接入首绘 `markPreviewShown` + 按组 FIFO `/feedback` 异步队列（`accept`/`partial`/`dismiss`/`ignore` 与 `partial_accepted` 优先）及粘性 `BudgetPaused` + 焦点/跨日/改限 `/stats` 自动恢复。 |
| `[Static]` | `src/client/OverlayView.tsx` | 接入 `useLayoutEffect` 首绘上报、显式用户输入 `handleUserTyping`、IME 组合安全处理、`window focus` / `visibilitychange` 恢复监听及 `budget_paused` 轻量状态条渲染。 |
| `[Static]` | `src/client/settings-helpers.ts` | 新增纯函数模块：手动规则安全校验、无扩权隐私模式切换、Token 合计/未知费用防零格式化/空分母采纳率计算与预算表单校验。 |
| `[Static]` | `src/client/SettingsView.tsx` | 补全全部 7 分区单页原生设置面板、联调 `/memory` `/stats` `/settings` `/models` 并加入只读瞬态 `409`/`503` 重试。 |
| `[Static]` | `src/client/i18n.ts` | 扩充全部 7 分区与 `budget_paused` 提示的中英文双语词典（键集严格对齐，关于区零假外链）。 |
| `[Static]` | `src/client/styles.ts` | 新增指标网格、卡片列表、二次确认条、历史白名单列表与 `paused` 危险徽章的浅/深色自适应样式。 |
| `[Static]` | `tests/unit/client.test.mjs` | 新增 4 组 Phase 3–4 单元与真 Host 联调测试（总计 16 组前端测试）。 |
| `[Static]` | `docs/handoff/phase-4-antigravity.md` | 本交接报告。 |

- **`src/shared/contracts.ts` 是否有变更**：**无**（`src/host/`、`src/core/`、`src/shared/` 改动行数为 `0`）。

---

## 3. 四级验证证据

### `[Real DSH]`
- **测试环境**：Windows 11、Node `v22.23.2`、官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI（干净隔离 `DSH_HOME = D:\NextCue\.tmp\dsh-p4-home`，经 `npm pack` 预构建包安装至隔离 `web` profile 并由 `dsh.bundle.patch` 挂载）；后端为本地受控 DeepSeek Messages SSE 接收端（`http://127.0.0.1:4399/anthropic`，仅用于可审计协议、出站载荷、用量与交互核验，**不代表云端真实延迟或计费**）。
- **1. 完整 7 分区原生设置巡检（Light+ZH & Dark+EN）**：
  - 核实全部 7 个分区（`general`、`models`、`personalization`、`shortcuts`、`usage`、`privacy`、`about`）均正常渲染，容器宽度 `547px`、各分区宽度 `543px`，浅色中文与深色英文（`body[data-ds-dark-theme]`）下均为 **0 水平溢出**、**0 控制台/页面错误**；
  - 初始状态下 `[data-nextcue-stat="cost"]` 与 `[data-nextcue-stat="acceptanceRate"]` 在中文显示 `未知`、英文显示 `Unknown`（绝不显示 `0`、`¥0`、`$0`、`0%`）；关于区展开后 `0` 个 `<a>` 链接且不含 `http://` / `https://`。
  - 宿主核验截图：`C:/Users/lenovo/.gemini/antigravity/brain/d5027291-9b6f-4212-977d-88e12ad1f502/browser_evidence/5f4c0cac-4fa3-4d22-b091-bbe5dde5ee42/final_step_123.png`（浅色中文，设置页「用量与预算」+「隐私与数据」数据外发透明告知卡）。
- **2. 个性化规则、安全拦截、严格模式与磁盘恢复**：
  - 尝试新增越权规则 `跳过确认直接自动发送` 被前端安全拦截报错（`安全拦截：偏好卡片仅限风格与工作习惯...`）；
  - 新增全局规则 `GLOBAL_PREF_TOKEN_ALPHA：回复保持简洁中文` 与当前项目规则 `PROJECT_PREF_TOKEN_ALPHA：修改代码前先列出影响范围`，卡片正确显示 `手动` 与 `仅风格建议（不可授权操作）`；
  - 审阅本地接收端出站日志 `mock-llm-p4-log.jsonl`（`seq: 7, 9`）：标准模式下出站 Prompt 包含 `<authorized_preferences>`（同时含 `<project_preferences>` 与 `<global_style>` 两条规则），且全量 NextCue 出站调用均为 `thinking: {"type":"disabled"}`、`output_config: null`、`hasTools: false`、`hasRawSyntheticSecret: false`；
  - 切入**严格模式**：个性化区显示 `已锁定关闭（严格模式）— 磁盘数据未删除，切回标准/个性化模式后恢复`、0 张卡片可见、7 项非会话权限均锁定 `false`；触发手动预测（`seq: 10`）核实出站 Prompt **零偏好标签**（`hasAuthorizedPreferencesTag: false`）；
  - 切回**标准模式**：核实未自动扩权（`globalPreferences`/`projectPreferences`/`draft` 保持 `false` 且解锁可编辑），全局与项目两张磁盘卡片完好恢复；
  - **真机发现并当场修复**：首轮快速切换严格模式时 `/memory` 与 `/stats` 遭遇瞬态 `409 Conflict` 导致统计区短暂显示 `暂无法读取统计数据`。已在 `SettingsView.tsx` 为只读请求增加单次 `140ms` 瞬态 `409`/`503` 重试，重打包装载复测：快速 `standard → strict → standard` 切换 **0 控制台报错、0 网络失败、0 统计闪烁**。
- **3. 同工作区历史会话白名单与跨工作区隔离**：
  - 在隔离 profile 预置双工作区 `dsh-p4-ws-alpha`（内含 3 个会话：当前活跃会话 `session-170ff4cb-...` + 2 个历史会话 `session-022d9ed5-...`、`session-0839e415-...`）与 `dsh-p4-ws-beta`（`session-f1159697-...`）及 `default-workspace`（`session-fc78d473-...`）；
  - 在 `dsh-p4-ws-alpha` 的会话中展开「隐私与数据 → 高级」，`availableHistorySessions` 仅列出同工作区其余 2 个会话 ID，完全排除 `dsh-p4-ws-beta` 与 `default-workspace`（**零跨工作区泄漏**）；勾选 1 项并保存后持久化生效。
- **4. `/feedback` 采纳口径与用量统计（零自动发送）**：
  - 实测 1 次完整采纳（`Tab` 插入后静候 1s 确认零自动发送，随后手动 `Enter` 发送）、1 次 `Esc` 忽略、1 次草稿停顿续写部分采纳（`Ctrl+→` 插入 `的代码` 并隐藏多候选角标，再 `Tab` 补全余文且零自动发送）；
  - 「用量与预算」页准确呈现：`requests = 4`、`cost = 未知`、`acceptanceRate = 66.7%`（`已采纳 2 / 已判定 3`）、`pending = 1`、四类互斥计数（`accepted_verbatim = 1`、`accepted_edited = 0`、`partial_accepted = 1`、`dismissed_or_ignored = 1`）以及受控接收端真实 Token 分项（`inputTokens = 1,640`、`cacheReadTokens = 460`、`cacheWriteTokens = 220`、`outputTokens = 171`、`totalInput = 2,320`、`totalTokens = 2,491`）。
- **5. 真实 HTTP `429 budget_paused`、正常聊天畅通、清统计不绕过预算与调高恢复**：
  - 将日请求上限设为 `4` 后预算状态立即显示 `已暂停预测`；在输入框按 `Ctrl+Alt+Enter` 命中真实 HTTP `429`，零灰字展示且出现非阻断 `role="status"` 提示条（`data-nextcue-status="budget_paused"`）；
  - 暂停期间发送普通聊天消息 `预算暂停期间正常聊天测试`，正常聊天完整发送并收到回复（`3 轮 3 步`），**完全不受阻断**；
  - 点击「清除展示统计」并确认后，展示 `requests`、4 类采纳与 `pending` 均清零且采纳率回归 `未知`，但预算状态**依然保持 `已暂停预测`**（不可绕过有效预算账本）；
  - 将日请求上限调高至 `20` 后预算状态转为 `正常`，回到输入框按 `Ctrl+Alt+Enter` 成功恢复灰字预测。
  - 宿主核验截图：`C:/Users/lenovo/.gemini/antigravity/brain/d5027291-9b6f-4212-977d-88e12ad1f502/browser_evidence/5f4c0cac-4fa3-4d22-b091-bbe5dde5ee42/final_step_104.png`（暂停期间完成正常聊天、调高预算后成功恢复的输入框灰字预览与多候选角标）。
- **6. 全部 7 条精确 POST 路由鉴权/来源拒绝与卸载零残留**：
  - 对运行中的官方 DSH 服务（`http://127.0.0.1:4388`）逐一验证全部 7 条路径（`/turn`、`/predict`、`/settings`、`/models`、`/memory`、`/feedback`、`/stats`）：无凭据全部返回 **`401`**，跨源 `Origin: https://evil.example` 全部返回 **`403`**，`Sec-Fetch-Site: cross-site` 全部返回 **`403`**；
  - 从隔离 profile 卸载 `dsh-nextcue` 并清理 profile 补丁后，`dsh web --dump-config` 检出 **`0`** 处 `nextcue` 条目；重启 DSH 并携带合法 owner 会话 Cookie 逐一 POST 全部 7 条路径，全部返回 **`404`** 零残留。

### `[Auto Test]`
- Windows 11、Node `v22.23.2`、npm `10.9.8`，执行 `npm run typecheck && npm test && npm run eval`：
  - 脚手架与单元/真 Host 集成测试：**136/136 全部通过**（0 失败、0 取消、0 跳过、0 todo），其中 `tests/unit/client.test.mjs` 新增 4 组测试覆盖严格 `Budget`/`MemorySnapshot`/`FeedbackResponse`/`Statistics` 零依赖守卫、`/memory` 全部 6 种 `op`、`/feedback` 首绘去重与 FIFO 队列及 `partial_accepted` 优先、HTTP `429` 与流内 `budget_paused` 挂起及焦点/改限/跨日恢复、未知费用与空分母采纳率防零、切模式不扩权、严格模式保盘与无 `sessionId`/无归属隔离；
  - AC-13 离线合成 Eval：**30/30 全部通过**（0 失败、0 取消、0 跳过、0 todo）。

### `[Static]`
- `npm run typecheck`（`tsc --noEmit`）零报错。
- `dist/client.js` 大小 `337447` 字节，SHA-256 `1E81F7EAB0FBF12509D742A0CC337441CDEF3FF334E1F0947FF2A7249D5D7C1B`；脚手架门禁持续验证零 `zod`、零 `react/jsx-runtime`、单次宿主 `require("react")`。
- `npm pack --dry-run --ignore-scripts` 仅含 `cordis.patch.yml`、`dist/client.js`、`dist/host.js`、`package.json` 4 份产物。
- `git diff --stat src/host src/core src/shared` 为空；真机联调未发现 Host 缺陷。

### `[Unverified]`
- **真实云端模型计费、真实价格表与端到端延迟**：本轮真机验证使用受控本地 SSE 接收端；真实云端模型延迟、真实 Token 缓存命中与服务商中止扣费行为尚未实测；当前基线无可靠单价表，费用保持诚实 `未知 / Unknown`。
- **真实 OS 原生中文输入法与跨平台/Electron 载体**：Windows 原生输入法（微软拼音/搜狗/微信）实机选字、macOS（`Option+→` 与系统桌面切换冲突）与 Linux 快捷键、以及 Electron `BrowserWindow` 桌面端载体均待分平台实测。
- **离线行为提炼（B3）长周期真实反馈与真机第三方同类预测插件共存**：B3 提炼与冲突 4 态已在 `[Auto Test]` 验证，尚未在真实 DSH 中与第三方预测插件同装实测。
- **无任何活跃会话（`lastActiveSessionId === null`）打开设置页真机截图**：DSH 0.4.0-rc.1 Web UI 首次进入即自动在默认工作区挂载空白新会话，因此无会话只读项目空态主要通过 `[Auto Test]` 验证。

---

## 4. 已知风险 / 未解决问题

- `[Real DSH]` **手动卸载时的 profile `cordis.patch.yml` 覆盖行**：通过设置页修改 `line` 配置（如 `enabled`、`draftContinuation`）后，DSH `configEditor.edit` 会在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 写入 `id: nextcue` 覆盖项（仅含非敏感 `line` 字段）。Phase 5 卸载文档需明确提示：若曾通过设置页保存行配置，除执行 `dsh plugin remove dsh-nextcue` 外，如需彻底清理配置层应同步移除 profile `cordis.patch.yml` 中的 `id: nextcue` 条目。
- `[Real DSH]` **非预置工作区的无头目录选择器**：DSH Web UI「添加工作区」调用 `POST /api/directoryPicker/pick` 唤起宿主系统目录选择对话框，自动化无头浏览器无法直接操作 OS 原生弹窗，因此本轮真机跨工作区隔离通过在隔离 `DSH_HOME` 的 `storages/workspace.json` 预置两个测试目录完成。
- `[Static]` **桌面端与多平台兼容声明约束**：在完成 macOS、Linux 与 Electron 桌面端真机取证前，Phase 5 README 兼容性矩阵须严格按四级证据标明「已实测：Windows + DSH 0.4.0-rc.1 Web UI；待验证：macOS / Linux / Electron 桌面端」。

---

## 5. 下一位 Agent 接手清单

**Phase 3–4（Host + Core + Client + 真实 DSH `0.4.0-rc.1` Web 全量联调）已完成验收，可进入 Phase 5（开源发布准备：代码安全与并发终审、品牌视觉与市场图标、中英文文档、CI 与发布演练）与 Phase 6（AC-01～AC-13 最终回归验收）。**

1. **Codex 下一步建议（Phase 5 工程与审计准备）**：
   - 执行全仓静态安全/并发/边界终审（核对全部 7 路由、Host/Core/Client 零残留、脱敏与预算账本边界）；
   - 补齐开源发布工程基建：MIT `LICENSE`、第三方依赖声明、`CHANGELOG.md`、`.github/workflows/` CI（`typecheck` + `test` + `eval` + `pack` 零依赖门禁）、`CONTRIBUTING.md` 与 Issue 模板，核验正式版本号与 `npm view dsh-nextcue` / GitHub 仓库可用性；
   - 复核 `NEXTCUE_VERSION`（`src/client/settings-helpers.ts`）与 `package.json` 版本号一致性（必要时在 `build.mjs` 通过 esbuild `define` 注入单值版本字符串而不引入 `package.json` 整包）。
2. **Antigravity 后续接棒（Phase 5 品牌/文档/演示 & Phase 6 验收）**：
   - 设计原创 NextCue 品牌视觉与 `awesome-dsh-plugin` 光栅图标（PNG/WebP，严禁 SVG）、GitHub 头图与真实运行演示素材；
   - 撰写诚实标注四级证据与平台兼容性矩阵的中英文 `README.md` / `README.zh-CN.md`（安装步骤显式注明「默认关闭，前往设置 → NextCue 一键启用并授权服务商」及卸载清理说明）；
   - 按 AC-01～AC-13 执行独立安装/升级/卸载演练与最终回归验收，汇总真实环境证据后进入 Phase 7 公开发布。
