// Strictly read-only competing-plugin conflict detection (00 §6.4 & 01 §7.3).
// ONLY reads public DSH pluginInventory.list() and slots.entriesOfSlot('conversation.input.overlay').
// NEVER probes or invokes any third-party private API or modifies another plugin's state.
import type {
  Dispose,
  PluginInventoryEntry,
  RemoteClientService,
  SlotRegistryService,
  SlotStoredEntry,
} from './dsh.ts'

export type ConflictStatusKind =
  | 'none'
  | 'active_coexistence'
  | 'installed_inactive'
  | 'unknown_overlay'
  | 'unknown_status'

export type ConflictEvidence = {
  readonly source: 'inventory' | 'slot'
  readonly label: string
  readonly detail?: string
}

export type ConflictReport = {
  readonly kind: ConflictStatusKind
  readonly evidence: readonly ConflictEvidence[]
}

export const OVERLAY_SLOT_NAME = 'conversation.input.overlay'

const SELF_MODULE = 'dsh-draftahead'
const SELF_SLOT_ID = 'draftahead-overlay'

// Verified official DSH 0.4.0-rc.1 built-in overlays (non-prediction UI menus/notices).
const BUILTIN_OVERLAY_IDS = new Set([
  'slash-menu',
  'command-popup',
  'feedback-dialog',
  'read-aloud-notice',
  'reference.session-drop',
])

const KNOWN_PREDICTOR_MODULES = new Set([
  'dsh-composer-predictions',
  '@bosaiting/dsh-composer-predictions',
  '@michengai/dsh-codex-ui/composer',
])

const KNOWN_PREDICTOR_ENTRY_IDS = new Set([
  'composer-predictions',
  'bosaiting-composer-predictions',
  'codex-ui-composer',
])

const KNOWN_PREDICTOR_SLOT_IDS = new Set([
  'composer-predictions',
  'bosaiting-composer-predictions',
  'codex-ui-composer-prediction',
])

function isKnownPredictorInventoryEntry(entry: PluginInventoryEntry): boolean {
  const mod = entry.moduleName.toLowerCase()
  const eid = entry.entryId.toLowerCase()
  return KNOWN_PREDICTOR_MODULES.has(mod) || KNOWN_PREDICTOR_ENTRY_IDS.has(eid)
}

function isSelfOverlayEntry(entry: SlotStoredEntry): boolean {
  if (entry.options?.id === SELF_SLOT_ID) return true
  if (entry.module === SELF_MODULE) return true
  return false
}

function isOfficialBuiltinOverlayEntry(entry: SlotStoredEntry): boolean {
  const id = entry.options?.id
  if (id && BUILTIN_OVERLAY_IDS.has(id)) return true
  const mod = entry.module
  if (typeof mod === 'string' && mod.startsWith('@deepseek-ai/')) return true
  return false
}

function isKnownPredictorSlotEntry(entry: SlotStoredEntry): boolean {
  const id = entry.options?.id?.toLowerCase()
  const mod = entry.module?.toLowerCase()
  if (id && KNOWN_PREDICTOR_SLOT_IDS.has(id)) return true
  if (mod && KNOWN_PREDICTOR_MODULES.has(mod)) return true
  return false
}

export type InventoryReadResult =
  | { readonly status: 'ready'; readonly entries: readonly PluginInventoryEntry[] }
  | { readonly status: 'unavailable' }

export async function readPluginInventoryReadOnly(
  remote?: RemoteClientService | null,
): Promise<InventoryReadResult> {
  try {
    const inventory = remote?.pluginInventory
    const listFn = inventory?.list
    if (!inventory || typeof listFn !== 'function') {
      return { status: 'unavailable' }
    }
    const raw = await listFn.call(inventory)
    if (!raw || typeof raw !== 'object') return { status: 'unavailable' }
    if ('ok' in raw) {
      if (!raw.ok || !raw.value || !Array.isArray(raw.value.entries)) {
        return { status: 'unavailable' }
      }
      return { status: 'ready', entries: raw.value.entries }
    }
    if ('entries' in raw && Array.isArray(raw.entries)) {
      return { status: 'ready', entries: raw.entries }
    }
    return { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

export function evaluatePluginConflicts(input: {
  readonly inventoryStatus: 'loading' | 'unavailable' | 'ready'
  readonly inventoryEntries: readonly PluginInventoryEntry[]
  readonly slotEntries: readonly SlotStoredEntry[] | null
}): ConflictReport {
  const activeEvidence: ConflictEvidence[] = []
  const inactiveEvidence: ConflictEvidence[] = []
  const unknownOverlayEvidence: ConflictEvidence[] = []

  if (input.inventoryStatus === 'ready') {
    for (const entry of input.inventoryEntries) {
      if (entry.moduleName === SELF_MODULE) continue
      if (!isKnownPredictorInventoryEntry(entry)) continue
      if (entry.enabled && entry.fiberPhase === 'active') {
        activeEvidence.push({
          source: 'inventory',
          label: entry.moduleName,
          detail: `entryId=${entry.entryId}, active`,
        })
      } else {
        inactiveEvidence.push({
          source: 'inventory',
          label: entry.moduleName,
          detail: `entryId=${entry.entryId}, enabled=${String(entry.enabled)}, phase=${String(entry.fiberPhase)}`,
        })
      }
    }
  }

  if (input.slotEntries) {
    for (const entry of input.slotEntries) {
      if (isSelfOverlayEntry(entry)) continue
      if (isKnownPredictorSlotEntry(entry)) {
        activeEvidence.push({
          source: 'slot',
          label: entry.options?.id ?? entry.module ?? 'known-overlay',
          detail: entry.module ?? entry.registrant ?? OVERLAY_SLOT_NAME,
        })
      } else if (!isOfficialBuiltinOverlayEntry(entry)) {
        unknownOverlayEvidence.push({
          source: 'slot',
          label: entry.options?.id ?? entry.module ?? entry.registrant ?? 'unknown-overlay',
          detail: entry.module ?? entry.registrant ?? OVERLAY_SLOT_NAME,
        })
      }
    }
  }

  // 1. Active coexistence with a known competing predictor plugin or slot takes top priority.
  if (activeEvidence.length > 0) {
    return { kind: 'active_coexistence', evidence: activeEvidence }
  }

  // 2. Known competing predictor is installed in inventory, but disabled or not active.
  if (inactiveEvidence.length > 0) {
    return { kind: 'installed_inactive', evidence: inactiveEvidence }
  }

  // 3. Another non-builtin third-party overlay occupies conversation.input.overlay.
  if (unknownOverlayEvidence.length > 0) {
    return { kind: 'unknown_overlay', evidence: unknownOverlayEvidence }
  }

  // 4. Cannot confirm inventory (loading, absent, or unauthorized) -> honest unknown status.
  if (input.inventoryStatus !== 'ready') {
    return { kind: 'unknown_status', evidence: [] }
  }

  return { kind: 'none', evidence: [] }
}

/**
 * Plugin-scoped read-only conflict monitor whose slot subscription is registered via ctx.effect().
 */
export class PluginConflictMonitor {
  private readonly getRemote: () => RemoteClientService | undefined
  private readonly slots: SlotRegistryService | undefined
  private readonly listeners = new Set<() => void>()
  private inventoryStatus: 'loading' | 'unavailable' | 'ready' = 'loading'
  private inventoryEntries: readonly PluginInventoryEntry[] = []
  private slotEntries: readonly SlotStoredEntry[] | null = null
  private reportCache: ConflictReport = { kind: 'unknown_status', evidence: [] }
  private dismissed = false
  private disposed = false

  constructor(
    getRemote: () => RemoteClientService | undefined,
    slots?: SlotRegistryService,
  ) {
    this.getRemote = getRemote
    this.slots = slots
    this.readSlots()
    this.recompute()
  }

  /** Must be wired into ctx.effect() so slot subscription is guaranteed to dispose on plugin unload. */
  bindSlotSubscription(): Dispose {
    if (!this.slots?.subscribe) return () => {}
    try {
      return this.slots.subscribe(OVERLAY_SLOT_NAME, () => {
        if (this.disposed) return
        this.readSlots()
        this.recompute()
        this.emit()
      })
    } catch {
      return () => {}
    }
  }

  private readSlots(): void {
    if (!this.slots?.entriesOfSlot) {
      this.slotEntries = null
      return
    }
    try {
      const entries = this.slots.entriesOfSlot(OVERLAY_SLOT_NAME)
      this.slotEntries = Array.isArray(entries) ? entries : null
    } catch {
      this.slotEntries = null
    }
  }

  private recompute(): void {
    this.reportCache = evaluatePluginConflicts({
      inventoryStatus: this.inventoryStatus,
      inventoryEntries: this.inventoryEntries,
      slotEntries: this.slotEntries,
    })
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  getSnapshot = (): { readonly report: ConflictReport; readonly dismissed: boolean } => ({
    report: this.reportCache,
    dismissed: this.dismissed,
  })

  subscribe = (listener: () => void): Dispose => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  dismiss(): void {
    if (!this.dismissed) {
      this.dismissed = true
      this.emit()
    }
  }

  async refresh(): Promise<ConflictReport> {
    if (this.disposed) return this.reportCache
    this.readSlots()
    if (this.inventoryStatus !== 'ready') {
      this.inventoryStatus = 'loading'
      this.recompute()
      this.emit()
    }

    const result = await readPluginInventoryReadOnly(this.getRemote())
    if (this.disposed) return this.reportCache
    if (result.status === 'ready') {
      this.inventoryStatus = 'ready'
      this.inventoryEntries = result.entries
    } else {
      this.inventoryStatus = 'unavailable'
      this.inventoryEntries = []
    }
    this.readSlots()
    this.recompute()
    this.emit()
    return this.reportCache
  }

  dispose(): void {
    this.disposed = true
    this.listeners.clear()
  }
}
