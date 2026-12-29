// Structural subset of the 0.4.0-rc.1 interfaces in 00 §§2–5.
// The plugin never receives a session writer, a tool registry or a send action.
import type { SessionEvent } from '../core/session.ts'
import type { ModelRef, TokenUsage } from '../shared/contracts.ts'

export type Session = {
  readonly id: string
  readonly seq: number
  readonly firstLiveSeq: number
  readonly inheritedEventCount: number
  readEvents(from: number, toExclusive: number): Promise<readonly SessionEvent[]>
}

// 00 §3.1, dsh-session-persistence 0.4.0-rc.1. No mutating handle methods.
export type Persistence = {
  list(options?: { signal: AbortSignal }): Promise<readonly {
    header: { id: string; isSeeded?: boolean }
    eventCount?: number
    formatStatus?: 'current' | 'migration-required'
  }[]>
  open(id: string, access: 'read', options: { signal: AbortSignal }): Promise<{
    id: string
    access: 'read'
    inheritedEventCount: number
    read(offset: number, length: number, options: { signal: AbortSignal }): Promise<{ events: readonly SessionEvent[] }>
    close(): Promise<void>
  }>
}

export type ModelInfo = {
  provider: string
  id: string
  name: string
  context?: { contextWindow: number }
  defaultMaxTokens?: number
  inputModalities?: readonly string[]
  reasoning?: { efforts: readonly { id: string }[] }
}
export type Controls = { maxTokens?: number; temperature?: number; reasoningEffort?: string }
export type PreparedCall = {
  config: ModelRef & Controls
  stream(options: ModelRef & Controls & {
    signal: AbortSignal
    system: string
    messages: { role: 'user'; content: { type: 'text'; text: string }[] }[]
  }): AsyncIterable<{ type: string; text?: string; reason?: { kind: string }; usage?: Partial<Record<keyof TokenUsage, number>> }>
}

type Dispose = () => void | Promise<void>
type ConfigEditor = {
  edit(entry: object, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>
}
export type Host = {
  fiber: { entry?: object }
  profileContext?: { home: string; name: string }
  workspaceRegistry?: { resolveBySession(id: string): { id: string } | undefined }
  sessionPersistence?: Persistence
  get(name: 'sessionPersistence'): Persistence | undefined
  get(name: 'workspaceRegistry'): Host['workspaceRegistry']
  get(name: 'profileContext'): Host['profileContext']
  get(name: 'configEditor'): ConfigEditor | undefined
  inject(services: string[], setup: (scope: Host) => void): unknown
  effect(setup: () => Dispose): unknown
  on(name: 'session/disposed', listener: (session: Session) => void): Dispose
  on(name: 'session/event', listener: (session: Session, event: SessionEvent) => void): Dispose
  connection: { fetch: { register(route: {
    path: string
    methods: ['POST']
    requestBody: 'buffered'
    fetch(request: Request): Promise<Response>
  }): Dispose } }
  sessions: { get(id: string): Session | undefined }
  agents: { get(id: string): { session: Session; model: { current(): ModelRef | undefined } } | undefined }
  llm: {
    listProviders(): { id: string }[]
    listModels(provider: string): Promise<ModelInfo[]>
    resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<ModelInfo>
    prepareCall(config: ModelRef & Controls, signal: AbortSignal,
      configure: (controls: Readonly<Controls>, info: ModelInfo) => Controls): Promise<PreparedCall>
  }
}
