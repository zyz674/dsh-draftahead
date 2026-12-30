import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  ApiFailureSchema, ConfigSchema, DEFAULT_CONFIG, DistillationSchema, FAILURE_CODES,
  HistorySessionSummarySchema, ModelChoiceSchema, ModelLineSchema, PredictionFrameSchema,
  PredictionRequestSchema, TurnRequestSchema,
} from '../src/shared/contracts.ts'

test('package resolves the Host and registers one Client factory using host React', async () => {
  const host = await import('dsh-draftahead')
  assert.equal(host.name, 'dsh-draftahead')
  assert.equal(typeof host.apply, 'function')

  const modules = []
  const buildScript = await readFile(new URL('../build.mjs', import.meta.url), 'utf8')
  assert.match(buildScript, /jsx:\s*['"]transform['"]/)
  const script = await readFile(new URL(import.meta.resolve('dsh-draftahead/client')), 'utf8')
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const version = script.match(/var DRAFTAHEAD_VERSION = (.+);/)[1]
  assert.equal(runInNewContext(version), pkg.version)
  assert.doesNotMatch(script, /__DRAFTAHEAD_VERSION__|package\.json|devDependencies|node_modules\//)
  assert.equal(script.match(/require\("react"\)/g)?.length, 1)
  assert.match(script, /const exports = module\.exports;/)
  assert.equal(script.includes('react/jsx-runtime'), false)
  assert.equal(script.includes('zod'), false)
  runInNewContext(script, { window: { __ModuleLoader__: { load: item => modules.push(item) } } })
  assert.equal(modules.length, 1)
  assert.equal(modules[0].id, host.name)
  const imports = []
  const client = modules[0].factory(id => { imports.push(id); return {} })
  assert.deepEqual(imports, ['react'])
  assert.equal(client.name, host.name)
  assert.equal(typeof client.apply, 'function')
})

test('defaults, platform bindings and hard limits match the draft', () => {
  const { line, local, privacy } = ConfigSchema.parse(DEFAULT_CONFIG)
  assert.deepEqual([line.debounceMs, line.maxCandidates, local.custom.timeoutMs], [800, 3, 5000])
  assert.equal(local.shortcuts.windows.partial, 'Ctrl+ArrowRight')
  assert.equal(local.shortcuts.linux.partial, 'Ctrl+ArrowRight')
  assert.equal(local.shortcuts.macos.partial, 'Alt+ArrowRight')
  assert.equal(privacy.permissions.draft, false)
  assert.deepEqual(privacy.authorizedProviders, [])
  assert.equal(ConfigSchema.safeParse({ line: { ...line, maxCandidates: 4 }, local, privacy }).success, false)
  local.custom.timeoutMs = 5001
  assert.equal(ConfigSchema.safeParse({ line, local, privacy }).success, false)
})

test('strict privacy rejects draft grants and cross-provider fallback fields', () => {
  const config = structuredClone(DEFAULT_CONFIG)
  const permissions = config.privacy.permissions
  config.privacy.mode = 'strict'
  permissions.globalPreferences = permissions.projectPreferences = false
  assert.equal(ConfigSchema.safeParse(config).success, true)
  permissions.draft = true
  assert.equal(ConfigSchema.safeParse(config).success, false)
  permissions.draft = false
  config.privacy.approvedFallbacks.push({ provider: 'a', fromModel: 'x', toProvider: 'b', toModel: 'y' })
  assert.equal(ConfigSchema.safeParse(config).success, false)
})

const key = { requestId: 'r', viewId: 'v', sessionId: 's', turnId: 't', policyRev: 'p', draftRev: 0 }

test('only continuation requests carry text, without client-supplied model or grants', () => {
  const next = { ...key, mode: 'next_message', trigger: 'completed' }
  const draft = { ...key, mode: 'draft_continuation', trigger: 'pause', draft: '检查一下' }
  assert.equal(PredictionRequestSchema.safeParse(next).success, true)
  assert.equal(PredictionRequestSchema.safeParse(draft).success, true)
  assert.equal(PredictionRequestSchema.safeParse({ ...next, draft: 'extra' }).success, false)
  assert.equal(PredictionRequestSchema.safeParse({ ...draft, provider: 'other' }).success, false)
  assert.equal(PredictionRequestSchema.safeParse({ ...draft, permissions: {} }).success, false)
})

test('raw model lines and correlated stream frames have distinct shapes', () => {
  assert.equal(ModelLineSchema.parse({ c: ' suffix ' }).c, ' suffix ')
  assert.equal(ModelLineSchema.safeParse({ none: true }).success, true)
  assert.equal(ModelLineSchema.safeParse({ c: 'x', none: true }).success, false)
  assert.equal(ModelLineSchema.safeParse({ c: '   ' }).success, false)
  assert.equal(PredictionFrameSchema.safeParse({ c: 'x' }).success, false)
  const candidate = { ...key, type: 'candidate', index: 0, text: 'x' }
  assert.equal(PredictionFrameSchema.safeParse(candidate).success, true)
  assert.equal(PredictionFrameSchema.safeParse({ ...candidate, index: 3 }).success, false)
  assert.equal(PredictionFrameSchema.safeParse({ ...key, type: 'done', count: 0 }).success, false)
})

test('distillation proposals must explicitly disclaim authorization', () => {
  const proposal = {
    id: 'review', scope: 'project', rule: '先讨论方案', rationale: '多次改写',
    evidence_count: 3, confidence: 0.8,
  }
  const batch = { upserts: [proposal], deprecate_ids: [] }
  assert.equal(DistillationSchema.safeParse(batch).success, false)
  proposal.non_authorizing = false
  assert.equal(DistillationSchema.safeParse(batch).success, false)
  proposal.non_authorizing = true
  assert.equal(DistillationSchema.safeParse(batch).success, true)
})

test('route-scoped failures require minimal read-only ModelRef context and reject extras', () => {
  assert.equal(FAILURE_CODES.includes('provider_unauthorized'), true)
  const route = { provider: 'deepseek-official', model: 'deepseek-reasoner' }

  assert.equal(ApiFailureSchema.safeParse({ code: 'timeout' }).success, true)
  assert.equal(ApiFailureSchema.safeParse({ code: 'timeout', route }).success, false)
  assert.equal(ApiFailureSchema.safeParse({ code: 'provider_unauthorized' }).success, false)
  assert.equal(ApiFailureSchema.safeParse({ code: 'reasoning_unconfirmed' }).success, false)
  assert.equal(ApiFailureSchema.safeParse({ code: 'provider_unauthorized', route }).success, true)
  assert.equal(ApiFailureSchema.safeParse({ code: 'reasoning_unconfirmed', route }).success, true)
  assert.equal(ApiFailureSchema.safeParse({
    code: 'provider_unauthorized', route: { ...route, apiKey: 'sk-leak' },
  }).success, false)

  assert.equal(PredictionFrameSchema.safeParse({ ...key, type: 'error', code: 'timeout' }).success, true)
  assert.equal(PredictionFrameSchema.safeParse({ ...key, type: 'error', code: 'timeout', route }).success, false)
  assert.equal(PredictionFrameSchema.safeParse({ ...key, type: 'error', code: 'provider_unauthorized' }).success, false)
  assert.equal(PredictionFrameSchema.safeParse({ ...key, type: 'error', code: 'provider_unauthorized', route }).success, true)
  assert.equal(PredictionFrameSchema.safeParse({ ...key, type: 'error', code: 'reasoning_unconfirmed', route }).success, true)
})

test('history summaries, model capability choices, and manual-empty turn phase enforce strict boundaries', () => {
  assert.equal(HistorySessionSummarySchema.safeParse({ id: 'sess-1' }).success, true)
  assert.equal(HistorySessionSummarySchema.safeParse({
    id: 'sess-1', title: '修复登录重复请求', updatedAt: '2026-12-29T10:00:00Z',
  }).success, true)
  assert.equal(HistorySessionSummarySchema.safeParse({
    id: 'sess-1', title: '   ',
  }).success, false)
  assert.equal(HistorySessionSummarySchema.safeParse({
    id: 'sess-1', content: 'body must never leak',
  }).success, false)

  assert.equal(ModelChoiceSchema.safeParse({
    provider: 'deepseek-official', model: 'deepseek-chat', label: 'DeepSeek Chat', reasoningOff: 'supported',
  }).success, true)
  assert.equal(ModelChoiceSchema.safeParse({
    provider: 'openai', model: 'gpt-4o-mini', reasoningOff: 'none',
  }).success, true)
  assert.equal(ModelChoiceSchema.safeParse({
    provider: 'custom', model: 'r1-forced', reasoningOff: 'unconfirmed',
  }).success, true)
  assert.equal(ModelChoiceSchema.safeParse({
    provider: 'custom', model: 'r1-forced', reasoningOff: 'unknown',
  }).success, false)
  assert.equal(ModelChoiceSchema.safeParse({
    provider: 'deepseek-official', model: 'deepseek-chat', reasoningOff: 'supported', headers: {},
  }).success, false)

  assert.equal(TurnRequestSchema.safeParse({ sessionId: 's1', viewId: 'v1', phase: 'running' }).success, true)
  assert.equal(TurnRequestSchema.safeParse({ sessionId: 's1', viewId: 'v1', phase: 'idle' }).success, true)
  assert.equal(TurnRequestSchema.safeParse({ sessionId: 's1', viewId: 'v1', phase: 'latest_completed' }).success, true)
  assert.equal(TurnRequestSchema.safeParse({ sessionId: 's1', viewId: 'v1', phase: 'other' }).success, false)
})
