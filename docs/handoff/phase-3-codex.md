# Phase 3 Handoff (Codex)

> [Static] Step 8 仅包含 Core、Host、单元测试和本交接。**`src/shared/contracts.ts` 无变更**。客户端、构建、安装补丁、包清单、锁文件及脚手架门禁均未修改。

## 1. 本次完成内容

- [Static] 当前会话的 `SessionMemory` 随有效锚点从有界事件快照重建，只在请求内使用。Host 以真实数据根和 profile 确定 `memory/global.json`，以 `workspaceRegistry.resolveBySession` 的 WorkspaceId 确定 `memory/projects/<encodedWorkspaceId>.json`。项目文件包含卡片、历史白名单、脱敏反馈及已处理位置。归属不明时关闭项目读写和历史，保留独立的全局管理入口。
- [Static] `POST /api/dsh-nextcue/v1/memory` 支持冻结的六种操作。所有写入与设置共享 `policyRev`，冲突返回 `409 stale`。同一 profile 内串行处理本地修改，用同目录独占临时文件和 `0o600` 模式写入，最终复核后按文件原子替换。策略换代撤销旧锚点、LRU、在途预测及提炼。严格模式不读取偏好或历史用于预测，管理读取返回空卡片，切换模式本身不清除磁盘内容。
- [Static] 冷历史仅取同工作区、明确授权、非当前会话的交集。管理列表只投影元数据。分析时用只读句柄，跳过继承区，按压缩边界和已完成轮次提取真实用户及公开回复，始终关闭句柄。只有 `historyAnalysis && historyToModel` 才外发摘要。B1/B2 先保留明确限制和当前任务，再按权限放入历史摘要、启用的项目及全局规则。文本脱敏后转义，LRU 区分策略、来源和实际 Prompt。
- [Static] `POST /api/dsh-nextcue/v1/feedback` 只收原六字段 RequestKey、候选原始 index 和动作。Host 在下发候选时登记，覆盖流式首条和缓存命中。续写按原草稿与完整后缀拼接后的指纹比对。只有允许学习且未暂停时才保留脱敏改写差异。无法确定对应关系时保留待定。
- [Static] B3 独立任务标记为 `kind: 'distillation'`，不向 DSH 用户会话写事件，不传工具。只给项目不透明摘要标识、获准且启用的现有规则、同项目脱敏改写。复用服务商、思考关闭、同服务商映射和限额检查。只消费文本增量和正常 stop，使用 `DistillationSchema`、证据数、作用域、授权语义和长度过滤。人工及停用规则不接受模型改写或淘汰。前台请求优先，发布时遇到前台请求则放弃本次写入。
- [Static] `POST /turn` 的 idle 分支先检查续写开关和草稿授权。新增路由、事件监听、控制器和定时器均经 Cordis effect 回收。

## 2. 改动文件与契约变更

- [Static] 新增 `src/core/memory.ts`、`src/core/prompts/b3.ts`、`src/host/memory.ts`、`src/host/history.ts`、`src/host/feedback.ts`。
- [Static] 更新 `src/core/prompts/{context,b1,b2}.ts`、`src/core/{redact,stream}.ts` 和 `src/host/{cache,dsh,index,models,predict,requests,settings,turns}.ts`。
- [Static] 新增 `tests/unit/{memory,feedback}.test.mjs`，更新 `tests/unit/{cache,core,draft,host,lifecycle,settings}.test.mjs`。本报告为 `docs/handoff/phase-3-codex.md`。
- [Static] `src/shared/contracts.ts` 无变更。Host 结构类型仅补充 00 §3.1 的只读持久化接口。未新增 `/stats`、预算账本、Eval 或 UI。

## 3. 四级验证证据

- [Real DSH] 本阶段没有新增真实 DSH 进程或 Web UI 实测证据。Phase 2 截图和日志不用于证明本阶段的功能。
- [Auto Test] Windows、Node v22.23.2、npm 10.9.8。修改前 82/82。最终 `npm run typecheck && npm test` 运行 109 项，109 通过，失败、跳过、取消均为 0。新增记忆与历史 6 项、反馈与离线提炼 21 项。包含真实临时目录读写及重挂、模拟会话与模型流、真实 Cordis 加载构建产物并挂载模拟 DSH 服务。测试未调用云模型。
- [Auto Test] 覆盖 profile 与工作区隔离、无归属拒绝、并发写入、证据防篡改、越权规则、范围上限、列表无正文、冷读成功和失败关闭、撤权中止、严格模式恢复、稳定前缀与缓存失效、六字段关联、四类互斥及待定、跨项目阈值隔离、B3 延迟回写与前台优先、卸载前后定时器和路由回收。
- [Static] `tsc --noEmit` 零错误。核对本机隔离依赖 `@deepseek-ai/dsh-session` 和 `@deepseek-ai/dsh-session-persistence@0.4.0-rc.1` 的 SessionHeader、SessionPersistenceSnapshot 和 SessionHandle。可核实的列表字段为 `header.id`，没有可直接使用的 title 或 updatedAt，因此只返回经 Schema 校验的 `{ id }`，不以 createdAt 冒充更新时间。
- [Static] `npm pack --dry-run --ignore-scripts --json` 仅列出 `cordis.patch.yml`、`dist/client.js`、`dist/host.js` 与 `package.json`。Client 213926 字节，SHA-256 为 `37CBB8699FC75FDE7856D3D308F2B38CFB72625F452F7C1F5344E5242211580C`，与 Step 7 一致。
- [Unverified] 真实 DSH 跨窗口、持久化后端与文件权限、真实用户发送事件时序、云模型最终出站与提炼质量、费用和跨平台表现均待验证。未安装、发布或推送。

## 4. 已知风险 / 未解决问题

- [Static] 本次保守边界为每次最多读取 3 个历史会话，每个最多取 128 个事件并额外读 1 个事件检测截断，最多保留最近 2 个完成轮次的 320 个码点。无法确认尾部时跳过。每项目保留最近 256 条学习事件。每次改写的增删片段各限 160 个码点。关联窗口最多 256 组、10 分钟，过期或多组同时采纳无法可靠判断时维持 pending。
- [Static] 同类改写采用归一化与双字相似度判断。同类达到 3 次，或累计至少 10 条反馈且含至少 3 个实质改写后，等待 1 秒空闲再取最多 10 个改写，硬截止 5 秒，自定义可缩短。只在有后续符合条件的事件时重新调度。全局自动规则使用保守的表达风格词汇过滤，可能漏收合理建议。语义拦截和脱敏是确定性规则，不能保证识别所有自然语言变体。
- [Static] 写队列与版本属于当前 Host 实例。多文件分别原子替换，进程异常退出时不提供跨文件事务。配置了有效预算上限时仍沿用 Phase 2 的保守停发，待 Step 9 接入真实账本。
- [Unverified] 现有 Client 尚未接入反馈上报和记忆管理。没有来自真实用户的采纳样本。B3 成功更新偏好会换代，跨窗口刷新策略需要联调。

## 5. 下一位 Agent 接手清单

1. [Static] Step 9 在 `src/host/index.ts` 已创建的 `feedback` 实例调用 `feedback.summary()`，得到本次挂载期间的只读副本 `{ pending, outcomes }`。首次 shown 按 requestId 建立一组样本。分子为 accepted_verbatim、accepted_edited、partial_accepted，分母再加 dismissed_or_ignored，待定单列，空分母显示未知。日/月归属与持久化应接在 `createTracker.report` 首次展示及 `finish` 终态这两处，只取统计必需的标识、时间和结果。项目学习记录受授权、暂停和清除影响，不适合作统计分母。
2. [Static] Step 9 在 `src/host/predict.ts` 的真实预测流入口和消费循环接请求预留、最新累计 usage 与结算。排除本地缓存命中、准入失败和独立 B3 流。检查取消、超时、静默及拒答，缺失用量或价格保持 unknown。用 profile 串行账本替换 `models.ts` 中临时的 `checkBudget`，分别处理预测和提炼授权，清除统计不得清空有效预算。
3. [Static] Step 9 可直接复用 `buildB1`、`buildB2`、`buildB3`、`parseB3`、`editDiff`、`evidence`、`mergeCards` 和模拟 Host 夹具做离线 Eval，区分合成与真实样本。
4. [Unverified] 后续由 Client 接入实际首次绘制 shown、插入成功后的 accept/partial 及明确 dismiss/ignore。保持原 RequestKey 和线缆 index，保证 shown 先到，不等待网络再处理按键。设置写入使用最新 policyRev，遇 409 重读。真实 DSH 验收需覆盖切工作区、冷历史授权、撤权、删除、卸载及重新启用。
