# Phase arch Handoff (Codex)

> **[Static] 共享契约变更 · 首次新增 [src/shared/contracts.ts](../../src/shared/contracts.ts)**
>
> **影响 Host、Client、后续 Core 及测试。** 新建 `line / local / privacy` 配置、`authorizedProviders / approvedFallbacks`、三平台六键、七条精确 POST、`TurnAnchor / RequestKey / PredictionGuard`、模型行及 UI 帧、八状态、卡片和提炼 Schema、四类采纳与 `unknown` 计量。无旧字段迁移。**Step 2 草案待 Step 3 评审，尚未最终冻结。**

## 1. 本次完成内容

- [Static] 在 `D:\NextCue` 初始化单分支 `main`。初始提交 `8c73aea` 包含六份原始文档及 `.gitignore`。采用提交时已更新为 Electron 的 PRD，未改写基线文档。
- [Static] [架构与契约](../spec/01-architecture-and-contracts.md) 以 [00 接口规格](../spec/00-dsh-interface-spec.md) 的官方 `dsh-v0.4.0-rc.1` 为开发基线。首测环境为该版 Web UI。`0.3.0-rc.3` 只列差异，`0.2.1-rc.2` 不适配。
- [Static] 建立可构建的双端空入口。Host 导出 ESM，Client 注册 `window.__ModuleLoader__.load` 工厂并从宿主请求 React。两个 `apply` 均为空。未实现、安装或运行 Phase 1 业务，未推送或发布。

## 2. 改动文件与契约变更

| [Static] 范围 | 文件与影响 |
| --- | --- |
| 基线 | `.gitignore`，`AGENTS.md`、`prd.md`、`docs/spec/00-dsh-interface-spec.md`、`docs/handoff/phase-0-codex.md`、`docs/prompts/01-dev-workflow-prompts.md`、`docs/prompts/02-runtime-llm-prompts.md` |
| 架构与交接 | `docs/spec/01-architecture-and-contracts.md`、`docs/handoff/phase-arch-codex.md` |
| 脚手架 | `package.json`、`package-lock.json`、`tsconfig.json`、`cordis.patch.yml`、`build.mjs`、`src/host/index.ts`、`src/client/index.ts`、`tests/scaffold.test.mjs` |
| 共享契约 | **有，新增 `src/shared/contracts.ts`**。`turnId`、`viewId`、`policyRev` 与 `PATHS` 均由 NextCue 定义。`originalSpan`、`draftSnapshot`、`controller` 只留 Client。`ModelLine` 和 `PredictionFrame` 不可混用。 |

## 3. 四级验证证据

- [Real DSH] 无。未启动 DSH、访问真实会话、操作编辑器、调用预测服务商或测试安装卸载。
- [Auto Test] Windows，Node 22.23.2、npm 10.9.8。`npm test` 先构建，Node 测试 **6/6，失败 0，跳过 0**。覆盖模拟 Loader/React、默认值与上限、严格隐私与映射结构、预测请求字段、两层 NDJSON 形状、提炼卡片必须显式非授权。没有执行预测解析器、权限执法、流式竞态、业务测试或离线 Eval。
- [Auto Test] `npm pack --offline` 制包并解包，核对 4 个文件为 `package.json`、`cordis.patch.yml`、`dist/host.js`、`dist/client.js`。对解包副本导入 Host 并在模拟窗口加载 Client，核对模块 id、单次登记、React 请求和导出。没有真实 Cordis 加载证据。清理命令被自动审批策略拒绝，测试包与解包副本（共 3134 字节）留在已忽略的 `.tmp/`，不参与提交。
- [Static] 初始无项目依赖。通过已有 npm 缓存离线安装锁定的 TypeScript 5.9.3、esbuild 0.25.12、Zod 4.6.7，跳过依赖安装脚本。`npm run typecheck` 无诊断。检查仅覆盖当前 `src/`，未对接宿主类型包，控制接口的 TS 类型仍需实现时做运行时校验。
- [Unverified] 真实路由鉴权、权限撤回、最终出站脱敏、关闭思考、用量价格、预算、跨端取消、交互、延迟以及各平台兼容性均待实测。不能据此签收 AC-01～AC-13。

## 4. 已知风险 / 未解决问题

- [Static] 为同时核对视图边沿与真实轮次，草案新增运行时轻量 `turn` 请求，不假定 Client 有 DSH 轮次字段。[Unverified] 极短轮次、日志与状态错序可能漏报。空框手动仍需同视图有效成功边沿。草稿手动允许越过自动防抖和最小长度，权限照常检查。
- [Static] 总开关暂定首次关闭，启用时明确模型服务商。严格模式暂不使用本地偏好。有效长度暂按非空白字素计。采纳统计按首次实际展示分组，无法确认后续发送则待定。这些是草案取舍，需在 Step 3 核对。
- [Static] B1/B2 的 System 模板有差别，不能保证共享服务商缓存。主分支忽略 `dist/`，只有包含预构建文件的分发版本才能做免编译安装验收。
- [Unverified] 需要验证多窗口撤权通知、部分采纳后重绑、宿主菜单与按键事件顺序。Electron 的来源、身份、相对 URL、分块及取消不能用 Web 模拟结果替代。

## 5. 下一位 Agent 接手清单

[Static] 由用户串行启动 Antigravity，按 [Step 3 / Prompt 1B](../prompts/01-dev-workflow-prompts.md) 只做前端与交互契约评审。以下均为 [Unverified] 待审项。

1. 核对 `turn` 往返、同视图成功边沿、手动空框、重挂与跨窗口竞争。检查首条可见、多条才出角标、切换不写草稿、部分采纳保留原索引与 `consumed`、旧流不可复活。
2. 定稿 Lexical 多行灰字镜像，覆盖零高 overlay、自动换行、滚动、缩放、字体、明暗主题及无障碍。失焦、选区丢失、光标移走又返回、`U+FFFC` 芯片和拒绝插入时必须让权。
3. 核对 IME 组合与迟到键、`/` / `@` 菜单含 pending、命令 claim、运行中 Esc、空候选 Tab、三平台部分采纳及 Ctrl+Alt+Enter。评审自定义冲突和根节点更换，严禁抢发送键。
4. 审查单页 `settings.section` 七分区、中英文、首次启用、外发告知、权限撤回、未知费用和不可写状态。冲突提示只读清单及有效槽，仅允许关闭 NextCue 自身。
5. 更新架构及必要契约，复跑类型检查、构建和测试，在 `docs/handoff/phase-arch-antigravity.md` 首部列出变更及影响，说明能否最终冻结。后续由用户另行启动 Phase 1。
