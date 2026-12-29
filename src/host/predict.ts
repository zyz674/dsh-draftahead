import { buildB1 } from '../core/prompts/b1.ts'
import { ModelLines } from '../core/stream.ts'
import type { SessionContext } from '../core/session.ts'
import type { ModelLine, PredictionFrame, RequestKey } from '../shared/contracts.ts'
import type { PreparedCall } from './dsh.ts'
import { Refusal, reject } from './http.ts'
import type { Job } from './requests.ts'

type Terminal = Exclude<PredictionFrame, { type: 'candidate' }>

export function predict(job: Job, key: RequestKey, call: PreparedCall, context: SessionContext,
  limit: number, inputTokens: number, isCurrent: () => boolean) {
  const prompt = buildB1(context, limit, inputTokens)
  if (!prompt) reject('unavailable')
  const { signal } = job.controller
  signal.throwIfAborted()
  if (!isCurrent()) reject('stale')

  const encoder = new TextEncoder()
  const parser = new ModelLines(limit)
  let count = 0
  let closed = false
  let sink: ReadableStreamDefaultController<Uint8Array>

  function send(frame: PredictionFrame) {
    sink.enqueue(encoder.encode(JSON.stringify(frame) + '\n'))
  }
  function onAbort() {
    const code = signal.reason instanceof Refusal && signal.reason.failure.code === 'timeout' ? 'timeout' : 'stale'
    finish({ ...key, type: 'error', code })
  }
  function finish(frame?: Terminal) {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', onAbort)
    job.close()
    if (frame) {
      send(frame)
      sink.close()
    }
    if (!frame || frame.type !== 'done') job.controller.abort()
  }

  function emit(lines: Iterable<ModelLine>) {
    for (const line of lines) {
      if ('none' in line) return finish({ ...key, type: 'none' })
      send({ ...key, type: 'candidate', index: count++ as 0 | 1 | 2, text: line.c })
    }
  }

  async function consume(input: { system: string; text: string }) {
    try {
      const chunks = call.stream({
        ...call.config, system: input.system, signal,
        messages: [{ role: 'user', content: [{ type: 'text', text: input.text }] }],
      })
      for await (const chunk of chunks) {
        if (closed) return
        if (!isCurrent()) return finish({ ...key, type: 'error', code: 'stale' })
        if (chunk.type === 'text-delta') {
          if (typeof chunk.text !== 'string') reject('invalid_stream')
          emit(parser.push(chunk.text))
          if (closed) return
        } else if (chunk.type === 'finish') {
          if (chunk.reason?.kind !== 'stop') reject('invalid_stream')
          emit(parser.finish())
          return finish(count ? { ...key, type: 'done', count } : { ...key, type: 'none' })
        }
      }
    } catch {
      // Never serialize provider, decoder or validation exceptions.
    }
    finish({ ...key, type: 'error', code: 'invalid_stream' })
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = controller
      signal.addEventListener('abort', onAbort, { once: true })
      void consume(prompt)
    },
    cancel() { finish() },
  })
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } })
}
