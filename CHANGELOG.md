# Changelog

All notable changes to **DraftAhead (`dsh-draftahead`)** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-30

### Verification and installation

- `[Real DSH]` The [candidate verification report](docs/release/v1.0.0-verification-report.md) covers AC-01–AC-12 on Windows 11 with DSH `0.4.0-rc.1` Web UI and a controlled local SSE endpoint (recorded under the pre-release working name `NextCue` / `dsh-nextcue` prior to the `DraftAhead` / `dsh-draftahead` rename). AC-13 checks used synthetic responses to verify outcome tracking. None of the 19 prediction requests included tools or exposed the five tested classes of synthetic secrets.
- `[Real DSH]` Following the `DraftAhead` (`dsh-draftahead`) rename, the final `dsh-draftahead-1.0.0.tgz` archive was freshly installed without compilation in a clean isolated DSH `0.4.0-rc.1` Web UI and verified live (`DraftAhead 智能预测` native settings panel, default-disabled onboarding, About `1.0.0` / MIT / repository links, honest `未知` cost display, HTTP `200` on `/api/dsh-draftahead/v1/{settings,models,memory,stats}`, and zero console errors). A clean Git checkout omits `dist/`; with pnpm `12.31.0`, Git installation required commit-specific `allowBuilds` approval and a local `prepack` build.
- `[Unverified]` The candidate tests did not establish live cloud quality, latency, caching or billing, native Chinese IME behavior, macOS, Linux, Electron, or coexistence with third-party prediction plugins. The report excludes hosted CI, public installation and market approval.

### Added

#### Core Prediction & Streaming Engine
- **Post-reply next-message prediction**: Detects real-time completed turns via `SessionEvent` (`turn/end` with `reason.kind === 'completed'`) and streams 0–3 distinct, editable candidates into an empty composer without ever auto-sending messages, invoking tools, or changing permissions.
- **Constraint & task-progress awareness**: Extracts recent conversation turns alongside paired `tool/call` and `tool/result` progress summaries so explicit user constraints (e.g. "discuss first, do not edit code yet") always override learned preferences and completed steps are not redundantly suggested.
- **Draft continuation on pause & manual trigger**: Supports configurable pause delay (default `800ms`, minimum `3` effective graphemes + substantive change) and manual trigger (`Ctrl+Alt+Enter`), with prefix-overlap trimming to prevent duplicate text insertion.
- **NDJSON streaming & explicit silence**: Renders the first closed candidate immediately while filling candidates 2–3 in the background; supports explicit `{"none":true}` silence when intent is ambiguous or a turn naturally concludes.
- **Chinese & mixed-language semantic partial accept**: Uses native `Intl.Segmenter` phrase chunking (`Ctrl+→` on Windows/Linux, `Option+→` on macOS) with CJK connector/punctuation merging and zero dictionary bundle overhead.
- **Concurrency & staleness guards**: Combines `AbortController`, 5-second hard request timeout, 6-field request correlation keys (`requestId`, `viewId`, `sessionId`, `turnId`, `policyRev`, `draftRev`), and session-scoped LRU caching so late or cross-session responses never overwrite active input.

#### Personalization & Three-Tier Isolated Memory
- **Three-tier memory model**: Separates current session context, workspace-isolated project rules (`WorkspaceId`-scoped), and cross-project global style rules (default limit: 15 rules per scope).
- **Mandatory non-authorizing guard**: All manual and learned preference cards enforce `non_authorizing: true` and reject action-authorizing phrases (such as auto-sending, skipping confirmation, or directly editing/executing).
- **Read-only same-workspace history allowlist**: Lets users explicitly allowlist specific historical sessions within the same workspace using metadata only (`id`, optional `title`/`updatedAt`), keeping local analysis and outbound model summary grants strictly separate.
- **Offline Edit-Diff feedback learning (B3)**: Records redacted edit diffs locally without real-time reflection calls, distilling auditable preference cards with read-only rationale, evidence count, and confidence only after ≥3 similar edits or idle batching; supports pausing learning and independent clearing.

#### Privacy, Security & Honest Cost / Budget Control
- **Safe-by-default onboarding**: Installs disabled by default (`enabled: false`, `authorizedProviders: []`, `draft: false`) so no background outbound prediction requests occur until explicitly authorized by the user.
- **Three privacy modes + 8 granular permissions**: `strict`, `standard` (default), and `personalized` modes; switching modes never auto-expands permissions, and switching to `strict` locks all 7 non-session permissions off while preserving local cards on disk.
- **5-category deterministic Secret Redaction**: Strips private key blocks, Authorization/Cookie headers & Bearer tokens, credentialed database URLs, `.env`/secret assignments, and common provider API keys (`sk-`, `sk-ant-`, `AIza`, `ghp_`, `github_pat_`, `AKIA`) locally before any prompt leaves Host.
- **Protected Host routes & reasoning-off control**: Registers 7 exact owner-only POST routes under `/api/dsh-draftahead/v1/*` with Host/Origin/cross-site validation, 64 KiB body limits, and `Cache-Control: no-store`. Explicitly requests `reasoningEffort: off` when supported and pauses with a same-provider non-reasoning fallback option when reasoning-off cannot be confirmed (never switching providers silently).
- **Honest usage metering & budget circuit breaker**: Tracks only DraftAhead's own prediction calls across 4 token components and 4 mutually exclusive outcome classes (`accepted_verbatim`, `accepted_edited`, `partial_accepted`, `dismissed_or_ignored`, plus separate `pending`). Displays `Unknown` / `未知` whenever verified pricing or provider token usage is unavailable (never `0`). Enforces daily/monthly request, token, and amount limits via a persistent ledger (`data/dsh-draftahead/<profile>/ledger.json`) that pauses predictions on HTTP `429` without ever blocking normal chat; clearing display statistics never resets or bypasses the active budget ledger.

#### Native DSH Client UI & Experience
- **Zero-host-modification Cordis integration**: Mounts declaratively via `dsh.bundle.patch` (`cordis.patch.yml`) with reversible `ctx.effect()` teardown; `dist/client.js` bundles zero third-party runtime dependencies and consumes host-provided `react`.
- **Multi-line ghost overlay & keyboard yielding**: Mirrors composer typography/metrics across light/dark DSH themes without stealing focus; yields unconditionally to Chinese IME composition (+ 50ms post-composition guard), native `/` and `@` trigger menus, running-turn `Esc`, `@` mention chips, and all send keys (`Enter`, `Shift+Enter`, `Ctrl+Enter`, `Cmd+Enter`).
- **7-section native Settings panel**: Unified `settings.section` (`draftahead`) covering General, Models & Performance, Personalization, Shortcuts (per-OS customization), Usage & Budget, Privacy & Data, and About, with full Chinese/English (`zh`/`en`) localization and read-only loader config fallback (`canEditLine: false`).
- **Read-only competing plugin detection**: Inspects public `pluginInventory.list()` and `conversation.input.overlay` slot registrations to surface non-blocking coexistence notices for `dsh-composer-predictions`, `@bosaiting/dsh-composer-predictions`, `@michengai/dsh-codex-ui/composer`, or unknown third-party overlays without modifying other plugins.

#### Quality Assurance, Brand & Open-Source Assets
- `[Auto Test]` All 144 unit, scaffold and Host integration tests and all 30 deterministic offline AC-13 evaluation cases passed with no skips. Coverage includes constraint precedence, tool progress, silence, deduplication, chunking, workspace isolation, redaction and feedback distillation.
- **Original brand identity & sanitized demos**: Added `assets/market-icon.png` (512×512 PNG for `awesome-dsh-plugin` / `dsh-market`), `assets/logo.png`, `assets/banner.png`, and real DSH `0.4.0-rc.1` Web UI demo screenshots in `docs/demos/`.
- **Open-source governance & bilingual docs**: Added `README.md`, `README.zh-CN.md`, `LICENSE` (MIT), `CONTRIBUTING.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, and GitHub Issue templates.
