# Phase 6A Handoff (Codex)

**[Static] Step 12 · `src/shared/contracts.ts` 未变更。** 七条路由、字段、权限模型和 B1/B2/B3 固定模板保持原契约。新增的 `src/shared/rules.ts` 只共享纯函数。

**[Auto Test] 本地候选包 `dsh-nextcue-1.0.0.tgz` 可交给 Antigravity 进行 Step 13。** [Unverified] 真实安装、升级、卸载及 AC-01～AC-13 最终验收仍待 Phase 6B。版本号用于验收，本轮未推送、未公开仓库、未发布 npm 或 Release、未提外部 PR。

## 1. 本次完成内容

- [Static] 基于 `main` 的 `cb93709`，对照 [PRD §6、§7.2](../../prd.md)、[DSH 接口 §7](../spec/00-dsh-interface-spec.md)、[架构与契约](../spec/01-architecture-and-contracts.md) 及 [Phase 5 交接](phase-5-antigravity.md) 核查取材、模型、输入、存储、计费、作用域和分发路径。TypeScript 语法树检查覆盖 Client 16、Core 9、Host 13、Shared 4 个源文件及 `build.mjs`，共 43 个文件。结合调用链与以下回归用例，未发现尚未处理的 P0/P1。
- [Static] `NextCue · 智能输入预测` 的包名为 `dsh-nextcue`，作者 `zyz674`，协议 MIT。清单与锁文件同步为 `1.0.0`，补齐 repository、homepage、bugs、8 个关键词及 `engines.node >=22`，不声明 `engines.dsh`。中英文「关于」区显示[官方仓库](https://github.com/zyz674/dsh-nextcue)和[问题反馈](https://github.com/zyz674/dsh-nextcue/issues)的纯文本地址，提示公开前访问限制和脱敏要求。
- [Static] 构建从 `package.json.version` 读取单一版本值，由 esbuild `define` 注入 `__NEXTCUE_VERSION__`。直接加载 TS 时返回 `dev`。Client 构建核验 esbuild 实际输入，限制为 `src/` 内的 TS/TSX。Host 为独立 ESM，第三方声明随包分发。
- [Static] [CI](../../.github/workflows/ci.yml) 在 push、pull_request 触发，使用 Ubuntu 和 Node 22，限时 15 分钟，只有 `contents: read`。checkout 与 setup-node 固定到完整提交，关闭凭据持久化及包管理器缓存。依次执行 `npm ci --ignore-scripts`、`npm run typecheck`、`npm test`（含生产构建）、`npm run eval`、`npm pack --dry-run --ignore-scripts --json` 和 [八文件校验](../../tests/check-pack.mjs)。无发布步骤。

### 七条工程红线

| 红线 | 代码核查与修复 | 验证范围 |
| --- | --- | --- |
| 1 · 只写可编辑草稿 | [Static] 仅完整和部分采纳两处调用 `inputActions.insertText`。未发现 `setDraft`、表单提交、合成 Enter、会话写回、审批或工具执行调用。Host 的 `predict.send` 只向 NDJSON 响应写帧。两条 `call.stream` 路径只转发已核实的 provider、model、maxTokens 及可选 temperature、reasoningEffort，另加 system、messages 和 signal。 | [Auto Test] 检查了 B1/B2/B3 流入参，并在 B1/B3 的准备结果中混入工具、工具历史和模拟密钥，流入参均无这些字段。发送键、Return 别名、IME、原生菜单、运行态和未绘制预览均有让权检查。 |
| 2 · 明确约束优先 | [Static] B1/B2 优先保留显式约束，预算不足即静默。只读、等待确认场景在首帧前过滤已识别的执行或审批措辞。`safeRule` 与 `isSafeManualRule` 为同一函数。手动卡片由 Host 设置 `non_authorizing: true`，学习卡片经严格 Schema 和合并复核。 | [Auto Test] 覆盖前后端规则同一性、越权措辞、B3 缺失或伪造标记、人工规则保护及三条证据门槛。 |
| 3 · 隐私、脱敏与鉴权 | [Static] 七条路径共用请求校验。授权取材后先脱敏再拼装，整份 Prompt 复查。Client 仅同源、拒绝重定向。Host 仅返回已定义失败码和必要的原路由字段，未发现输出对话或密钥的日志、开发者中转或遥测。 | [Auto Test] 七路分别覆盖来源、长度、严格 Schema 和禁缓存。覆盖撤权、strict、冷历史、跨项目、草稿改写及敏感信息样本，详见下节。 |
| 4 · 不阻断聊天 | [Static] Host 的 turn、predict、models 从接收请求开始计时，包含读体和准备，预测流终帧前共享 5000 ms 上限。Client 七路覆盖 fetch 和解码。旧会话、策略、草稿版本、选区及取消信号共同阻止迟到结果。新一轮开始中止在途 B3，保留未开始的空闲任务。 | [Auto Test] 覆盖未完成请求体、卡住的准备及流、断连、畸形流、同一分块中途取消、思考不可确认、429 暂停与恢复、切换、B3 跨轮回写和撤权。100 次间隔 799 ms 的改写只触发最后一次 turn 和 predict。 |
| 5 · 诚实费用 | [Static] 复核 billing、stats、settings-helpers 和 SettingsView。缺失计数、空账期 Token、无可靠价表或币种不符显示未知。空分母返回 null，页面显示未知。真实请求数可为 0，有已判定样本且无人采纳时可为 0%。 | [Auto Test] 覆盖四项用量、缺测传播、极小金额、空分母、预算串行预留、取消结算、清统计及重载后不能绕过限额。 |
| 6 · 零宿主改造与卸载清理 | [Static] 保留 `dsh.bundle.patch` 和 Cordis 注入。Host 事件和路由、Client 样式、语言包、冲突订阅与请求使用作用域清理。槽位使用 DSH 自带的作用域注销。React 释放编辑器与窗口监听、选区、视口、焦点、可见性、两个 MutationObserver、ResizeObserver、动画帧、定时器及请求。 | [Auto Test] 真实 Cordis 加模拟 DSH 服务完成挂载和卸载。构建后 Client 在 VM 中模拟组件挂载、编辑器替换、会话切换、卸载，检查槽位、样式、语言、监听、观察器、帧与请求释放。 |
| 7 · 证据分级 | [Static] 本轮保留原 README 平台说明，未用源码、模拟、离线 Eval 或历史截图扩大兼容范围。 | [Unverified] 候选包的真机、真实服务商及线上 CI 结论须单独记录。 |

### 隐私边界和并发修复

- [Static] 七个精确 POST 端点为 `/api/dsh-nextcue/v1/` 下的 `turn`、`predict`、`settings`、`models`、`memory`、`feedback`、`stats`。DSH 共享入口负责可信 Host、凭据和 owner。桥接后 URL 已改写，插件另验 Host 格式，Origin 存在时只接受 HTTP(S) 且主机与有效端口一致。[Sec-Fetch-Site](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site) 存在时仅接受 `same-origin`，缺省头按契约兼容。拒绝含混的百分号编码、重复来源、查询或片段。JSON 必须是有效 UTF-8，声明长度与实读均受 64 KiB 上限约束，有声明时还须相符。路由各用严格 Schema，插件返回的 JSON、错误和 NDJSON 都带 `Cache-Control: no-store`。
- [Static] 每次预测按当前策略与会话、工作区取材。草稿只在获准续写时进入 B2。历史正文只读同项目白名单与分析授权的交集，另有外发授权才送模型。分别裁掉未授权的全局及项目规则。strict 锁住除当前上下文外的七项权限，保留已有本地卡片。停学或撤销学习授权后不写学习事件和 Diff，关闭反馈外发后不调用 B3。独立的展示计数、采纳结果与预算账本仍按原契约工作。
- [Static] 扩充 API Key、Bearer、私钥、含密码连接串、`.env` 赋值五类样本，另覆盖 Cookie。补充多行引号、未闭合字段、常用变量别名和更多连接协议。改写草稿前缀不一致时不生成 Diff，前缀一致只提取后缀变化。新全局学习卡片使用本地 UUID，依据摘要由证据次数生成，保留既有卡片 ID，拒绝含超过 3 位数字的自动全局建议，减少长标识跨项目传播。项目卡片的证据仍受原有内容检查。
- [Static] 修正旧设置读取覆盖新授权、切换项目后旧回包更新界面、未结束的手动锚点请求及同一分块内的取消竞态。用有界的 256 个反馈关联项和已落盘展示记录替代无限增长的去重集合。展示落盘期间拒绝重复，重放的后续候选不能重新占用 ID。每会话 LRU 上限 40，视图锚点最多 256，反馈和锚点有效期为 10 分钟。释放、失效与卸载会清理相应活动引用。
- [Auto Test] 第一轮针对性检查在修复前有 6 项失败，涉及敏感值覆盖、模型参数透传、跨轮 B3、来源校验及两处空统计断言。随后另行复现了全局提炼混入项目数据和同分块取消后继续回调。对应回归已计入下方最终结果。

## 2. 改动文件与契约变更

- [Static] 构建及分发涉及 `package.json`、`package-lock.json`、`build.mjs`、`.github/workflows/ci.yml` 和 `tests/check-pack.mjs`。
- [Static] Host 涉及 `src/host/` 下的 `feedback.ts`、`http.ts`、`index.ts`、`models.ts`、`predict.ts`、`requests.ts`、`settings.ts`。
- [Static] 核心与共享逻辑涉及 `src/core/` 下的 `billing.ts`、`memory.ts`、`redact.ts`、`session.ts`、`stream.ts` 和新增的 `src/shared/rules.ts`。**`src/shared/contracts.ts` 无变更**，没有新增持久化字段或数据迁移。
- [Static] Client 涉及 `src/client/` 下的 `OverlayView.tsx`、`SettingsView.tsx`、`api.ts`、`i18n.ts`、`index.ts`、`keymap.ts`、`ndjson.ts`、`overlay-controller.ts`、`settings-helpers.ts`、`store.ts`。
- [Static] 测试涉及 `tests/scaffold.test.mjs` 和 `tests/unit/` 下的 `client.test.mjs`、`core.test.mjs`、`feedback.test.mjs`、`host.test.mjs`、`lifecycle.test.mjs`、`settings.test.mjs`、`stats.test.mjs`。交接文件为 `docs/handoff/phase-6-audit-codex.md`。

## 3. 四级验证证据

| 证据 | 本轮记录 |
| --- | --- |
| [Real DSH] | 本轮无新增真机证据。[Phase 5 演示](phase-5-antigravity.md) 是此前 DSH `0.4.0-rc.1` Web UI 与受控本地 SSE 的历史记录，不能替代本包验收。 |
| [Static] | Windows、Node `v22.23.2`、npm `10.9.8`。工作区和从 Git 暂存内容导出的干净副本均通过 `npm run typecheck`。解析 CI YAML 并核对触发器、权限、Node 版本及命令顺序。 |
| [Auto Test] | 干净副本先运行 `npm ci --ignore-scripts`。两处均串行完成类型检查、`npm test` **144/144** 和 `npm run eval` **30/30**，各套失败、跳过、取消、待办均为 0。两次运行使用同一组用例，不累加样本。 |
| [Auto Test] | 构建后 Client 的版本等于清单值，无内嵌 package.json、zod、react/jsx-runtime 或第三方模块，工厂执行仅请求一次宿主 React。双语仓库与 Issues 地址、直接运行 TS 的兜底版本均已断言。 |
| [Static] | 2026-12-30 00:06（UTC+8）执行只读 `npm view dsh-nextcue --registry=https://registry.npmjs.org/`，GET 返回 `E404`，退出码 1。仅表示当时公开注册表未找到该包，不保证注册权限或后续可用性。 |
| [Unverified] | 未在 GitHub 托管 runner 上运行 CI，未向远端验证新包的安装、发布或可见性。 |

### 本地正式候选包

[Auto Test] 两处 `npm pack --dry-run --ignore-scripts --json` 与工作区 `npm pack --ignore-scripts --json` 结果一致。实际归档为 `dsh-nextcue-1.0.0.tgz`，压缩后 **229877 字节**，解包共 **1245425 字节**。验证了 SHA-512 完整性，逐项核对 tar 清单和本地文件内容。归档只有下列 8 个普通文件，未包含链接、测试、临时文件、交接文档或密钥文件。五类高置信明文凭据模式扫描无命中。

| [Auto Test] 包内相对路径 | 字节 |
| --- | ---: |
| `LICENSE` | 1063 |
| `README.md` | 17948 |
| `README.zh-CN.md` | 17878 |
| `THIRD_PARTY_NOTICES.md` | 4627 |
| `cordis.patch.yml` | 52 |
| `dist/client.js` | 343265 |
| `dist/host.js` | 859166 |
| `package.json` | 1426 |

- [Auto Test] SHA-256 为 `616e26966f60cad34c0e11da42f46c1af8e2ad92470f19d8de8e4e957d966192`。另向白名单检查器输入含额外 `.env`、缺文件、错版本、重复文件和空文件的五份模拟清单，均按预期被拒。
- [Static] `dist/`、`*.tgz` 与 `.tmp/` 均由 Git 忽略。包在仓库根目录，本地已生成。换工作区可先执行 `npm ci --ignore-scripts`、`npm run build`，再执行 `npm pack --ignore-scripts`。记录实际使用的包摘要以便追溯。

## 4. 已知风险 / 未解决问题

- [Unverified] 静态查找与模拟卸载无法证明长期运行绝无泄漏。真实 DSH 入口的凭据、owner、反代、跨窗口撤权时序和组件反复挂载须实测。上游服务若忽略 AbortSignal，插件可停止等待和丢弃迟到结果，已发出的数据无法撤回。
- [Static] 脱敏和只读话术过滤依赖已识别格式，可能误判或遗漏。全局学习收紧只作用于新写入，不迁移历史数据。为保持提示至多一次，路由与预算提示各记录最多 256 个键，达到上限后抑制新提示直至相应重置，Host 的预算拦截不受影响。
- [Static] 用量账本按冻结契约只统计实际预测，B3 是单独的授权提炼调用，受已触顶预算拦截，预测统计不代表服务商总账单。无可靠价表时金额仍为未知，真实用量后返时最后一次可能超限。
- [Unverified] Windows 真实浏览器对本包的表现、原生中文 IME、Electron、macOS、Linux、真实云端延迟与计费、授权用户质量样本均待验证。离线 Eval 无失败样本，AC-13 的量化通过阈值仍未确定。
- [Static] 本轮按用户给定的私有仓库状态准备。当前 Git 跟踪内容不含预编译 dist，Phase 7 需单独验证 README 的 Git 安装路径和公开资源，不能从本地 tgz 成功推断 Git 安装可用。

## 5. 下一位 Agent 接手清单

1. [Unverified] Antigravity 执行 **Step 13 / Phase 6B**。按 [中文安装说明](../../README.zh-CN.md) 用隔离 DSH 环境和上列本地包完成 AC-01、AC-12。记录安装、默认关闭与空服务商授权、启用、使用、升级、重载、禁用、卸载和宿主恢复。区分实际跨版本升级与同版本重载。留存脱敏日志或截图。
2. [Unverified] AC-02～AC-06 覆盖整句、0～3 候选、续写与部分采纳、跨会话迟到结果、中文选字、菜单和快捷键。逐项确认不发消息、不执行工具、采纳后可编辑，普通聊天输入不受影响。
3. [Unverified] AC-07～AC-10 核验项目隔离、撤权与 strict、两类模型路由和四种性能模式。记录模型、网络、样本量、首字延迟、停顿响应和真实用量。演练断网、超时、思考不明、限额与预算恢复。
4. [Unverified] AC-11 分平台核查中英文、主题、多行和缩放。AC-13 仅用已授权样本评估相关性、重复率与采纳，区分原样、改写、部分、忽略及待定样本，记录分母和失败案例。
5. [Unverified] 交付 `docs/release/v1.0.0-verification-report.md`，逐项标注四级证据、DSH 版本、平台、浏览器与模型，复核中英文 README。Phase 6 验收完成后再按 Phase 7 安排公开与发布。市场条目目标为 `awesome-dsh-plugin` 的 `data/plugins/zyz674__dsh-nextcue.yml`，分类 `ui`，使用 `assets/market-icon.png` 的公开 Raw URL。不要向 `dsh-market` 提收录 PR。
