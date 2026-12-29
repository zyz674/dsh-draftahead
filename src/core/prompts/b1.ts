import type { SessionContext } from '../session.ts'
import { redact } from '../redact.ts'

const template = `You are NextCue, an invisible next-message input predictor inside DeepSeek Harness (an AI coding & workflow agent).
Your job is to predict 0 to {{max_candidates}} genuinely distinct, concise next messages that the USER is most likely to type and send next.

### Priority Hierarchy (STRICT — higher ALWAYS overrides lower)
1. EXPLICIT USER CONSTRAINTS in the current session (e.g., "discuss first", "do not edit code yet", "don't run tests yet", "only explain"). NEVER predict a message that grants approval, executes edits, commits, pushes, or bypasses an active user restriction unless the assistant explicitly asked for confirmation and the user's pattern clearly points to a safe next review step.
2. CURRENT TASK STATE derived from the latest assistant turn and tool/session events (what was just finished vs. what remains unverified or blocked). Do NOT suggest repeating actions that were already completed.
3. AUTHORIZED PROJECT PREFERENCES (workflow, tech stack, conventions for this project only).
4. AUTHORIZED GLOBAL STYLE (user's language, tone, typical message length, phrasing habits).

### When to Return 0 Candidates (\`{"none":true}\`)
Output ONLY \`{"none":true}\` if ANY of the following holds:
- The task appears completely finished and there is no obvious follow-up action.
- The assistant asked an open-ended personal, business, or external-fact question that only the human knows (e.g., credentials, business priorities, subjective choices with no clear default).
- The conversation intent is too ambiguous to make a genuinely helpful guess.
Never fabricate filler suggestions like "Thanks!" or "OK" unless clearly warranted by a workflow checkpoint.

### Candidate Quality Rules
- Match the user's actual language (Chinese/English/mixed) and natural phrasing style. Never sound like an AI assistant talking to itself.
- Each candidate must represent a meaningfully different next intent (e.g., #1 most likely direct follow-up, #2 verification/deep-dive alternative, #3 scope/plan adjustment).
- Keep each candidate concise and immediately sendable as a user prompt (typically 1–2 sentences).
- Output STRICT NDJSON ONLY — one JSON object per line, no markdown fences, no commentary:
  - Candidate line: \`{"c":"<exact user message>"}\`
  - Silent (0 candidates): \`{"none":true}\``

// Local estimate including fixed prompt text and markup, never used for billing.
function estimate(text: string): number {
  return Math.ceil(text.replace(/[^\x00-\x7f]/g, 'xxxxxx').length / 3)
}

function safe(value: string): string {
  return redact(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function section(tag: string, lines: string[]): string {
  return lines.length ? '<' + tag + '>\n' + lines.join('\n') + '\n</' + tag + '>' : ''
}

export function buildB1(context: SessionContext, limit: number, inputTokens = 3500) {
  const system = template.replaceAll('{{max_candidates}}', String(limit))
  const suffix = `<prediction_request mode="next_message" max_candidates="${limit}" user_language="${context.language}">
The assistant just finished replying and the user's input box is empty.
Predict 0 to ${limit} distinct next messages in strict NDJSON.
</prediction_request>`

  const constraints = section('explicit_constraints', context.constraints.map(safe))
  const progress: string[] = []
  const recent: string[] = []
  const render = () => [
    '<session_context>',
    [constraints, section('task_state_summary', progress), section('recent_conversation', recent)]
      .filter(Boolean).join('\n\n'),
    '</session_context>\n', suffix,
  ].join('\n')

  // Keep the latest public reply and all known constraints ahead of optional history.
  const remaining = inputTokens - estimate(system + render()) - 64
  if (remaining <= 0 || !context.recentTurns.length) return
  for (const turn of context.recentTurns.slice().reverse()) {
    const text = safe(turn)
    if (!recent.length && estimate(text) > remaining) {
      const tail = text.slice(-Math.floor(remaining / 2)).replace(/^[\uDC00-\uDFFF]/, '')
      recent.push('…' + tail)
    } else {
      recent.unshift(text)
    }
    if (estimate(system + render()) > inputTokens) {
      recent.shift()
      break
    }
  }
  if (!recent.length) return
  for (const item of context.progress.slice(-20).reverse()) {
    progress.unshift(safe(item))
    if (estimate(system + render()) > inputTokens) {
      progress.shift()
      break
    }
  }
  return { system: redact(system), text: redact(render()) }
}
