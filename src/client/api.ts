// Same-origin Fetch transport for all 7 NextCue exact POST endpoints (Phases 1–4).
// Never logs session content, config, or raw responses to console.
import { PATHS } from '../shared/constants.ts'
import type {
  ApiFailure,
  FeedbackRequest,
  MemoryRequest,
  MemorySnapshot,
  ModelChoice,
  PredictionRequest,
  RequestKey,
  SettingsRequest,
  SettingsSnapshot,
  Statistics,
  TurnAnchor,
  TurnRequest,
} from '../shared/contracts.ts'
import {
  isApiFailure,
  isFeedbackResponse,
  isMemorySnapshot,
  isModelsResponse,
  isSettingsSnapshot,
  isStatistics,
  isTurnAnchor,
} from './guards.ts'
import { consumePredictionStream, type CandidateFrame, type StreamResult } from './ndjson.ts'

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly failure: ApiFailure | null; readonly aborted?: boolean }

export type PredictStartResult =
  | { readonly ok: true; readonly result: StreamResult }
  | { readonly ok: false; readonly status: number; readonly failure: ApiFailure | null; readonly aborted?: boolean }

export interface NextCueClientApi {
  readSettings(signal?: AbortSignal): Promise<ApiResult<SettingsSnapshot>>
  writeSettings(request: Extract<SettingsRequest, { op: 'write' }>, signal?: AbortSignal): Promise<ApiResult<SettingsSnapshot>>
  fetchModels(sessionId?: string, signal?: AbortSignal): Promise<ApiResult<{ current: ModelChoice | null; choices: ModelChoice[] }>>
  requestTurn(request: TurnRequest, signal?: AbortSignal): Promise<ApiResult<TurnAnchor>>
  predictNextMessage(
    key: RequestKey,
    trigger: 'completed' | 'manual',
    onCandidate: (candidate: CandidateFrame) => void,
    signal: AbortSignal,
  ): Promise<PredictStartResult>
  predictDraftContinuation(
    key: RequestKey,
    trigger: 'pause' | 'manual',
    draft: string,
    onCandidate: (candidate: CandidateFrame) => void,
    signal: AbortSignal,
  ): Promise<PredictStartResult>
  memory(request: MemoryRequest, signal?: AbortSignal): Promise<ApiResult<MemorySnapshot>>
  feedback(request: FeedbackRequest, signal?: AbortSignal): Promise<ApiResult<{ recorded: boolean }>>
  stats(op: 'read' | 'clear', signal?: AbortSignal): Promise<ApiResult<Statistics>>
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true
  return error instanceof DOMException && error.name === 'AbortError'
}

async function decodeFailure(response: Response): Promise<ApiFailure | null> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!/^application\/json\b/i.test(contentType)) return null
  try {
    const body: unknown = await response.json()
    return isApiFailure(body) ? body : null
  } catch {
    return null
  }
}

export function buildNextMessagePredictPayload(
  key: RequestKey,
  trigger: 'completed' | 'manual',
): Extract<PredictionRequest, { mode: 'next_message' }> {
  // Never spread TurnAnchor (which carries `phase`) into PredictionRequest.
  return {
    requestId: key.requestId,
    viewId: key.viewId,
    sessionId: key.sessionId,
    turnId: key.turnId,
    policyRev: key.policyRev,
    draftRev: key.draftRev,
    mode: 'next_message',
    trigger,
  }
}

export function buildDraftContinuationPredictPayload(
  key: RequestKey,
  trigger: 'pause' | 'manual',
  draft: string,
): Extract<PredictionRequest, { mode: 'draft_continuation' }> {
  // Preserve exact draft (including leading/trailing whitespace) and never mix in TurnAnchor.phase.
  return {
    requestId: key.requestId,
    viewId: key.viewId,
    sessionId: key.sessionId,
    turnId: key.turnId,
    policyRev: key.policyRev,
    draftRev: key.draftRev,
    mode: 'draft_continuation',
    trigger,
    draft,
  }
}

export function buildMemoryPayload(request: MemoryRequest): MemoryRequest {
  switch (request.op) {
    case 'read':
      return request.scope === 'project'
        ? { op: 'read', scope: 'project', sessionId: request.sessionId }
        : { op: 'read', scope: 'global' }
    case 'save':
      return request.scope === 'project'
        ? {
            op: 'save',
            scope: 'project',
            sessionId: request.sessionId,
            policyRev: request.policyRev,
            ...(request.id !== undefined ? { id: request.id } : {}),
            rule: request.rule,
            enabled: request.enabled,
          }
        : {
            op: 'save',
            scope: 'global',
            policyRev: request.policyRev,
            ...(request.id !== undefined ? { id: request.id } : {}),
            rule: request.rule,
            enabled: request.enabled,
          }
    case 'delete':
      return request.scope === 'project'
        ? {
            op: 'delete',
            scope: 'project',
            sessionId: request.sessionId,
            policyRev: request.policyRev,
            id: request.id,
          }
        : {
            op: 'delete',
            scope: 'global',
            policyRev: request.policyRev,
            id: request.id,
          }
    case 'clear':
      return request.scope === 'project'
        ? { op: 'clear', scope: 'project', sessionId: request.sessionId, policyRev: request.policyRev }
        : { op: 'clear', scope: 'global', policyRev: request.policyRev }
    case 'authorize_history':
      return {
        op: 'authorize_history',
        policyRev: request.policyRev,
        sessionId: request.sessionId,
        historySessionIds: [...request.historySessionIds],
      }
    case 'clear_all':
      return { op: 'clear_all', policyRev: request.policyRev }
  }
}

export function buildFeedbackPayload(request: FeedbackRequest): FeedbackRequest {
  // Strictly transmit only the original 6-field RequestKey + wire index + action.
  // Never include draft text, originalSpan, diffs, or final outcome classifications.
  return {
    requestId: request.requestId,
    viewId: request.viewId,
    sessionId: request.sessionId,
    turnId: request.turnId,
    policyRev: request.policyRev,
    draftRev: request.draftRev,
    index: request.index,
    action: request.action,
  }
}

export function createClientApi(fetchImpl?: FetchLike): NextCueClientApi {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init))

  async function postJson<T>(
    path: string,
    payload: unknown,
    guard: (value: unknown) => value is T,
    signal?: AbortSignal,
  ): Promise<ApiResult<T>> {
    let response: Response
    try {
      const init: RequestInit = {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
      if (signal) init.signal = signal
      response = await doFetch(path, init)
    } catch (error) {
      return { ok: false, status: 0, failure: null, aborted: isAbortError(error, signal) }
    }

    if (!response.ok) {
      const failure = await decodeFailure(response)
      return { ok: false, status: response.status, failure }
    }

    const contentType = response.headers.get('content-type') ?? ''
    if (!/^application\/json\b/i.test(contentType)) {
      return { ok: false, status: response.status, failure: null }
    }

    try {
      const data: unknown = await response.json()
      if (!guard(data)) {
        return { ok: false, status: response.status, failure: { code: 'invalid_stream' } }
      }
      return { ok: true, data }
    } catch {
      return { ok: false, status: response.status, failure: null }
    }
  }

  async function postPredictStream(
    payload: PredictionRequest,
    key: RequestKey,
    onCandidate: (candidate: CandidateFrame) => void,
    signal: AbortSignal,
  ): Promise<PredictStartResult> {
    let response: Response
    try {
      response = await doFetch(PATHS.predict, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      })
    } catch (error) {
      return { ok: false, status: 0, failure: null, aborted: isAbortError(error, signal) }
    }

    if (!response.ok) {
      const failure = await decodeFailure(response)
      return { ok: false, status: response.status, failure }
    }

    const contentType = response.headers.get('content-type') ?? ''
    if (!/^application\/x-ndjson\b/i.test(contentType) || !response.body) {
      try {
        await response.body?.cancel()
      } catch {
        // ignore
      }
      return { ok: false, status: response.status, failure: { code: 'invalid_stream' } }
    }

    const result = await consumePredictionStream(response.body, key, { onCandidate, signal })
    return { ok: true, result }
  }

  return {
    readSettings(signal) {
      return postJson(PATHS.settings, { op: 'read' }, isSettingsSnapshot, signal)
    },

    writeSettings(request, signal) {
      return postJson(PATHS.settings, request, isSettingsSnapshot, signal)
    },

    fetchModels(sessionId, signal) {
      const payload = sessionId ? { sessionId } : {}
      return postJson(PATHS.models, payload, isModelsResponse, signal)
    },

    requestTurn(request, signal) {
      const payload: TurnRequest = {
        sessionId: request.sessionId,
        viewId: request.viewId,
        phase: request.phase,
      }
      return postJson(
        PATHS.turn,
        payload,
        (value): value is TurnAnchor => isTurnAnchor(value, payload),
        signal,
      )
    },

    predictNextMessage(key, trigger, onCandidate, signal) {
      return postPredictStream(buildNextMessagePredictPayload(key, trigger), key, onCandidate, signal)
    },

    predictDraftContinuation(key, trigger, draft, onCandidate, signal) {
      return postPredictStream(
        buildDraftContinuationPredictPayload(key, trigger, draft),
        key,
        onCandidate,
        signal,
      )
    },

    memory(request, signal) {
      return postJson(PATHS.memory, buildMemoryPayload(request), isMemorySnapshot, signal)
    },

    feedback(request, signal) {
      return postJson(PATHS.feedback, buildFeedbackPayload(request), isFeedbackResponse, signal)
    },

    stats(op, signal) {
      return postJson(PATHS.stats, { op }, isStatistics, signal)
    },
  }
}
