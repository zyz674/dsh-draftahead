import { z } from 'zod'

// NextCue v1 draft. These are plugin-owned types, not declarations of DSH APIs.
export const LIMITS = {
  debounceMs: 800,
  minDraftChars: 3,
  timeoutMs: 5000,
  maxCandidates: 3,
  similarEdits: 3,
  rulesPerScope: 15,
} as const

const id = z.string().regex(/^\S(?:.*\S)?$/u)
const positiveInt = z.int().positive()
const revision = z.int().nonnegative()
const model = z.strictObject({ provider: id, model: id })
export type ModelRef = z.infer<typeof model>

// Only these non-sensitive fields belong to the Loader row.
export const LineConfigSchema = z.strictObject({
  enabled: z.boolean(),
  nextMessage: z.boolean(),
  draftContinuation: z.boolean(),
  debounceMs: positiveInt,
  maxCandidates: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  route: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('follow_session') }),
    model.extend({ kind: z.literal('fixed') }),
  ]),
  performance: z.enum(['fast', 'balanced', 'quality', 'custom']),
})
export type LineConfig = z.infer<typeof LineConfigSchema>

export const PLATFORMS = ['windows', 'linux', 'macos'] as const
export const ACTIONS = ['accept', 'partial', 'next', 'previous', 'dismiss', 'manual'] as const
export type Platform = typeof PLATFORMS[number]
export type ShortcutAction = typeof ACTIONS[number]
const bindings = z.record(z.enum(ACTIONS), id.nullable())
const common = {
  accept: 'Tab', partial: 'Ctrl+ArrowRight',
  next: 'Alt+ArrowDown', previous: 'Alt+ArrowUp',
  dismiss: 'Escape', manual: 'Ctrl+Alt+Enter',
} as const
export const DEFAULT_SHORTCUTS = {
  windows: common,
  linux: common,
  macos: { ...common, partial: 'Alt+ArrowRight' }, // Option + →
} as const satisfies Record<Platform, Record<ShortcutAction, string>>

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
export type NextCueConfig = z.infer<typeof ConfigSchema>
export const DEFAULT_CONFIG = {
  line: {
    enabled: false, nextMessage: true, draftContinuation: false,
    debounceMs: LIMITS.debounceMs, maxCandidates: LIMITS.maxCandidates,
    route: { kind: 'follow_session' }, performance: 'balanced',
  },
  local: {
    shortcuts: DEFAULT_SHORTCUTS,
    custom: { inputTokens: 3500, outputTokens: 200, temperature: null, timeoutMs: LIMITS.timeoutMs },
    learningPaused: false, maxGlobalRules: LIMITS.rulesPerScope, maxProjectRules: LIMITS.rulesPerScope,
    budget: null,
  },
  privacy: {
    mode: 'standard',
    permissions: {
      sessionContext: true, globalPreferences: true, projectPreferences: true,
      draft: false, historyAnalysis: false, historyToModel: false,
      feedbackLearning: false, feedbackToModel: false,
    },
    authorizedProviders: [],
    approvedFallbacks: [],
  },
} as const satisfies NextCueConfig

// POST /turn binds a view to a live round or an idle draft snapshot.
export type TurnRequest = { sessionId: string; viewId: string; phase: 'running' | 'idle' }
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

export const FAILURE_CODES = [
  'invalid', 'forbidden', 'stale', 'unavailable', 'reasoning_unconfirmed',
  'budget_paused', 'timeout', 'invalid_stream', 'storage_failed',
] as const
export type FailureCode = typeof FAILURE_CODES[number]

// Host → Client. A stream ends with exactly one of none / done / error.
export const PredictionFrameSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...requestKey, type: z.literal('candidate'), index: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    text: candidateText,
  }),
  z.strictObject({ ...requestKey, type: z.literal('none') }),
  z.strictObject({ ...requestKey, type: z.literal('done'), count: positiveInt.max(LIMITS.maxCandidates) }),
  z.strictObject({ ...requestKey, type: z.literal('error'), code: z.enum(FAILURE_CODES) }),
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
  | { state: 'Error'; code: FailureCode }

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
export const OUTCOMES = [
  'accepted_verbatim', 'accepted_edited', 'partial_accepted', 'dismissed_or_ignored',
] as const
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

// All paths are exact owner-only POSTs. JSON except for successful predict.
export const PATHS = {
  turn: '/api/dsh-nextcue/v1/turn',
  predict: '/api/dsh-nextcue/v1/predict',
  settings: '/api/dsh-nextcue/v1/settings',
  models: '/api/dsh-nextcue/v1/models',
  memory: '/api/dsh-nextcue/v1/memory',
  feedback: '/api/dsh-nextcue/v1/feedback',
  stats: '/api/dsh-nextcue/v1/stats',
} as const satisfies Record<keyof NextCueApi, `/api/dsh-nextcue/v1/${string}`>

export type SettingsRequest = { op: 'read' } | {
  [K in keyof NextCueConfig]: {
    op: 'write'; policyRev: string; section: K; value: NextCueConfig[K]
  }
}[keyof NextCueConfig]
export type SettingsSnapshot = {
  policyRev: string
  config: NextCueConfig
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
export type MemorySnapshot = {
  policyRev: string
  cards: MemoryCard[]
  historySessionIds?: string[]
}

// Client reports only its action. Host later correlates an actual user message.
export type FeedbackRequest = RequestKey & {
  index: Candidate['index']
  action: 'shown' | 'accept' | 'partial' | 'dismiss' | 'ignore'
}
export type ApiFailure = { code: FailureCode }
export type NextCueApi = {
  turn: { request: TurnRequest; response: TurnAnchor }
  predict: { request: PredictionRequest; response: AsyncIterable<PredictionFrame> }
  settings: { request: SettingsRequest; response: SettingsSnapshot }
  models: { request: { sessionId?: string }; response: { current: ModelRef | null; choices: ModelRef[] } }
  memory: { request: MemoryRequest; response: MemorySnapshot }
  feedback: { request: FeedbackRequest; response: { recorded: boolean } }
  stats: { request: { op: 'read' | 'clear' }; response: Statistics }
}
