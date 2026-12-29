# Phase 4 Handoff (Codex)

> [Static] Step 9 基于 `9453e1c`。**`src/shared/contracts.ts` 无变更**，`src/client/`、`src/shared/`、构建配置、锁文件与安装补丁均未修改。本步交付 Host、Core 和离线评测。Step 10 由 Antigravity 接入 Client 并单独取真实 DSH 证据。

## 1. 本次完成内容

- [Static] 按 00 §3.4、01 §5 从预测流最新一条 `usage` 完整替换四个分项。缺字段、无法证实的零、无效数字均为 `'unknown'`。同一分项任一条未知，合计也未知。未读聊天用量、推理或总数。估算只接受经核实且同币种的完整正单价，单位为每百万 Token。当前基线没有可核实价表，Host 费用保持未知。
- [Static] 由 `profileContext.home/name` 和 `dshPath` 解析目录。对编码后的同一 profile，模型调用前串行复查、原子预留，调用结束后按原位置和 requestId 单次结算。缓存命中会复查预算。准入失败、缓存命中、独立 B3 均不新增预测账目。达到日或月限额拒绝新预测、取消在途 B3，保留正常聊天。
- [Static] `data/dsh-nextcue/<profile>/ledger.json` 存 `LedgerEntry` 及 Host 本地日、月和未决标识。以独占临时文件、`0o600` 和同目录重命名发布。预留立即计一次，结算前分项与费用均未知。正常、静默、拒答、畸形、超时、断开、禁用或卸载均走统一终止点。结算独立于已经中止的 Fetch 信号，退出时等待本地队列。预留后、模型流开始前若路由失效则回退未用位置。
- [Static] `state/dsh-nextcue/<profile>/stats.json` 只存展示起点和首次展示样本索引（requestId、时间、原始日/月、待定或互斥结果）。请求与计量从起点之后的账目重建，预算总是读完整有效周期。清除将起点推进到账本尾部并清空样本，按位置处理同毫秒调用，迟到的结算或反馈不会恢复已清展示。记忆清除、暂停学习与此文件分离。
- [Static] 同一受保护的 `ctx.connection.fetch.register` 和 `ctx.effect` 链现在挂载全部 7 条精确 POST。所有入口先过 `readBody`，核验 Host、Origin、跨站标记、方法、精确路径、JSON 类型、UTF-8 及 64 KiB 上限，再做严格字段校验。补拒空端口和合并的跨站标记。插件 JSON、错误和 NDJSON 均为 `Cache-Control: no-store`。Host/Core 无原文日志、遥测或外部转发调用。凭据、可信 Host 集合和 owner 身份仍由 DSH 共享入口核验。
- [Static] `npm run eval` 独立执行离线合成基线，`npm test` 继续只构建并运行脚手架和单测。

## 2. 改动文件与契约变更

- [Static] 新增 `src/core/billing.ts`、`src/host/stats.ts`、`tests/unit/stats.test.mjs`、`tests/eval/golden.eval.test.mjs` 和本文件 `docs/handoff/phase-4-codex.md`。
- [Static] 修改 `src/host/{dsh,feedback,http,index,models,predict,settings}.ts`、`package.json` 和 `tests/unit/{cache,client,feedback,host,lifecycle,settings}.test.mjs`。Client 集成测试等待实际 Ready，保留 799/800ms 防抖边界断言，取代无法覆盖磁盘 I/O 的两轮 setImmediate 假设。
- [Static] `src/shared/contracts.ts` 无变更。仅给 Host 的 `StreamChunk` 结构投影补上 00 §3.4 的 `usage`。无新增 DSH API、运行时依赖或线缆字段。账本内部的 `pending` 表示尚未结算用量，`PeriodStats.pending` 只表示未能确认结果的灰字组。

## 3. 四级验证证据

- [Real DSH] 本步没有新增真实 DSH 进程、浏览器、云模型或真实用户样本。未用历史截图代替本步验收。
- [Auto Test] Windows，Node v22.23.2，npm 10.9.8。修改前 109/109。最终按顺序运行 `npm run typecheck && npm test && npm run eval`，脚手架与单测 **132/132**，失败、取消、跳过和 todo 均为 0。含临时 profile 真实文件 I/O、构建产物在真实 Cordis 下挂模拟 DSH 服务和卸载、七路由全量非法来源/大小/严格结构/no-store 检查、严格模式最小上下文和无学习落盘。
- [Auto Test] 8 个模拟窗口争抢最后一个名额，1 次调用、7 个 429。覆盖自动与手动、缓存命中、达到上限前后 B3、预留后选模漂移、重复请求、最新快照覆盖、静默后用量、拒答、超时、中止、未决文件恢复、同毫秒清除、跨闰日/月、跨挂载复用 ID、四类归属、严格模式和清除记忆。损坏账本返回 `storage_failed`，不会用空数据继续放行。
- [Auto Test] 单列 **AC-13 离线合成 30/30**，0 失败、0 取消、0 跳过、0 todo。样本为人工构造事件、模拟 Host/模型输出、虚构凭据和改写。每条独立断言计一项，未访问云端。真实场景样本数 0，相关性、重复率、采纳率与真实质量阈值均未确定。

| 证据 | 离线维度 | 用例 | 通过/样本 |
| --- | --- | --- | --- |
| [Auto Test] | 约束优先、超长静默及越权规则拒绝 | 01–04 | 4/4 |
| [Auto Test] | 工具配对、未测进度及未知结果 | 05–07 | 3/3 |
| [Auto Test] | 显式静默和全过滤 | 08–10 | 3/3 |
| [Auto Test] | 意图区分、近重复及元话术 | 11–13 | 3/3 |
| [Auto Test] | 后缀防重与边界空格 | 14–16 | 3/3 |
| [Auto Test] | 中英混排与部分采纳 | 17–19 | 3/3 |
| [Auto Test] | 工作区切换、无归属及严格模式 | 20–22 | 3/3 |
| [Auto Test] | 五类脱敏、忽略、三次改写和非授权 | 23–30 | 8/8 |

- [Auto Test] 另用 Node `--experimental-test-coverage` 运行 stats、feedback、settings、lifecycle 四文件的 61 项测试（包含于上面的 132 项）。覆盖统计只包含两个新模块。行/分支/函数覆盖率分别为 `billing.ts` 100% / 98.78% / 100%，`stats.ts` 100% / 96.10% / 96.77%。
- [Static] `tsc --noEmit` 零错误。对比起始提交，Client 和 shared 无差异。构建出的 `dist/client.js` 为 213926 字节，SHA-256 `37CBB8699FC75FDE7856D3D308F2B38CFB72625F452F7C1F5344E5242211580C` 与改动前一致，未检出 `zod` 或 `react/jsx-runtime`。`npm pack --dry-run --ignore-scripts --json` 仅列出 `cordis.patch.yml`、`dist/client.js`、`dist/host.js`、`package.json`。未安装、发布、推送或提交收录申请。
- [Unverified] 真实 DSH owner 准入、真实服务商价格/用量/取消扣费、宿主中间件最终出站、Windows ACL、其他平台文件权限、浏览器交互和实际性能均待单独取证。

## 4. 已知风险 / 未解决问题

- [Static] 预算判定按周期独立执行。已知用量的下界若已到上限即可确认暂停，不把该下界当作展示总额。未触顶时，未知计量优先于提醒。冻结响应只有预算枚举，限制原因需由 Step 10 结合配置展示。没有可核实单价时金额限额无法提供精确保护。并发中最后若干次的 Token 和费用在返回用量前无法锁定，建议同时配次数上限。
- [Static] 同一 Host 模块实例按账本路径串行，模型流不占文件队列。未实现跨 OS 进程锁。JSON 文件按次读写，未擅设账本淘汰策略，大规模长期运行开销未测。展示清除起点在 state 文件，手动移除该文件会丢失起点和采纳记录。账本文件仍是有效预算依据。结算写入失败时原预留保留未知，真实消息关联写入失败时样本保持待定。
- [Static] 反馈关联沿用 Phase 3 的 10 分钟、最多 256 组窗口。只有统计记录跨重挂保留，旧草稿、候选、关联指纹不会恢复。用户消息先于确认到达、来源含糊、失效或撤权时允许待定。离线 Eval 检查确定性输入与输出处理，不能据此保证模型理解所有自然语言限制或自动推断出理想回复。
- [Unverified] 目前 Client 尚未接入三个新增业务入口的完整交互。真实聊天保持可用、到期复查、各平台热键和冷历史隔离都需要下一步验证。

## 5. 下一位 Agent 接手清单

### 5.1 Client 通信和权限

- [Static] 以 `src/shared/contracts.ts` 的 `NextCueApi` 和 01 §§2、5、6、7 为准。扩展 `src/client/api.ts` 中现有 `postJson` 和 `guards.ts` 轻量校验。只从 contracts 做类型导入，运行时取 `src/shared/constants.ts`。所有请求均为同源 POST、`credentials: 'same-origin'`、JSON、可取消。以下路径统一加前缀 `/api/dsh-nextcue/v1`。不要把 session、模型配置或响应原文输出到日志。
- [Static] `/settings` 用 `{op:'read'}` 得 `{config,policyRev,canEditLine}`。写入 `{op:'write',section:'line'|'local'|'privacy',policyRev,value}`，value 是该区完整值，按最新快照合并，逐次串行并接收新版本。写设置、记忆及 B3 发布可能换代。409 重读并提示重试，失败回滚，Loader 重挂后重新读取。撤权先清本地灰字和任务，切窗重读，勿让旧响应覆盖新策略。
- [Static] `/models` 发 `{}` 或 `{sessionId}`，取 `{current,choices}`。current 可空，每项仅 `provider/model/label?/reasoningOff`。没有活跃 overlay 会话时保持无项目空态和全局管理，禁止猜测 sessionId。错误仅 `provider_unauthorized` 与 `reasoning_unconfirmed` 附 `route:{provider,model}`。宿主 401/403/503 可能没有插件 JSON，不展示原文。
- [Static] `/turn` 保持 `{sessionId,viewId,phase}`。running 只给亲历的实时轮次，latest_completed 只供手动空框，idle 供续写。`/predict` 发原六字段 key 和 `mode/trigger`，只有续写带 `draft`。首条 candidate 即时预览，有候选时正常以 done 结束，零候选仅发 none，失败用 error，终帧互斥。收到 HTTP 429 `{code:'budget_paused'}` 即撤下预览、释放按键、暂停预测。现有 `overlay-controller.ts` 已识别该状态，需接入周期变化、重获焦点或修改预算后复查 `/stats`，两期均不再 paused 才回 Idle，不补发旧请求。

### 5.2 三个待联调入口

- [Static] `/memory` 目标为 `{scope:'global'}` 或 `{scope:'project',sessionId}`。read 加目标。save 加目标、policyRev、rule、enabled，更新附 id。delete 加目标、policyRev、id。clear 加目标和 policyRev。另两项为 `{op:'clear_all',policyRev}`、`{op:'authorize_history',policyRev,sessionId,historySessionIds}`。六种操作均用 op 指定。不要发路径、WorkspaceId、证据、来源或授权性质。读 `{policyRev,cards,historySessionIds?,availableHistorySessions?}`，卡片显示 `id/scope/rule/enabled/updatedAt/source/non_authorizing:true`，非人工来源另有 `rationale/evidence_count/confidence`。可选历史只用 `id/title?/updatedAt?`，目前可核实的只有 id。严格模式隐藏卡片、拒绝 save 和非空历史授权，不自动删除原数据。
- [Static] `/feedback` 只发最初预测的 `requestId/viewId/sessionId/turnId/policyRev/draftRev` 加原始线缆 `index:0|1|2` 和 `action`。首次实际绘制一组灰字报一次 shown，切候选不重计。按组异步排队，在 shown 返回 `{recorded:true}` 后再发后续动作，按键和插入不等网络。完整插入成功发 accept，等待 Host 关联真实用户发送。部分插入成功发 partial，之后重绑余文也保留原 key 和 index，不再计算完整采纳。Esc 发 dismiss，明确另行输入发 ignore。无展示、失焦、超时、销毁、撤权不推断忽略。不上传原文、改写 Diff 或最终分类。`recorded:false` 不补造结果。使用独立于预测流取消的反馈请求。
- [Static] `/stats` 只发 `{op:'read'}` 或 `{op:'clear'}`，直接返回 `{day,month}`，无 policyRev。两者均为 `{period,requests,usage,cost,outcomes,pending,budget}`，日期由 Host 给出 `YYYY-MM-DD`、`YYYY-MM`。usage 四键为 `inputTokens/cacheReadTokens/cacheWriteTokens/outputTokens`，各自为非负整数或 `'unknown'`。总输入仅前三项，总消耗再加输出，任一所需分项未知则合计未知。cost 只能是 `'unknown'` 或 `{kind:'estimated',currency,amount}`，显式标注估算，避免把微小费用舍入成零。无预测时请求和 Token 计数为 0，费用无价仍未知。
- [Static] outcomes 四键为 `accepted_verbatim/accepted_edited/partial_accepted/dismissed_or_ignored`。采纳率为前三项之和除以全部四项之和，分母为零显示未知。pending 单列，不能用请求数做分母。缓存回放可能产生新展示样本。清除需明确说明仅清展示，原日/月预算状态可能仍为 warning、unknown 或 paused。

### 5.3 原生设置页七区

[Static] 沿用单一 `settings.section`，id 为 `nextcue`。复用宿主主题变量、字号、明暗切换和 zh/en 词典，按 01 §7.3 区分常用与高级选项。初始关闭或无授权时先说明外发对象，一键操作先写 privacy 再写 line。只读行配置禁用 line 控件并提供配置说明。冲突提示只用公开清单与槽订阅，不改其他插件。

| 分区 | [Static] 字段与操作 |
| --- | --- |
| 常规 | `line.enabled/nextMessage/draftContinuation/debounceMs/maxCandidates`，默认 800ms、自动续写至少 3 个有效字素且有实质变化。 |
| 模型与性能 | `line.route` 为 follow_session 或 fixed 加 provider/model。performance 为 fast、balanced、quality、custom。后者编辑 `local.custom.inputTokens/outputTokens/temperature/timeoutMs`，温度可空，超时最多 5000ms。只允许同 provider 且经确认的 supported 或 none 目标，unconfirmed 提示映射。 |
| 个性化 | 全局/当前项目卡片，学习暂停 `local.learningPaused`，两域上限 `maxGlobalRules/maxProjectRules` 默认各 15。证据只读，按域或全部清除二次确认。 |
| 快捷键 | `local.shortcuts` 完整保存 windows/linux/macos 各自的 accept、partial、next、previous、dismiss、manual，null 解绑。保留默认恢复、自冲突和危险键拒绝、IME 与菜单让权。 |
| 用量与预算 | 今日/本月、四分项、费用、采纳、待定和预算。完善 `guards.ts` 现有仅判对象的预算检查。`local.budget` 为 null 或 `{currency,day,month,alertFraction}`。币种三个大写字母，两期均有 requests、tokens 正整数和 amount 正数，每项可 null。提醒比例为 (0,1] 或 null。off 未设置、active 正常、warning 到提醒线、paused 达限、unknown 计量不完整。未知时解释金额或 Token 限制及次数仍有效。 |
| 隐私与数据 | standard、personalized、strict。严格模式除 sessionContext 外七项权限必须为 false。其余模式分别控制两域偏好、草稿、historyAnalysis 与 historyToModel、feedbackLearning 与 feedbackToModel。说明后台云端外发及脱敏边界，本地保存不等于离线推理。维护 authorizedProviders、approvedFallbacks 和工作区白名单，独立区分记忆清除与统计清除。 |
| 关于 | NextCue · 智能输入预测、版本、MIT、安全说明。尚未公开的仓库和反馈入口不编造链接。 |

### 5.4 真实 DSH 浏览器验收

1. [Unverified] 首测官方 `0.4.0-rc.1` Web，隔离 profile。记录内核/平台、路由、模式、步骤、预期与实际、脱敏截图或日志。确认首次关闭不外发，启用/撤权、只读行、跨窗口 stale、卸载重挂和冲突提示。对七入口分别验证非法来源、无凭据和非 owner 拒绝。
2. [Unverified] 复测整句、续写、手动、切换、部分与完整采纳、中文 IME、原生菜单、滚动缩放、明暗与双语。确认灰字首绘才上报，用户手动发送才关联；核对四类、待定、重挂和跨日归属。全程零自动发送、执行工具或变更权限。
3. [Unverified] 双 WorkspaceId 校验历史白名单与严格模式。仅用获准材料验证真实出站、usage 与价格，区分 LRU、B3、断网、拒答、取消和超时。模拟多窗口最后一次额度、清除统计后仍暂停、重启及改限恢复，验证正常聊天与发送始终可用。真实授权 AC-13 样本需另记分母、重复、相关性和失败例，不与离线 30 条合并。桌面和各平台单独验收。
