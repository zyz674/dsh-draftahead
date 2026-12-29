// Incremental UTF-8 NDJSON decoder for Host -> Client PredictionFrame streams.
import type { ApiFailure, PredictionFrame, RequestKey } from '../shared/contracts.ts'
import { isPredictionFrame } from './guards.ts'

export type CandidateFrame = Extract<PredictionFrame, { type: 'candidate' }>

export type StreamResult =
  | { readonly kind: 'done'; readonly count: number }
  | { readonly kind: 'none' }
  | { readonly kind: 'error'; readonly failure: ApiFailure }
  | { readonly kind: 'aborted' }

const MAX_LINE_LENGTH = 16 * 1024

export async function consumePredictionStream(
  body: ReadableStream<Uint8Array>,
  expectedKey: RequestKey,
  options: {
    onCandidate: (candidate: CandidateFrame) => void
    signal?: AbortSignal
  },
): Promise<StreamResult> {
  const { onCandidate, signal } = options
  if (signal?.aborted) {
    void body.cancel().catch(() => {})
    return { kind: 'aborted' }
  }
  if (body.locked) return { kind: 'error', failure: { code: 'invalid_stream' } }

  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  let candidateCount = 0
  let terminal: StreamResult | null = null
  let readerDone = false

  const onAbort = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  function invalid(): StreamResult {
    return { kind: 'error', failure: { code: 'invalid_stream' } }
  }

  function processLine(rawLine: string): StreamResult | null {
    if (terminal) return invalid()
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line.length === 0 || line.length > MAX_LINE_LENGTH || line.includes('\r')) {
      return invalid()
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return invalid()
    }
    if (!isPredictionFrame(parsed, expectedKey)) {
      return invalid()
    }
    if (parsed.type === 'candidate') {
      if (parsed.index !== candidateCount) return invalid()
      candidateCount += 1
      onCandidate(parsed)
      return null
    }
    if (parsed.type === 'none') {
      if (candidateCount !== 0) return invalid()
      terminal = { kind: 'none' }
      return null
    }
    if (parsed.type === 'done') {
      if (parsed.count !== candidateCount || candidateCount === 0) return invalid()
      terminal = { kind: 'done', count: parsed.count }
      return null
    }
    // parsed.type === 'error'
    const failure: ApiFailure =
      'route' in parsed ? { code: parsed.code, route: parsed.route } : { code: parsed.code }
    terminal = { kind: 'error', failure }
    return null
  }

  try {
    for (;;) {
      if (signal?.aborted) return { kind: 'aborted' }
      const { value, done } = await reader.read()
      if (signal?.aborted) return { kind: 'aborted' }
      if (done) {
        readerDone = true
        break
      }
      if (!(value instanceof Uint8Array)) return invalid()
      let decoded: string
      try {
        decoded = decoder.decode(value, { stream: true })
      } catch {
        return invalid()
      }
      if (terminal && decoded.length > 0) return invalid()
      buffer += decoded
      let newlineIndex: number
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const rawLine = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        const err = processLine(rawLine)
        if (err) return err
        if (signal?.aborted) return { kind: 'aborted' }
        if (terminal && buffer.length > 0) return invalid()
      }
      if (buffer.length > MAX_LINE_LENGTH) return invalid()
    }

    let tail: string
    try {
      tail = decoder.decode()
    } catch {
      return invalid()
    }
    buffer += tail
    if (buffer.length > 0) {
      // Host always terminates frames with '\n'; trailing unterminated bytes indicate truncation or corruption.
      return invalid()
    }
    if (!terminal) return invalid()
    return terminal
  } catch {
    if (signal?.aborted) return { kind: 'aborted' }
    return invalid()
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (!readerDone) {
      void reader.cancel().catch(() => {})
    }
    try {
      reader.releaseLock()
    } catch {
      // Ignore release errors when reader was already canceled/closed.
    }
  }
}
