import { LIMITS } from '../shared/constants.ts'
import { ModelLineSchema, type ModelLine } from '../shared/contracts.ts'
import { redact } from './redact.ts'

const meta = /作为(?:一个)?\s*ai|你可以(?:这样|这么)?回复|以下是(?:我的)?建议|as an ai|you (?:can|could) (?:reply|respond)|here are (?:some )?suggestions/i

// Reject obvious approvals and execution imperatives before the first streamed preview.
const execution = /(?:^|[，,。！!；;]\s*)(?:[那就请并再先好的你]*(?:帮我)?(?:直接|现在|立即|马上|开始|可以|自动|继续)?(?:修复|改代码|修改代码|执行|运行测试|提交|推送|部署|开工)|(?:please\s+)?(?:go ahead|approved|(?:now\s+)?(?:commit|push|deploy|apply|edit|fix|run|execute))\b)/iu

function suffix(draft: string, candidate: string): string {
  for (let n = Math.min(draft.length, candidate.length); n > 0; n--) {
    if (draft.endsWith(candidate.slice(0, n))) return candidate.slice(n)
  }
  return candidate
}

function unsafe(text: string) {
  return meta.test(text.normalize('NFKC').replace(/\s+/g, ' ')) ||
    text.includes('[REDACTED_SECRET]') || redact(text) !== text
}

// Compare normalized bigram multisets. Reordering a few words needn't create a new intent.
export function similar(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 5) return false
  const counts = new Map<string, number>()
  for (let i = 1; i < a.length; i++) {
    const pair = a.slice(i - 1, i + 1)
    counts.set(pair, (counts.get(pair) ?? 0) + 1)
  }
  let shared = 0
  for (let i = 1; i < b.length; i++) {
    const pair = b.slice(i - 1, i + 1)
    const n = counts.get(pair) ?? 0
    if (n > 0) {
      shared++
      counts.set(pair, n - 1)
    }
  }
  return 2 * shared / (a.length + b.length - 2) >= 0.82
}

export class ModelLines {
  private decoder = new TextDecoder('utf-8', { fatal: true })
  private buffer = ''
  private seen: string[] = []
  private lines = 0
  private closed = false
  private limit: number
  private draft: string | undefined
  private review: boolean

  constructor(limit: number = LIMITS.maxCandidates, draft?: string, review = false) {
    this.limit = Math.min(limit, LIMITS.maxCandidates)
    this.draft = draft
    this.review = review
  }

  get hasRemainder() {
    return !!this.buffer
  }

  *push(chunk: string | Uint8Array): Generator<ModelLine> {
    if (this.closed) return
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    let newline
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '')
      this.buffer = this.buffer.slice(newline + 1)
      yield* this.parse(line)
      if (this.closed) return
    }
    if (this.buffer.length > 8192) throw new Error('invalid_stream')
  }

  // Only call after DSH finish.stop. Never flush a truncated or aborted stream.
  *finish(): Generator<ModelLine> {
    if (this.closed) return
    this.buffer += this.decoder.decode()
    const last = this.buffer
    this.buffer = ''
    if (last) yield* this.parse(last)
    this.closed = true
    if (!this.lines) throw new Error('invalid_stream')
  }

  private *parse(line: string): Generator<ModelLine> {
    if (line.length > 8192 || line.includes('\r')) throw new Error('invalid_stream')
    const parsed = ModelLineSchema.parse(JSON.parse(line))
    if ('none' in parsed) {
      if (this.lines) throw new Error('invalid_stream')
      this.closed = true
      yield parsed
      return
    }
    if (++this.lines > this.limit || /[\uD800-\uDFFF\uFFFD]/u.test(parsed.c)) throw new Error('invalid_stream')
    // Check the whole line before removing an overlap that might hide a credential prefix.
    if (unsafe(parsed.c)) return
    const text = this.draft === undefined ? parsed.c.trim() : suffix(this.draft, parsed.c)
    if (!/\S/u.test(text) || (text !== parsed.c && unsafe(text))) return
    if (this.review && execution.test(text.normalize('NFKC').trim())) return
    const normalized = text.normalize('NFKC').toLowerCase().replace(/\s/gu, '')
    const key = normalized.replace(/\p{P}/gu, '') || (this.draft === undefined ? '' : normalized)
    if (!key || this.seen.some(previous => similar(previous, key))) return
    this.seen.push(key)
    yield { c: text }
  }
}
