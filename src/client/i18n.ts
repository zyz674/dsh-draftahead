// Bilingual zh / en locale dictionaries for NextCue Phase 1.
import type { LocaleDict, LocaleTranslate } from './dsh.ts'

export const LOCALE_NS = 'dsh-nextcue'

export const ZH_DICT = {
  'nav': 'NextCue 智能预测',
  'header.title': 'NextCue · 智能输入预测',
  'header.subtitle': '回复完成后在空输入框生成可编辑的下一步建议，采纳后始终由你决定是否发送。',
  'privacy.notice.title': '数据外发与安全边界说明',
  'privacy.notice.body': '聊天消息由你手动发送，但预测请求会在后台自动发往你授权的云端模型服务商；本地配置不代表推理离线。出站前会在本机执行敏感信息脱敏（API Key、Token、私钥、连接串等），绝不经开发者服务器中转，无遥测或广告，永不自动发送消息或执行工具。',
  'onboarding.title': '首次启用向导',
  'onboarding.desc': '安装后默认关闭以保护隐私。请确认上述外发边界后，一键授权当前服务商并启用预测。',
  'onboarding.cta': '启用并授权当前服务商（{provider}）',
  'onboarding.cta.noSession': '先在下方授权服务商并开启总开关',
  'onboarding.cta.readOnlyLine': '授权当前服务商（{provider}）',
  'onboarding.busy': '正在保存授权与配置...',
  'onboarding.done': '已授权 {provider} 并启用 NextCue。',
  'onboarding.done.readOnly': '已授权 {provider}，请按下方提示手动在 cordis.patch.yml 中开启 enabled: true。',
  'readonly.banner.title': '插件行配置为只读（canEditLine: false）',
  'readonly.banner.body': '当前运行环境未提供 configEditor 服务，无法直接修改 cordis.patch.yml 中的总开关与整句开关。你仍可保存隐私授权与同服务商模型映射，并手动在 cordis.patch.yml 的 nextcue 配置行中添加 config: { enabled: true }。',
  'readonly.badge': '只读',
  'section.switches': '核心开关（Phase 1）',
  'switch.enabled.label': '启用 NextCue',
  'switch.enabled.desc': '关闭后立即撤销所有灰字预览与键位监听，不影响正常聊天。',
  'switch.nextMessage.label': '回复完成后预测下一条消息',
  'switch.nextMessage.desc': 'AI 完成回复且输入框为空时，流式生成 0～3 条可编辑建议（Tab 采纳，Esc 忽略，Ctrl+Alt+Enter 手动触发）。',
  'section.model': '当前会话模型与服务商授权',
  'model.current.label': '当前会话模型',
  'model.current.none': '未检测到活跃会话（进入对话后自动识别当前会话模型）',
  'model.provider': '服务商',
  'model.id': '模型',
  'model.reasoning.label': '关闭思考状态',
  'model.reasoning.supported': '支持显式关闭思考',
  'model.reasoning.none': '已核实非思考模型',
  'model.reasoning.unconfirmed': '无法确认关闭思考',
  'model.authorized': '已授权',
  'model.unauthorized': '未授权',
  'model.providers.title': '已授权预测服务商',
  'model.providers.empty': '尚未授权任何服务商（未授权服务商绝不发起后台预测）',
  'model.providers.authorize': '授权 {provider}',
  'model.providers.revoke': '撤销授权',
  'model.providers.available': '可授权的服务商',
  'model.refresh': '刷新状态',
  'fallback.title': '同服务商非思考轻量模型映射',
  'fallback.desc': '当前模型（{provider} / {model}）强制思考或无法确认关闭思考。为避免额外延迟与推理费用，可授权映射至同一服务商下已核实的非思考/可关闭思考模型（绝不跨服务商切换）。',
  'fallback.select.label': '目标模型（仅同服务商已核实模型）',
  'fallback.noneAvailable': '当前服务商（{provider}）下暂无已核实可关闭思考的候选模型，已安全暂停该模型的后台预测。',
  'fallback.save': '批准此同服务商映射',
  'fallback.remove': '移除映射',
  'fallback.activeList': '已批准的同服务商映射',
  'fallback.currentMapped': '已映射至：{toModel}',
  'status.loading': '正在加载 NextCue 配置与模型列表...',
  'status.saved': '设置已保存。',
  'status.stale': '配置已在其他位置更新，已自动刷新最新状态，请确认后重试。',
  'status.hostError': '无法连接到 NextCue Host 接口（请确认插件已加载且登录态有效）。',
  'status.error': '操作失败（{code}），未保存变更。',
  'overlay.hint.multi': '{current}/{total} · Tab 采纳 · Alt+↓ 切换 · Esc 忽略',
  'overlay.notice.provider_unauthorized': 'NextCue：当前服务商（{provider} / {model}）尚未授权后台预测，请前往「设置 → NextCue」授权。',
  'overlay.notice.reasoning_unconfirmed': 'NextCue：当前模型（{provider} / {model}）无法确认关闭思考，请前往「设置 → NextCue」配置同服务商映射。',
  'overlay.notice.dismiss': '知道了',
} as const satisfies LocaleDict

export const EN_DICT = {
  'nav': 'NextCue Predictions',
  'header.title': 'NextCue · Smart Input Prediction',
  'header.subtitle': 'Suggests editable next messages when the composer is empty after a reply. You always decide whether to send.',
  'privacy.notice.title': 'Outbound Data & Safety Boundaries',
  'privacy.notice.body': 'Chat messages are sent manually by you, while prediction requests run in the background against providers you explicitly authorize. Local settings do not mean offline inference. Sensitive secrets (API keys, tokens, private keys, connection strings) are redacted locally before sending. No developer relay, no telemetry or ads, and never auto-sends or runs tools.',
  'onboarding.title': 'First-Time Setup',
  'onboarding.desc': 'Disabled by default on install to protect privacy. Review the boundary above, then authorize your current provider and enable NextCue in one click.',
  'onboarding.cta': 'Enable & Authorize Current Provider ({provider})',
  'onboarding.cta.noSession': 'Authorize a provider and enable NextCue below',
  'onboarding.cta.readOnlyLine': 'Authorize Current Provider ({provider})',
  'onboarding.busy': 'Saving authorization and settings...',
  'onboarding.done': 'Authorized {provider} and enabled NextCue.',
  'onboarding.done.readOnly': 'Authorized {provider}. Follow the read-only note below to set enabled: true in cordis.patch.yml.',
  'readonly.banner.title': 'Loader Config Row Is Read-Only (canEditLine: false)',
  'readonly.banner.body': 'This environment does not expose configEditor, so NextCue cannot edit cordis.patch.yml switches directly. You can still save privacy grants and same-provider fallbacks here, then set config: { enabled: true } on the nextcue row in cordis.patch.yml.',
  'readonly.badge': 'Read-only',
  'section.switches': 'Core Switches (Phase 1)',
  'switch.enabled.label': 'Enable NextCue',
  'switch.enabled.desc': 'Turning off immediately clears previews and key listeners without affecting normal chat.',
  'switch.nextMessage.label': 'Predict Next Message After Reply',
  'switch.nextMessage.desc': 'Streams 0–3 editable suggestions into an empty composer after AI finishes (Tab accept, Esc dismiss, Ctrl+Alt+Enter manual).',
  'section.model': 'Active Session Model & Provider Authorization',
  'model.current.label': 'Current Session Model',
  'model.current.none': 'No active conversation detected (open a chat to auto-detect the session model)',
  'model.provider': 'Provider',
  'model.id': 'Model',
  'model.reasoning.label': 'Reasoning-Off Status',
  'model.reasoning.supported': 'Reasoning-off supported',
  'model.reasoning.none': 'Verified non-reasoning model',
  'model.reasoning.unconfirmed': 'Reasoning-off unconfirmed',
  'model.authorized': 'Authorized',
  'model.unauthorized': 'Unauthorized',
  'model.providers.title': 'Authorized Prediction Providers',
  'model.providers.empty': 'No providers authorized yet (unauthorized providers are never called)',
  'model.providers.authorize': 'Authorize {provider}',
  'model.providers.revoke': 'Revoke',
  'model.providers.available': 'Available Providers',
  'model.refresh': 'Refresh',
  'fallback.title': 'Same-Provider Non-Reasoning Fallback',
  'fallback.desc': 'The current model ({provider} / {model}) forces reasoning or cannot confirm reasoning-off. Approve a verified same-provider model below to avoid reasoning latency and cost (never switches providers).',
  'fallback.select.label': 'Target model (verified same-provider only)',
  'fallback.noneAvailable': 'No verified non-reasoning or reasoning-off model is available under {provider}. Predictions are safely paused for this model.',
  'fallback.save': 'Approve Same-Provider Mapping',
  'fallback.remove': 'Remove',
  'fallback.activeList': 'Approved Same-Provider Mappings',
  'fallback.currentMapped': 'Mapped to: {toModel}',
  'status.loading': 'Loading NextCue settings and models...',
  'status.saved': 'Settings saved.',
  'status.stale': 'Settings changed elsewhere. Refreshed to latest state — please review and retry.',
  'status.hostError': 'Unable to reach NextCue Host routes (verify plugin is active and authenticated).',
  'status.error': 'Action failed ({code}). Changes were not saved.',
  'overlay.hint.multi': '{current}/{total} · Tab accept · Alt+↓ next · Esc dismiss',
  'overlay.notice.provider_unauthorized': 'NextCue: Provider ({provider} / {model}) is not authorized for background predictions. Open Settings → NextCue to authorize.',
  'overlay.notice.reasoning_unconfirmed': 'NextCue: Model ({provider} / {model}) cannot confirm reasoning-off. Open Settings → NextCue to set a same-provider fallback.',
  'overlay.notice.dismiss': 'Dismiss',
} as const satisfies Record<keyof typeof ZH_DICT, string>

export type LocaleKey = keyof typeof ZH_DICT

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : `{${key}}`,
  )
}

export function createFallbackTranslator(langHint?: string): LocaleTranslate {
  const hint = (
    langHint ??
    (typeof document !== 'undefined' ? document.documentElement.lang : '') ??
    (typeof navigator !== 'undefined' ? navigator.language : '')
  ).toLowerCase()
  const dict: LocaleDict = hint.startsWith('zh') ? ZH_DICT : EN_DICT
  return (key, params) => interpolate(dict[key] ?? EN_DICT[key as LocaleKey] ?? key, params)
}
