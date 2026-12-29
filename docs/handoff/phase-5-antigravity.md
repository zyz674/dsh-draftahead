# Phase 5 Handoff (Antigravity)

> **[Static] `src/shared/contracts.ts` 变更状态：无变更。**
> Step 11 基于 `fac328f`。严格遵守范围边界：**未修改 `src/`、`package.json`、`build.mjs`、`cordis.patch.yml` 或 `tests/` 中任何文件**；所有代码终审、版本号同步注入、`package.json` 发布元信息补全与 GitHub Actions CI 配置均完整留交 Step 12 Codex（Phase 6A）。

---

## 1. 本次完成内容

- `[Static]` **原创品牌视觉识别体系与 3 份光栅 PNG 素材（`assets/`）**：
  - 确立克制、极简、与 DSH 深浅主题自然协调的 NextCue 独立视觉系统：Obsidian Slate（`#0B1220` / `#080E1B`）+ Pure Ivory（`#F8FAFC`）+ Cue Cobalt（`#2563EB`）+ Ghost Cyan（`#38BDF8`），统一采用几何 `⇥`（Tab-Cue）徽章，杜绝廉价 AI 霓虹渐变与细碎小字；
  - `assets/market-icon.png`（`512×512` 方形光栅 PNG，`169,411` bytes，非 SVG/GIF）：专供 `awesome-dsh-plugin` / `dsh-market`（锁定 Raw URL：`https://raw.githubusercontent.com/zyz674/dsh-nextcue/main/assets/market-icon.png`），已人工核验 `512px` 与 `96px`/`48px`/`32px` 浅色及深色底面缩略图清晰度与轮廓对比度；
  - `assets/logo.png`（`1024×320` 光栅 PNG，`213,084` bytes）：NextCue 横向品牌主标志（含 `NextCue | 智能输入预测` 与 `Your next thought, one Tab away.`）；
  - `assets/banner.png`（`1280×640` 光栅 PNG，`384,432` bytes）：GitHub 项目头图，呈现 `NextCue · 智能输入预测`、*Your next thought, one Tab away.*、四大核心特性与约束守卫灰字预览示意，已人工逐像素复核中英文零错字、零折行拥挤。
- `[Real DSH]` **真实运行演示素材采集与核验（`docs/demos/`）**：
  - 在干净隔离的官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI（独立临时 `DSH_HOME = D:\NextCue\.tmp\dsh-p5-demo-home`、合成脱敏工作区 `demo-auth-service`、本地受控 DeepSeek Messages SSE 测试端点）中加载当前预构建包，实采并人工核验 3 张构图干净、零个人路径、零真实密钥的运行演示图：
    1. `docs/demos/demo-next-message-light.png`（`1024×808` PNG，`93,979` bytes）：浅色主题下「先检查登录模块的问题，等我确认后再修改代码」约束守卫空框整句预测与 `1/3 · Tab 采纳 · Alt+↓ 切换 · Esc 忽略` 多候选角标（发送键未触发）；
    2. `docs/demos/demo-draft-continuation-dark.png`（`1024×808` PNG，`90,524` bytes）：深色主题下输入 `帮我检查这个项目` 触发中文草稿续写，并实按一次 `Ctrl+→` 通过 `Intl.Segmenter` 部分采纳 `的代码` 后，正文 `帮我检查这个项目的代码` 与光标后剩余灰字 `质量和潜在问题，先输出一份完整报告。` 无缝衔接；
    3. `docs/demos/demo-settings-overview.png`（`1024×833` PNG，`130,537` bytes）：融入 DSH 原生设置弹窗的 `NextCue 智能预测` 页面，完整展示「用量与预算」诚实 **`未知`** 费用与 Token 合计、真实请求/四类互斥采纳明细及触发每日限额后的 **`已暂停预测`** 预算熔断状态提示。
- `[Static]` **开源合规与社区协作文件**：
  - `LICENSE`：标准 MIT License（`Copyright (c) 2026 zyz674`）；
  - `CHANGELOG.md`：Keep a Changelog 风格 `v1.0.0`（Unreleased / 发布准备版）完整变更日志；
  - `CONTRIBUTING.md`：Node 22+ 环境要求、目录与零依赖 Client 边界、`npm run typecheck && npm test && npm run eval` 验证流程及 `AGENTS.md` 7 条工程红线；
  - `THIRD_PARTY_NOTICES.md`：依据 esbuild metafile 与各包 `LICENSE` 原文诚实列出 `package.json` 全部 7 项依赖、版本号、版权人与协议，明确标注 `dist/host.js` 打包了 `@deepseek-ai/dsh-home-paths`（`0.4.0-rc.1`, MIT）与 `zod`（`4.6.7`, MIT），`dist/client.js` **零第三方运行时依赖**（仅消费宿主 `react`）；
  - `.github/ISSUE_TEMPLATE/bug_report.md` 与 `.github/ISSUE_TEMPLATE/feature_request.md`：引导填写 DSH 版本、OS、Web/Electron 载体、输入法、模型路由、隐私模式与复现步骤，并置顶脱敏隐私提醒。
- `[Static]` **中英文项目主页（`README.md` 与 `README.zh-CN.md`）**：
  - 双向互链并嵌入 `assets/banner.png` 及全部 3 份 `docs/demos/*.png`；
  - 清晰突出四大差异化卖点、完整安装方式（`dsh-market`、`dsh plugin --profile web add github:zyz674/dsh-nextcue` / `dsh-nextcue`、GitHub Releases `.tgz`，明确标注公开链接随 `v1.0.0` 正式发布生效）、第 2 步醒目「首次安装默认关闭，前往设置一键授权并启用」提示、升级与彻底卸载清理说明（含 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 的 `id: nextcue` 覆盖项及 `config/data/state/dsh-nextcue/<profile>/` 本地目录）；
  - 完整披露后台云端外发边界、Host 侧 5 类本地 Secret Redaction、7 路由鉴权、零中转零遥测、诚实 `未知 / Unknown` 费用及预算计量限制；
  - 严格按四级证据撰写平台与版本兼容性矩阵（明确已实测 Windows + DSH `0.4.0-rc.1` Web UI，待验证真实云端模型/原生中文 IME/macOS/Linux/Electron 桌面端，明确不兼容 `0.2.1-rc.2`）与 4 项核心 FAQ。

---

## 2. 改动文件与契约变更

| 证据 | 文件 | 变更摘要 |
| --- | --- | --- |
| `[Static]` | `assets/market-icon.png` | 新增 `512×512` 方形光栅 PNG 市场图标（`awesome-dsh-plugin` / `dsh-market` 专用，96px 缩略图清晰）。 |
| `[Static]` | `assets/logo.png` | 新增 `1024×320` NextCue 品牌主标志 PNG。 |
| `[Static]` | `assets/banner.png` | 新增 `1280×640` GitHub 项目头图 PNG。 |
| `[Real DSH]` | `docs/demos/demo-next-message-light.png` | 新增官方 DSH `0.4.0-rc.1` 浅色主题整句约束预测与多候选角标实机演示图。 |
| `[Real DSH]` | `docs/demos/demo-draft-continuation-dark.png` | 新增官方 DSH `0.4.0-rc.1` 深色主题中文草稿续写 + `Ctrl+→` 部分采纳实机演示图。 |
| `[Real DSH]` | `docs/demos/demo-settings-overview.png` | 新增官方 DSH `0.4.0-rc.1` 原生设置页「用量与预算」诚实 `未知` 费用与 `已暂停预测` 预算熔断实机演示图。 |
| `[Static]` | `LICENSE` | 新增 MIT 开源协议（Copyright (c) 2026 zyz674）。 |
| `[Static]` | `CHANGELOG.md` | 新增 Keep a Changelog 风格 `v1.0.0` 发布准备版更新日志。 |
| `[Static]` | `CONTRIBUTING.md` | 新增贡献指南、验证命令与 7 条安全红线说明。 |
| `[Static]` | `THIRD_PARTY_NOTICES.md` | 新增第三方依赖清单、`dist/host.js` 打包依赖与 `dist/client.js` 零依赖声明及 MIT 许可声明。 |
| `[Static]` | `.github/ISSUE_TEMPLATE/bug_report.md` | 新增双语 Bug 反馈模板（含脱敏提醒与环境路由字段）。 |
| `[Static]` | `.github/ISSUE_TEMPLATE/feature_request.md` | 新增双语功能建议模板（含安全边界对齐检查）。 |
| `[Static]` | `README.md` | 新增英文项目主页（嵌入头图与 3 份实机演示图、安装/卸载、隐私/费用、兼容矩阵与 FAQ）。 |
| `[Static]` | `README.zh-CN.md` | 新增中文项目主页（与英文版完整对齐并互链）。 |
| `[Static]` | `docs/handoff/phase-5-antigravity.md` | 本交接报告。 |

- **`src/shared/contracts.ts` 是否有变更**：**无**（`git diff --stat -- src/ package.json build.mjs cordis.patch.yml tests/` 为空，零改动）。

---

## 3. 四级验证证据

### `[Real DSH]`
- **演示采集环境**：Windows 11、Node `v22.23.2`、官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI（干净隔离 `DSH_HOME = D:\NextCue\.tmp\dsh-p5-demo-home`，预构建 `.tgz` 通过 `dsh.bundle.patch` 挂载至 `web` profile，合成脱敏工作区 `demo-auth-service`）；后端为本地受控 DeepSeek Messages SSE 测试端点（`http://127.0.0.1:4499/anthropic`，**不代表真实云端延迟与计费**）。
- **已人工核验的 3 份实机演示截图（全数源自宿主 `BROWSER_HOST_FACTS` 核验截图）**：
  - `docs/demos/demo-next-message-light.png`（`1024×808` PNG，SHA-256 前缀 `5cf73a5cf25a`，源自 `final_step_74.png`）：验证浅色主题下约束守卫自动整句预测与 `1/3 · Tab 采纳 · Alt+↓ 切换 · Esc 忽略` 角标清晰可见、未自动发送、无个人路径；
  - `docs/demos/demo-draft-continuation-dark.png`（`1024×808` PNG，SHA-256 前缀 `a3cf4fab25e2`，源自 `final_step_99.png`）：验证深色主题下草稿续写 + 实按 `Ctrl+→` 部分采纳后正文与剩余灰字光标处精确对齐、零重影、无个人路径；
  - `docs/demos/demo-settings-overview.png`（`1024×833` PNG，SHA-256 前缀 `f3afb879e725`，源自 `final_step_123.png`）：验证原生设置弹窗内 `NextCue 智能预测`、诚实 `未知` 费用与合计、四类互斥采纳计数及触发每日限额后的 `已暂停预测` 预算熔断提示完整呈现、零截断。
- **DSH CLI 命令实测核验**：在本地 `@deepseek-ai/dsh@0.4.0-rc.1` 实测 `dsh plugin --help`，确认 0.4.0-rc.1 语法为 `dsh plugin --profile <name> add/remove <pkg>`，已在双语 README 中准确体现。

### `[Auto Test]`
- Windows 11、Node `v22.23.2`，执行 `npm run typecheck && npm test && npm run eval`：
  - `npm test`（含 `npm run build` + `tests/scaffold.test.mjs` + `tests/unit/*.test.mjs`）：**136/136 全部通过**（0 失败、0 取消、0 跳过、0 todo）；
  - `npm run eval`（`tests/eval/golden.eval.test.mjs`）：**30/30 全部通过**（0 失败、0 取消、0 跳过、0 todo）。

### `[Static]`
- **Markdown 链接与图片路径完整性核查**：自动扫描 `README.md`、`README.zh-CN.md`、`CONTRIBUTING.md`、`THIRD_PARTY_NOTICES.md`、`CHANGELOG.md` 与 `.github/ISSUE_TEMPLATE/*.md`，共校验 **41** 处相对链接与图片引用，**0 处断链**。
- **PNG 文件头、尺寸与视觉人工复核**：
  - `assets/market-icon.png`：`512×512` 方形真 PNG（SHA-256 前缀 `ec5d7f0a234f`），并经 `96px`/`48px`/`32px` 深浅底面缩略图视觉复核轮廓清晰；符合 `awesome-dsh-plugin` 光栅 `.png` 规范；
  - `assets/logo.png`：`1024×320` 真 PNG（SHA-256 前缀 `b08720570653`），视觉复核居中对齐、无错字；
  - `assets/banner.png`：`1280×640` 真 PNG（SHA-256 前缀 `3c675a192c2f`），视觉复核中英文零错字、无遮挡/折行溢出；
- **打包依赖静态核验**：通过 `esbuild` metafile 核实 `dist/host.js` 仅打包 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`（MIT）与 `zod@4.6.7`（MIT），`dist/client.js` 打包第三方运行时依赖数为 `0`；
- **`tsc --noEmit`**：零报错；受保护路径 `src/`、`package.json`、`build.mjs`、`cordis.patch.yml`、`tests/` 改动数为 `0`。

### `[Unverified]`
- **公开远程 URL 可达性**：`https://github.com/zyz674/dsh-nextcue`、GitHub Releases 链接、npm 包 `dsh-nextcue` 及 `https://raw.githubusercontent.com/zyz674/dsh-nextcue/main/assets/market-icon.png` 在推送公开仓库并发布 `v1.0.0` 前不可访问（已在 README 与本文如实注明，留待 Phase 7 核验）。
- **跨平台、Electron 桌面端、真实云端模型与 OS 原生中文 IME**：保持 `[Unverified]`，与中英文 README 兼容性矩阵完全一致。

---

## 4. 已知风险 / 未解决问题

- `[Static]` **版本号与关于区占位文案同步**：当前 `package.json` 的 `version` 与 `src/client/settings-helpers.ts` 的 `NEXTCUE_VERSION` 仍为 `0.0.0-arch.0`，且 `src/client/i18n.ts` 的「关于」区折叠说明仍为公开发布前内部验收占位；需由 Step 12 Codex 在终审与版本升版时同步处理（可通过 `build.mjs` `define` 注入版本号并更新 `package.json` 完整发布元信息）。
- `[Static]` **npm 发布包文件列表审视**：当前 `package.json` 的 `"files"` 仅包含 `dist/host.js`、`dist/client.js`、`cordis.patch.yml`；Step 12 Codex 可在发布元数据整理时确认将 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.zh-CN.md` 纳入发布包（npm 默认自带 `LICENSE` 与 `README.md`，`THIRD_PARTY_NOTICES.md` 需按需显式加入 `files` 以满足 MIT 打包声明分发合规）。
- `[Unverified]` **本地测试目录 `.tmp/` 保持未跟踪**：隔离演示临时目录 `D:\NextCue\.tmp\dsh-p5-*` 与 `D:\NextCue\.tmp\demo-auth-service` 均已被 `.gitignore` 忽略，未进入 Git 仓库。

---

## 5. 下一位 Agent 接手清单（Step 12 / Phase 6A — Codex）

1. **全仓安全、并发与边界终审**：
   - 终审 `src/host/`、`src/core/`、`src/client/`、`src/shared/` 的鉴权、Host/Origin 校验、5 类脱敏、三层隔离、Abort 并发守卫、预算持久化账本与零自动发送边界；
   - 确认 `src/client/i18n.ts`「关于」区正式仓库链接与版本注入策略（建议由 `build.mjs` `define` 单值注入 `package.json` 版本号，严禁向 `dist/client.js` 引入 `package.json` 整包或第三方依赖）。
2. **`package.json` 发布元信息与合规打包完善**：
   - 补全 `repository`（`https://github.com/zyz674/dsh-nextcue`）、`homepage`、`bugs`、`author`、`keywords`、`engines`（含 `node >=22` 及经核实的 `dsh` 兼容策略）、`files`（纳入 `THIRD_PARTY_NOTICES.md`、`README.zh-CN.md` 等）；
   - 确认正式发布版本号策略（如 `1.0.0` 或待发布 RC）并核查 `npm view dsh-nextcue` 可用性与 `npm pack --dry-run` 产物清单；
   - 检查 `awesome-dsh-plugin` 投稿条目草案（`data/plugins/zyz674__dsh-nextcue.yml`，使用 `icon: https://raw.githubusercontent.com/zyz674/dsh-nextcue/main/assets/market-icon.png` 与 `category: ui`）。
3. **GitHub Actions CI 配置（`.github/workflows/`）**：
   - 配置 CI 自动运行 `npm run typecheck`、`npm test`、`npm run eval`、Client 零第三方依赖门禁及 `npm pack --dry-run` 校验；
   - 完成后写入 `docs/handoff/phase-6a-codex.md`，交棒 Antigravity 执行 Phase 6B 最终 AC-01～AC-13 独立安装/升级/卸载回归验收。
