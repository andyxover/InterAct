// Reads of classroom data on behalf of a verified presenter or participant.
//
// Browsers used to read these tables straight from Supabase with the anon key,
// which meant anyone holding the key could read every session ever held. Now
// the tables have no anon SELECT; the web pages send small query descriptions
// here instead, and this module runs them with the service key after scoping
// every query to the caller's own session (and, for students, to their own
// rows where the table is personal).

import { getAdminClient } from './supabase.ts'

type Admin = ReturnType<typeof getAdminClient>

export const SCREENSHOT_BUCKET = 'interact-screenshots'
const SIGNED_URL_SECONDS = 60 * 60 * 6

export type ReadFilter = ['eq' | 'in' | 'gte', string, unknown]
export type ReadSpec = {
  table: string
  columns?: string
  filters?: ReadFilter[]
  order?: Array<[string, boolean]>
  limit?: number
  range?: [number, number]
}

export type ReadScope =
  | { role: 'presenter'; sessionId: string }
  | { role: 'participant'; sessionId: string; participantId: string }
  | { role: 'guest'; sessionId: string }

type TableRule = {
  /** Column that ties the row to a session. */
  sessionColumn: string
  /** For students: a column that must equal their participant id. */
  ownColumn?: string
  /** For students: columns they may see (defaults to the requested ones). */
  columns?: string
  /** For students: fixed extra filters. */
  fixed?: ReadFilter[]
}

const presenterTables: Record<string, TableRule> = {
  sessions: { sessionColumn: 'id' },
  participants: { sessionColumn: 'session_id' },
  questions: { sessionColumn: 'session_id' },
  answers: { sessionColumn: 'session_id' },
  exit_tickets: { sessionColumn: 'session_id' },
  ai_summaries: { sessionColumn: 'session_id' },
  messages: { sessionColumn: 'session_id' },
  captions: { sessionColumn: 'session_id' },
  screenshots: { sessionColumn: 'session_id' },
  shared_contents: { sessionColumn: 'session_id' },
  session_events: { sessionColumn: 'session_id' },
}

const participantTables: Record<string, TableRule> = {
  sessions: { sessionColumn: 'id' },
  participants: { sessionColumn: 'session_id', ownColumn: 'id' },
  questions: { sessionColumn: 'session_id' },
  answers: { sessionColumn: 'session_id', ownColumn: 'participant_id' },
  exit_tickets: { sessionColumn: 'session_id', ownColumn: 'participant_id' },
  ai_summaries: {
    sessionColumn: 'session_id',
    columns: 'id, session_id, question_id, type, status, output_json, created_at',
    fixed: [['eq', 'type', 'exit_ticket_summary']],
  },
  captions: { sessionColumn: 'session_id' },
  screenshots: { sessionColumn: 'session_id' },
  shared_contents: { sessionColumn: 'session_id' },
  session_events: { sessionColumn: 'session_id' },
}

// Someone who opened an ended session without a live participant key only
// needs to learn that the session exists and has ended.
const guestTables: Record<string, TableRule> = {
  sessions: { sessionColumn: 'id', columns: 'id, title, code, status, created_at, ended_at' },
}

const columnPattern = /^[a-z_]+$/
const columnListPattern = /^\s*(\*|[a-z_]+(\s*,\s*[a-z_]+)*)\s*$/

export class ReadError extends Error {}

function tablesFor(scope: ReadScope) {
  if (scope.role === 'presenter') return presenterTables
  if (scope.role === 'participant') return participantTables
  return guestTables
}

export async function signScreenshotRows<T extends Record<string, unknown>>(supabase: Admin, rows: T[]): Promise<T[]> {
  const paths = rows
    .map((row) => (typeof row.storage_path === 'string' ? row.storage_path : ''))
    .filter(Boolean)
  if (!paths.length) return rows
  const { data } = await supabase.storage.from(SCREENSHOT_BUCKET).createSignedUrls([...new Set(paths)], SIGNED_URL_SECONDS)
  const byPath = new Map((data || []).filter((item) => item.signedUrl).map((item) => [item.path, item.signedUrl]))
  return rows.map((row) => {
    const signed = typeof row.storage_path === 'string' ? byPath.get(row.storage_path) : undefined
    return signed ? { ...row, public_url: signed } : row
  })
}

/** A short-lived URL for one stored screenshot, for server-side fetches and AI calls. */
export async function signedScreenshotUrl(supabase: Admin, storagePath: string | null | undefined, seconds = 60 * 60) {
  if (!storagePath) return null
  const { data } = await supabase.storage.from(SCREENSHOT_BUCKET).createSignedUrl(storagePath, seconds)
  return data?.signedUrl || null
}

export async function runRead(supabase: Admin, scope: ReadScope, spec: ReadSpec): Promise<unknown[]> {
  const rule = tablesFor(scope)[spec?.table]
  if (!rule) throw new ReadError(`Table not readable: ${String(spec?.table)}`)

  let columns = typeof spec.columns === 'string' && spec.columns.trim() ? spec.columns : '*'
  if (!columnListPattern.test(columns)) throw new ReadError('Bad column list.')
  if (scope.role !== 'presenter' && rule.columns) columns = rule.columns
  // Screenshots are re-signed below, which needs their storage path.
  if (spec.table === 'screenshots' && columns !== '*' && !/\bstorage_path\b/.test(columns)) columns += ', storage_path'

  let query = supabase.from(spec.table).select(columns).eq(rule.sessionColumn, scope.sessionId)
  if (scope.role === 'participant' && rule.ownColumn) query = query.eq(rule.ownColumn, scope.participantId)
  for (const [op, column, value] of [...(Array.isArray(spec.filters) ? spec.filters : []), ...(scope.role === 'presenter' ? [] : rule.fixed || [])]) {
    if (!columnPattern.test(column)) throw new ReadError('Bad filter column.')
    if (op === 'eq') {
      if (!['string', 'number', 'boolean'].includes(typeof value)) throw new ReadError('Bad filter value.')
      query = query.eq(column, value as string)
    } else if (op === 'gte') {
      if (!['string', 'number'].includes(typeof value)) throw new ReadError('Bad filter value.')
      query = query.gte(column, value as string)
    } else if (op === 'in') {
      if (!Array.isArray(value) || value.length > 500 || value.some((item) => typeof item !== 'string' && typeof item !== 'number')) {
        throw new ReadError('Bad filter list.')
      }
      query = query.in(column, value as string[])
    } else {
      throw new ReadError('Bad filter.')
    }
  }
  for (const [column, ascending] of Array.isArray(spec.order) ? spec.order.slice(0, 3) : []) {
    if (!columnPattern.test(column)) throw new ReadError('Bad order column.')
    query = query.order(column, { ascending: ascending !== false })
  }
  if (Array.isArray(spec.range)) {
    const from = Math.max(0, Math.floor(Number(spec.range[0]) || 0))
    const to = Math.min(from + 999, Math.max(from, Math.floor(Number(spec.range[1]) || 0)))
    query = query.range(from, to)
  } else {
    query = query.limit(Math.min(1000, Math.max(1, Math.floor(Number(spec.limit) || 1000))))
  }

  const { data, error } = await query
  if (error) throw error
  const rows = (data || []) as unknown as Record<string, unknown>[]
  return spec.table === 'screenshots' ? await signScreenshotRows(supabase, rows) : rows
}

/** Run a batch of reads; each result is either { data } or { error }. */
export async function runReads(supabase: Admin, scope: ReadScope, specs: unknown) {
  if (!Array.isArray(specs) || !specs.length || specs.length > 20) throw new ReadError('Send 1 to 20 queries.')
  return await Promise.all(specs.map(async (spec) => {
    try {
      return { data: await runRead(supabase, scope, spec as ReadSpec) }
    } catch (error) {
      if (!(error instanceof ReadError)) console.error('session read failed', error instanceof Error ? error.message : error)
      return { error: error instanceof ReadError ? error.message : 'Read failed.' }
    }
  }))
}

async function readAllRows(supabase: Admin, table: string, sessionId: string, orderColumn: string) {
  const rows: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('*').eq('session_id', sessionId)
      .order(orderColumn).range(from, from + 999)
    if (error) throw error
    rows.push(...((data || []) as Record<string, unknown>[]))
    if (!data || data.length < 1000) return rows
  }
}

/** Everything the after-class report and its Excel export need, for a verified presenter. */
export async function sessionReport(supabase: Admin, sessionId: string) {
  const { data: session, error } = await supabase.from('sessions').select('*').eq('id', sessionId).single()
  if (error) throw error
  const [participants, captions, messages, sharedContents, screenshots, questions, answers, aiSummaries, exitTickets] = await Promise.all([
    readAllRows(supabase, 'participants', sessionId, 'joined_at'),
    readAllRows(supabase, 'captions', sessionId, 'created_at'),
    readAllRows(supabase, 'messages', sessionId, 'created_at'),
    readAllRows(supabase, 'shared_contents', sessionId, 'created_at'),
    readAllRows(supabase, 'screenshots', sessionId, 'created_at'),
    readAllRows(supabase, 'questions', sessionId, 'created_at'),
    readAllRows(supabase, 'answers', sessionId, 'submitted_at'),
    readAllRows(supabase, 'ai_summaries', sessionId, 'created_at'),
    readAllRows(supabase, 'exit_tickets', sessionId, 'submitted_at'),
  ])
  return {
    session,
    participants,
    captions,
    messages,
    sharedContents,
    screenshots: await signScreenshotRows(supabase, screenshots),
    questions,
    answers,
    aiSummaries,
    exitTickets,
  }
}

/** The realtime topic this caller should listen on for its session's changes. */
export async function sessionTopic(supabase: Admin, sessionId: string, role: 'presenter' | 'participant') {
  const { data, error } = await supabase.from('session_channels')
    .select('presenter_topic, participant_topic').eq('session_id', sessionId).maybeSingle()
  if (error) throw error
  if (!data) return null
  return role === 'presenter' ? `interact-t:${data.presenter_topic}` : `interact-s:${data.participant_topic}`
}
