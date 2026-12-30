<p align="center">
  <img src="assets/banner.png" alt="DraftAhead · 智能输入预测" width="100%">
</p>

<p align="center">
  <strong>DraftAhead · 智能输入预测（DeepSeek Harness 原生扩展插件）</strong><br>
  <em>Your next thought, one Tab away.</em> ｜ 心中所想，一键即达。
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2563EB.svg" alt="MIT 协议"></a>
  <a href="docs/spec/00-dsh-interface-spec.md"><img src="https://img.shields.io/badge/DSH%20目标基线-0.4.0--rc.1-0EA5E9.svg" alt="DSH 目标基线 0.4.0-rc.1"></a>
  <a href="THIRD_PARTY_NOTICES.md"><img src="https://img.shields.io/badge/Client%20产物-零第三方运行时依赖-0F172A.svg" alt="Client 零第三方运行时依赖"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/状态-v1.0.0-334155.svg" alt="v1.0.0"></a>
</p>

---

**DraftAhead（`dsh-draftahead`）** 是面向 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 打造的原生 Cordis 扩展插件。它在 AI 回复结束后预测下一条消息，在你输入停顿后续写草稿，零宿主源码改造，且**永不自动发送消息、永不调用工具、永不擅自变更权限**。

> **核心安全底线**：完整采纳、部分采纳、切换候选、忽略或手动触发，都只会产生可编辑的灰字或草稿文本。**是否发送以及何时发送，永远由你本人决定。**

---

## 核心差异化优势

相比仅做简单补全的基础预测插件，DraftAhead 针对真实 Agent 研发与协作工作流重点打造了四大能力：

1. **约束感知与 `SessionEvent` 任务进度感知**
   - **明确约束高于已学习偏好**：当前会话中的用户限制（例如「先讨论原因和方案，暂时不要改代码」）永远优先于历史偏好与模型对下一步的判断，绝不替用户授权开工或修改文件。
   - **结构化任务进度抽取**：结合 DSH `SessionEvent` 事件流中配对的 `tool/call` 与 `tool/result` 状态识别「已完成事项 vs. 待验证事项」，避免重复建议已经执行过的操作。
   - **NDJSON 流式多候选与显式静默**：单次流式生成 `0～3` 条有实质差异的候选，第 1 条闭合即刻上屏；对话自然结束或意图不明时显式返回 `{"none":true}` 静默，不强行编造客套建议。

2. **三层隔离本地记忆与改写 Diff 离线学习**
   - 严格区分 **当前会话**、**按 `WorkspaceId` 隔离的当前项目偏好**（绝不跨项目混入原始对话）与 **全局表达风格**（全局与单项目默认上限各 `15` 条）。
   - 所有手动与学习得到的规则均强制标记 `non_authorizing: true`，并主动拦截包含「自动发送 / 跳过确认 / 直接改代码」等操作授权语义的规则。
   - 交互期绝不实时调模型反思；仅在本地采集脱敏改写差异，同类改写累计 **≥ 3 次** 或空闲批处理时离线提炼为带只读来源依据、样本次数与置信度的可审计卡片，支持随时查看、编辑、暂停学习与独立清除。

3. **中文 `Intl.Segmenter` 语义级部分采纳**
   - 部分采纳（Windows / Linux 默认 `Ctrl + →`，macOS 默认 `Option + →`）基于运行时原生 `Intl.Segmenter` 分词，自动向后合并中文虚词/连接字与紧贴标点，按自然短语推进而不机械逐字拆碎，且**零词典包体积负担**。
   - 内置前缀重叠裁剪防止重复插入，并对中文输入法选字（含结束后 `50ms` 保护窗）、原生 `/` 与 `@` 菜单、`@` 文件引用芯片、运行中 `Esc` 及全部发送键无条件让权。

4. **本地 5 类脱敏、诚实「未知」费用计量与预算熔断**
   - 所有出站预测载荷在 Host 侧先经本地确定性 **5 类 Secret Redaction** 脱敏，再组装发往你明确授权的模型服务商。
   - 全部 7 条精确 POST 路由强制执行 DSH owner 鉴权、Host/Origin/跨站校验与 `Cache-Control: no-store`，无开发者中转服务器、无遥测、无广告。
   - 缺失可核实单价或服务商未返回完整 Token 用量时一律诚实显示 **`未知`**（**严禁显示 `0`、`¥0` 或 `$0`**）；日/月预算由持久化账本独立裁决，超限时返回 HTTP `429` 自动暂停后台预测，绝不阻断正常聊天。

---

## 真实运行演示（官方 DSH `0.4.0-rc.1` Web UI）

> 以下三张演示图均在本地干净隔离的官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI 中基于脱敏合成工作区与对话实采（图 1–2 采自更名前候选包对接本地受控 DeepSeek Messages SSE 接收端；图 3 采自更名后的 `dsh-draftahead@1.0.0` 正式包）。

### 1. 浅色主题：约束守卫整句预测与多候选角标
当用户明确约束「先检查登录模块的问题，等我确认后再修改代码」时，AI 排查完成后 DraftAhead 自动在空输入框流式生成 3 条恪守限制的可编辑建议（`1/3 · Tab 采纳 · Alt+↓ 切换 · Esc 忽略`），全程不触发发送：

![浅色主题下约束守卫空框整句预测与多候选角标](docs/demos/demo-next-message-light.png)

### 2. 深色主题：中文草稿续写与 `Ctrl + →` 语义级部分采纳
输入 `帮我检查这个项目` 并触发草稿续写后，按下 `Ctrl + →` 即可按自然短语将 `的代码` 写入真实编辑器草稿，光标紧随其后与剩余灰字 `质量和潜在问题，先输出一份完整报告。` 无缝衔接：

![深色主题下中文草稿续写与部分采纳后的无缝灰字](docs/demos/demo-draft-continuation-dark.png)

### 3. 原生 7 分区设置页：诚实「未知」费用与预算控制
完整融入 DSH 原生设置弹窗（`DraftAhead 智能预测`），仅统计 DraftAhead 自身预测调用、四项 Token 分项与四类互斥采纳明细；缺乏可核实价表或用量时诚实展示 **`未知`**，并在同一原生面板内提供日/月预算配置与隐私外发边界说明：

![融入 DSH 原生风格的 DraftAhead 设置页，展示用量统计与诚实未知费用](docs/demos/demo-settings-overview.png)

---

## 安装、启用、升级与卸载

### 第 1 步：安装 `dsh-draftahead`

安装预构建包无需修改 DSH 宿主源码或本地编译。使用 `dsh plugin` 命令前，请确认 `PATH` 中有可用的 `pnpm`。

#### 方式一：通过插件市场 `dsh-market` 安装（免编译推荐）
在 `dsh-market` 中搜索 **`DraftAhead`** 或 **`dsh-draftahead`** 一键安装。
*（向策展仓库 `awesome-dsh-plugin` 提交的收录 PR 审核合并并同步至 `dsh-market` 后可见。）*

#### 方式二：通过 `dsh plugin` 命令行从 npm 安装（免编译推荐）
向目标 profile（例如 `web`）安装预构建 npm 包（零构建脚本、零本地编译）：

```bash
dsh plugin --profile web add dsh-draftahead
```

#### 方式三：通过 GitHub Releases 预构建 `.tgz` 离线安装（免编译推荐）
从 GitHub Releases 下载预构建包 [`dsh-draftahead-1.0.0.tgz`](https://github.com/zyz674/dsh-draftahead/releases/download/v1.0.0/dsh-draftahead-1.0.0.tgz)，在下载目录中运行以下命令。

```bash
dsh plugin --profile web add ./dsh-draftahead-1.0.0.tgz
```

> [!NOTE]
> **从 Git 源码仓库安装（`github:zyz674/dsh-draftahead`）的限制说明**：本仓库源码分支不提交预构建的 `dist/` 产物，而是通过 `prepack` 脚本（`node build.mjs`）构建。在 DSH `0.4.0-rc.1`（pnpm 11+/12+）下直接运行 `dsh plugin --profile web add github:zyz674/dsh-draftahead` 会因安全策略首次报错 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`，需按终端提示将该精确提交键写入 `$DSH_HOME/profiles/<profile>/pnpm-workspace.yaml` 的 `allowBuilds` 后重跑（期间会在本地拉取开发依赖并编译）。普通用户建议直接使用上方 **npm**、**GitHub Releases `.tgz`** 或 **`dsh-market`** 预构建安装方式。

### 第 2 步：首次授权并启用（必读）

> [!IMPORTANT]
> **首次安装默认关闭以防未经告知后台外发**。
> 安装并启动 DSH 后，请前往 **设置 → DraftAhead 智能预测**，在顶部「首次启用向导」中**一键授权当前服务商并启用**。
> 如需开启输入停顿后的草稿续写，请同步打开「常规 → 输入停顿后续写草稿」并在「隐私与数据」授予「未发送草稿续写」权限。

---

## 默认快捷键

所有快捷键仅在**聚焦且可编辑的聊天输入框内**生效，可在 **设置 → DraftAhead 智能预测 → 快捷键** 按操作系统分别自定义。

| 操作 | Windows / Linux | macOS | 效果 |
| --- | --- | --- | --- |
| 完整采纳 | `Tab` | `Tab` | 将当前候选写入可编辑草稿（绝不发送） |
| 部分采纳（下一词/短语） | `Ctrl + →` | `Option + →` | 基于 `Intl.Segmenter` 插入下一个自然短语 |
| 下一条 / 上一条候选 | `Alt + ↓` / `Alt + ↑` | `Alt + ↓` / `Alt + ↑` | 在最多 3 条候选间切换，不改写草稿 |
| 忽略预览 | `Esc` | `Esc` | 隐藏本次灰字预览，保留已有草稿 |
| 手动触发预测 | `Ctrl + Alt + Enter` | `Ctrl + Alt + Enter` | 空框触发整句预测，有草稿时触发续写 |

**无条件让权规则**：全部发送键（`Enter` / `Shift+Enter` / `Ctrl+Enter` / `Cmd+Enter`）、破坏性编辑键、中文输入法选字（及结束后 `50ms` 保护窗）、原生 `/` 与 `@` 菜单、`@` 文件引用芯片、以及会话运行中的 `Esc` 永远优先于 DraftAhead。

---

## 隐私边界与费用透明声明

### 数据外发与安全边界
- **手动发送聊天 vs. 后台自动预测**：正常聊天消息由您主动发送，但**启用预测后，DraftAhead 会在回复结束或输入停顿时于后台向您明确授权的模型服务商发起预测请求**。将偏好规则保存在本地并不代表推理过程完全离线。
- **三种隐私模式与 8 项独立权限**：提供 `严格模式`、`标准模式（默认）` 与 `个性化模式` 以及 8 项细粒度权限开关。**切换模式绝不会自动扩大权限**；切入 `严格模式` 会立即锁定除当前会话外其余 7 项权限为关闭，但不会删除磁盘中已保存的偏好卡片。
- **Host 侧 5 类确定性敏感信息脱敏（Secret Redaction）**：任何文本发往预测模型前均在本地强制屏蔽：
  1. PEM 私钥块（`-----BEGIN ... PRIVATE KEY-----`）
  2. `Authorization: Bearer`、`Cookie` / `Set-Cookie` 请求头及独立 `Bearer <token>`
  3. 含账号密码的数据库连接串（`postgres://`、`postgresql://`、`mysql://`、`mongodb://`、`mongodb+srv://`、`redis://`、`rediss://`）
  4. `.env` 及环境变量密钥赋值（`*_API_KEY`、`*_SECRET`、`*_TOKEN`、`*_PASSWORD`、`*_PRIVATE_KEY`）
  5. 常见服务商 API Key（`sk-`、`sk-ant-`、`AIza`、`ghp_`、`github_pat_`、`AKIA`）
- **零中转、零遥测与 owner 鉴权**：全部 7 条 `/api/dsh-draftahead/v1/*` 精确路由均受 DSH owner 鉴权与 Host / Origin / `Sec-Fetch-Site` 来源校验保护，统一返回 `Cache-Control: no-store`。插件不经任何开发者服务器中转，无遥测、无埋点、无广告。

### 费用与预算透明原则
- **严禁假零费用**：缺乏可核实模型单价或服务商未返回完整 Token 分项时，费用与受影响合计一律显示 **`未知`**，绝不显示 `0`、`¥0` 或 `$0`。
- **预算熔断与计量边界**：日/月请求数、Token 与金额限额记录在独立持久化账本 `data/dsh-draftahead/<profile>/ledger.json` 中；触顶后立即返回 HTTP `429` 暂停预测，正常聊天与消息发送完全不受影响。因服务商仅在调用完成后返回真实用量且无价表时无法精确计费，DraftAhead 不能承诺最后一笔在途调用绝对不超支，建议同时配置**请求次数上限**。点击「清除展示统计」仅清理展示记录，绝不重置或绕过有效预算账本。

---

## 升级与卸载清理

### 升级插件

```bash
dsh plugin --profile web add dsh-draftahead@latest
```

或安装新版 [GitHub Releases](https://github.com/zyz674/dsh-draftahead/releases) `.tgz` 包，随后重启或重载 DSH profile。

### 卸载与彻底清理

1. **移除插件包**：
   ```bash
   dsh plugin --profile web remove dsh-draftahead
   ```
   所有 UI 插槽、样式、事件监听、快捷键与定时器均通过 `ctx.effect()` 可逆挂载，卸载后不残留界面元素或按键抢占。

2. **清理 profile 行配置覆盖项（如曾在设置页修改过开关）**：
   通过设置页保存「常规」或「模型与性能」中的行配置后，DSH `configEditor` 会在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 中写入 `id: draftahead` 覆盖项（仅含非敏感配置）。如需彻底清理配置层，请同步移除 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 中的 `id: draftahead` 条目。

3. **按需清理本地数据目录**（位于 `$DSH_HOME`，默认为 `~/.dsh`）：
   - `config/dsh-draftahead/<profile>/`：本地快捷键、自定义性能参数、预算配置与暂停学习开关
   - `data/dsh-draftahead/<profile>/`：隐私策略、全局与各工作区偏好卡片、有效预算账本
   - `state/dsh-draftahead/<profile>/`：可重建的展示统计与采纳样本记录

---

## 平台与版本兼容性矩阵（四级证据诚实标注）

DraftAhead 严格遵循四级证据制度（`[Real DSH]` / `[Auto Test]` / `[Static]` / `[Unverified]`），绝不将尚未实测的平台或环境标为已兼容。

| 目标平台 / 能力范围 | 证据级别 | 实测口径与边界说明 |
| --- | --- | --- |
| **目标 DSH 基线（`dsh-v0.4.0-rc.1`）** | `[Real DSH]` / `[Static]` | 当前官方主基线；依赖异步 `Session.readEvents`、`AgentModel.current()`、`ctx.connection.fetch`、`conversation.input.overlay` 与 `settings.section`。 |
| **Windows + DSH `0.4.0-rc.1` Web UI** | `[Real DSH]` | 完整 AC-01～AC-12 真机回归已在正式发布前更名（`NextCue` → `DraftAhead`）前的候选包上，于干净隔离的官方 `0.4.0-rc.1` Web UI + 本地受控 SSE 接收端完成（详见 [v1.0.0 验收报告](docs/release/v1.0.0-verification-report.md)）。更名为 `dsh-draftahead@1.0.0` 后，已基于最终包再次在干净隔离的官方 `0.4.0-rc.1` Web UI 实测零编译安装、`DraftAhead 智能预测` 原生设置挂载、默认关闭向导、关于页 `1.0.0` / MIT / 官方仓库链接、诚实「未知」费用、`/api/dsh-draftahead/v1/{settings,models,memory,stats}` 全部 HTTP `200` 及控制台零报错。 |
| **Host/Core/Client 核心逻辑与 AC-13 离线集** | `[Auto Test]` | Node 22 下 `144` 项脚手架/单元/真 Host 集成测试与 `30` 项 AC-13 离线合成评测全绿；`dist/client.js` 持续通过零第三方运行时依赖门禁。 |
| **真实云端模型延迟、缓存命中与实付计费** | `[Unverified]` | 当前基线未对接真实云端模型做延迟/缓存/中止扣费基准测试，且未内置可核实价表（费用诚实显示「未知」）。 |
| **Windows / macOS / Linux 原生中文输入法** | `[Unverified]` | 组合态识别与 `50ms` 保护窗已通过 `[Auto Test]`，尚未在各 OS 原生中文输入法（微软拼音/搜狗/macOS 拼音/Fcitx 等）实机选字验证。 |
| **macOS 与 Linux 平台** | `[Unverified]` | macOS 默认 `Option + →` 及分平台键位已完成实现与单测，尚待 macOS / Linux 实机验收。 |
| **Electron 桌面端载体（`BrowserWindow`）** | `[Unverified]` | 静态核查复用同一套 Web Client 扩展架构，但桌面载体来源、传输与原生快捷键尚未在真实桌面端实测。 |
| **DSH `0.2.1-rc.2`** | **不兼容** | 依赖已弃用的旧版会话快照与鉴权接口，明确不支持。 |

---

## 常见问题（FAQ）

<details>
<summary><strong>1. 为什么首次安装后默认是关闭状态？</strong></summary>

预测请求会在 AI 回复结束或草稿停顿时于后台自动发往模型服务商。为杜绝「装完插件就在用户不知情的情况下外发对话」的风险，DraftAhead 默认以 `enabled: false`、空授权服务商列表与关闭草稿权限启动。请前往 **设置 → DraftAhead 智能预测** 阅读外发透明说明后一键授权并启用。
</details>

<details>
<summary><strong>2. 如果当前会话使用的是思考/推理模型，无法确认关闭思考怎么办？</strong></summary>

跟随会话模型时，DraftAhead 默认显式关闭思考模式（例如向 DeepSeek 协议发送 `thinking: { type: "disabled" }`）以控制延迟和成本。如果所选模型强制开启推理或无法确认关闭思考，DraftAhead 会安全暂停该模型的后台预测，并在 **设置 → DraftAhead 智能预测 → 模型与性能** 提示你授权映射至**同一服务商下**已核实的非思考轻量模型（绝不会静默切换到未授权的第三方服务商）。
</details>

<details>
<summary><strong>3. 可以和其他预测插件（如 <code>dsh-composer-predictions</code> 或 Codex UI 内置预测）共存吗？</strong></summary>

同时启用多个输入框预测覆盖层容易导致灰字重叠与 `Tab` 键竞争。DraftAhead 内置了纯只读冲突检测（仅读取公开的 `pluginInventory.list()` 与 `conversation.input.overlay` 槽位注册），发现 `dsh-composer-predictions`、`@bosaiting/dsh-composer-predictions`、`@michengai/dsh-codex-ui/composer` 或未知第三方覆盖层时会弹出非阻塞提示并提供一键关闭 DraftAhead 自身的按钮；绝不探测第三方私有接口或改动其他插件配置。
</details>

<details>
<summary><strong>4. 为什么「用量与预算」中的费用估算显示为「未知」？</strong></summary>

DraftAhead 严守「费用透明红线」：在缺少可核实单价表，或模型服务商未返回完整 Token 用量分项时，一律诚实显示 `未知`，严禁显示 `0` 或 `¥0` 误导用户。你依然可以查看所有已返回的真实 Token 分项，并通过设置日/月**请求次数上限**控制预测调用频次。
</details>

---

## 相关文档与社区协作

- [English README (`README.md`)](README.md)
- [产品需求文档（`prd.md`）](prd.md)
- [DSH 接口核查规格（`docs/spec/00-dsh-interface-spec.md`）](docs/spec/00-dsh-interface-spec.md)
- [架构与通信契约（`docs/spec/01-architecture-and-contracts.md`）](docs/spec/01-architecture-and-contracts.md)
- [v1.0.0 正式验收报告（`docs/release/v1.0.0-verification-report.md`）](docs/release/v1.0.0-verification-report.md)
- [更新日志（`CHANGELOG.md`）](CHANGELOG.md)
- [贡献指南（`CONTRIBUTING.md`）](CONTRIBUTING.md)
- [第三方依赖与开源许可声明（`THIRD_PARTY_NOTICES.md`）](THIRD_PARTY_NOTICES.md)
- [提交 Bug 反馈](.github/ISSUE_TEMPLATE/bug_report.md) · [提交功能建议](.github/ISSUE_TEMPLATE/feature_request.md)

## 开源协议

本项目基于 [MIT 协议](LICENSE) 开源 — Copyright (c) 2026 zyz674。
