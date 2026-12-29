# Phase 1 Handoff (Codex)

> **[Static] Step 4 共享契约变更仅限常量搬移。** 新增 [constants.ts](../../src/shared/constants.ts)，由 [contracts.ts](../../src/shared/contracts.ts) 按原名重新导出 `PATHS`、`LIMITS`、`PLATFORMS`、`ACTIONS`、`DEFAULT_SHORTCUTS`、`DEFAULT_CONFIG`、`TURN_PHASES`、`REASONING_OFF_STATES`、`ROUTE_FAILURE_CODES`、`FAILURE_CODES`、`OUTCOMES`。内部 `GENERAL_FAILURE_CODES` 同步移入常量模块。原有公开字段、取值、默认值、类型和 Zod Schema 不变。常量模块只有编译期 `import type`，Client 运行时从该模块取值，对 `contracts.ts` 只允许 `import type`。
>
> **[Unverified] Step 5 尚未开始。** Client 仍为空入口，没有灰字、键位、采纳或真实 DSH 端到端验收。

## 1. 本次完成内容

- [Static] 依照 [接口规格 00](../spec/00-dsh-interface-spec.md)、[冻结架构 01](../spec/01-architecture-and-contracts.md) 和 [运行期 Prompt §三](../prompts/02-runtime-llm-prompts.md) 实现 B1 整句预测。只读活跃会话自身实时事件，识别真实用户来源、明确限制与公开回复。工具按 `callId` 配对，只给名称及完成、失败或未知状态。跳过注入、尝试、推理、中断内容、工具参数与结果正文。先对入选材料做五类脱敏，再组装并复查载荷。未使用草稿、冷历史、偏好或反馈。
- [Static] Host 通过 `ctx.inject` 挂载连接、会话、Agent 和模型服务。四条精确路由、两类会话监听和请求清理均归属子作用域 `effect`。模型只走独立 `prepareCall` 和 `call.stream`，不提供工具、会话标识或发送入口。配置换代、释放会话、新轮开始、断开、取消 reader 和卸载都会使相关在途请求失效。
- [Static] 每个视图保留一个短期锚点。自动触发按活跃会话对象与起始序号同步占用，并复核轮次号、成功结束、最终公开文本和无后继轮。允许显式手动复用实时锚点。模型只消费 `text-delta.text`，按行验证、过滤元话术、敏感文本和近重复。除显式静默外，只有 `finish.reason.kind === 'stop'` 可正常收尾。

## 2. 改动文件与契约变更

| 证据 | 文件 | 变更 |
| --- | --- | --- |
| [Static] | `src/shared/constants.ts`、`src/shared/contracts.ts` | 见首部。Client 可独立打包运行时常量。 |
| [Static] | `src/core/redact.ts`、`session.ts`、`prompts/b1.ts`、`stream.ts` | 脱敏、轮次与上下文、固定模板与估算预算、增量 UTF-8 和模型行校验。 |
| [Static] | `src/host/index.ts`、`dsh.ts`、`http.ts`、`settings.ts` | 插件入口、宿主最小只读类型、请求限制与错误投影、分区写入和版本换代。 |
| [Static] | `src/host/turns.ts`、`models.ts`、`requests.ts`、`predict.ts` | 锚点、模型能力与同服务商映射、统一取消和 NDJSON 响应。 |
| [Static] | `tests/unit/fixture.mjs`、`core.test.mjs`、`host.test.mjs`、`lifecycle.test.mjs`、`settings.test.mjs` | 合成事件、临时 profile、可控流、真实 Cordis 加模拟 DSH 服务和回归断言。 |
| [Static] | `package.json`、`package-lock.json`、`tsconfig.json` | 测试同时运行脚手架与单测。添加开发依赖 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`、`@deepseek-ai/cordis@4.3.0` 和 `@types/node@22.20.8`。允许直接导入 `.ts`，保留 `noEmit`。 |
| [Static] | `docs/handoff/phase-1-codex.md` | 本报告。未改 `src/client/index.ts`、`tests/scaffold.test.mjs`、补丁、构建脚本和冻结规格。 |

## 3. 四级验证证据

- [Real DSH] 无。没有启动 DSH、安装插件、访问真实会话或调用外部预测模型。
- [Auto Test] Windows、Node `v22.23.2`、npm `10.9.8`。`npm run typecheck && npm test` 的测试部分通过 **44/44**，脚手架 8 项、单测和模拟集成 36 项，0 失败、0 跳过、0 取消。独立临时目录以锁文件执行 `npm ci --ignore-scripts` 后也通过类型检查和同一批 44 项。原 Client 无 Zod、无 JSX runtime 门禁保持生效，另以 esbuild 输入清单核实常量模块单独打包没有其他输入。
- [Auto Test] 运行 `node --experimental-test-coverage --test-coverage-include="src/core/**/*.ts" --test-coverage-include="src/host/**/*.ts" --test tests/unit/*.test.mjs`。Node 对加载的 Core/Host 可执行 TS 报告行 100.00%、分支 91.84%、函数 97.12%。纯类型声明、未加载的文件、真实宿主和前端不在该分母。
- [Auto Test] 两窗口同轮并发仅一次准备和调用。第一条可在第二条释放前读取。模拟时钟验证准备耗时 4000 ms 加流 999 ms 仍有效，第 5000 ms 中止，永不返回的准备也能退出。另用真实时钟和停滞的模拟流测 1 次，5011 ms 收到唯一 `timeout` 终帧且信号已中止。断开、reader 取消、撤权、关闭、释放、换轮及卸载均有独立断言。真实 Cordis 搭配模拟服务验证缺少 profile 时也可挂载和释放四条路由。
- [Static] `npm run typecheck`、`npm run build` 和 `npm pack --dry-run --ignore-scripts` 成功。产物 `dist/host.js` 801165 字节、`dist/client.js` 1227 字节，打包预检只有两份 JS、`cordis.patch.yml` 和 `package.json`。`dist/` 按项目规则忽略。没有发布、推送或变更包版本。
- [Unverified] 真实 DSH 认证、Loader 重载、适配器最终出站、模型生成质量与费用、网络中止传播、多窗口界面失效、灰字延迟、输入与卸载体验均待实测。模拟中的计时不能证明服务端停止计费。

## 4. 已知风险 / 未解决问题

- [Static] 事件快照从 `max(inheritedEventCount, firstLiveSeq, session.seq - 2048)` 到读取前的 `session.seq`，按连续序号核实。压缩边界之前的材料剔除。极长轮缺少开始、只有恢复种子、非成功收尾或读取期间日志变化时可能没有建议。限制语句靠中英文规则提取，无法覆盖全部自然语言。每视图一个锚点，10 分钟有效，最多保留 256 个视图，过期后不能自动补发。
- [Static] 均衡档最近最多 6 轮，输入约 3500 tokens 为本地估算上限，输出 `maxTokens: 200`，候选最多 3。保留已识别限制，放不下时静默。草稿、缓存、学习、用量账本及统计入口留待后续阶段。设置中已有有效日/月限额时，本阶段返回 `unavailable`，不在无法执行限额时继续花费。不得展示零费用。
- [Static] 对 `deepseek-official` 和 `deepseek-account`，仅在解析到实际 `off` 项并在准备后复核通过时调用。`none` 仅识别 `openai` 下精确匹配 `gpt-4.1-mini` 或日期快照 `gpt-4.1-mini-2025-04-14` 且未声明推理档位的路由，依据 [OpenAI 模型说明](https://developers.openai.com/api/docs/models/gpt-4.1-mini）。该条目已标记弃用，未内置为默认或回退模型。其他无法确认的适配器即便列出 `off` 也按 `unconfirmed` 处理。[Unverified] 需实测实际部署是否按声明提供对应模型及关闭语义。
- [Static] 配置写入只在当前 Host 作用域内串行。文件按 profile 安全编码，使用同目录临时文件替换。缺 profile 时不猜路径。写入失败需重读，失败的撤权不能当作已持久化。`configEditor.edit` 可能使旧作用域被替换，旧请求此时返回 `stale`，重读确认实际配置。[Unverified] 多进程同时写同一 profile、其他窗口已显示的候选撤销时序和服务商收到请求后的撤回均无保障。
- [Static] 独立安装验证副本位于 `.tmp/phase-1-check-714a6b/`，自动审批拒绝清理命令并只报告 `blocked by policy`。约 42.4 MiB，已由既有 Git 忽略规则排除，未进入包或提交。

## 5. 下一位 Agent 接手清单

### [Static] Step 5 的 Client 调用顺序

1. Web 使用同源 Fetch，基路径 `/api/dsh-nextcue/v1`，全部精确 POST、`Content-Type: application/json`、无查询参数，请求体至多 64 KiB，ID 建议 UUID，限制为 1～256 个非空白字符。宿主共享 `/api` 校验可信 Host、认证和 owner，回调只收到 `Request`。Host 再按原始 Host 头复核可选 Origin 与跨站标记。不要用 `dsh.internal` 拼网络地址。响应 `Cache-Control: no-store`。
2. `/settings` 发送 `{"op":"read"}`，取 `{config,policyRev,canEditLine}`。`/models` 发送 `{}` 或 `{sessionId}`，取 `{current,choices}`。无可核实的当前会话时 `current: null`。模型只含 `provider/model/label?/reasoningOff`。默认关闭且没有已授权服务商，先说明后台外发并获取用户同意。
3. `/settings` 单次写 `{op:'write',section,policyRev,value}`，`value` 必须是该分区完整新值。先将已同意的服务商加入 `privacy.authorizedProviders`，用返回的新版本写 `line.enabled=true`。`canEditLine:false` 时禁用行编辑，仅允许用户自行调整 `nextcue` 行，保留独立配置入口。`local` 和 `privacy` 分别存入 `config/dsh-nextcue/<profile>/local.json` 和 `data/dsh-nextcue/<profile>/privacy.json`。遇 `409 stale` 先重读核对，禁止盲目覆盖。设置变更立即撤下旧预览并取消请求。
4. 活动视图挂载时生成 `viewId`。总开关、整句和会话上下文已允许时，在运行态调用 `/turn`，提交 `{sessionId,viewId,phase:'running'}`，返回原三字段加 `turnId,policyRev`。仅在本视图实际观察到 `true → false` 且边沿前取得本轮锚点、当前可编辑空框仍有效时，调用 `/predict`。不要把 `phase` 一并展开到请求里。

```js
const input = {
  requestId: crypto.randomUUID(), viewId, sessionId,
  turnId: anchor.turnId, policyRev: anchor.policyRev, draftRev,
  mode: 'next_message', trigger: 'completed',
}
```

5. 手动空框可复用有效的实时锚点，或用 `phase:'latest_completed'` 重新请求 `/turn`，再发 `trigger:'manual'`。后者用于自动或草稿时为 `403 forbidden`。`phase:'idle'` 只锚定空闲快照，不能做整句预测。有效 idle 锚点的 `draft_continuation` 请求返回 `503 unavailable`。Step 5 不上传草稿，不调用 `memory/feedback/stats`。
6. 开流前非 2xx 只解码可信 `ApiFailure`。`403 provider_unauthorized` 和 `422 reasoning_unconfirmed` 必带 `route:{provider,model}`，按会话、错误码和路由至多提示一次。用户确认后才写 `privacy.approvedFallbacks` 的 `{provider,fromModel,toModel}`。只允许同服务商且可核实的目标，不自动重试。宿主认证错误可能不是 JSON，静默退出。
7. `200 application/x-ndjson` 用增量 UTF-8 解码。每帧严格比对六字段 `requestId/viewId/sessionId/turnId/policyRev/draftRev`，首个 `candidate` 即显示，按 `index` 从 0 追加。唯一终帧为 `done`（核对 `count`）、`none` 或 `error`。出错、缺终帧、失焦、输入、光标移动、切会话或新轮均撤下旧预览。主动取消 Fetch 与 reader，不回滚已插入内容。Client 只用轻量守卫。

### [Unverified] 在真实 DSH 中优先取证

- 用干净 profile 和官方 `0.4.0-rc.1` Web 首测。记录内核、平台、模型、网络、样本数及脱敏截图或日志。验证初装零外发、首次同意、行配置重载和关闭后可重新开启。分别验证非法 Host、跨站、不匹配 Origin、缺凭据和非 owner 均无法读取或消耗额度。
- 对照 AC-02、03、05、08 验证两窗口一次、初挂空闲不自动触发、显式手动、静默、首行灰字和占位符是否重叠。授权测试环境检查最终模型载荷脱敏与思考关闭，记录回复完成至首条可见时间。禁止用真实密钥或未授权对话构造样本。
- 复核焦点、折叠末尾、原始 `TokenSpan`、`draftRev`、IME 和原生菜单。Tab 只调用 `insertText(text, originalSpan)`，返回 true 才算成功。确认可撤销、Esc 能忽略、没有自动发送、工具执行或审批。实测撤权、断网、超时、禁用和卸载后迟到内容不复活，原聊天和键位正常。桌面与其他平台分别取证。
