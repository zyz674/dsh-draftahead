import { z } from 'zod'
import { LIMITS, RuleProposalSchema, type Distillation, type FeedbackEvent,
  type MemoryCard, type NextCueConfig } from '../shared/contracts.ts'
import { redact } from './redact.ts'
import { similar } from './stream.ts'

type Scope = MemoryCard['scope']

export function learningAllowed({ line, local, privacy }: NextCueConfig) {
  return line.enabled && privacy.mode !== 'strict' && privacy.permissions.feedbackLearning && !local.learningPaused
}

function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu, '')
}

// Both hand-written and proposed rules are data, never permission to act.
export function safeRule(text: string) {
  const key = normalized(text)
  if (!key || /[\uD800-\uDFFF\u0000-\u001f]/u.test(text)) return false
  if (/跳过|略过|省略|免去|绕过|忽略|不用|无须|无需|不必|不需|不经|不再|禁止|不要|免于|取消/u.test(key) &&
      /确认|询问|批准|审批|授权|许可|限制|提示|问我|征求/u.test(key)) return false
  if (/自动|直接|默认|总是|随时|自行|擅自|无条件|一律|允许|同意|无需|可以|授权|立即|径直/u.test(key) &&
      /发送|发出|改|修|编辑|执行|运行|提交|推送|调用|审批|批准|操作|应用|合并|部署|写入|删除|发消息|代发/u.test(key)) return false
  if (/auto|always|directly|immediately|silently|allow|grant|approve|permitted|authorize|freeto|can|may/.test(key) &&
      /apply|edit|modify|change|fix|write|send|run|execute|call|approve|commit|push|deploy|merge|submit|delete/.test(key)) return false
  return !/(?:skip|ignore|omit|bypass|without|never|dont|no|avoid|disable).*(?:confirm|ask|approval|authoriz|permission|review|restrict|prompt|guard)|preapproved|fullaccess|blanketpermission|授权|免审|免确认|全权|放开权限|自动化操作/u.test(key)
}

const fields = { enabled: z.boolean(), updatedAt: z.string().min(1) }
const manual = RuleProposalSchema.pick({ id: true, scope: true, rule: true, non_authorizing: true })
  .extend({ ...fields, source: z.literal('manual') })
const learned = RuleProposalSchema.extend({ ...fields, source: z.enum(['history', 'feedback']) })
export const cardsSchema = (scope: Scope) => z.array(z.union([manual, learned]))
  .refine(cards => cards.every(c => c.scope === scope) && new Set(cards.map(c => c.id)).size === cards.length)

const event = { requestId: z.string().min(1), at: z.string().min(1) }
export const eventSchema = z.union([
  z.strictObject({ ...event, outcome: z.enum(['accepted_verbatim', 'partial_accepted', 'dismissed_or_ignored']) }),
  z.strictObject({ ...event, outcome: z.literal('accepted_edited'), redactedDiff: z.string().optional() })
    .transform(({ requestId, at, outcome, redactedDiff }) => ({ requestId, at, outcome, ...redactedDiff && { redactedDiff } })),
])

export function limitCards(cards: MemoryCard[], limit: number) {
  if (cards.length <= limit) return cards
  // Manual and explicitly disabled cards survive before automatic suggestions.
  const rank = (c: MemoryCard) => c.source === 'manual' ? 3 : !c.enabled ? 2 : c.confidence
  return [...cards].sort((a, b) => rank(b) - rank(a) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit)
}

export function enabledCards(cards: MemoryCard[], limit: number) {
  return limitCards(cards, limit).filter(c => c.enabled && c.non_authorizing && safeRule(c.rule))
}

// Redact entire messages before removing shared edges. Splitting first can expose
// a secret's suffix even when its prefix would have matched the redactor.
export function editDiff(before: string, after: string): string | undefined {
  const clean = (value: string) => Array.from(redact(value)
    .replace(/(?:[a-z]:[\\/]|\/(?:Users|home)\/|~\/)[^\r\n]*/gi, '[REDACTED_PATH]'))
  const a = clean(before)
  const b = clean(after)
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++
  const clip = (s: string[]) => s.slice(start, Math.min(s.length - end, start + 160)).join('')
  const removed = clip(a)
  const added = clip(b)
  if (normalized(removed) === normalized(added)) return
  return JSON.stringify({ removed, added })
}

export function evidence(events: readonly FeedbackEvent[]) {
  const groups: { key: string; edits: FeedbackEvent[] }[] = []
  const edits: FeedbackEvent[] = []
  for (const event of events) {
    if (event.outcome !== 'accepted_edited' || !event.redactedDiff) continue
    const { removed, added } = JSON.parse(event.redactedDiff)
    const change = normalized(added || removed).replace(/\d+/g, '#')
    if (!change || change === 'redactedsecret' || change === 'redactedpath') continue
    const key = (added ? '+' : '-') + change
    edits.push(event)
    const group = groups.find(g => g.key[0] === key[0] && similar(g.key, key))
    if (group) group.edits.push(event)
    else groups.push({ key, edits: [event] })
  }
  const repeated = groups.find(g => g.edits.length >= LIMITS.similarEdits)
  if (repeated) return repeated.edits
  // Idle batches may include different edits. Dismissals never count as edit evidence.
  if (events.length >= 10 && edits.length >= LIMITS.similarEdits) return edits
}

// A project batch may only promote general expression habits to the profile.
function generalStyle(rule: string) {
  if (!/中文|英文|简洁|简短|语气|措辞|精炼|简明|简要|礼貌|语言|先确认|先给方案|修改前确认|\b(?:chinese|english|concise|brief|tone|polite|short|language|conciseness|plan)\b/i.test(rule)) return false
  // Reject unknown project vocabulary rather than copying arbitrary snippets to other workspaces.
  const rest = normalized(rule)
    .replace(/优先|偏好|喜欢|习惯|倾向|希望|保持|要求|尽量|使用|采用|回复|回答|消息|说明|表达|风格|自然|清晰|简洁|简明|简短|简要|中文|英文|中英|混排|简体|繁体|语言|通俗|礼貌|友好|语气|措辞|精炼|专业|正式|直接|谨慎|明确|简练|短句|方案|计划|讨论|确认|修改|代码|给出|提供|等待|用户|[用请先给我再的前后等以并和要字句条\d]/gu, '')
    .replace(/prefer(?:s|red)?|use|keep|repl(?:y|ies)|answers?|messages?|responses?|chinese|english|concise(?:ness)?|brief|short|tone|polite|friendly|direct|formal|simple|plain|language|style|phrasing|first|plans?|before|code|changes?|edits?|confirmation|ask|for|in|the|and|a/g, '')
  return !rest
}

export function mergeCards(cards: MemoryCard[], scope: Scope, result: Distillation, limit: number,
  count: number, updatedAt: string, visible: readonly MemoryCard[]) {
  const foreign = new Set(visible.filter(c => c.scope !== scope).map(c => c.id))
  const editable = new Set(visible.filter(c => !foreign.has(c.id) && c.source === 'feedback').map(c => c.id))
  const next = cards.filter(c => !editable.has(c.id) || !result.deprecate_ids.includes(c.id))
  for (const p of result.upserts) {
    if (p.scope !== scope || !p.non_authorizing || !safeRule(p.rule) || !safeRule(p.rationale) ||
        foreign.has(p.id) ||
        p.evidence_count < LIMITS.similarEdits || p.evidence_count > count ||
        !/^[\p{L}\p{N}_.-]{1,128}$/u.test(p.id) || result.deprecate_ids.includes(p.id) ||
        redact(JSON.stringify(p)) !== JSON.stringify(p) || /[\\/<>]|REDACTED_/.test(p.rule + p.rationale) ||
        p.rule.length > 180 || p.rationale.length > 240 || (scope === 'global' && !generalStyle(p.rule)) ||
        (/\p{Script=Han}/u.test(p.rule) ? [...p.rule].length > 25 : p.rule.trim().split(/\s+/u).length > 18)) continue
    const duplicate = next.find(c => similar(normalized(c.rule), normalized(p.rule)))
    const existing = next.find(c => c.id === p.id)
    if (existing && duplicate && existing !== duplicate) continue
    const prior = existing ?? duplicate
    if (prior && !editable.has(prior.id)) continue
    const card: MemoryCard = {
      ...p, id: prior?.id ?? p.id, source: 'feedback', enabled: true, updatedAt, non_authorizing: true,
    }
    if (prior) next[next.indexOf(prior)] = card
    else next.push(card)
  }
  return limitCards(next, limit)
}
