# Third-Party Notices

**DraftAhead (`dsh-draftahead`)** is licensed under the [MIT License](LICENSE).

This document lists all third-party packages declared in [`package.json`](package.json), their licenses, and whether they are bundled into the published build artifacts (`dist/host.js` and `dist/client.js`).

---

## 1. Distribution Artifact Summary

| Artifact | Third-Party Dependencies Bundled |
| --- | --- |
| `dist/host.js` (Node.js Host plugin bundle) | `@deepseek-ai/dsh-home-paths` (`0.4.0-rc.1`, MIT), `zod` (`4.6.7`, MIT) |
| `dist/client.js` (Browser Client UI bundle) | **None (0 third-party runtime dependencies bundled).** Consumes only the host-provided `react` module supplied at runtime by DeepSeek Harness via `window.__ModuleLoader__.load`. |

---

## 2. Complete Dependency Inventory (`package.json`)

| Package | Version | License | Copyright Holder | Role | Bundled in Published Package? |
| --- | --- | --- | --- | --- | --- |
| [`@deepseek-ai/dsh-home-paths`](https://github.com/deepseek-ai/deepseek-harness) | `0.4.0-rc.1` | MIT | Copyright (c) 2026 DeepSeek | Resolves DSH home/config/data/state paths on Host | **Yes** (`dist/host.js`) |
| [`zod`](https://github.com/colinhacks/zod) | `4.6.7` | MIT | Copyright (c) 2025 Colin McDonnell | Runtime schema validation on Host | **Yes** (`dist/host.js`) |
| [`@deepseek-ai/cordis`](https://github.com/deepseek-ai/deepseek-harness) | `4.3.0` | MIT | Copyright (c) 2021-present Shigma | TypeScript types for Cordis plugin lifecycle | No (dev/typecheck only) |
| [`@types/node`](https://github.com/DefinitelyTyped/DefinitelyTyped) | `22.20.8` | MIT | Copyright (c) Microsoft Corporation | TypeScript definitions for Node.js | No (dev/typecheck only) |
| [`@types/react`](https://github.com/DefinitelyTyped/DefinitelyTyped) | `19.1.8` | MIT | Copyright (c) Microsoft Corporation | TypeScript definitions for React | No (dev/typecheck only) |
| [`esbuild`](https://github.com/evanw/esbuild) | `0.25.12` | MIT | Copyright (c) 2020 Evan Wallace | Build-time bundler (`build.mjs`) | No (build-time only) |
| [`typescript`](https://github.com/microsoft/TypeScript) | `5.9.3` | Apache-2.0 | Copyright (c) Microsoft Corp. | Build-time type checking (`tsc --noEmit`) | No (dev/typecheck only) |

---

## 3. License Notices for Bundled Dependencies

The following notices are included for the two packages bundled into `dist/host.js`.

### `@deepseek-ai/dsh-home-paths` (`0.4.0-rc.1`)

```text
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### `zod` (`4.6.7`)

```text
MIT License

Copyright (c) 2025 Colin McDonnell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
