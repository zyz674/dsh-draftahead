import { readUsage } from '../core/billing.ts'
import { ModelLines } from '../core/stream.ts'
import type { ModelLine, PredictionFrame, RequestKey } from '../shared/contracts.ts'
import type { CacheEntry } from './cache.ts'
import type { PreparedCall } from './dsh.ts'
import { Refusal, reject } from './http.ts'
import type { Job } from './requests.ts'
import type { createStats, Settle } from './stats.ts'

type Terminal = Exclude<PredictionFrame, { type: 'candidate' }>

export async function predict(job: Job, key: RequestKey, call: PreparedCall, prompt: { system: string; text: string },
  limit: number, draft: string | undefined, review: boolean, cache: CacheEntry, isCurrent: () => boolean,
  issued: (text: string) => void, stats: ReturnType<typeof createStats>) {
  const { signal } = job.controller
  signal.throwIfAborted()
  if (!isCurrent()) reject('stale')

  const encoder = new TextEncoder()
  const parser = new ModelLines(limit, draft, review)
  const texts: string[] = []
  let silent = false
  let closed = false
  let usage = readUsage()
  let settle: Settle | undefined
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
    settle?.(usage)
    if (frame && !silent) {
      send(frame)
      sink.close()
    }
    if (!frame || frame.type === 'error') job.controller.abort()
  }

  function candidate(text: string) {
    send({ ...key, type: 'candidate', index: texts.length as 0 | 1 | 2, text })
    issued((draft ?? '') + text)
    texts.push(text)
  }

  function complete() {
    if (!cache.hit) cache.save(texts)
    finish(texts.length ? { ...key, type: 'done', count: texts.length } : { ...key, type: 'none' })
  }

  function emit(lines: Iterable<ModelLine>) {
    for (const line of lines) {
      if ('none' in line) {
        // End the preview immediately. Only a subsequent clean DSH stop can populate the LRU.
        silent = true
        send({ ...key, type: 'none' })
        sink.close()
        if (parser.hasRemainder) reject('invalid_stream')
      } else candidate(line.c)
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
        if (chunk.type === 'usage') usage = readUsage(chunk.usage)
        if (!isCurrent()) return finish({ ...key, type: 'error', code: 'stale' })
        if (chunk.type === 'text-delta') {
          if (typeof chunk.text !== 'string' || (silent && chunk.text)) reject('invalid_stream')
          emit(parser.push(chunk.text))
        } else if (chunk.type === 'finish') {
          if (chunk.reason?.kind !== 'stop') reject('invalid_stream')
          emit(parser.finish())
          return complete()
        }
      }
    } catch {
      // Never serialize provider, decoder or validation exceptions.
    }
    finish({ ...key, type: 'error', code: 'invalid_stream' })
  }

  function launch(reservation?: Settle) {
    settle = reservation
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        sink = controller
        signal.addEventListener('abort', onAbort, { once: true })
        if (cache.hit) {
          for (const text of cache.hit) candidate(text)
          complete()
        } else void consume(prompt)
      },
      cancel() { finish() },
    })
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } })
  }
  if (!cache.hit) return stats.reserve(key.requestId, call.config, signal, isCurrent, launch)
  await stats.check()
  if (!isCurrent()) reject('stale')
  return launch()
}
