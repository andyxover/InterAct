// Classroom reads and live updates, through the edge functions.
//
// The tables are not readable with the anon key: every read goes to
// presenter-action (teacher windows, which hold the presenter token) or
// participant-action (student pages, which hold the participant key), and the
// server scopes it to that session. `sessionDb(sessionId).from(table)` mimics
// the small part of the supabase-js query builder the pages use, and queries
// started in the same tick travel together in one function call.
//
// Live updates arrive on a per-session broadcast topic whose name the server
// hands out after checking the same key. Each message says which table
// changed; pages re-read what they need.

import type { RealtimeChannel } from '@supabase/supabase-js'
import { getPresenterToken } from './presenterAuth'
import { requireSupabase } from './supabase'

type Credential =
  | { role: 'presenter'; sessionId: string; presenterToken: string }
  | { role: 'participant'; sessionId: string; participantId: string; participantToken: string }
  | { role: 'guest'; sessionId: string }

type Filter = ['eq' | 'in' | 'gte', string, unknown]
type ReadSpec = {
  table: string
  columns?: string
  filters: Filter[]
  order: Array<[string, boolean]>
  limit?: number
  range?: [number, number]
}

// Rows come back as whatever the page expects; pages cast them to their types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rows = any
export type ReadResult = { data: Rows; error: Error | null }

export function credentialFor(sessionId: string): Credential {
  const presenterToken = getPresenterToken(sessionId)
  if (presenterToken) return { role: 'presenter', sessionId, presenterToken }
  const participantId = window.localStorage.getItem(`interact_participant_${sessionId}`)
  const participantToken = window.localStorage.getItem(`interact_participant_token_${sessionId}`)
  if (participantId && participantToken) return { role: 'participant', sessionId, participantId, participantToken }
  return { role: 'guest', sessionId }
}

function functionFor(credential: Credential) {
  return credential.role === 'presenter' ? 'presenter-action' : 'participant-action'
}

function credentialBody(credential: Credential) {
  if (credential.role === 'presenter') return { sessionId: credential.sessionId, presenterToken: credential.presenterToken }
  if (credential.role === 'participant') {
    return { sessionId: credential.sessionId, participantId: credential.participantId, participantToken: credential.participantToken }
  }
  return { sessionId: credential.sessionId }
}

function credentialKey(credential: Credential) {
  return `${credential.role}:${credential.sessionId}:${credential.role === 'presenter' ? credential.presenterToken : credential.role === 'participant' ? credential.participantToken : ''}`
}

async function functionErrorMessage(error: unknown) {
  const context = (error as { context?: Response } | null)?.context
  if (context) {
    try {
      const body = await context.clone().json()
      if (typeof body?.message === 'string') return body.message as string
    } catch {
      // Not JSON; use the SDK message.
    }
  }
  return error instanceof Error ? error.message : 'Read failed.'
}

/** Call an edge function action with this session's credential. */
export async function invokeWithCredential<T = Rows>(credential: Credential, action: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await requireSupabase().functions.invoke(functionFor(credential), {
    body: { action, ...credentialBody(credential), ...extra },
  })
  if (error) throw new Error(await functionErrorMessage(error))
  return data as T
}

// --- batched reads -------------------------------------------------------

type Pending = { spec: ReadSpec; resolve: (rows: unknown[]) => void; reject: (error: Error) => void }
const queues = new Map<string, { credential: Credential; items: Pending[] }>()
const MAX_BATCH = 20

function enqueue(credential: Credential, spec: ReadSpec) {
  return new Promise<unknown[]>((resolve, reject) => {
    const key = credentialKey(credential)
    let queue = queues.get(key)
    if (!queue) {
      queue = { credential, items: [] }
      queues.set(key, queue)
      queueMicrotask(() => {
        queues.delete(key)
        void flush(queue!)
      })
    }
    queue.items.push({ spec, resolve, reject })
  })
}

async function flush(queue: { credential: Credential; items: Pending[] }) {
  for (let start = 0; start < queue.items.length; start += MAX_BATCH) {
    const batch = queue.items.slice(start, start + MAX_BATCH)
    try {
      const data = await invokeWithCredential<{ results?: Array<{ data?: unknown[]; error?: string }> }>(
        queue.credential, 'read', { queries: batch.map((item) => item.spec) },
      )
      batch.forEach((item, index) => {
        const result = data?.results?.[index]
        if (!result) item.reject(new Error('No result for this read.'))
        else if (result.error) item.reject(new Error(result.error))
        else item.resolve(result.data || [])
      })
    } catch (error) {
      const failure = error instanceof Error ? error : new Error('Read failed.')
      batch.forEach((item) => item.reject(failure))
    }
  }
}

class SessionQuery implements PromiseLike<ReadResult> {
  private spec: ReadSpec
  private mode: 'many' | 'single' | 'maybe' = 'many'
  private credential: Credential

  constructor(credential: Credential, table: string) {
    this.credential = credential
    this.spec = { table, filters: [], order: [] }
  }

  select(columns = '*') { this.spec.columns = columns; return this }
  eq(column: string, value: string | number | boolean) { this.spec.filters.push(['eq', column, value]); return this }
  in(column: string, values: Array<string | number>) { this.spec.filters.push(['in', column, values]); return this }
  gte(column: string, value: string | number) { this.spec.filters.push(['gte', column, value]); return this }
  order(column: string, options?: { ascending?: boolean }) { this.spec.order.push([column, options?.ascending !== false]); return this }
  limit(count: number) { this.spec.limit = count; return this }
  range(from: number, to: number) { this.spec.range = [from, to]; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybe'; return this }

  private async run(): Promise<ReadResult> {
    try {
      const rows = await enqueue(this.credential, this.spec)
      if (this.mode === 'many') return { data: rows, error: null }
      if (rows.length > 1) return { data: null, error: new Error('More than one row returned.') }
      if (this.mode === 'single' && rows.length === 0) return { data: null, error: new Error('No row found.') }
      return { data: rows[0] ?? null, error: null }
    } catch (error) {
      return { data: null, error: error instanceof Error ? error : new Error('Read failed.') }
    }
  }

  then<A = ReadResult, B = never>(
    onfulfilled?: ((value: ReadResult) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return this.run().then(onfulfilled, onrejected)
  }
}

export function sessionDb(sessionId: string) {
  const credential = credentialFor(sessionId)
  return {
    credential,
    from: (table: string) => new SessionQuery(credential, table),
  }
}

// --- live updates --------------------------------------------------------

export type SessionChange = {
  table: string
  type: 'INSERT' | 'UPDATE' | 'DELETE' | 'RESYNC'
  id?: string
  session_id?: string
  participant_id?: string | null
  question_id?: string | null
  record?: Rows
}
type ChangeListener = (change: SessionChange) => void

type ChangeEntry = {
  listeners: Set<ChangeListener>
  channel: RealtimeChannel | null
  closed: boolean
}
const changeEntries = new Map<string, ChangeEntry>()

async function openChangeChannel(sessionId: string, entry: ChangeEntry) {
  const credential = credentialFor(sessionId)
  if (credential.role === 'guest') return
  for (let attempt = 0; attempt < 5 && !entry.closed; attempt += 1) {
    try {
      const data = await invokeWithCredential<{ topic?: string | null }>(credential, 'get_channel')
      if (!data?.topic || entry.closed) return
      const supabase = requireSupabase()
      let joinedBefore = false
      entry.channel = supabase
        .channel(data.topic)
        .on('broadcast', { event: 'db' }, (message) => {
          const change = message.payload as SessionChange
          entry.listeners.forEach((listener) => listener(change))
        })
        .subscribe((status) => {
          if (status !== 'SUBSCRIBED') return
          // After a reconnect, changes may have been missed: ask pages to re-read.
          if (joinedBefore) entry.listeners.forEach((listener) => listener({ table: '*', type: 'RESYNC' }))
          joinedBefore = true
        })
      return
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 2000 * (attempt + 1)))
    }
  }
}

/** Listen to every change in this session. Returns an unsubscribe function. */
export function subscribeSessionChanges(sessionId: string, listener: ChangeListener) {
  if (!sessionId) return () => {}
  let entry = changeEntries.get(sessionId)
  if (!entry) {
    entry = { listeners: new Set(), channel: null, closed: false }
    changeEntries.set(sessionId, entry)
    void openChangeChannel(sessionId, entry)
  }
  entry.listeners.add(listener)
  const current = entry
  return () => {
    current.listeners.delete(listener)
    if (current.listeners.size) return
    // Let a remounting component pick the same channel back up.
    window.setTimeout(() => {
      if (current.listeners.size) return
      current.closed = true
      if (changeEntries.get(sessionId) === current) changeEntries.delete(sessionId)
      if (current.channel) void requireSupabase().removeChannel(current.channel)
    }, 1000)
  }
}
