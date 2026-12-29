# Phase 6B Handoff (Antigravity)

> **[Static] `src/shared/contracts.ts` 变更状态：无变更。**  
> 本轮 Step 13（Phase 6B）基于 Step 12 提交 `ee3bd25` 产出的正式候选包 `dsh-nextcue-1.0.0.tgz`（SHA-256 `616e26966f60cad34c0e11da42f46c1af8e2ad92470f19d8de8e4e957d966192`）完成全量真机回归与正式验收报告。**未发现任何 P0 / P1 回归 Bug，未改动 `src/`、`package.json`、`build.mjs`、`cordis.patch.yml` 或 `tests/` 中任何文件**；未执行远端 `git push`、`npm publish` 或任何外部 PR。

---

## 1. 本次完成内容

- `[Real DSH]` **独立全新安装、跨版本升级 vs. 同版本重载、禁用与彻底卸载演练（AC-01、AC-12）**：
  - 在三个全新隔离的官方 `@deepseek-ai/dsh@0.4.0-rc.1` `DSH_HOME` 中（配合 `pnpm 12.31.0`）严格按 `README.zh-CN.md` 实测 `dsh-nextcue-1.0.0.tgz` 全新零编译安装（`90ms`）、默认关闭零外发与「关于」区 `1.0.0` / MIT / 官方仓库与 Issues 地址；
  - 实测历史基线 `0.0.0-arch.0 → 1.0.0` 跨版本升级（`112ms`），验证偏好卡片、授权服务商、日预算限额、持久化 `ledger.json` 与 `cordis.patch.yml` 100% 保留，并明确区分 `1.0.0 → 1.0.0` CLI 同版本重载（`22ms`，lockfile 跳过解析、磁盘文件零变动）与运行期行配置热重载；
  - 实测禁用总开关、按文档执行 `dsh plugin --profile web remove dsh-nextcue` + 清理 profile `cordis.patch.yml` 的 `id: nextcue` 覆盖项，重启后 `dsh web --dump-config` 插件匹配数为 `0`、全部 7 条 `/api/dsh-nextcue/v1/*` 路由携带合法 owner 凭据均返回 `404`、DOM/样式/快捷键零残留且原生聊天 100% 正常；
  - 实测 `dsh plugin add` 对不含 `dist/` 的干净 Git 目录行为：首次默认报错 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`（退出码 `1`），在 `pnpm-workspace.yaml` 批准精确 40 位提交 `allowBuilds` 后才通过 `npm install` + `npm run prepack` 本地编译成功（`7.5s`）。
- `[Real DSH]` **候选包 `1.0.0` 全量功能回归（AC-02～AC-11、AC-13 受控口径）**：
  - 全程基于本次新包实采 5 份全新脱敏截图存至 `docs/release/evidence/`（零复用 Phase 1–5 历史截图，零个人路径）；
  - 完整验证约束守卫整句预测、`0～3` 候选切换不改草稿、`{"none":true}` 静默、`Tab` 采纳可编辑可撤销零自动发送、`Esc` 忽略；`<3` 字素不触发、`800ms` 停顿续写、`Ctrl+→` 中文 `Intl.Segmenter` 语义部分采纳无重复插入、前缀重叠裁剪、英文尾空格保留与 `Ctrl+Alt+Enter` 手动触发；`slow_stale`（1400ms）下快打/光标左移上游透传 `aborted: true` 及跨工作区零串流；`/` 菜单、`@auth-service.ts` 芯片让权、自定义快捷键拦截裸 `Enter`/保存 `Alt+K`/恢复默认；
  - 完整验证越权规则拦截、全局/项目卡片增改删与暂停学习、双 `WorkspaceId`（`p6b-ws-alpha` vs `p6b-ws-beta`）规则与历史白名单隔离、撤权与 `strict` 严格模式（切回不扩权且保留磁盘卡片）、5 类合成密钥出站 `0/19` 原始命中、以及全部 7 条路由无凭据 `401` / 跨源 `403` / `Sec-Fetch-Site: cross-site` `403` / **带合法 owner Cookie 下 `Sec-Fetch-Site: same-site` 严格 `403` + `Cache-Control: no-store`**；
  - 完整验证跟随会话与独立固定模型（`deepseek-v4-pro`）、4 档性能模式、本地合成 `openai / chat-latest` 触发 HTTP **`422 reasoning_unconfirmed`** 安全拦截（向 `/openai` 外发 `0` 次）及批准同服务商 `gpt-4.1-mini` 映射；模拟 `502` 与 `8.5s` 挂起均静默降级（超时精确于 `4,999ms` 中止上游）、HTTP `429 budget_paused` 期间正常聊天畅通、清展示统计不绕过有效预算账本、调高预算自动恢复、真实四项 Token 分项与诚实 `未知` / `Unknown` 费用；浅色中文与深色英文 7 分区零水平溢出、3 行多行草稿对齐不抢焦点。
- `[Static]` **产出正式发布前验收报告并对齐中英文文档**：
  - 新增正式验收报告 `docs/release/v1.0.0-verification-report.md`（含测试环境档案、AC-01～AC-13 四级证据逐条矩阵、7 路由安全实测表、19 次出站载荷审计、AC-13 离线 30/30 与受控口径汇总、明确未验证清单与放行结论）；
  - 同步更新 `README.zh-CN.md`、`README.md`、`CHANGELOG.md`：将测试数量从旧的 `136` 统一更新为 **`144` 项测试 + `30` 项离线 Eval**，明确区分预构建零编译安装（npm / GitHub Releases `.tgz` / `dsh-market`）与 Git 源码安装（`github:zyz674/dsh-nextcue` 需 `pnpm` `allowBuilds` 审批与本地 `prepack` 编译），并挂接 `docs/release/v1.0.0-verification-report.md` 链接与最新兼容性矩阵说明。

---

## 2. 改动文件与契约变更

| 证据 | 文件 | 变更摘要 |
| --- | --- | --- |
| `[Real DSH]` | `docs/release/v1.0.0-verification-report.md` | 新增 v1.0.0 最终候选包正式真机验收报告（AC-01～AC-13 四级证据矩阵与放行结论）。 |
| `[Real DSH]` | `docs/release/evidence/p6b-01-about-v1.0.0.png` | 脱敏实采截图：全新安装关于页 `1.0.0` / MIT / 官方仓库与 Issues 地址。 |
| `[Real DSH]` | `docs/release/evidence/p6b-02-partial-accept-v1.0.0.png` | 脱敏实采截图：中文草稿续写 + `Ctrl+→` 语义部分采纳无缝衔接。 |
| `[Real DSH]` | `docs/release/evidence/p6b-03-settings-dark-en-v1.0.0.png` | 脱敏实采截图：深色主题英文 7 分区 `NextCue Predictions` 零溢出。 |
| `[Real DSH]` | `docs/release/evidence/p6b-04-reasoning-unconfirmed-v1.0.0.png` | 脱敏实采截图：`reasoning_unconfirmed` 拦截与同服务商 `gpt-4.1-mini` 映射批准。 |
| `[Real DSH]` | `docs/release/evidence/p6b-05-uninstall-zero-residue-v1.0.0.png` | 脱敏实采截图：彻底卸载后零残留与 DSH 原生聊天/`Tab` 正常。 |
| `[Static]` | `README.zh-CN.md` | 同步 `144` 测试数、补充 `github:` 安装 `allowBuilds`/本地构建说明、对齐兼容矩阵与验收报告链接。 |
| `[Static]` | `README.md` | 与中文版同步对齐测试数、安装路径边界、兼容矩阵与验收报告链接。 |
| `[Static]` | `CHANGELOG.md` | 同步 `144` 测试数与 Phase 6B 验收完成状态说明。 |
| `[Static]` | `docs/handoff/phase-6b-antigravity.md` | 本交接报告。 |

- **`src/shared/contracts.ts` 是否有变更**：**无**（`git diff --stat -- src/ package.json build.mjs cordis.patch.yml tests/` 为空，零代码改动）。

---

## 3. 四级验证证据

- `[Real DSH]` 在 Windows 11 + Node `v22.23.2` + pnpm `12.31.0` + 干净隔离的官方 `@deepseek-ai/dsh@0.4.0-rc.1` Web UI 中，直接针对 Step 12 候选包 `dsh-nextcue-1.0.0.tgz`（SHA-256 `616e26966f60cad34c0e11da42f46c1af8e2ad92470f19d8de8e4e957d966192`）完成 AC-01～AC-12 全量回归与 AC-13 受控本地 SSE 口径验证（19/19 NextCue 调用 `thinking: {"type":"disabled"}`、`hasTools: false`、5 类合成密钥原始命中 `0/19`、超时精确 `4,999ms` 中止、7/7 路由 `401/403` 含 `Sec-Fetch-Site: same-site -> 403`、卸载后 7/7 路由 `404`），并留存 5 份全新脱敏截图于 `docs/release/evidence/`。全部实测结论与明细见 [docs/release/v1.0.0-verification-report.md](../release/v1.0.0-verification-report.md)。
- `[Auto Test]` 文档同步完成后再次串行运行 `npm run typecheck && npm test && npm run eval` 及 `npm pack --dry-run --ignore-scripts --json` + `tests/check-pack.mjs`：
  - `npm test`（含 `npm run build`）：**144/144 全部通过**（0 失败、0 跳过、0 取消）；
  - `npm run eval`：**30/30 全部通过**（0 失败、0 跳过、0 取消）；
  - `tests/check-pack.mjs`：通过 8 文件白名单校验。
- `[Static]` `tsc --noEmit` 零报错；受保护目录 `src/`、`package.json`、`build.mjs`、`cordis.patch.yml`、`tests/` 改动数为 `0`；核对 `README.md`、`README.zh-CN.md`、`CHANGELOG.md`、`docs/release/v1.0.0-verification-report.md` 内部相对链接与图片引用全部有效，不含任何个人本地绝对路径或真实密钥。
- `[Unverified]` 真实云端模型延迟/缓存命中/计费与真实场景 AC-13 质量基线、OS 原生中文 IME 选字、macOS 与 Linux 平台、Electron 桌面端载体、真实第三方预测插件共存、GitHub 托管 Actions CI 运行、远端公开仓库/Releases/npm 安装入口及 `awesome-dsh-plugin` 市场 PR 审批均保持 `[Unverified]`，与文档完全一致。

---

## 4. 已知风险 / 未解决问题

- `[Static]` **Phase 7 发布包需重打以纳入 Step 13 文档修正**：Step 13 同步修正了 `README.md` 与 `README.zh-CN.md`（两者均包含在发布归档的 8 文件白名单内），未修改任何源码。Phase 7 上传 GitHub Releases 与执行 `npm publish` 前，应从最新 `main` HEAD 重新执行 `npm run build && npm pack --ignore-scripts` 并记录最终发布的 `.tgz` SHA-256（`dist/host.js` 与 `dist/client.js` 保持一致）。
- `[Real DSH]` **非阻塞运行期边界记录**（详见验收报告 §5.2）：① DSH 重启后未发送新消息的冷历史会话尚未挂载进内存 `ctx.sessions`，此时手动触发 `/turn` 返回 `503 unavailable` 静默降级，发送新消息激活会话后即恢复正常；② 修改 `cordis.patch.yml` 行配置触发 DSH Cordis 重载时，网络面板可见预期内瞬态 `409 Conflict`；③ `github:zyz674/dsh-nextcue` 安装因仓库不跟踪 `dist/` 需要 pnpm `allowBuilds` 审批与本地编译，已在双语 README 醒目说明。
- `[Unverified]` 本地临时隔离测试目录（`.tmp/dsh-p6b-*`、`.tmp/p6b-*`、`.tmp/pnpm-tool`）均已被 `.gitignore` 忽略，未进入 Git 仓库。

---

## 5. 下一位 Agent 接手清单（Step 14 / Phase 7 — 公开发布）

**Phase 6B（Step 13）本地验收已全部通过，无 P0/P1 阻塞项，正式建议放行进入 Phase 7 公开发布。**

1. **发布前最终打包复核**：基于最新 `main` HEAD 执行 `npm run typecheck && npm test && npm run eval` 与 `npm pack --ignore-scripts`，核验 8 文件白名单与新 `.tgz` 的 SHA-256，确认 `CHANGELOG.md` 切换为正式 `v1.0.0` 发布日期并更新 README 顶部的发布状态徽章（如有需要）。
2. **GitHub 公开仓库、Tag 与 GitHub Releases**：推送 `main` 与 `v1.0.0` tag 至 `https://github.com/zyz674/dsh-nextcue`，确认 GitHub Actions CI（`.github/workflows/ci.yml`）全绿，在 GitHub Releases 创建 `v1.0.0` 并附上预构建 `dsh-nextcue-1.0.0.tgz` 及 SHA-256 校验值。
3. **npm 公开发布与公开安装入口实测**：二次确认 `npm view dsh-nextcue` 无冲突后执行 `npm publish`，并在干净隔离环境中实测公网 `dsh plugin --profile web add dsh-nextcue` 及 GitHub Releases `.tgz` 真实下载安装可用性。
4. **DSH 插件市场收录申请**：核实 `https://raw.githubusercontent.com/zyz674/dsh-nextcue/main/assets/market-icon.png` 公开可访问后，向策展仓库 **`awesome-dsh-plugin`** 提交 PR（新增 `data/plugins/zyz674__dsh-nextcue.yml`，分类 `ui`；**严禁**直接向 `dsh-market` 仓库提收录 PR），并单独记录 PR 链接与实际审批状态。
