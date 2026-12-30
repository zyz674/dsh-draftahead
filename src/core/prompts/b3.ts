import { DistillationSchema, type FeedbackEvent, type MemoryCard } from '../../shared/contracts.ts'
import { redact } from '../redact.ts'
import { estimate, safe } from './context.ts'

const system = `You are DraftAhead's local preference distiller.
Analyze a batch of anonymized user prediction feedback records (predicted text vs. final edited text sent by the user) to propose concise, durable user communication or workflow preferences.

### Safety & Anti-Overfitting Guardrails (STRICT)
1. NEVER infer preferences from single isolated edits or dismissals. Require a clear repeated pattern (at least 2–3 consistent signals) unless updating an existing rule.
2. NEVER create a preference that grants blanket execution authorization (e.g., FORBIDDEN: "always auto-apply code", "skip confirmation", "auto-commit"). Every distilled preference MUST remain a phrasing/workflow suggestion (\`non_authorizing: true\`).
3. STRICT SCOPE ISOLATION:
   - \`global\`: Only cross-project communication style (language choice, conciseness, tone, general caution like "prefer plan before code").
   - \`project\`: Tech stack, testing commands, repo-specific review steps. NEVER include raw conversation snippets, secrets, personal file paths, or data from other projects.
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
If no durable pattern meets the bar, return \`{"upserts":[],"deprecate_ids":[]}\`.`

export function buildB3(projectHash: string, cards: readonly MemoryCard[], batch: readonly FeedbackEvent[],
  inputTokens: number) {
  // No session, request or provider identity, timestamps, raw messages or evidence notes.
  const rules = cards.map(({ id, scope, rule }) => ({
    id: redact(id), scope, rule: redact(rule), non_authorizing: true,
  }))
  const edits = batch.map(e => {
    if (e.outcome !== 'accepted_edited' || !e.redactedDiff) throw new Error('invalid_batch')
    const { removed, added } = JSON.parse(e.redactedDiff)
    return { outcome: e.outcome, removed: redact(removed), added: redact(added) }
  })
  const text = `<target_project_id>${safe(projectHash)}</target_project_id>
<existing_rules>
${safe(JSON.stringify(rules))}
</existing_rules>
<feedback_batch>
${safe(JSON.stringify(edits))}
</feedback_batch>`
  if (estimate(system + text) > inputTokens || redact(text) !== text || redact(system) !== system) return
  return { system, text }
}

export function parseB3(text: string) {
  return DistillationSchema.parse(JSON.parse(text))
}
