/**
 * Preview build only (`npm run build:recorded`). Replays responses that backend/scripts/record.py saved from the
 * running backend. It answers nothing that was not recorded, and it never invents a result.
 */
type Json = Record<string, unknown>
interface Tape { submitted: string; before: Json; after: Json; shared: Json; post: Json }
const files = new Map<string, Promise<unknown>>()
function load<T>(name: string): Promise<T | null> {
  if (!files.has(name)) files.set(name, fetch(`./${name}`).then((r) => (r.ok ? r.json() : null)).catch(() => null))
  return files.get(name) as Promise<T | null>
}
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refuse = (message: string) => reply({ error: { code: 'recorded_preview', message } }, 409)
const ID = /[0-9a-f]{8}-[0-9a-f-]{27}/g
let started = 0, finished = false

/** Per-indicator answers live in their own files, found through the ids in the request. */
async function lookup(kind: 'get' | 'post', key: string, t: Tape): Promise<unknown> {
  const all = (t.after['/intelligence/search'] as { items: { id: string }[] }).items
  const ids = [...new Set(key.match(ID) ?? [])]
  for (const n of ids.map((id) => all.findIndex((i) => i.id === id)).filter((x) => x >= 0)) { const f = await load<{ get: Json; post: Json }>(`r${n}.json`); if (f && key in f[kind]) return f[kind][key] }
  if (kind === 'post' || key.startsWith('/investigations/')) {
    // An investigation or simulation id: its file is one that was already opened.
    for (const [name, p] of files) if (/^r\d/.test(name)) { const f = (await p) as { get: Json; post: Json } | null; if (f && key in f[kind]) return f[kind][key] }
  }
  return undefined
}

export async function respond(method: string, path: string, body?: unknown): Promise<Response> {
  const t = await load<Tape>('recorded.json')
  if (!t) return reply({ error: { code: 'offline', message: 'The recording could not be loaded. Reload the page.' } }, 503)
  const [base, query = ''] = path.split('?'), p = new URLSearchParams(query)
  if (path === '/auth/refresh') return reply({ error: { code: 'no_session', message: 'Open the demo to continue.' } }, 401)
  if (path === '/auth/logout') return reply(null, 204)
  const lead = t.post['/intelligence/analyze'] as { id: string }
  if (base === '/intelligence/analyze') {
    const asked = String((body as { indicator: string }).indicator).trim().replace(/\[\.\]/g, '.').toLowerCase()
    if (asked !== t.submitted) return refuse(`This preview holds one recorded investigation. Submit ${t.submitted}, or run the project to investigate anything.`)
    started = performance.now()
    return reply(lead, 202)
  }
  if (method !== 'GET') {
    const hit = t.post[base] ?? (await lookup('post', `${base}|${JSON.stringify(body ?? null)}`, t)) ?? (await lookup('post', base, t))
    return hit ? reply(hit) : refuse('This preview replays recorded answers, so this change is off. Run the project to use it.')
  }
  if (started && base === `/investigations/${lead.id}`) {
    // The recorded stages in their recorded proportions, slowed ten times so they can be seen.
    const full = t.shared[base] as { stages: { duration_ms: number }[] }
    let left = (performance.now() - started) / 10
    const stages = full.stages.map((s) => { const state = left >= s.duration_ms ? s : { ...s, status: left > 0 ? 'running' : 'pending', duration_ms: null, detail: '' }; left -= s.duration_ms; return state })
    if (left < 0) return reply({ ...full, stages, status: 'running', result: null })
    finished = true
  }
  const tape = finished ? t.after : t.before
  if (path in tape) return reply(tape[path])
  if (path in t.shared) return reply(t.shared[path])
  if (base.endsWith('/snapshot')) {
    const at = +new Date(p.get('at')!), n = (t.after['/intelligence/search'] as { items: { id: string }[] }).items.findIndex((i) => i.id === base.match(ID)?.[0])
    const shots = (await load<{ shots: { at: string; body: unknown }[] }>(`r${n}.json`))?.shots
    if (!shots?.length) return refuse('No history of this indicator was recorded.')
    return reply(shots.filter((s) => +new Date(s.at) <= at + 1000).pop()?.body ?? shots[0].body)
  }
  if (base === '/intelligence/search') {
    const all = tape[base] as { items: { value: string; state: string }[] }, size = +(p.get('page_size') ?? 25)
    const items = all.items.filter((i) => i.value.includes((p.get('q') ?? '').toLowerCase()) && (!p.get('state') || i.state === p.get('state'))).slice(0, size)
    return reply({ items, total: items.length, page: 1, page_size: size, pages: 1 })
  }
  if (base === '/evidence') {
    const all = tape[base] as { items: Record<string, string>[]; facets: unknown }, q = (p.get('q') ?? '').toLowerCase(), size = +(p.get('page_size') ?? 25), page = +(p.get('page') ?? 1)
    const items = all.items.filter((i) => `${i.summary} ${i.code} ${i.sha256}`.toLowerCase().includes(q) && (!p.get('type') || i.type === p.get('type')) && (!p.get('source') || i.source === p.get('source')))
    return reply({ items: items.slice((page - 1) * size, page * size), total: items.length, page, page_size: size, pages: Math.ceil(items.length / size), facets: all.facets })
  }
  const hit = await lookup('get', path, t)
  return hit ? reply(hit) : refuse('This view was not recorded. Run the project to explore it.')
}
