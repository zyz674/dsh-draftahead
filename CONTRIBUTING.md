# Contributing to DraftAhead (`dsh-draftahead`)

Thank you for your interest in contributing to **DraftAhead**! Before opening a pull request or issue, please read the guidelines below to keep the plugin safe, auditable, and strictly compatible with DeepSeek Harness (DSH).

---

## 1. Development Environment

- **Node.js**: `22.x` or later (uses native `node:test`, `Intl.Segmenter`, and ESM support; verified on Node `v22.23.2`).
- **npm**: `10.x` or later.
- **Target DSH Baseline**: Official `@deepseek-ai/dsh@0.4.0-rc.1`.

Clone and install dependencies:

```bash
git clone https://github.com/zyz674/dsh-draftahead.git
cd dsh-draftahead
npm install
```

---

## 2. Repository Architecture & Boundaries

| Path | Responsibility |
| --- | --- |
| `src/host/` | Host-side Cordis plugin: 7 exact owner-only POST routes, `ctx.llm` calls, `SessionEvent` extraction, LRU cache, local storage & budget ledger |
| `src/core/` | Pure business logic: prompts, NDJSON stream parsing, 5-category Secret Redaction, memory rules, offline B3 distillation, honest billing/usage math |
| `src/client/` | Browser-side Cordis UI extension: multi-line ghost overlay, IME/menu yielding, custom shortcuts, 7-section native Settings UI, `zh`/`en` i18n, read-only conflict monitor |
| `src/shared/` | Shared contracts (`contracts.ts`), constants (`constants.ts`), and `Intl.Segmenter` chunker (`chunker.ts`) |
| `tests/unit/` | Unit, scaffold, Host/Core, and Client integration tests |
| `tests/eval/` | Deterministic offline AC-13 evaluation suite |
| `assets/` | Original DraftAhead brand raster assets (PNG only) |
| `docs/` | Interface specs, architecture contracts, runtime prompts, demos, and handoff records |

### Client Zero-Dependency Bundle Rule
`dist/client.js` MUST remain free of bundled third-party runtime packages (`zod`, `react/jsx-runtime`, etc.) and consume only the host-provided `react` module through `window.__ModuleLoader__.load`. Inside `src/client/`, import only types (`import type`) from `src/shared/contracts.ts` and runtime values from `src/shared/constants.ts` or `src/shared/chunker.ts`.

---

## 3. Required Verification Commands

Every pull request must pass all checks locally before submission:

```bash
npm run typecheck && npm test && npm run eval
```

- `npm run typecheck`: Strict TypeScript check (`tsc --noEmit`).
- `npm test`: Rebuilds `dist/host.js` and `dist/client.js` via `build.mjs`, enforces the client bundle zero-dependency scaffold gate, and runs all unit/integration tests.
- `npm run eval`: Runs the 30-case deterministic AC-13 offline evaluation suite.

If you change packaging or entry points, also inspect the publishable tarball contents:

```bash
npm pack --dry-run
```

---

## 4. Non-Negotiable Engineering Safety Redlines

All contributions MUST strictly uphold the seven engineering redlines defined in [`AGENTS.md`](AGENTS.md):

1. **Never auto-send or execute tools**: Predictions may only populate editable ghost text or draft text via `inputActions.insertText`. No action may ever submit a message, invoke a tool, approve an operation, or escalate permissions.
2. **Explicit constraints override learned preferences**: Explicit user instructions in the active conversation always take precedence over project or global preferences. All stored preference cards must enforce `non_authorizing: true`.
3. **Strict privacy, redaction, and auth boundaries**:
   - Strip unauthorized drafts, history, and preferences on the Host before prompt assembly.
   - Run deterministic local Secret Redaction on all outbound prediction payloads.
   - Never add developer relay servers, telemetry, analytics, or ads.
   - Keep Host routes protected with owner-only auth and Host/Origin/cross-site validation.
4. **Never block normal chat**: Network errors, 5s timeouts, malformed streams, reasoning-off failures, or budget pauses must degrade silently without interfering with typing, Chinese IME selection, native `/` or `@` menus, or message sending.
5. **Honest cost and usage reporting**: Whenever verified pricing or provider token counts are missing, display `Unknown` / `未知` — never `0`, `$0`, or `¥0`.
6. **Zero host modification & clean teardown**: Mount declaratively via Cordis and `cordis.patch.yml`, and register all side effects via reversible `ctx.effect()` cleanups so disabling or uninstalling leaves zero UI or keybinding residue.
7. **Four-tier evidence honesty**: In PR descriptions and test reports, distinguish clearly between:
   - `[Real DSH]` — verified in a live DSH process/UI with sanitized logs or screenshots
   - `[Auto Test]` — verified by automated unit, integration, or offline eval tests
   - `[Static]` — verified by TypeScript typecheck or static inspection
   - `[Unverified]` — not yet verified in that real environment (never claim unverified platforms or models as compatible)

---

## 5. Pull Request & Security Hygiene

- Keep PRs focused, well-tested, and aligned with `docs/spec/00-dsh-interface-spec.md` and `docs/spec/01-architecture-and-contracts.md`. Do not invent undocumented DSH APIs.
- If a change touches `src/shared/contracts.ts`, clearly document the schema diff and compatibility impact in the PR description.
- **Sanitize before sharing**: Never commit or paste real API keys, session cookies, personal filesystem paths, or private chat transcripts in code, tests, screenshots, or issues.
- For security vulnerabilities affecting Host auth, redaction, or cross-workspace isolation, avoid posting live exploit payloads against private data; open a concise sanitized report or contact the maintainer via GitHub.
