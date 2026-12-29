# Phase 0 Handoff (Codex)

## 1. 本次完成内容

- [Static] 已完整读取 [AGENTS.md](../../AGENTS.md) 和 [prd.md](../../prd.md)。开始时没有更早的阶段交接。完成 [DSH 接口规格](../spec/00-dsh-interface-spec.md)，覆盖包挂载、会话与工作区、模型与计量、受保护通信、持久化、输入与设置、冲突检测、分发规则和 AC-01～AC-13 待测清单。
- [Static] 项目没有锁定宿主版本。本轮选 [官方 dsh-v0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1)（`a27af8b2726eccfcbdbffc1c79b5100248bb81bc`）为主基线，另比对官方 0.2.1-rc.2 和 0.3.0-rc.3。社区快照和完整提交号见规格 §1。
- [Static] 主基线提供完成一次整句预测所需的接口。建议先验证当前会话成功收尾、独立模型调用、第一条候选预览、用户按键仅插入草稿这条路径。涉及的 NextCue 设计尚待契约评审。
- [Static] 公共注册表只读查询 `npm view dsh-nextcue` 返回 E404。收录入口为 `awesome-dsh-plugin/awesome-dsh-plugin`，按一份 YAML 准备，建议 `category: ui`。图标用 GitHub 托管的 HTTPS 光栅图。市场应用读取发布目录，不向 `dsh-market` 提交收录 PR。依据及原始查询结果见规格 §7。

## 2. 改动文件与契约变更

- [Static] 仅新增 [docs/spec/00-dsh-interface-spec.md](../spec/00-dsh-interface-spec.md) 与 [docs/handoff/phase-0-codex.md](./phase-0-codex.md)。
- [Static] `src/shared/contracts.ts` 没有变更。本轮没有创建该文件、业务代码、工程脚手架或实际插件配置。规格内 JSON / YAML 仅作说明。未修改 PRD、AGENTS 和既有 prompts。
- [Static] `D:\NextCue` 不在 Git 工作树中，`git status` 返回 `not a git repository`。两份文档已落盘，未初始化仓库、未创建分支或提交。

## 3. 四级验证证据

- [Real DSH] 无。未启动或操作 DSH，未访问用户会话内容、发送聊天、调用预测模型、安装或启用插件。
- [Auto Test] 无。未执行宿主或插件代码、单元测试、模拟测试和离线 Eval。
- [Static] 核对官方标签、提交、类型声明、调用与实现，以及两个同名预测包、一个带内置预测的主题、收录库与市场端。规格中 237 处固定提交的文件引用涉及 136 个快照内文件，路径与行号范围已逐一对照。文档检查不替代类型检查、构建或运行验收。
- [Unverified] 本机 DSH Desktop 2.0.18 和 DSH NEXT 2.0.29-next 的内置包清单分别声明 0.2.1-rc.2 和 0.3.0-rc.3。实际加载版本、与官方标签的一致性、目标平台和模型兼容性均未验证。npm 可发布性、市场审批与展示状态亦未验证。

## 4. 已知风险 / 未解决问题

| PRD 范围 | 证据、限制与建议 |
| --- | --- |
| §1.2、AC-01、AC-11、AC-12 | [Static] 官方主基线的桌面窗口为 Electron `BrowserWindow`，应修订 Tauri 假设。旧版 A 缺新版 `Session.readEvents` 入口。B 与主基线更接近。版本选择及证据见规格 §1、§2。[Unverified] 真实安装、Desktop 传输与无残留卸载。 |
| §2.1、AC-02、AC-05 | [Static] `running → idle` 也可能源于取消或失败，需核对同轮 `turn/end` 和未中断的最终回复。模型返回增量，NDJSON 需要自行分行和校验。避免初始空闲和恢复历史触发。见规格 §3.1～§3.3。 |
| §2.2～§2.3、AC-04、AC-06 | [Static] `draftRev` 不覆盖光标移动，失选可能回落文末，引用的坐标长度和草稿文本可不同。复核会话、焦点、选区与原 span 后仅调用 `insertText`。Web 快捷键注册有限制，IME、菜单和 Esc 停止有优先权。见规格 §6.1～§6.2。[Unverified] 多行定位和所有平台键位。 |
| §3、AC-07、AC-08 | [Static] 活跃会话、工作区归属和 owner 准入都不能替代学习或外发授权。使用有宿主鉴权的精确 Fetch 或显式检查 owner 的 RPC。Host 在组装前裁掉未授权材料并脱敏，撤权使缓存和在途结果失效。见规格 §3.1、§4、§5。[Unverified] 最终出站字段、历史继承边界及清除行为。 |
| §4、AC-09、AC-10 | [Static] 用 `agent.model.current()` 取下一步模型，上一轮请求头可能过期。显式 off 要看实际适配器。无法证实时提示，禁止未经授权跨服务商。用量须区分未缓存、缓存读写和输出，缺项可能表现为 0，价格不明或计量不全显示未知。见规格 §3.3～§3.4。[Unverified] 关闭效果、预算精度、1.5 秒目标与 5 秒中止。 |
| §1.2、§5、§7 | [Static] 插件清单、有效槽和内部开关各有不同含义。不能仅因主题存在就宣布冲突。优先非阻塞提示，不主动调用会协调第三方引擎的私有状态路由。见规格 §6.4。市场校验和 npm E404 只代表核查时点，见 §7。 |

## 5. 下一位 Agent 接手清单

1. [Static] 依 [开发流程 Step 2 / Prompt 1A](../prompts/01-dev-workflow-prompts.md) 由用户另行启动 Codex 起草架构与契约。重读根文档、规格、[运行期 Prompt](../prompts/02-runtime-llm-prompts.md) 和本交接，再与 Antigravity 串行评审。Phase 0 到此结束。
2. [Unverified] 起草时先标明目标 DSH 版本和首测环境。若改用本机内核，先对照规格 §1 补齐差异。契约需区分模型增量和前端候选、取消和迟到结果、实际用量和未知、技术访问权和用户授权。
3. [Unverified] 后续按规格 §8 分平台取证。首次实测优先确认成功回复只触发一次、灰字不写草稿、采纳可编辑、没有发送或工具调用、禁用后恢复原行为。收录与发布留到授权阶段。
