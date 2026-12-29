// Structural subset of verified DSH 0.4.0-rc.1 Client interfaces (00 §6).
// Intentionally omits InputActions.setDraft and InputActions.submit to enforce Redline #1 at compile time.

export type Dispose = () => void

export type TokenSpan = {
  readonly start: number
  readonly end: number
  readonly draftRev: number
}

export type InputPhase = 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending'

export type InputState = {
  readonly draft: string
  readonly draftRev: number
  readonly phase: InputPhase
  readonly claim?: {
    readonly name: string
    readonly token: string
    readonly hint?: string
  }
  readonly occurrences?: readonly unknown[]
  readonly attachmentIds?: readonly string[]
}

export type SafeInputActions = {
  captureInsertion(): TokenSpan
  insertText(text: string, span: TokenSpan): boolean
}

export type SessionViewState = {
  readonly running: boolean
}

export type TriggerMenuGroup = {
  readonly source: string
  readonly status: 'pending' | 'ready'
}

export type TriggerMenuState = {
  readonly open: boolean
  readonly hit: { readonly trigger: '/' | '@' } | null
  readonly groups: readonly TriggerMenuGroup[]
}

export type ObservableSnapshot<T> = {
  getSnapshot(): T
  subscribe(listener: () => void): Dispose
}

export type OverlayStandardProps = {
  readonly sessionId: string
  readonly useSession: <T>(selector: (session: SessionViewState) => T) => T
  readonly useInput: <T>(selector: (input: InputState) => T) => T
  readonly inputActions: SafeInputActions
  readonly t?: (key: string, params?: Record<string, string | number>) => string
}

export type SettingsSectionStandardProps = {
  readonly close?: () => void
  readonly t?: (key: string, params?: Record<string, string | number>) => string
}

export type LocaleDict = Record<string, string>

export type LocaleTranslate = (key: string, params?: Record<string, string | number>) => string

export type LocaleService = {
  register(ns: string, dicts: { zh: LocaleDict; en: LocaleDict }): Dispose
  register(ns: string, locale: string, dict: LocaleDict): Dispose
  bind(ns: string): LocaleTranslate
  getLocale?(): { readonly active: string; readonly revision: number }
  subscribe?(listener: () => void): Dispose
}

export type SlotRegisterOptions = {
  readonly name: string
  readonly id: string
  readonly order?: number
  readonly label?: string | (() => string)
  readonly locale?: string
  readonly inject?: unknown
}

export type SlotStoredEntry = {
  readonly options?: {
    readonly id?: string
    readonly key?: string
    readonly order?: number
  }
  readonly module?: string | undefined
  readonly registrant?: string | undefined
}

export type SlotRegistryService = {
  inject(key: string, callback: () => Dispose | Iterable<Dispose>): Dispose
  register(options: SlotRegisterOptions, component: unknown): Dispose
  entriesOfSlot?(key: string): readonly SlotStoredEntry[]
  subscribe?(key: string, fn: () => void): Dispose
}

export type SessionsClientService = {
  scope(sessionId: string): unknown | undefined
}

export type InputTriggersClientService = {
  sessionOf(actx: unknown): { readonly menu: ObservableSnapshot<TriggerMenuState> } | undefined
}

export type PluginFiberPhase = 'pending' | 'loading' | 'active' | 'failed' | 'unloading' | null

export type PluginInventoryEntry = {
  readonly entryId: string
  readonly moduleName: string
  readonly enabled: boolean
  readonly fiberPhase: PluginFiberPhase
}

export type PluginInventorySnapshot = {
  readonly managementAvailable?: boolean
  readonly entries: readonly PluginInventoryEntry[]
}

export type PluginInventoryRemoteResponse =
  | { readonly ok: true; readonly value: PluginInventorySnapshot }
  | { readonly ok: false }
  | PluginInventorySnapshot

export type RemoteClientService = {
  readonly pluginInventory?: {
    list(): Promise<PluginInventoryRemoteResponse>
  }
}

export type HostShortcutModifier = 'primary' | 'control' | 'alt' | 'shift' | 'meta'

export type HostShortcutBinding = {
  readonly code: string
  readonly modifiers: readonly HostShortcutModifier[]
}

export type HostShortcutDescribeResult = {
  readonly binding: unknown
  readonly keys?: readonly string[]
  readonly issue: string | null
  readonly conflicts: readonly string[]
}

export type ShortcutsClientService = {
  describeBinding?(binding: HostShortcutBinding | null): HostShortcutDescribeResult
}

export type ClientContext = {
  inject(services: string[], setup: (scope: ClientContext) => void): unknown
  effect(setup: () => Dispose, label?: string): unknown
  get?(name: string): unknown
  slots?: SlotRegistryService
  locale?: LocaleService
  sessions?: SessionsClientService
  inputTriggers?: InputTriggersClientService
  remote?: RemoteClientService
  shortcuts?: ShortcutsClientService
}
