<p align="center">
  <img src="assets/banner.png" alt="NextCue · Smart Input Prediction for DeepSeek Harness" width="100%">
</p>

<p align="center">
  <strong>NextCue · Smart Input Prediction for DeepSeek Harness</strong><br>
  <em>Your next thought, one Tab away.</em>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2563EB.svg" alt="MIT License"></a>
  <a href="docs/spec/00-dsh-interface-spec.md"><img src="https://img.shields.io/badge/DSH%20Target-0.4.0--rc.1-0EA5E9.svg" alt="DSH Target 0.4.0-rc.1"></a>
  <a href="THIRD_PARTY_NOTICES.md"><img src="https://img.shields.io/badge/Client%20Bundle-Zero%203rd--Party%20Deps-0F172A.svg" alt="Zero 3rd-Party Client Deps"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/status-v1.0.0%20Release%20Prep-334155.svg" alt="v1.0.0 Release Prep"></a>
</p>

---

**NextCue (`dsh-nextcue`)** is a native [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) Cordis extension that streams editable **post-reply next-message predictions** and **paused draft continuations** directly inside the composer — without modifying the DSH host, and **without ever auto-sending a message, executing a tool, or changing permissions**.

> **Core Safety Principle**: Accepting, partially accepting, cycling, dismissing, or manually triggering a prediction only produces editable text in your draft. **You always decide whether and when to send.**

---

## Why NextCue? Four Core Differentiators

Compared with basic prompt-autocomplete extensions, NextCue is engineered for safe, real-world agent workflows:

1. **Constraint & `SessionEvent` Task-Progress Awareness**
   - Explicit user instructions in the current conversation (e.g., *"discuss the root cause first, do not edit code yet"*) **always override** learned preferences and model next-step priors.
   - Reads structured DSH `SessionEvent` logs (including paired `tool/call` and `tool/result` progress) so NextCue suggests meaningful next checks instead of repeating finished steps.
   - Supports **0–3 distinct candidates** over NDJSON streaming (first closed line renders immediately) plus explicit `{"none":true}` silence when intent is unclear or a task has naturally concluded.

2. **Three-Tier Isolated Local Memory & Offline Edit-Diff Learning**
   - Strictly separates **Current Session**, **Workspace-Isolated Project Rules** (`WorkspaceId`-partitioned, zero cross-project context bleed), and **Global Style Preferences** (default cap: 15 rules per scope).
   - Every manual or learned rule carries mandatory `non_authorizing: true` protection and blocks action-authorizing phrases (such as auto-sending, skipping confirmation, or directly editing/running).
   - Instead of calling an LLM after every keystroke, NextCue logs redacted edit diffs locally and distills auditable preference cards (with read-only rationale, evidence count, and confidence) only after **≥ 3 similar edits** or idle batching — with full edit, pause, and clear controls.

3. **Chinese & Mixed-Language `Intl.Segmenter` Semantic Partial Accept**
   - Partial accept (`Ctrl + →` on Windows/Linux, `Option + →` on macOS) uses native `Intl.Segmenter` word segmentation with smart CJK connector and punctuation merging — advancing by natural phrases rather than choppy single characters, with **zero dictionary bundle overhead**.
   - Performs prefix-overlap trimming to prevent duplicate insertion and yields unconditionally to Chinese IME composition (+ 50ms guard), native `/` and `@` trigger menus, `@` reference chips, running-turn `Esc`, and all send keys.

4. **Local 5-Category Secret Redaction, Honest `Unknown` Cost & Hard Budget Circuit Breaker**
   - Deterministically strips 5 classes of secrets on the Host **before** any text is assembled for a model.
   - Enforces owner-only authentication, Host/Origin/`Sec-Fetch-Site` validation, and `Cache-Control: no-store` across all 7 exact POST endpoints.
   - Displays **`Unknown`** whenever verified pricing or provider token usage is missing (**never `0` or `$0`**), and enforces daily/monthly caps via a persistent budget ledger that pauses predictions on HTTP `429` without ever blocking normal chat.

---

## Live Demos (Real DSH `0.4.0-rc.1` Web UI)

> All screenshots below were captured directly from a clean, isolated official `@deepseek-ai/dsh@0.4.0-rc.1` Web UI loading the prebuilt `dsh-nextcue` bundle against a local controlled DeepSeek Messages SSE test endpoint, using fully sanitized synthetic workspaces and prompts.

### 1. Constraint-Aware Post-Reply Next-Message Prediction (Light Theme)
When the user says *"check the login module first, wait for my confirmation before editing code"*, NextCue preserves that restriction after the AI finishes replying and streams 3 distinct editable follow-ups (`1/3 · Tab 采纳 · Alt+↓ 切换 · Esc 忽略`) while leaving the send button untouched:

![Post-reply constraint-aware next-message prediction in Light theme](docs/demos/demo-next-message-light.png)

### 2. Chinese Draft Continuation & Semantic Partial Accept (Dark Theme)
Typing `帮我检查这个项目` triggers seamless inline ghost continuation; pressing `Ctrl + →` accepts the natural Chinese phrase `的代码` into the real Lexical draft while keeping the caret aligned cleanly before the remaining ghost text `质量和潜在问题，先输出一份完整报告。`:

![Dark theme Chinese draft continuation and partial accept](docs/demos/demo-draft-continuation-dark.png)

### 3. Native 7-Section Settings Panel — Honest `Unknown` Cost & Budget Circuit Breaker
Blends natively into DSH's Settings dialog (`NextCue 智能预测`), tracking only NextCue's own calls across 4 token breakdowns and 4 mutually exclusive outcome classes, displaying **`未知` / `Unknown`** when pricing is unverified, and pausing predictions cleanly upon reaching the daily limit while normal chat stays unobstructed:

![Native DSH Settings showing honest Unknown cost and paused budget circuit breaker](docs/demos/demo-settings-overview.png)

---

## Installation & Quick Start

### Step 1: Install `dsh-nextcue`

Choose any of the three prebuilt installation paths (no host source edits and no user compilation required; public remote install links take effect with the official `v1.0.0` release; `dsh plugin` CLI requires `pnpm` on `PATH`):

#### Option A — DSH Market (`dsh-market`, Prebuilt — Recommended)
Search for **`NextCue`** (`dsh-nextcue`) inside `dsh-market` and install with one click.
*(Available once the curation PR to `awesome-dsh-plugin` is merged and synced to `dsh-market`.)*

#### Option B — DSH CLI from npm (Prebuilt — Recommended)
Install the prebuilt npm package into your target profile (e.g., `web`) with zero build scripts and zero local compilation:

```bash
# From npm (available upon v1.0.0 npm publish, recommended)
dsh plugin --profile web add dsh-nextcue
```

#### Option C — GitHub Releases Prebuilt Tarball (`.tgz`, Prebuilt — Recommended)
Download the prebuilt `dsh-nextcue-<version>.tgz` package from [GitHub Releases](https://github.com/zyz674/dsh-nextcue/releases) *(available upon `v1.0.0` release)* and install offline with zero compilation:

```bash
dsh plugin --profile web add ./dsh-nextcue-1.0.0.tgz
```

> [!NOTE]
> **Installing directly from Git (`github:zyz674/dsh-nextcue`)**: This repository does not commit prebuilt `dist/` bundles and builds via `package.json`'s `prepack` script (`node build.mjs`). Under DSH `0.4.0-rc.1` (pnpm 11+/12+), running `dsh plugin --profile web add github:zyz674/dsh-nextcue` initially fails with `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` until you approve the commit-pinned package key printed by pnpm under `allowBuilds` in `$DSH_HOME/profiles/<profile>/pnpm-workspace.yaml` and re-run (which fetches devDependencies and builds locally). For a true zero-compilation install, use **npm**, **GitHub Releases `.tgz`**, or **`dsh-market`** above.

### Step 2: Enable & Authorize Provider (Required on First Install)

> [!IMPORTANT]
> **Disabled by default on first install** to prevent any unannounced background outbound requests.
> After installing and starting DSH, open **Settings → NextCue Predictions** (`设置 → NextCue 智能预测`) and click the one-click setup button to **authorize your current model provider and enable NextCue**.
> To also enable paused draft continuation, turn on **Continue Draft on Pause** under *General* and grant **Unsent Draft Continuation** under *Privacy & Data*.

---

## Default Keyboard Shortcuts

All shortcuts operate **only inside a focused editable composer** and can be customized per OS under **Settings → NextCue Predictions → Shortcuts**.

| Action | Windows / Linux | macOS | Behavior |
| --- | --- | --- | --- |
| Accept full candidate | `Tab` | `Tab` | Inserts current candidate into editable draft (never sends) |
| Partial accept (next phrase) | `Ctrl + →` | `Option + →` | Inserts next semantic word/phrase via `Intl.Segmenter` |
| Next / Previous candidate | `Alt + ↓` / `Alt + ↑` | `Alt + ↓` / `Alt + ↑` | Cycles among up to 3 candidates without modifying draft |
| Dismiss preview | `Esc` | `Esc` | Hides current ghost preview and preserves user draft |
| Manual trigger | `Ctrl + Alt + Enter` | `Ctrl + Alt + Enter` | Predicts next message on empty box, or continues current draft |

**Unconditional Yield Rules**: Send keys (`Enter`, `Shift+Enter`, `Ctrl+Enter`, `Cmd+Enter`), destructive edit keys, Chinese IME composition (+ 50ms post-composition guard), native `/` and `@` menus, `@` mention chips, and running-turn `Esc` always take priority over NextCue.

---

## Privacy, Security & Cost Transparency

### Outbound Data Boundaries
- **Manual Chat vs. Background Prediction**: Chat messages are sent only when you press Send, whereas **enabled predictions run automatically in the background** against the model provider you explicitly authorized. Storing preferences locally does **not** mean inference runs offline when a cloud provider is selected.
- **Explicit Opt-In & Non-Expanding Modes**: NextCue provides `Strict`, `Standard` (default), and `Personalized` privacy modes plus 8 independent data permissions. Switching modes never auto-expands permissions; switching to `Strict` locks all 7 non-session permissions off while preserving saved preference cards on disk.
- **Local 5-Category Secret Redaction**: Before any prompt leaves the Host, deterministic redaction masks:
  1. PEM private key blocks (`-----BEGIN ... PRIVATE KEY-----`)
  2. `Authorization: Bearer`, `Cookie` / `Set-Cookie` headers, and standalone `Bearer <token>` values
  3. Credentialed connection strings (`postgres://`, `postgresql://`, `mysql://`, `mongodb://`, `mongodb+srv://`, `redis://`, `rediss://`)
  4. `.env` / key-value secret assignments (`*_API_KEY`, `*_SECRET`, `*_TOKEN`, `*_PASSWORD`, `*_PRIVATE_KEY`)
  5. Common API keys (`sk-`, `sk-ant-`, `AIza`, `ghp_`, `github_pat_`, `AKIA`)
- **Zero Relay, Zero Telemetry, Owner-Only Routes**: All 7 Host routes under `/api/dsh-nextcue/v1/*` require DSH owner authentication plus Host, Origin, and `Sec-Fetch-Site` validation, and respond with `Cache-Control: no-store`. NextCue operates no developer relay servers, no telemetry, and no ads.

### Honest Cost & Budget Metering
- **Never Fake `$0`**: Whenever verified provider pricing is unavailable or provider token usage is incomplete, NextCue displays **`Unknown`** (`未知`) — never `0`, `$0`, or `¥0`.
- **Budget Circuit Breaker**: Daily and monthly request, token, and amount caps are tracked in a persistent ledger (`data/dsh-nextcue/<profile>/ledger.json`). Reaching a limit immediately pauses predictions (HTTP `429`) while keeping normal chat fully usable. Because providers report token counts after completion and pricing may be unavailable, NextCue cannot guarantee the final in-flight call never overshoots; setting a **request-count limit** is recommended. Clearing display statistics never resets or bypasses the active budget ledger.

---

## Upgrade & Uninstall

### Upgrade

```bash
dsh plugin --profile web add dsh-nextcue@latest
```

Or install a newer `.tgz` from [GitHub Releases](https://github.com/zyz674/dsh-nextcue/releases), then restart or reload your DSH profile.

### Uninstall & Complete Cleanup

1. **Remove the plugin package**:
   ```bash
   dsh plugin --profile web remove dsh-nextcue
   ```
   All Cordis slots, styles, listeners, shortcuts, and timers are registered via `ctx.effect()` and tear down cleanly with zero UI or keyboard residue.

2. **Remove profile config override (if you modified switches in Settings)**:
   Saving switches under *General* or *Models & Performance* writes a non-sensitive `id: nextcue` override entry into `$DSH_HOME/profiles/<profile>/cordis.patch.yml` via DSH's `configEditor`. For a thorough configuration-layer cleanup, also remove the `id: nextcue` entry from `$DSH_HOME/profiles/<profile>/cordis.patch.yml`.

3. **Optional — delete local NextCue data directories** under `$DSH_HOME` (default `~/.dsh`):
   - `config/dsh-nextcue/<profile>/` — local shortcuts, custom parameters, budget configuration, learning pause state
   - `data/dsh-nextcue/<profile>/` — privacy policy, global & project preference cards, persistent budget ledger
   - `state/dsh-nextcue/<profile>/` — rebuildable display statistics and outcome samples

---

## Platform & Version Compatibility Matrix

NextCue strictly reports verification evidence across four tiers (`[Real DSH]`, `[Auto Test]`, `[Static]`, `[Unverified]`) and never marks unverified platforms or models as compatible.

| Target / Capability | Evidence Status | Scope & Notes |
| --- | --- | --- |
| **DSH Target Baseline (`dsh-v0.4.0-rc.1`)** | `[Real DSH]` / `[Static]` | Primary supported baseline. Uses async `Session.readEvents`, `AgentModel.current()`, `ctx.connection.fetch`, `conversation.input.overlay`, and `settings.section`. |
| **Windows + DSH `0.4.0-rc.1` Web UI** | `[Real DSH]` | Verified in clean isolated official DSH `0.4.0-rc.1` Web UI using the `v1.0.0` release candidate against a local controlled SSE endpoint across AC-01–AC-12: default-disabled onboarding, cross-version upgrade (`0.0.0-arch.0 → 1.0.0`) vs. same-version reload, post-reply & draft continuation, Chinese `Intl.Segmenter` partial accept, stale concurrency aborts, dual-workspace isolation, 5-class secret redaction, `reasoning_unconfirmed` HTTP 422 interception, 5s timeout abort, HTTP `429` budget pause/recovery, 7-route `401/403` (including strict `Sec-Fetch-Site: same-site`), and clean 7-route `404` zero-residue uninstall (see [v1.0.0 Verification Report](docs/release/v1.0.0-verification-report.md)). |
| **Host/Core/Client Logic & AC-13 Offline Suite** | `[Auto Test]` | 144 unit/scaffold/Host integration tests + 30 deterministic offline AC-13 eval cases passing on Node 22; `dist/client.js` verified zero third-party runtime dependencies. |
| **Real Cloud Models (Latency, Caching & Billing)** | `[Unverified]` | Not yet benchmarked against live cloud providers; real latency, prompt cache hit rates, abort billing, and verified pricing tables remain unverified. |
| **Native OS Chinese IME (Win / macOS / Linux)** | `[Unverified]` | Composition guards & 50ms post-composition window are covered by `[Auto Test]`; live OS IME candidates (Microsoft Pinyin, Sogou, macOS Pinyin, IBus/Fcitx) require platform testing. |
| **macOS & Linux Platforms** | `[Unverified]` | `Option + →` default and per-OS keymaps are implemented and unit-tested, pending live OS verification. |
| **Electron Desktop Host (`BrowserWindow`)** | `[Unverified]` | Shares the web client architecture statically, but desktop carrier origin/transport and native shortcuts have not yet been verified live. |
| **DSH `0.2.1-rc.2`** | **Incompatible** | Uses deprecated legacy session and auth APIs; explicitly unsupported. |

---

## FAQ

<details>
<summary><strong>1. Why is NextCue disabled by default after installation?</strong></summary>

Predictions run in the background against a model provider whenever a turn completes or a draft pauses. To make sure no conversation context ever leaves your machine without informed consent, NextCue installs with `enabled: false`, `authorizedProviders: []`, and `draft: false`. Open **Settings → NextCue Predictions** to review the outbound data boundary and enable it in one click.
</details>

<details>
<summary><strong>2. What if my reasoning/thinking model cannot confirm disabling thinking?</strong></summary>

When following the active session model, NextCue explicitly requests `reasoningEffort: off` (e.g., `thinking: { type: "disabled" }` for DeepSeek providers) to minimize latency and cost. If a model forces reasoning or cannot confirm reasoning-off, NextCue safely pauses predictions for that model and prompts you in **Settings → NextCue Predictions → Models & Performance** to approve a verified non-reasoning model **within the same provider** — it will never silently switch you to a different provider.
</details>

<details>
<summary><strong>3. Can NextCue coexist with other prediction plugins (e.g., <code>dsh-composer-predictions</code> or Codex UI)?</strong></summary>

Running two input prediction overlays simultaneously can cause overlapping ghost text and `Tab` key contention. NextCue includes a strictly read-only conflict detector (using public `pluginInventory.list()` and `conversation.input.overlay` slot inspection) that displays a non-blocking notice if `dsh-composer-predictions`, `@bosaiting/dsh-composer-predictions`, `@michengai/dsh-codex-ui/composer`, or another unknown overlay is detected, with a quick button to disable NextCue itself. It never probes private third-party APIs or modifies other plugins.
</details>

<details>
<summary><strong>4. Why does Estimated Cost show <code>Unknown</code>?</strong></summary>

NextCue refuses to fabricate `$0` when real billing data is missing. If no verified per-million-token pricing table is configured for the active model, or if the provider omits any required token breakdown field, NextCue honestly reports `Unknown` while still displaying every verified token component and enforcing your configured request-count budget limits.
</details>

---

## Documentation & Community

- [简体中文文档 (`README.zh-CN.md`)](README.zh-CN.md)
- [Product Requirements Document (`prd.md`)](prd.md)
- [DSH Interface Specification (`docs/spec/00-dsh-interface-spec.md`)](docs/spec/00-dsh-interface-spec.md)
- [Architecture & Contracts (`docs/spec/01-architecture-and-contracts.md`)](docs/spec/01-architecture-and-contracts.md)
- [v1.0.0 Verification Report (`docs/release/v1.0.0-verification-report.md`)](docs/release/v1.0.0-verification-report.md)
- [Changelog (`CHANGELOG.md`)](CHANGELOG.md)
- [Contributing Guide (`CONTRIBUTING.md`)](CONTRIBUTING.md)
- [Third-Party Notices (`THIRD_PARTY_NOTICES.md`)](THIRD_PARTY_NOTICES.md)
- [Report a Bug](.github/ISSUE_TEMPLATE/bug_report.md) · [Request a Feature](.github/ISSUE_TEMPLATE/feature_request.md)

## License

Licensed under the [MIT License](LICENSE) — Copyright (c) 2026 zyz674.
