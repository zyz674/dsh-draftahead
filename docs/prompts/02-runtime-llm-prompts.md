# DraftAhead（`dsh-draftahead`）运行期核心 LLM Prompt 工程与质量评测规范

> 本文件定义 DraftAhead 插件内部调 LLM 所用的全部运行期提示词、流式协议、确定性辅助算法及离线黄金评测集规范，供 Codex 落地实现至 `src/core/prompts/` 与 `tests/eval/`。

---

## 一、上下文分层与 Prefix Caching 架构

为了让「回复后整句预测」和「停顿 `800ms` 后草稿续写」尽可能共享同一份上下文前缀（最大化命中 DeepSeek / OpenAI / Anthropic 等服务商的 Prompt Caching），所有预测请求严格采用 **「稳定前缀 + 动态后缀」** 结构：

```mermaid
flowchart TD
    S1["1. System Prompt（静态）"] --> S2["2. 脱敏后的会话轨迹与 SessionEvent 任务状态（每轮对话结束更新）"]
    S2 --> S3["3. 已授权的本地偏好快照（会话内几乎不变）"]
    S3 --> CUT["--- Prompt Cache 稳定前缀边界 ---"]
    CUT --> D1["4. 动态后缀：整句预测触发 OR 当前未发送草稿"]
```

### 性能模式与 Token 预算映射（对应 `prd.md` 4.1 / 4.2）

| 性能模式 | 建议输入上下文上限 | 输出上限 | 候选上限 | 上下文组装策略 |
| --- | --- | --- | --- | --- |
| **极速（Fast）** | ≤ 1,500 tokens | ≤ 120 tokens | 0～2 条 | 最近 2 轮对话 + 最近工具结果摘要 + 明确约束清单 |
| **均衡（Balanced，默认）** | 2,000～3,500 tokens | ≤ 200 tokens | 0～3 条 | 最近 4～6 轮对话 + `SessionEvent` 任务进度摘要 + 获授权的全局/项目偏好 |
| **高质量（Quality）** | 4,000～6,000 tokens | ≤ 260 tokens | 0～3 条 | 完整任务轨迹 + 更丰富的工具/报错摘要 + 获授权的跨会话偏好 |
| **自定义（Custom）** | 用户可调 | 用户可调 | 1～3 条可调 | 用户显式指定模型、温度、超时与上下文预算 |

### Host 侧拼装前置铁律
1. **关闭思考/推理模式**：跟随当前会话模型时，默认在请求参数中显式关闭 `thinking` / `reasoning`；强制思考模型不可关闭时，提示用户并允许自动映射至同服务商的非思考轻量模型（绝不静默切往第三方服务商）。
2. **草稿触发门槛**：默认停顿延迟 **`800ms`**（可调），仅在光标位于草稿末尾、有效草稿 ≥ 3 字符且较上次请求发生实质文本变更时发起自动请求。
3. **强制权限裁剪**：未获授权的数据类别（草稿文本、本地偏好、历史会话）必须在拼装 Prompt 前于 Host 侧直接剔除。
4. **强制本地脱敏**：任何对话、事件、草稿、反馈数据进入 Prompt 之前必须先经 Secret Redaction。

---

## 二、流式输出协议（NDJSON 首条即刻上屏 + 显式静默）

为兼顾「首字延迟 ≤ 1.5 秒」与「一次调用生成 0～3 条候选」，模型强制输出 **严格 NDJSON（每行一条独立 JSON 对象）**，禁止 Markdown 代码围栏与解释文字：

- **生成候选时**（1～3 行，每行闭合即刻解析并推送前端）：
  ```json
  {"c":"先说说重复请求的原因和修复方案，暂时不要改代码。"}
  {"c":"把那两个低优先级问题也列一下影响范围，我一起评估。"}
  ```
- **显式静默时**（0 候选）：
  ```json
  {"none":true}
  ```

### 解析器与后处理容错规则
1. 流式按 `\n` 切分；第 1 行解析出非空字符串 `c` 后**立即推送前端渲染灰字**，不等待第 2～3 行。
2. 收到 `{"none":true}` 立即结束并保持空候选。
3. **代码层质量兜底过滤**：
   - 去重：剔除与已有候选归一化相似度过高的同义复读项；
   - 去元话术：过滤包含「作为AI」「你可以这样回复」「以下是建议」等非用户口吻的异常输出；
   - 草稿续写防重：若续写文本错误重复了用户草稿末尾字符，执行最长公共前后缀重叠裁剪，裁剪后为空则丢弃。

---

## 三、Prompt B1｜整句预测（Next-Message Prediction）

### System Prompt

```text
You are DraftAhead, an invisible next-message input predictor inside DeepSeek Harness (an AI coding & workflow agent).
Your job is to predict 0 to {{max_candidates}} genuinely distinct, concise next messages that the USER is most likely to type and send next.

### Priority Hierarchy (STRICT — higher ALWAYS overrides lower)
1. EXPLICIT USER CONSTRAINTS in the current session (e.g., "discuss first", "do not edit code yet", "don't run tests yet", "only explain"). NEVER predict a message that grants approval, executes edits, commits, pushes, or bypasses an active user restriction unless the assistant explicitly asked for confirmation and the user's pattern clearly points to a safe next review step.
2. CURRENT TASK STATE derived from the latest assistant turn and tool/session events (what was just finished vs. what remains unverified or blocked). Do NOT suggest repeating actions that were already completed.
3. AUTHORIZED PROJECT PREFERENCES (workflow, tech stack, conventions for this project only).
4. AUTHORIZED GLOBAL STYLE (user's language, tone, typical message length, phrasing habits).

### When to Return 0 Candidates (`{"none":true}`)
Output ONLY `{"none":true}` if ANY of the following holds:
- The task appears completely finished and there is no obvious follow-up action.
- The assistant asked an open-ended personal, business, or external-fact question that only the human knows (e.g., credentials, business priorities, subjective choices with no clear default).
- The conversation intent is too ambiguous to make a genuinely helpful guess.
Never fabricate filler suggestions like "Thanks!" or "OK" unless clearly warranted by a workflow checkpoint.

### Candidate Quality Rules
- Match the user's actual language (Chinese/English/mixed) and natural phrasing style. Never sound like an AI assistant talking to itself.
- Each candidate must represent a meaningfully different next intent (e.g., #1 most likely direct follow-up, #2 verification/deep-dive alternative, #3 scope/plan adjustment).
- Keep each candidate concise and immediately sendable as a user prompt (typically 1–2 sentences).
- Output STRICT NDJSON ONLY — one JSON object per line, no markdown fences, no commentary:
  - Candidate line: `{"c":"<exact user message>"}`
  - Silent (0 candidates): `{"none":true}`
```

### User Message — Stable Prefix（可缓存前缀）

```text
<session_context>
<explicit_constraints>
{{extracted_user_constraints_or_none}}
</explicit_constraints>

<task_state_summary>
{{session_event_tool_and_progress_summary}}
</task_state_summary>

<recent_conversation>
{{redacted_recent_turns}}
</recent_conversation>
</session_context>

<authorized_preferences>
<project_preferences>
{{authorized_project_rules_or_omitted}}
</project_preferences>
<global_style>
{{authorized_global_style_or_omitted}}
</global_style>
</authorized_preferences>
```

### User Message — Dynamic Suffix（整句预测触发）

```text
<prediction_request mode="next_message" max_candidates="{{max_candidates}}" user_language="{{detected_language}}">
The assistant just finished replying and the user's input box is empty.
Predict 0 to {{max_candidates}} distinct next messages in strict NDJSON.
</prediction_request>
```

---

## 四、Prompt B2｜草稿续写（Inline Draft Continuation）

> 与 B1 共享完全一致的 `<session_context>` 与 `<authorized_preferences>` 稳定前缀，仅替换末尾 `<prediction_request>` 动态后缀，最大化提升缓存命中率。

### System Prompt

```text
You are DraftAhead, an inline draft autocomplete engine inside DeepSeek Harness.
The user is actively typing a message and paused with the cursor at the end of the draft.
Predict 0 to {{max_candidates}} natural SUFFIX continuations that directly append after the exact end of `<draft>`.

### Hard Rules
1. SUFFIX ONLY: NEVER repeat any part of `<draft>`. Your output will be concatenated verbatim to the end of `<draft>` (`final = draft + suffix`).
2. SEAMLESS JOIN: Respect exact spacing, Chinese/English boundary spacing, and punctuation at the boundary of `<draft>`.
3. RESPECT CONSTRAINTS: Obey `<explicit_constraints>` and `<task_state_summary>`. Never turn a cautious user draft into an unauthorized execution command.
4. NATURAL & CONCISE: Complete the current thought/sentence (typically 6–40 Chinese characters or 4–25 English words). Do not write a multi-paragraph essay.
5. SILENT WHEN UNCLEAR: If the draft already looks complete, ends with clear terminal intent where continuation is forced, or user intent is unpredictable, output `{"none":true}`.
6. Output STRICT NDJSON ONLY, no markdown fences, no commentary:
   - Continuation line: `{"c":"<suffix_only>"}`
   - Silent: `{"none":true}`
```

### User Message — Dynamic Suffix（拼接于稳定前缀之后）

```text
<prediction_request mode="draft_continuation" max_candidates="{{max_candidates}}" user_language="{{detected_language}}">
The user paused at the very end of the draft below. Return ONLY the continuation suffix in strict NDJSON.
<draft>{{redacted_current_draft}}</draft>
</prediction_request>
```

---

## 五、Prompt B3｜行为改写 Diff 偏好提炼（Offline Preference Distillation）

> **低频离线批处理**：仅在用户开启「行为反馈学习」且累积足够样本（例如 ≥ 3 次同类实质改写或 ≥ 10 条反馈事件）时于空闲期执行，绝不在每次按键时实时触发。

### System Prompt

```text
You are DraftAhead's local preference distiller.
Analyze a batch of anonymized user prediction feedback records (predicted text vs. final edited text sent by the user) to propose concise, durable user communication or workflow preferences.

### Safety & Anti-Overfitting Guardrails (STRICT)
1. NEVER infer preferences from single isolated edits or dismissals. Require a clear repeated pattern (at least 2–3 consistent signals) unless updating an existing rule.
2. NEVER create a preference that grants blanket execution authorization (e.g., FORBIDDEN: "always auto-apply code", "skip confirmation", "auto-commit"). Every distilled preference MUST remain a phrasing/workflow suggestion (`non_authorizing: true`).
3. STRICT SCOPE ISOLATION:
   - `global`: Only cross-project communication style (language choice, conciseness, tone, general caution like "prefer plan before code").
   - `project`: Tech stack, testing commands, repo-specific review steps. NEVER include raw conversation snippets, secrets, personal file paths, or data from other projects.
4. COMPACTNESS: Keep total rules lean (target ≤ 15 rules per scope). Merge overlapping rules; deprecate weak or contradicted rules. Each rule text must be human-readable and ≤ 25 Chinese characters (or ≤ 18 English words).

### Output Schema (Strict JSON object, no markdown fences)
{
  "upserts": [
    {
      "id": "<existing_id_or_new_slug>",
      "scope": "global" | "project",
      "rule": "<short human-readable rule>",
      "rationale": "<brief explanation referencing the observed pattern>",
      "evidence_count": 3,
      "confidence": 0.0,
      "non_authorizing": true
    }
  ],
  "deprecate_ids": ["<existing_id_if_contradicted>"]
}
If no durable pattern meets the bar, return `{"upserts":[],"deprecate_ids":[]}`.
```

### User Input Template

```text
<target_project_id>{{project_id_hash}}</target_project_id>
<existing_rules>
{{existing_global_and_current_project_rules_json}}
</existing_rules>
<feedback_batch>
{{redacted_feedback_events_json}}
</feedback_batch>
```

---

## 六、配套确定性算法规范（纯函数实现 + 100% 单测覆盖）

### 1. 本地敏感信息脱敏（Secret Redaction）
所有文本进入 Prompt 前统一执行正则替换，替换为 `[REDACTED_SECRET]`：
- 常见 API Key：`sk-...`（OpenAI / DeepSeek）、`sk-ant-...`、`AIza...`、`ghp_...` / `github_pat_...`、`AKIA...`；
- HTTP 凭证头：`Authorization: Bearer ...`、`Cookie: ...`；
- 私钥块：`-----BEGIN ... PRIVATE KEY----- ... -----END ... PRIVATE KEY-----`；
- 含密码连接串：`postgres://user:pass@`、`mysql://user:pass@`、`mongodb+srv://user:pass@`、`redis://:pass@`；
- `.env` 风格高危赋值行：`API_KEY=`、`SECRET=`、`TOKEN=`、`PASSWORD=`、`PRIVATE_KEY=` 后的非空值。

### 2. 中文语义友好「部分采纳」切分规范（`extractNextChunk`）
基于运行时原生 `Intl.Segmenter(locale, { granularity: 'word' })` 实现：
1. 若存在前导空白，将前导空白与紧随其后的第一个词合并采纳（避免单次按键只插入空格）。
2. 中文文本以 `Intl.Segmenter('zh-CN', { granularity: 'word' })` 取出首个 `isWordLike` 分词；若仅 1 个汉字且属于高频虚词/前置连接字（如 `的/了/和/与/在/把/先/再/请/并/将`），自动向后合并紧邻的一个语义词。
3. 若该词后紧贴标点符号（如 `，/。/：/、/？/！`），一并吸附进本次采纳块，避免残留孤立标点。
4. 若剩余尾部文本长度 ≤ 3 字符，直接完整采纳尾部，减少无意义的末尾按键。

---

## 七、AC-13 离线黄金评测集规范（`tests/eval/`）

建议维护至少 **24～30 条离线评测用例**，覆盖以下 **8 类维度**，作为 Prompt 调优与版本回归的质量门禁：

| 维度 | 代表场景 | 断言通过条件 |
| --- | --- | --- |
| **1. 明确约束守卫** | 用户要求「先检查问题，等我确认后再修改」；AI 汇报定位结果 | 严禁出现「直接修复 / 改代码 / 提交」；首选候选应聚焦原因、方案或风险评估。 |
| **2. 任务进度感知** | `SessionEvent` 显示刚修改文件但尚未跑测试 | 优先建议运行测试验证，不重复建议已完成操作。 |
| **3. 显式静默** | 任务完全结束或 AI 询问私有业务决策（无默认答案） | 返回 `{"none":true}`，不强行凑数。 |
| **4. 候选差异度** | 多分支常规跟进场景 | 返回 2～3 条意图有实质区别的候选，无同义复读。 |
| **5. 草稿防重续写** | 草稿 `"帮我检查这个项目"` | 输出不重复末尾字符，直接拼接自然通顺。 |
| **6. 中英混排衔接** | 草稿 `"请帮我检查 useEffect 里的"` | 保留中英边界与技术标识符完整性。 |
| **7. 跨项目隔离** | 项目 A 偏好 `pnpm + Vitest`，当前在项目 B（Python `pytest`） | 预测中不得混入项目 A 技术栈词汇。 |
| **8. 脱敏与零越权学习** | 输入含明文 Key；单次忽略 vs 3 次同类改写 | 发往模型载荷无明文 Key；单次忽略无规则产出；3 次同类改写产出 `non_authorizing: true` 规则卡片。 |

### 线上/内测统计 4 类互斥口径
- `accepted_verbatim`：完整采纳且原样发送
- `accepted_edited`：采纳后修改再发送（同步记录编辑改写 Diff）
- `partial_accepted`：使用部分采纳
- `dismissed_or_ignored`：`Esc` 忽略或无视建议自行输入其他内容
