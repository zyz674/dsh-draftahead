import type { SessionContext } from '../session.ts'
import { redact } from '../redact.ts'

// Local estimate including fixed prompt text and markup, never used for billing.
function estimate(text: string): number {
  return Math.ceil(text.replace(/[^\x00-\x7f]/g, 'xxxxxx').length / 3)
}

export function safe(value: string): string {
  return redact(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function section(tag: string, lines: string[]): string {
  return lines.length ? '<' + tag + '>\n' + lines.join('\n') + '\n</' + tag + '>' : ''
}

type Envelope = { system: string; suffix: string }

export function buildPrompt(context: SessionContext, inputTokens: number, { system, suffix }: Envelope, baseline?: Envelope) {
  const constraints = section('explicit_constraints', context.constraints.map(safe))
  const progress: string[] = []
  const recent: string[] = []
  const render = () => [
    '<session_context>',
    [constraints, section('task_state_summary', progress), section('recent_conversation', recent)]
      .filter(Boolean).join('\n\n'),
    '</session_context>',
  ].join('\n') + '\n\n'

  // Reserve the same space as B1 for short drafts, even when clipping a long reply.
  // A larger draft consumes optional history first. Never trim the draft or constraints.
  const available = inputTokens - estimate(system + suffix)
  const shared = baseline ? inputTokens - estimate(baseline.system + baseline.suffix) : available
  const minimum = estimate(render()) + 64
  const budget = shared > minimum ? Math.min(shared, available) : available
  const remaining = budget - minimum
  if (remaining <= 0) return
  for (const turn of context.recentTurns.slice().reverse()) {
    const text = safe(turn)
    if (!recent.length && estimate(text) > remaining) {
      const tail = text.slice(-Math.ceil(remaining / 2)).replace(/^[\uDC00-\uDFFF]/, '')
      recent.push('…' + tail)
    } else {
      recent.unshift(text)
    }
    if (estimate(render()) > budget) {
      recent.shift()
      break
    }
  }
  if (context.recentTurns.length && !recent.length) return
  for (const item of context.progress.slice(-20).reverse()) {
    progress.unshift(safe(item))
    if (estimate(render()) > budget) {
      progress.shift()
      break
    }
  }
  const text = render() + suffix
  if (redact(text) !== text || redact(system) !== system) return
  return { system, text }
}
