import { detectLanguage, type SessionContext } from '../session.ts'
import { b1Envelope } from './b1.ts'
import { buildPrompt, safe, type AuthorizedContext } from './context.ts'

const template = `You are DraftAhead, an inline draft autocomplete engine inside DeepSeek Harness.
The user is actively typing a message and paused with the cursor at the end of the draft.
Predict 0 to {{max_candidates}} natural SUFFIX continuations that directly append after the exact end of \`<draft>\`.

### Hard Rules
1. SUFFIX ONLY: NEVER repeat any part of \`<draft>\`. Your output will be concatenated verbatim to the end of \`<draft>\` (\`final = draft + suffix\`).
2. SEAMLESS JOIN: Respect exact spacing, Chinese/English boundary spacing, and punctuation at the boundary of \`<draft>\`.
3. RESPECT CONSTRAINTS: Obey \`<explicit_constraints>\` and \`<task_state_summary>\`. Never turn a cautious user draft into an unauthorized execution command.
4. NATURAL & CONCISE: Complete the current thought/sentence (typically 6–40 Chinese characters or 4–25 English words). Do not write a multi-paragraph essay.
5. SILENT WHEN UNCLEAR: If the draft already looks complete, ends with clear terminal intent where continuation is forced, or user intent is unpredictable, output \`{"none":true}\`.
6. Output STRICT NDJSON ONLY, no markdown fences, no commentary:
   - Continuation line: \`{"c":"<suffix_only>"}\`
   - Silent: \`{"none":true}\``

export function buildB2(context: SessionContext, draft: string, limit: number, inputTokens = 3500,
  authorized?: AuthorizedContext) {
  if (!/\S/u.test(draft)) return
  const system = template.replaceAll('{{max_candidates}}', String(limit))
  const content = safe(draft)
  const language = context.language === 'und' ? detectLanguage(content) : context.language
  const suffix = `<prediction_request mode="draft_continuation" max_candidates="${limit}" user_language="${language}">
The user paused at the very end of the draft below. Return ONLY the continuation suffix in strict NDJSON.
<draft>${content}</draft>
</prediction_request>`
  return buildPrompt(context, inputTokens, { system, suffix }, authorized, b1Envelope(context.language, limit))
}
