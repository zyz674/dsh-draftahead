import { z } from 'zod'
import { ACTIONS, FAILURE_CODES, GENERAL_FAILURE_CODES, LIMITS, OUTCOMES, PLATFORMS,
  REASONING_OFF_STATES, ROUTE_FAILURE_CODES, TURN_PHASES } from './constants.ts'

export { ACTIONS, DEFAULT_CONFIG, DEFAULT_SHORTCUTS, FAILURE_CODES, LIMITS, OUTCOMES, PATHS,
  PLATFORMS, REASONING_OFF_STATES, ROUTE_FAILURE_CODES, TURN_PHASES } from './constants.ts'

// DraftAhead v1 frozen shared contracts. Plugin-owned types, not declarations of DSH APIs.

const id = z.string().regex(/^\S(?:.*\S)?$/u)
const positiveInt = z.int().positive()
const revision = z.int().nonnegative()
export const ModelRefSchema = z.strictObject({ provider: id, model: id })
export type ModelRef = z.infer<typeof ModelRefSchema>

export type ReasoningOffState = typeof REASONING_OFF_STATES[number]
export const ModelChoiceSchema = z.strictObject({
  provider: id,
  model: id,
  label: z.string().regex(/\S/).optional(),
  reasoningOff: z.enum(REASONING_OFF_STATES),
})
export type ModelChoice = z.infer<typeof ModelChoiceSchema>

// Only these non-sensitive fields belong to the Loader row.
export const LineConfigSchema = z.strictObject({
  enabled: z.boolean(),
  nextMessage: z.boolean(),
  draftContinuation: z.boolean(),
  debounceMs: positiveInt,
  maxCandidates: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  route: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('follow_session') }),
    z.strictObject({ kind: z.literal('fixed'), provider: id, model: id }),
  ]),
  performance: z.enum(['fast', 'balanced', 'quality', 'custom']),
})
export type LineConfig = z.infer<typeof LineConfigSchema>

export type Platform = typeof PLATFORMS[number]
export type ShortcutAction = typeof ACTIONS[number]
const bindings = z.record(z.enum(ACTIONS), id.nullable())

const periodLimit = z.strictObject({
  requests: positiveInt.nullable(),
  tokens: positiveInt.nullable(),
  amount: z.number().positive().nullable(),
})
export const BudgetSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  day: periodLimit,
  month: periodLimit,
  alertFraction: z.number().positive().max(1).nullable(),
})
export const LocalConfigSchema = z.strictObject({
  shortcuts: z.record(z.enum(PLATFORMS), bindings),
  custom: z.strictObject({
    inputTokens: positiveInt,
    outputTokens: positiveInt,
    temperature: z.number().nullable(),
    timeoutMs: positiveInt.max(LIMITS.timeoutMs),
  }),
  learningPaused: z.boolean(),
  maxGlobalRules: positiveInt,
  maxProjectRules: positiveInt,
  budget: BudgetSchema.nullable(),
})

// Local analysis and transmission are separate grants. The history allowlist
// belongs to each workspace. A fallback has exactly one provider for both models.
export const PermissionsSchema = z.strictObject({
  sessionContext: z.boolean(),
  globalPreferences: z.boolean(),
  projectPreferences: z.boolean(),
  draft: z.boolean(),
  historyAnalysis: z.boolean(),
  historyToModel: z.boolean(),
  feedbackLearning: z.boolean(),
  feedbackToModel: z.boolean(),
})
const modelGrants = {
  authorizedProviders: z.array(id),
  approvedFallbacks: z.array(z.strictObject({ provider: id, fromModel: id, toModel: id })),
}
const denied = z.literal(false)
export const PrivacySchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('strict'),
    permissions: PermissionsSchema.extend({
      globalPreferences: denied, projectPreferences: denied, draft: denied,
      historyAnalysis: denied, historyToModel: denied, feedbackLearning: denied, feedbackToModel: denied,
    }),
    ...modelGrants,
  }),
  z.strictObject({
    mode: z.enum(['standard', 'personalized']),
    permissions: PermissionsSchema,
    ...modelGrants,
  }),
])
export type PrivacyMode = z.infer<typeof PrivacySchema>['mode']
export type Permissions = z.infer<typeof PermissionsSchema>

// Read projection only. Each section has one writer.
export const ConfigSchema = z.strictObject({
  line: LineConfigSchema,
  local: LocalConfigSchema,
  privacy: PrivacySchema,
})
export type DraftAheadConfig = z.infer<typeof ConfigSchema>

// POST /turn binds a view to a live round, an idle draft snapshot, or a manual-only latest completed turn.
export type TurnPhase = typeof TURN_PHASES[number]
export const TurnRequestSchema = z.strictObject({
  sessionId: id,
  viewId: id,
  phase: z.enum(TURN_PHASES),
})
export type TurnRequest = z.infer<typeof TurnRequestSchema>
export type TurnAnchor = TurnRequest & { turnId: string; policyRev: string }

const requestKey = {
  requestId: id, viewId: id, sessionId: id, turnId: id, policyRev: id, draftRev: revision,
}
export const RequestKeySchema = z.strictObject(requestKey)
export type RequestKey = z.infer<typeof RequestKeySchema>
export const PredictionRequestSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    ...requestKey, mode: z.literal('next_message'), trigger: z.enum(['completed', 'manual']),
  }),
  z.strictObject({
    ...requestKey, mode: z.literal('draft_continuation'), trigger: z.enum(['pause', 'manual']),
    draft: z.string().regex(/\S/),
  }),
])
export type PredictionRequest = z.infer<typeof PredictionRequestSchema>

// Model → Host. Preserve boundary whitespace in a suffix.
const candidateText = z.string().regex(/\S/)
export const ModelLineSchema = z.union([
  z.strictObject({ c: candidateText }),
  z.strictObject({ none: z.literal(true) }),
])
export type ModelLine = z.infer<typeof ModelLineSchema>

export type RouteFailureCode = typeof ROUTE_FAILURE_CODES[number]
export type FailureCode = typeof FAILURE_CODES[number]

export const ApiFailureSchema = z.union([
  z.strictObject({ code: z.enum(GENERAL_FAILURE_CODES) }),
  z.strictObject({ code: z.enum(ROUTE_FAILURE_CODES), route: ModelRefSchema }),
])
export type ApiFailure = z.infer<typeof ApiFailureSchema>

// Host → Client. A stream ends with exactly one of none / done / error.
export const PredictionFrameSchema = z.union([
  z.strictObject({
    ...requestKey, type: z.literal('candidate'), index: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    text: candidateText,
  }),
  z.strictObject({ ...requestKey, type: z.literal('none') }),
  z.strictObject({ ...requestKey, type: z.literal('done'), count: positiveInt.max(LIMITS.maxCandidates) }),
  z.strictObject({ ...requestKey, type: z.literal('error'), code: z.enum(GENERAL_FAILURE_CODES) }),
  z.strictObject({ ...requestKey, type: z.literal('error'), code: z.enum(ROUTE_FAILURE_CODES), route: ModelRefSchema }),
])
export type PredictionFrame = z.infer<typeof PredictionFrameSchema>

// Client-only memory. Neither DOM selection nor raw snapshots belong on the wire.
export type PredictionGuard = RequestKey & {
  originalSpan: Readonly<{ start: number; end: number; draftRev: number }>
  draftSnapshot: string
  controller: AbortController
}
type Candidate = Pick<Extract<PredictionFrame, { type: 'candidate' }>, 'index' | 'text'>
export type Preview = {
  candidates: readonly Candidate[]
  selectedIndex: Candidate['index'] // Original wire index, even after partial acceptance.
  consumed: number // UTF-16 units already inserted from the selected candidate
}
export type PredictionState =
  | { state: 'Idle' | 'Dismissed' | 'BudgetPaused' }
  | { state: 'Debouncing'; draftRev: number }
  | { state: 'Requesting'; guard: PredictionGuard }
  | { state: 'Streaming' | 'Ready'; guard: PredictionGuard; preview: Preview }
  | ({ state: 'Error' } & ApiFailure)

// Host-only partition identity. Never accept filesystem paths from the Client.
export type ProjectKey = { dataRoot: string; profile: string; workspaceId: string }
export type SessionMemory = {
  sessionId: string
  turnId: string
  constraints: string[]
  progress: string[]
  recentTurns: string[]
}
export const RuleProposalSchema = z.strictObject({
  id,
  scope: z.enum(['global', 'project']),
  rule: z.string().regex(/\S/),
  rationale: z.string().regex(/\S/),
  evidence_count: positiveInt,
  confidence: z.number().min(0).max(1),
  non_authorizing: z.literal(true),
})
export type RuleProposal = z.infer<typeof RuleProposalSchema>
export const DistillationSchema = z.strictObject({
  upserts: z.array(RuleProposalSchema),
  deprecate_ids: z.array(id),
})
export type Distillation = z.infer<typeof DistillationSchema>
export type MemoryCard = {
  enabled: boolean
  updatedAt: string
} & (
  | (Pick<RuleProposal, 'id' | 'scope' | 'rule' | 'non_authorizing'> & { source: 'manual' })
  | (RuleProposal & { source: 'history' | 'feedback' })
)
export type Outcome = typeof OUTCOMES[number]
export type FeedbackEvent = {
  requestId: string
  at: string
} & (
  | { outcome: 'accepted_edited'; redactedDiff?: string }
  | { outcome: Exclude<Outcome, 'accepted_edited'> }
)

// 'unknown' is a wire value. A missing reading never contributes zero.
export type Reading = number | 'unknown'
export type TokenUsage = {
  inputTokens: Reading
  cacheReadTokens: Reading
  cacheWriteTokens: Reading
  outputTokens: Reading
}
export type Cost = 'unknown' | { kind: 'estimated'; currency: string; amount: number }
export type LedgerEntry = {
  requestId: string
  at: string
  route: ModelRef
  usage: TokenUsage
  cost: Cost
}
export type PeriodStats = {
  period: string
  requests: number
  usage: TokenUsage
  cost: Cost
  outcomes: Record<Outcome, number>
  pending: number
  budget: 'off' | 'active' | 'warning' | 'paused' | 'unknown'
}
export type Statistics = { day: PeriodStats; month: PeriodStats }

export type SettingsRequest = { op: 'read' } | {
  [K in keyof DraftAheadConfig]: {
    op: 'write'; policyRev: string; section: K; value: DraftAheadConfig[K]
  }
}[keyof DraftAheadConfig]
export type SettingsSnapshot = {
  policyRev: string
  config: DraftAheadConfig
  canEditLine: boolean
}

type Target = { scope: 'global' } | { scope: 'project'; sessionId: string }
export type MemoryRequest =
  | (Target & { op: 'read' })
  | (Target & { policyRev: string } & (
      | { op: 'save'; id?: string; rule: string; enabled: boolean }
      | { op: 'delete'; id: string }
      | { op: 'clear' }
    ))
  | { op: 'authorize_history'; policyRev: string; sessionId: string; historySessionIds: string[] }
  | { op: 'clear_all'; policyRev: string }
export const HistorySessionSummarySchema = z.strictObject({
  id,
  title: z.string().regex(/\S/).optional(),
  updatedAt: z.string().regex(/\S/).optional(),
})
export type HistorySessionSummary = z.infer<typeof HistorySessionSummarySchema>

export type MemorySnapshot = {
  policyRev: string
  cards: MemoryCard[]
  historySessionIds?: string[]
  availableHistorySessions?: HistorySessionSummary[]
}

// Client reports only its action. Host later correlates an actual user message.
export type FeedbackRequest = RequestKey & {
  index: Candidate['index']
  action: 'shown' | 'accept' | 'partial' | 'dismiss' | 'ignore'
}
export type DraftAheadApi = {
  turn: { request: TurnRequest; response: TurnAnchor }
  predict: { request: PredictionRequest; response: AsyncIterable<PredictionFrame> }
  settings: { request: SettingsRequest; response: SettingsSnapshot }
  models: { request: { sessionId?: string }; response: { current: ModelChoice | null; choices: ModelChoice[] } }
  memory: { request: MemoryRequest; response: MemorySnapshot }
  feedback: { request: FeedbackRequest; response: { recorded: boolean } }
  stats: { request: { op: 'read' | 'clear' }; response: Statistics }
}
