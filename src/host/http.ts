import { z } from 'zod'
import { redact } from '../core/redact.ts'
import type { ApiFailure } from '../shared/contracts.ts'

export class Refusal extends Error {
  readonly failure: ApiFailure
  constructor(failure: ApiFailure) {
    super(failure.code)
    this.failure = failure
  }
}

export function reject(code: Exclude<ApiFailure, { route: unknown }>['code']): never {
  throw new Refusal({ code })
}

export function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function failure(error: unknown): Response {
  const body = error instanceof Refusal ? error.failure : { code: 'unavailable' as const }
  const status = {
    invalid: 400, stale: 409, forbidden: 403, unavailable: 503, timeout: 504,
    storage_failed: 500, budget_paused: 429, invalid_stream: 502,
    provider_unauthorized: 403, reasoning_unconfirmed: 422,
  }
  return json(body, status[body.code])
}

export const identifier = z.string().min(1).max(256).regex(/^\S+$/u)
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value) && redact(value) === value)

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) reject('invalid')
  return result.data
}

// Shared /api has already checked trustedHosts, credentials and owner. The HTTP
// bridge rewrites request.url to dsh.internal, so compare the actual headers.
function sameAuthority(headers: Headers): boolean {
  const host = headers.get('host')
  const origin = headers.get('origin')
  // URL silently removes an empty port. Headers can join duplicate fields with commas.
  const site = headers.get('sec-fetch-site')
  if (site !== null && site.toLowerCase() !== 'same-origin') return false
  if (!host || /[\s\\/@?#,%]|:$/.test(host)) return false
  try {
    if (origin === null) return !!new URL('http://' + host).hostname
    if (!/^https?:\/\/[^\s\\/@?#,%]+$/i.test(origin) || origin.endsWith(':')) return false
    const source = new URL(origin)
    return source.host === new URL(source.protocol + '//' + host).host
  } catch {
    return false
  }
}

const maxBytes = 64 * 1024
export async function readBody(request: Request, path: string, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted()
  if (!sameAuthority(request.headers)) reject('forbidden')
  const url = new URL(request.url)
  const type = request.headers.get('content-type') ?? ''
  const size = request.headers.get('content-length')
  if (request.method !== 'POST' || url.pathname !== path || /[?#]/.test(request.url) ||
      !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type) ||
      (size !== null && (!/^\d+$/.test(size) || Number(size) > maxBytes))) reject('invalid')

  const reader = request.body?.getReader()
  if (!reader) reject('invalid')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  let length = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) reject('invalid')
      text += decoder.decode(value, { stream: true })
    }
    if (size !== null && length !== Number(size)) reject('invalid')
    return JSON.parse(text + decoder.decode())
  } catch {
    cancel()
    reject('invalid')
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
