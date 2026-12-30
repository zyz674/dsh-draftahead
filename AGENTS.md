# AGENTS.md — DraftAhead（`dsh-draftahead`）双 Agent 协同研发宪法

> 本文件同时约束 **Codex** 与 **Antigravity**。任何新会话在开展工作前，必须先完整阅读本文件、[prd.md](prd.md) 以及最新的阶段交接文档 `docs/handoff/`。

---

## 1. 项目身份与锁定元数据

| 项目 | 锁定值 |
| --- | --- |
| 产品名称 | `DraftAhead` |
| 中文名称 | `DraftAhead · 智能输入预测` |
| 产品类型 | DeepSeek Harness 原生扩展插件 |
| GitHub 仓库名 | `dsh-draftahead` |
| npm 包名 | `dsh-draftahead` |
| 开源协议 | `MIT` |
| 上架路径 | GitHub + GitHub Releases + npm + PR 至 `awesome-dsh-plugin`（供 `dsh-market` 自动同步，**不要**向 `dsh-market` 仓库提收录 PR） |

---

## 2. 七条不可违背的工程红线（NEVER Violate）

1. **永不自动发送 / 永不执行工具**
   预测只产生可编辑的灰字或草稿文本。完整采纳、部分采纳、切换候选、忽略、手动触发均**严禁**发送聊天消息、调用工具、审批操作或变更权限。
2. **明确约束高于已学习偏好**
   当前会话中用户的明确限制（例如「先讨论，暂时别改代码」）永远覆盖任何项目偏好、全局风格或模型对下一步的判断。所有学习得到的偏好必须显式标记 `non_authorizing: true`。
3. **严格的隐私、脱敏与鉴权边界**
   - 未获授权的草稿文本、历史会话、本地偏好必须在 Host 侧拼装 Prompt 前直接剔除，禁止发送给模型。
   - 任何发往预测模型的文本必须先经本地确定性 **Secret Redaction（敏感信息脱敏）**。
   - 禁止经由开发者服务器中转对话，禁止内置任何遥测、埋点或广告。
   - Host 侧插件路由必须实施 **Host / Origin 校验**，防止越权读取会话或盗刷额度。
4. **绝不阻断正常聊天**
   断网、5 秒超时、模型返回畸形、思考模型降级失败、额度用尽或预算触顶时，插件必须静默降级，不得阻塞输入框打字、中文输入法选字、原生菜单或发送按钮。
5. **费用统计必须诚实透明**
   缺失可靠价格表或服务商未返回真实 Token 用量时，必须显示 `未知` / `Unknown`，**严禁**显示为 `0` 或 `¥0` / `$0`。
6. **零宿主改造 & 零残留卸载**
   必须通过 DSH 官方 Cordis 插件机制与 `dsh.bundle.patch`（`cordis.patch.yml`）声明式挂载。所有事件监听、UI 槽位、快捷键、定时器必须使用可逆副作用（`ctx.effect()`），禁用或卸载后不得残留任何界面或按键影响。
7. **四级证据诚实报告制度**
   禁止笼统宣称「已通过 / 已兼容」。所有验收与交接结论必须逐条标注以下四类标签之一：
   - `[Real DSH]`：在真实 DSH 进程与界面中实测并附带日志或截图；
   - `[Auto Test]`：自动化单元/集成/模拟/离线 Eval 测试通过；
   - `[Static]`：TypeScript 类型检查、Lint 或源码静态核查；
   - `[Unverified]`：尚未在对应真实环境验证（未验证的平台严禁在 README 中标为已兼容）。

---

## 3. Codex × Antigravity 单分支串行乒乓协同规范

本项目采用 **「单分支串行乒乓 + 契约先行 + 交叉验收」** 模式，彻底规避并发修改冲突：

1. **串行接力，严禁并发写同一工作区**
   - 同一时间仅由**一位 Agent** 在当前主开发分支上工作。
   - 完成当前阶段/任务卡后，必须保持代码可构建、提交清晰的阶段 Commit（或说明未提交改动），并写入结构化交接报告 `docs/handoff/phase-<N>-<agent>.md`，再由用户启动另一位 Agent 接棒。
2. **明确专长分工（但共享契约）**
   - **Codex 主责**：Phase 0 DSH 源码接口实探、架构与契约起草、Host 侧 Cordis 插件（`ctx.llm` 适配与思考模式关闭、`SessionEvent` 抽取、NDJSON 流式解析、Abort 并发守卫、LRU 缓存、Secret Redaction、Host/Origin 鉴权）、纯业务逻辑（三层本地记忆、Edit-Diff 离线提炼、中文 `Intl.Segmenter` 分词、用量与预算熔断）、自动化测试、离线 Eval、安全/并发代码审计、构建与 npm 打包。
   - **Antigravity 主责**：前端交互与架构评审、Client 侧 React/Cordis 扩展（`conversation.input.overlay` 多行灰字镜像层、中文 IME 与 `/` `@` 原生菜单让权、自定义快捷键、7 分区原生设置面板、明暗主题与中英文 i18n、同类插件冲突提示）、**真实 DSH Web UI 浏览器交互实测验收**、品牌视觉与 `awesome-dsh-plugin` 光栅图标（PNG/WebP）、中英文文档与发布演练。
3. **契约即唯一真相（SSOT）**
   - 产品需求：`prd.md`
   - 已核验的 DSH 真实接口：`docs/spec/00-dsh-interface-spec.md`（严禁编造此文档以外的 DSH API）
   - 冻结的架构与通信契约：`docs/spec/01-architecture-and-contracts.md` 与 `src/shared/contracts.ts`
   - 运行期 LLM Prompt 规范：`docs/prompts/02-runtime-llm-prompts.md`
   - 任何 Agent 修改 `src/shared/contracts.ts`，必须在交接报告首部高亮说明变更字段及影响范围。
4. **推荐目录职责边界**
   - `src/host/`、`src/core/`、`tests/unit/`、`tests/eval/`：主要由 Codex 维护
   - `src/client/`、`assets/`、`docs/demos/`：主要由 Antigravity 维护
   - `src/shared/`：双方共享契约，变更须记录于交接单
   - `docs/spec/`、`docs/handoff/`、`docs/release/`：按阶段由负责 Agent 更新

---

## 4. 关键锁定的默认产品参数（避免双方理解漂移）

- **草稿停顿触发默认延迟**：`800ms`（可调）+ 最小触发门槛（有效草稿 ≥ 3 字符且较上次请求文本有实质变更）。
- **请求超时**：`5000ms`（5 秒），超时即取消并静默降级。
- **候选数**：`0～3` 条，采用 NDJSON 流式协议，第 1 条闭合即上屏，支持显式 `{"none":true}` 静默。
- **默认快捷键**：
  - 完整采纳：`Tab`
  - 部分采纳：`Ctrl + →`（Windows / Linux），`Option + →`（macOS）
  - 切换候选：`Alt + ↓` / `Alt + ↑`
  - 忽略：`Esc`
  - 手动预测：`Ctrl + Alt + Enter`
- **思考/推理模型处理**：跟随当前会话模型时，默认显式关闭 `thinking` / `reasoning`；强制思考模型不可关闭时提示用户并允许映射同服务商非思考轻量模型。
- **离线行为学习阈值**：交互时不实时调模型反思；同类改写累计 ≥ 3 次或空闲批处理时提炼为可审计规则卡片（全局与单项目各设上限，默认 15 条）。

---

## 5. 交接报告标准模板（`docs/handoff/phase-<N>-<agent>.md`）

每次交接必须按以下 5 节输出：

```markdown
# Phase <N> Handoff (<Codex | Antigravity>)

## 1. 本次完成内容
- ...

## 2. 改动文件与契约变更
- 改动文件列表：...
- `src/shared/contracts.ts` 是否有变更：无 / 有（列出 diff 要点）

## 3. 四级验证证据
- `[Real DSH]` ...
- `[Auto Test]` ...
- `[Static]` ...
- `[Unverified]` ...

## 4. 已知风险 / 未解决问题
- ...

## 5. 下一位 Agent 接手清单
- ...
```
