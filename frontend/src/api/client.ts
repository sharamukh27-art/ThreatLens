import type { Session } from './types'

/** True in the static preview build, which replays saved API responses instead of calling a server. */
export const RECORDED = import.meta.env.MODE === 'recorded'
const BASE = import.meta.env.VITE_API_BASE || '/api/v1'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

// The access token lives in memory only. The refresh token is an HttpOnly cookie that scripts cannot read.
let token: string | null = null
let refreshing: Promise<Session | null> | null = null
let onSession: (s: Session | null) => void = () => {}
export const bindSession = (fn: typeof onSession) => { onSession = fn }
export const setToken = (t: string | null) => { token = t }

async function send(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  if (RECORDED) return (await import('./recorded')).respond(method, path, body)
  try {
    return await fetch(BASE + path, {
      method, signal, credentials: 'include',
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'offline', 'The ThreatLens API is not reachable. Check that the backend is running, then try again.')
  }
}

async function fail(r: Response): Promise<never> {
  const e = (await r.json().catch(() => null))?.error
  throw new ApiError(r.status, e?.code ?? 'http_error', e?.message ?? `The server answered with an unexpected error (${r.status}).`)
}

/** One refresh at a time, shared by every request that hits a 401 together. */
export function refreshSession(): Promise<Session | null> {
  refreshing ??= (async () => {
    const r = await send('POST', '/auth/refresh')
    if (r.status === 401) { token = null; onSession(null); return null }
    if (!r.ok) return fail(r)
    const s = (await r.json()) as Session
    token = s.access_token
    onSession(s)
    return s
  })().finally(() => { refreshing = null })
  return refreshing
}

export async function raw(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let r = await send(method, path, body, signal)
  if (r.status === 401 && token && !path.startsWith('/auth/') && (await refreshSession())) r = await send(method, path, body, signal)
  return r.ok ? r : fail(r)
}

type Query = Record<string, string | number | boolean | undefined | null>
export function qs(q: Query = {}): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}
export const get = async <T,>(path: string, q?: Query, signal?: AbortSignal): Promise<T> => (await raw('GET', path + qs(q), undefined, signal)).json()
export const post = async <T,>(path: string, body?: unknown): Promise<T> => { const r = await raw('POST', path, body); return r.status === 204 ? (undefined as T) : r.json() }
export const patch = async <T,>(path: string, body: unknown): Promise<T> => (await raw('PATCH', path, body)).json()
