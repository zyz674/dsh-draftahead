import { Refusal, reject } from './http.ts'
import type { Session } from './dsh.ts'

export type Job = {
  controller: AbortController
  session: Session | undefined
  viewId: string | undefined
  close(): void
}

export function createRequests() {
  const jobs = new Set<Job>()

  function cancel(session?: Session, viewId?: string) {
    for (const job of jobs) {
      if ((!session || job.session === session) && (!viewId || job.viewId === viewId)) {
        job.controller.abort(new Refusal({ code: 'stale' }))
      }
    }
  }

  async function run(
    request: Request, timeout: number, session: Session | undefined, viewId: string | undefined,
    work: (job: Job) => Promise<Response>,
  ) {
    if (request.signal.aborted) reject('stale')
    if (viewId && [...jobs].some(job => job.viewId === viewId && !job.controller.signal.aborted)) reject('stale')
    const controller = new AbortController()
    const { signal } = controller
    const disconnected = () => controller.abort(new Refusal({ code: 'stale' }))
    const timer = setTimeout(() => controller.abort(new Refusal({ code: 'timeout' })), timeout)
    request.signal.addEventListener('abort', disconnected, { once: true })

    const job: Job = {
      controller, session, viewId,
      close() {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        request.signal.removeEventListener('abort', disconnected)
        jobs.delete(job)
      },
    }
    jobs.add(job)
    // A provider may ignore cancellation in prepareCall. Never wait for it to settle.
    let abort!: () => void
    const aborted = new Promise<never>((_, fail) => {
      abort = () => fail(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      const response = await Promise.race([work(job), aborted])
      // A streaming response owns the remaining deadline through its terminal frame.
      if (response.headers.get('content-type') !== 'application/x-ndjson') job.close()
      return response
    } catch (error) {
      job.close()
      throw error
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  return { run, cancel, busy: () => jobs.size > 0 }
}
