import { redact } from './redact.ts'

// Read-only projection of the SessionEvent fields consumed here (00 §3.2).
export type SessionEvent = {
  readonly seq: number
  readonly type: string
  readonly data: {
    turn?: number
    reason?: { kind: string }
    interrupted?: boolean
    source?: { kind: string }
    content?: unknown
    message?: { content?: unknown; toolCallId?: string; isError?: boolean }
    name?: string
    callId?: string
    error?: unknown
  }
}

type Round = {
  turn: number
  start: number
  ended: boolean
  completed: boolean
  messages: string[]
  calls: Map<string, { name: string; status: 'unknown' | 'failed' | 'completed' }>
}

const restriction = /不要|不准|不得|不许|禁止|别|暂缓|仅|只(?:读|能|要|看|做|检查|讨论|分析|解释)|先(?:讨论|检查|分析|看)|等我|确认后|未经|必须|严禁|勿|暂不|不能|请勿|\b(?:do not|don['’]t|never|only|must|wait for|without|before|no|discuss first)\b/i

function publicText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const text = content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('')
  return redact(text).trim()
}

export type SessionContext = { constraints: string[]; progress: string[]; recentTurns: string[]; language: string }

export function detectLanguage(text: string) {
  return /\p{Script=Han}/u.test(text) ? 'zh' : /[a-z]/i.test(text) ? 'en' : 'und'
}

// Only current user text can enable this extra output guard. Never infer consent from a card.
const hold = /只读|先讨论|等我|暂不|不要|不得|禁止|别|勿|确认后|\b(?:read[ -]only|discuss first|wait for|do not|don['’]t|only explain|no edits?)\b/iu
export function requiresReview(context: SessionContext, draft?: string) {
  return context.constraints.some(s => hold.test(s)) || (!!draft && hold.test(draft))
}

export function inspectTurns(events: readonly SessionEvent[], maxTurns = 6) {
  const rounds: Round[] = []
  const constraints = new Set<string>()
  let latest: Round | undefined
  let compacting = false
  let hasReply = false
  let language = 'und'
  let previous = -1

  for (const { type, seq, data } of events) {
    if (seq === previous) continue
    if (seq < previous) return
    previous = seq
    if (type.startsWith('compaction/')) {
      rounds.length = 0
      constraints.clear()
      // Compaction can occur inside a live turn. Forget its material, not its open bracket.
      if (latest && !latest.ended) {
        latest.messages.length = 0
        latest.calls.clear()
        rounds.push(latest)
      } else latest = undefined
      hasReply = false
      if (type === 'compaction/start') compacting = true
      if (type === 'compaction/end') compacting = false
      language = 'und'
      continue
    }
    if (type === 'turn/start') {
      if ((latest && !latest.ended) || typeof data.turn !== 'number' || !Number.isSafeInteger(data.turn)) return
      latest = { turn: data.turn, start: seq, ended: false, completed: false, messages: [], calls: new Map() }
      rounds.push(latest)
      hasReply = false
      continue
    }
    if (!latest) continue // Incomplete round at the left edge of a bounded snapshot.
    if (type === 'turn/end') {
      if (latest.ended || data.turn !== latest.turn) return
      latest.ended = true
      latest.completed = data.reason?.kind === 'completed' && hasReply
      continue
    }
    if (type === 'user/message' && data.source?.kind === 'user') {
      if (latest.ended) return
      const text = publicText(data.content)
      if (!text) continue
      language = detectLanguage(text)
      for (const sentence of text.split(/(?<=[。！？!?\n])/u)) {
        if (restriction.test(sentence) || hold.test(sentence)) constraints.add(sentence.trim())
      }
      latest.messages.push('user: ' + text)
      hasReply = false
    }
    if (type !== 'assistant/message' && type !== 'tool/call' && type !== 'tool/result') continue
    if (latest.ended || data.turn !== latest.turn) return
    if (type === 'assistant/message') {
      const text = data.interrupted ? '' : publicText(data.message?.content)
      hasReply = !!text
      if (text) latest.messages.push('assistant: ' + text)
    } else if (type === 'tool/call' && data.callId && data.name) {
      // Arguments and result bodies are neither progress labels nor user consent.
      latest.calls.set(data.callId, { name: redact(data.name).slice(0, 80), status: 'unknown' })
      hasReply = false
    } else if (type === 'tool/result' && data.message?.toolCallId) {
      const call = latest.calls.get(data.message.toolCallId)
      if (call) call.status = data.error || data.message.isError ? 'failed' : 'completed'
    }
  }

  if (compacting) return
  const recent = rounds.filter(r => r.completed).slice(-maxTurns)
  const context: SessionContext = {
    constraints: [...constraints],
    progress: recent.flatMap(r => [...r.calls.values()].map(call => call.name + ': ' + call.status)),
    recentTurns: recent.map(r => r.messages.join('\n')),
    language,
  }
  return { latest, context }
}
