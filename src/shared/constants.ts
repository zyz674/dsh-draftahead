// Type-only checks disappear from the Client bundle. No runtime imports.
import type { DraftAheadApi, DraftAheadConfig, Platform, ShortcutAction } from './contracts.ts'

export const LIMITS = {
  debounceMs: 800,
  minDraftChars: 3,
  timeoutMs: 5000,
  maxCandidates: 3,
  similarEdits: 3,
  rulesPerScope: 15,
} as const

export const REASONING_OFF_STATES = ['supported', 'unconfirmed', 'none'] as const

export const PLATFORMS = ['windows', 'linux', 'macos'] as const
export const ACTIONS = ['accept', 'partial', 'next', 'previous', 'dismiss', 'manual'] as const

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
} as const satisfies DraftAheadConfig

export const TURN_PHASES = ['running', 'idle', 'latest_completed'] as const

export const GENERAL_FAILURE_CODES = [
  'invalid', 'forbidden', 'stale', 'unavailable',
  'budget_paused', 'timeout', 'invalid_stream', 'storage_failed',
] as const
export const ROUTE_FAILURE_CODES = ['provider_unauthorized', 'reasoning_unconfirmed'] as const

export const FAILURE_CODES = [
  'invalid', 'forbidden', 'stale', 'unavailable',
  ...ROUTE_FAILURE_CODES,
  'budget_paused', 'timeout', 'invalid_stream', 'storage_failed',
] as const

export const OUTCOMES = [
  'accepted_verbatim', 'accepted_edited', 'partial_accepted', 'dismissed_or_ignored',
] as const

// All paths are exact owner-only POSTs. JSON except for successful predict.
export const PATHS = {
  turn: '/api/dsh-draftahead/v1/turn',
  predict: '/api/dsh-draftahead/v1/predict',
  settings: '/api/dsh-draftahead/v1/settings',
  models: '/api/dsh-draftahead/v1/models',
  memory: '/api/dsh-draftahead/v1/memory',
  feedback: '/api/dsh-draftahead/v1/feedback',
  stats: '/api/dsh-draftahead/v1/stats',
} as const satisfies Record<keyof DraftAheadApi, `/api/dsh-draftahead/v1/${string}`>
