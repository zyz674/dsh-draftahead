# Phase 7 Handoff (Codex)

**[Static] Step 14 · 2026-12-30 · `src/shared/contracts.ts` 无变更。** 本地发布材料和安装包已定版，等待人工审核。未切换仓库可见性，未创建标签、推送、创建 GitHub Release、发布 npm、Fork 或提交外部 PR。

## 1. 本次完成内容

- [Static] 以 Step 13 的 `main` 提交 `c53d689` 为基线，核对 [Phase 6B 验收报告](../release/v1.0.0-verification-report.md)，定版更新日志、双语徽章和安装说明。保留市场收录前提、Git 源码安装限制及原兼容性矩阵。
- [Auto Test] 串行运行本地门禁，重打根目录 `dsh-nextcue-1.0.0.tgz`。用 Step 12 原包逐文件比对，并在全新离线 DSH profile 核对最终归档安装结果。
- [Static] 完成 [PRD §7.2 七项核对、人工放行命令及 PR 文案](../release/v1.0.0-release-checklist.md) 和 [策展条目](../release/awesome-dsh-plugin-entry.yml)。目标仅为 `awesome-dsh-plugin/awesome-dsh-plugin` 的 `data/plugins/zyz674__dsh-nextcue.yml`。

## 2. 改动文件与契约变更

| 文件 | [Static] 范围 |
| --- | --- |
| `CHANGELOG.md` | `[1.0.0] - 2026-12-30`，明确受控验收、实际安装条件和未知项。 |
| `README.md`、`README.zh-CN.md` | 仅改状态徽章、安装章节发布前备注与预构建文件直链。 |
| `docs/release/awesome-dsh-plugin-entry.yml` | 6 键、双语描述、PNG 和预构建 Release URL。 |
| `docs/release/v1.0.0-release-checklist.md` | 本地证据、待补材料、五步执行与验证命令、PR 标题和正文、独立审批记录。 |
| `docs/handoff/phase-7-codex.md` | 本交接。 |

- [Static] `src/shared/contracts.ts` 无变更。`src/`、`tests/`、构建、包清单、锁文件、Cordis 配置、CI、素材和验收报告均未改动。六份文档纳入本地提交，`*.tgz`、`dist/` 和 `.tmp/` 保持忽略。

## 3. 四级验证证据

- [Real DSH] 仅沿用 [Step 13 报告和实采截图](../release/v1.0.0-verification-report.md) 的候选包证据。Windows 11、DSH `0.4.0-rc.1` Web UI、受控本地 SSE，覆盖 AC-01～AC-12 和 AC-13 受控统计。该轮未发现 P0/P1。对应原包为 229877 字节，SHA-256 `616e26966f60cad34c0e11da42f46c1af8e2ad92470f19d8de8e4e957d966192`。
- [Auto Test] Node `v22.23.2`、npm `10.9.8`。按 `npm run typecheck && npm test && npm run eval` 顺序运行，测试 **144/144**、离线合成 Eval **30/30**，失败、跳过、取消和待办均为 0。随后执行 `npm pack --ignore-scripts --json` 和 `node tests/check-pack.mjs <pack.json>`。独立读取实际 tar，8/8 为白名单内非空普通文件且与工作区逐字节一致，SHA-512 与 npm integrity 一致。
- [Auto Test] 与 [Step 12](phase-6-audit-codex.md) 摘要匹配的旧包相比，仅两份 README 改变。两份构建文件、`package.json`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`cordis.patch.yml` 全部逐字节相同。

| [Auto Test] 最终归档或包内文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `dsh-nextcue-1.0.0.tgz` | 230627（解包 1247592） | `b3c5b6168ab1fc16d42598e1ee87205370d85f2cf097fbacba8daf118733a836` |
| `dist/host.js` | 859166 | `3790460fb30d5cc1e1bd27b4cdf68dfac1d51b2cfbd6a3966893999bc6bb2d9f` |
| `dist/client.js` | 343265 | `5a9ae2e5952599b4b54492814476d6c588a3ab7e2f2481248f2b18f3f975cdf2` |

- [Auto Test] 最终归档 SHA-512 为 `106a884f38a9e9fabfb7f5ac42f733a1624b88fcb7e9388bc84d2047ecbf1065682efa246f77ee42199288c9296e9cb5eda0f5ef63ddd4361726038795929f9f`。
- [Auto Test] 用 DSH CLI `0.4.0-rc.1`、pnpm `12.31.0`、全新 `DSH_HOME` 与独立离线 store 安装本地归档。版本 `1.0.0`，8 个安装文件与工作区一致，`dsh.profile.bundles` 含 `dsh-nextcue`，`dsh web --dump-config` 检出 `# == dsh-nextcue` 与 `id: nextcue`。另在隔离子进程用本地包演练清单的文件安装分支，锁文件 SRI 一致。未启动 Web UI。
- [Static] `tsc --noEmit` 零报错。两份 README 自兼容性矩阵起至文件末尾与 `c53d689` 字节相同。按[规格 §7.1](../spec/00-dsh-interface-spec.md#71-awesome-dsh-plugin-当前提交格式) 解析 YAML 并断言目标 slug、键集、分类、单行双语与句尾、两条 HTTPS 路径及仓库元数据。图标与 Git blob 一致，512×512 PNG，169411 字节，签名和各块 CRC 正确。
- [Static] 2026-12-30 09:06:34 UTC+8 运行 `npm view dsh-nextcue --registry=https://registry.npmjs.org/`，09:11:25 加 `--prefer-online` 复查。两次均为目标 GET `E404`，退出码 1。清单 11 段 PowerShell 命令语法解析无误。
- [Auto Test] 在本地单独演练清单判断条件，旧包、错误 SRI、错误标签目标、非目标 404、鉴权错误、超时和未满 24 小时均被拒绝。
- [Unverified] 未验证最终包的完整 UI 回归、真实云端质量/性能/费用、原生 IME、macOS、Linux、Electron、同类插件共存。远端 CI、公开资源、公网安装、投稿、审批与市场可见均待后续核验。

## 4. 已知风险 / 未解决问题

- [Static] PRD §7.2 第 3 项仍缺真实运行视频或 GIF。已跟踪的 3 张演示 PNG 与 5 张验收截图未计作视频。第 6、7 项尚待公开分发与投稿。日期、徽章和 npm 查名均不构成发布或包名保留证明。
- [Real DSH] Step 13 的 Git 安装验证表明，不跟踪 `dist/` 的仓库在 pnpm `12.31.0` 下需要按提交批准 `allowBuilds` 并运行本地 `prepack`。策展条目因此指向预构建附件。

## 5. 下一位 Agent 接手清单

1. [Unverified] 等待人工审核第 3 项缺口、未实测范围、公开历史、批准提交与归档摘要。未放行前保持本地状态。
2. [Unverified] 获放行后按[清单](../release/v1.0.0-release-checklist.md)依次公开仓库、推送 `main` 和标签、核验同一提交的 CI 与图标 HTTP 200，再发布 Release 和同一份 npm 归档。分别留存公网回下载与两份隔离 profile 安装证据。
3. [Unverified] 仅在 2026-12-30 22:42 UTC+8 之后且 GitHub 仓库实际满 24 小时后，复核上游规则与 URL 唯一性，再 Fork 策展仓库提交单文件 PR。分别记录申请、维护者审批、合并、目录发布和市场可见。严禁向 `dsh-market` 提收录 PR。
