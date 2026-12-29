# Phase 2 Handoff (Codex)

> [Static] Step 6 只在 `src/shared/` 新增零依赖的 `chunker.ts`。导出 `extractNextChunk(ghostText: string, locale?: string): string` 与 `countEffectiveGraphemes(text: string): number`。前者返回原文前缀，后者计算非空白字素数。
>
> [Static] `src/shared/contracts.ts` 和 `src/shared/constants.ts` 无变更。未修改 `src/client/`、脚手架门禁、构建脚本或依赖。基线为 `main` 上的 `f8b7819`。

## 1. 本次完成内容

- [Static] 部分采纳使用原生 `Intl.Segmenter`，默认 `zh-CN`。保留前导空白，单字连接词并入紧邻词，吸附紧贴标点，剩余不超过 3 个字素时收尾。纯空白和空串返回空串。字素计数用于触发门槛，插入偏移仍按 UTF-16 的 `chunk.length` 计算。
- [Static] B1 与 B2 共用会话序列化、脱敏、标签转义和预算裁剪。短草稿按 B1 所占空间预留预算，长草稿优先压缩可选上下文。明确限制或完整脱敏草稿放不下时返回 `unavailable`。B2 可用于没有已完成回复的空闲会话。未接入历史或偏好取材。
- [Static] B2 保留候选边界空白，按原文裁去最长重复后缀，先后检查元话术和敏感信息，再对裁剪结果去重。首条有效行立即发出，后续候选按连续索引补齐。B1 保持原有边界去空白行为。
- [Static] Host 对续写独立检查总开关、续写开关、会话与草稿权限。只接受本视图有效的 `idle` 锚点，复读活跃日志，拒绝运行中轮次、压缩中或快照推进。相同视图重复获取未变快照可复用原 `turnId`，不延长 10 分钟有效期。新请求、断开、撤权、换轮、释放和卸载均可中止在途流。
- [Static] 固定路由与跟随会话都核对服务商授权，在 `prepareCall` 中核对实际模型、文本能力、思考档位与参数。只保留原有适配器判定及一次明确获准的同服务商映射。以本机 `@deepseek-ai/dsh-llm@0.4.0-rc.1` 的 `src/types.ts` 中 `LlmResolvedModelInfo` 和 `src/index.ts` 中 `prepareCall` 为核对依据。已知 `defaultMaxTokens` 时保守取输出较小值，已知 `context.contextWindow` 时扣除输出再限定输入。自定义温度按冻结契约接受有限数或 `null`，后者省略，准备结果漂移则拒绝。总截止最多 5000 ms，分块不重置。

| [Static] 档位 | 输入估算上限 | 输出上限 | 候选上限 | 最近完成轮数上限 |
| --- | ---: | ---: | ---: | ---: |
| fast | 1500 | 120 | 2 | 2 |
| balanced | 3500 | 200 | 3 | 6 |
| quality | 6000 | 260 | 3 | 12 |
| custom | local.custom.inputTokens | local.custom.outputTokens | line.maxCandidates | 6 |

- [Static] 所有档位再取用户候选上限与模型能力的交集。每个活跃 Session 实例最多 40 项内存 LRU。SHA-256 键涵盖 Host 数据根、profile、WorkspaceId（无归属为 `null`）、sessionId、turnId、锚点与当前 seq、policyRev、原路由与准备结果、有效参数、模板版本、模式、触发方式和脱敏载荷指纹。额外混入本地草稿摘要，防止两个不同草稿脱敏后相同却需要不同的重叠裁剪。仅保存最终摘要键和过滤后的文本数组，空数组表示静默，不落盘。
- [Static] 每次命中前仍检查来源、权限、预算、会话、实际路由和模型能力。命中时按本次六字段 RequestKey 重发 `candidate + done` 或 `none`，不调用 `call.stream`，不产生新推理用量。显式 `none` 立即结束展示，只有上游正常 `finish.stop` 才写缓存。错误、截断、取消和超时均不写入。设置换代、撤权、换轮、压缩、会话释放和卸载均使相关缓存失效。

## 2. 改动文件与契约变更

- [Static] 共享模块新增 `src/shared/chunker.ts`。冻结的 `src/shared/contracts.ts` 无变更，无新增线缆字段。
- [Static] Core 新增 `src/core/prompts/b2.ts`、`src/core/prompts/context.ts`，修改 `src/core/prompts/b1.ts`、`src/core/redact.ts`、`src/core/session.ts`、`src/core/stream.ts`。
- [Static] Host 新增 `src/host/cache.ts`，修改 `src/host/dsh.ts`、`src/host/index.ts`、`src/host/models.ts`、`src/host/predict.ts`、`src/host/settings.ts`、`src/host/turns.ts`。
- [Static] 新增 `tests/unit/chunker.test.mjs`、`tests/unit/draft.test.mjs`、`tests/unit/cache.test.mjs`。更新同目录下 `core.test.mjs`、`fixture.mjs`、`host.test.mjs`、`lifecycle.test.mjs` 和本交接文档。

## 3. 四级验证证据

- [Real DSH] 本轮无新增真实 DSH 运行证据。Phase 1 真实 Web 记录只覆盖当时的整句链路。
- [Auto Test] Windows、Node v22.23.2、npm 10.9.8，执行 `npm run typecheck && npm test`。共 77/77 项通过，含 8 项脚手架、69 项单元与模拟集成，失败、跳过、取消、待办均为 0。新增 26 项。Node 对模拟时钟输出实验性 API 提示。
- [Auto Test] 测试覆盖中英分词、Emoji、独立浏览器打包、长上下文前缀一致、草稿脱敏及空格、重叠与去重、三条分批出帧、权限与锚点、模型参数、超时中止和 LRU。真实 Cordis 加模拟 DSH 服务加载构建产物，两次同条件请求只发起一次流，切换工作区后再调用一次，卸载中止在途流并清除路由。
- [Auto Test] 用 Node `--experimental-test-coverage` 对 `tests/unit/*.test.mjs` 另测，限定统计的 `src/shared/chunker.ts`、`src/core/prompts/b2.ts`、`src/core/redact.ts`、`src/host/cache.ts` 四个文件行、分支和函数覆盖率均为 100%。该数据仅适用于上述四个文件。
- [Static] `tsc --noEmit` 无报错。构建前后 `dist/client.js` 均为 110024 字节，SHA-256 为 `D586D38EB423106D025A31200E063D3C0474FF92ED38BBA50ED575A9F3C8718F`。脚手架断言无 `zod`、无 `react/jsx-runtime`、仅取一次宿主 React。`npm pack --dry-run --ignore-scripts` 清单只有 `cordis.patch.yml`、`package.json`、`dist/client.js` 与 `dist/host.js`。
- [Unverified] 未运行 Step 7 Client、真实 DSH 草稿交互、桌面或云模型。真实中止传播、服务商计费、前缀缓存命中率、延迟和各平台 IME 均待实测。

## 4. 已知风险 / 未解决问题

- [Static] 输入预算沿用本地估算，不能用于计费。B1/B2 System 按规范不同，超长草稿也可能挤占更多上下文。账本仍属 Phase 4，有有效日/月限额时沿用 `503 unavailable`，不放行推理或缓存回放。未提供可核实用量与价格时保持未知。
- [Static] 预测缓存按锚点与触发方式隔离，切换视图、触发方式或重新签发过期锚点会重新推理。命中仍执行模型准备与能力检查，无法核实时不会回放。当前会话取材沿用最近 2048 个事件的有界快照，明确限制识别仍依赖中英文规则。
- [Unverified] 不同浏览器与 Node 的 ICU 分词词典可能有差异。模型实际接受的温度范围、真实上下文消耗与思考关闭的最终出站表现需按适配器取证。

## 5. 下一位 Agent 接手清单

1. [Unverified] Step 7 在 Client 从 `../shared/chunker.ts` 导入两个函数，从 `constants.ts` 读取 `LIMITS`。对 `contracts.ts` 仅使用类型导入。设置页分别控制草稿续写和草稿授权，串行更新策略版本，处理 Loader 重载后的 `409 stale` 重读，复核独立模型、四档参数、映射与自定义快捷键。
2. [Unverified] 活动编辑器须可编辑、聚焦、普通输入态、无 claim、末尾折叠、无内联芯片，附件不展开。自动触发要求至少 3 个有效字素且较上次有实质改变，仅比较副本忽略纯空白变更，保留草稿原文。默认防抖 800 ms。手动非空可跳过长度和防抖，两者都须先核对四项权限。
3. [Unverified] 到期或手动时调用 `POST /turn`，仅带 `sessionId/viewId/phase='idle'`。返回后复核策略、草稿、原 span 与视图代次，再发 `POST /predict`。显式组装六字段 RequestKey，加 `mode='draft_continuation'`、`trigger='pause'|'manual'` 和原始 `draft`。不要混入 `phase`。短自动草稿为 `400 invalid`，越权为 `403 forbidden`，过期为 `409 stale`，静默退出。复用 NDJSON 守卫，保留后缀空白。
4. [Unverified] 按架构 §7.1 实现卡片内三层只读 Range 测量、滚动视口裁剪、首行 `text-indent` 和超界隐藏。按 §3.3 对剩余灰字分词。部分采纳先中止旧流并记录 `pendingSelfInsert`，仅调用 `insertText(chunk, originalSpan)`。自插入确认后按 UTF-16 长度累计 consumed，保留原线缆索引和单候选余文，同帧重绑，吞掉本次防抖。失败立即放弃。保持零自动发送、零工具调用。
5. [Unverified] 在隔离的真实 DSH 0.4.0-rc.1 Web 浏览器验证多行中英文、尾空格、Emoji、部分与完整采纳、切换及撤销。覆盖真实中文 IME 和 50 ms 保护窗、原生 `/` 与 `@` 菜单、发送键让权、焦点与选区漂移、并排会话、主题、缩放、撤权和卸载。记录版本和脱敏日志或截图，区分受控接收端与云端样本。
