import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as analytics from '@/api/analytics'
import * as graphApi from '@/api/graph'
import * as intel from '@/api/intelligence'
import * as investigations from '@/api/investigations'
import type { Investigation, Stage } from '@/api/types'
import { play } from '@/audio/engine'
import { GraphCanvas, GraphLegend } from '@/components/GraphCanvas'
import { setFocus } from '@/components/IndicatorPicker'
import { ReportDialog } from '@/components/ReportDialog'
import { RiskBreakdown, RiskHead } from '@/components/RiskBreakdown'
import { Bar, Cell, Certainty, Empty, Failure, Load, Loading, Panel, Refs, SeverityMark, toast, toastError, VerdictMark } from '@/components/ui'
import { ago, day, guessType, middle, pct, plural, TYPE, words } from '@/lib/format'
import { canWrite, useSession } from '@/state/session'

const KEYS: Record<string, string> = { a: 'IPv4 records', aaaa: 'IPv6 records', ns: 'Name servers', mx: 'Mail servers', ttl: 'TTL (seconds)', created_at: 'Registered', kind: 'Certificate type', lifetime_days: 'Lifetime (days)', key_reuse: 'Key reused', asn: 'ASN', size_kb: 'Size (KB)' }

function Stages({ stages, running }: { stages: Stage[]; running: boolean }) {
  return (
    <ol className="grid gap-px sm:grid-cols-2 xl:grid-cols-6" aria-label="Investigation progress">
      {stages.map((s, i) => (
        <motion.li key={s.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className={`relative bg-raised p-4 ${s.status === 'running' ? 'scanning' : ''}`}>
          <motion.span aria-hidden className="absolute left-0 top-0 h-[3px] bg-gradient-to-r from-signal to-glow" initial={{ width: 0 }} animate={{ width: s.status === 'completed' ? '100%' : s.status === 'running' ? '45%' : 0 }} transition={{ duration: 0.45, delay: i * 0.09 }} />
          <div className="flex items-center gap-2 text-[14px]"><Cell state={s.status === 'completed' ? 'lit' : s.status === 'running' ? 'slit' : s.status === 'failed' ? 'solid' : 'off'} color={s.status === 'failed' ? '#ff3939' : '#ff5a1f'} pulse={s.status === 'running'} />{s.label}</div>
          <p className="mt-2 text-[12.5px] leading-snug text-mute">{s.detail || (s.status === 'running' ? 'Working' : running ? 'Waiting' : 'Not reached')}</p>
          {s.duration_ms != null && <p className="tele mt-2 text-[11px] text-[#85858b]">{s.duration_ms} ms</p>}
        </motion.li>
      ))}
    </ol>
  )
}

function Result({ inv, fresh }: { inv: Investigation; fresh: boolean }) {
  const r = inv.result!, ind = inv.indicator
  const user = useSession((s) => s.user)
  const [report, setReport] = useState(false)
  const graph = useQuery({ queryKey: ['graph', ind.id, 2], queryFn: () => graphApi.around(ind.id, 2) })
  const detail = useQuery({ queryKey: ['indicator', ind.id], queryFn: () => intel.detail(ind.id) })
  const qc = useQueryClient()
  const fb = useMutation({ mutationFn: (v: string) => intel.feedback(ind.id, v), onSuccess: () => { toast('Your verdict was saved to this indicator.'); void qc.invalidateQueries({ queryKey: ['indicator', ind.id] }) }, onError: toastError })
  const d = r.disagreement
  const step = (n: number) => ({ initial: fresh ? { opacity: 0, y: 22 } : false as const, animate: { opacity: 1, y: 0 }, transition: { delay: fresh ? 0.25 + n * 0.16 : 0, duration: 0.6, ease: [0.16, 1, 0.3, 1] as const } })
  return (
    <div className="space-y-4">
      <motion.section {...step(0)} className="grid gap-px lg:grid-cols-[1fr_360px]">
        <div className="slab flex flex-col justify-between gap-8 p-6 sm:p-8">
          <div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-mute">{TYPE[ind.type]}<VerdictMark verdict={r.risk.classification} critical={r.risk.critical_confirmed} />{ind.first_seen && <span>Seen {day(ind.first_seen)} to {day(ind.last_seen!)}</span>}</div>
            <h2 className="value mt-3 text-[clamp(20px,3vw,36px)] !leading-[1.15]">{ind.value}</h2>
            <p className="mt-5 max-w-[72ch] text-[16px] leading-relaxed">{r.summary}</p>
            {r.notes.map((n) => <p key={n} className="mt-2 text-[13px] text-mute">{n}</p>)}
          </div>
          <div className="flex flex-wrap gap-2"><Link className="btn btn-hot" to={`/copilot?i=${ind.id}`}>Ask the copilot</Link>{canWrite(user) && <button className="btn btn-line" onClick={() => setReport(true)}>Create report</button>}<Link className="btn btn-line" to={`/what-if?i=${ind.id}`}>Simulate a defence</Link>{canWrite(user) && <Link className="btn btn-line" to={`/incidents?new=${ind.id}`}>Open incident</Link>}</div>
        </div>
        <div className="slab p-6 sm:p-8"><RiskHead risk={r.risk} /></div>
      </motion.section>

      <motion.section {...step(1)} className="slab">
        <header className="flex flex-wrap items-end justify-between gap-3 px-6 pb-4 pt-6"><div><h2 className="text-[22px]">{r.invisible_connections.length ? 'Connections no single source stated' : 'Known connections'}</h2><p className="mt-1 max-w-[66ch] text-[13.5px] text-mute">{r.invisible_connections.length ? 'Derived by comparing evidence across sources. They suggest shared infrastructure, not shared ownership.' : 'The correlation engine found no hidden links for this indicator.'}</p></div><Link className="btn btn-line !min-h-9" to={`/graph?i=${ind.id}`}>Open in threat graph</Link></header>
        <div className="grid lg:grid-cols-[1fr_400px]">
          <div className="min-w-0 px-2 pb-4"><Load q={graph}>{(g) => <GraphCanvas graph={g} root={ind.id} selected={fresh ? null : ind.id} reveal={fresh} className="h-[440px] lg:h-[560px]" label={`Relationship graph around ${ind.value}: ${g.nodes.length} entities and ${g.edges.length} relationships`} />}</Load><div className="px-4"><GraphLegend /></div></div>
          <ul className="max-h-[660px] overflow-y-auto px-6 pb-6">
            {r.invisible_connections.map((c) => (
              <li key={c.id} className="border-t border-line py-4">
                <div className="flex items-start justify-between gap-3"><Link to={`/graph?i=${c.other.id}`} className="value text-[14px] hover:text-glow">{c.other.value}</Link><span className="font-display text-[20px] leading-none">{pct(c.confidence)}</span></div>
                <div className="mt-2 flex flex-wrap items-center gap-3"><Certainty label={c.status} /><VerdictMark verdict={c.other.classification} /></div>
                <ul className="mt-3 space-y-1.5 text-[13px]">{c.factors.map((f) => <li key={f.text} className="grid grid-cols-[1fr_56px] items-center gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{f.text}</span><Bar value={f.strength} color="#ff8a32" /></li>)}</ul>
                <div className="mt-3"><Refs codes={c.evidence} max={4} /></div>
              </li>
            ))}
            {!r.invisible_connections.length && <li><Empty title="No derived links">Only relationships stated by sources, if any, are shown in the graph.</Empty></li>}
          </ul>
        </div>
      </motion.section>

      {r.paths_to_malicious.length > 0 && (
        <motion.div {...step(2)}><Panel title="Evidence paths to confirmed malicious infrastructure" note="Each step is a stored relationship. Confidence multiplies along the path.">
          <ul className="space-y-6">{r.paths_to_malicious.map((p) => <li key={p.target.id}><ol className="flex flex-wrap items-center gap-y-2">{p.path.map((n, i) => <li key={n.id} className="flex items-center">{i > 0 && <span className="mx-2 flex items-center gap-1" title={p.steps[i - 1].explanation}><span className={`w-6 border-t-2 sm:w-10 ${p.steps[i - 1].status === 'observed' ? 'border-[#6a6a72]' : 'border-dashed border-signal'}`} /><span className="tele text-[11px] text-mute">{pct(p.steps[i - 1].confidence)}</span></span>}<span className={`value px-2.5 py-1.5 text-[13px] ${i === p.path.length - 1 ? 'bg-danger/20' : 'bg-line'}`}>{middle(n.value, 36)}</span></li>)}</ol><p className="mt-2 text-[13px] text-mute">{p.hops} steps, {pct(p.confidence)} combined confidence</p></li>)}</ul>
        </Panel></motion.div>
      )}

      <motion.div {...step(3)} className="grid gap-4 lg:grid-cols-2">
        <Panel title="Why this score" note="Open a dimension to see what raised it."><RiskBreakdown risk={r.risk} /></Panel>
        <div className="space-y-4">
          <Panel title={d.status === 'conflict' ? 'Sources disagree' : 'What sources say'} note={d.explanation}>
            <ul className="space-y-4">{d.verdicts.map((v) => <li key={v.source} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[14px]"><span>{v.source}</span><VerdictMark verdict={v.classification} /><span className="col-span-2 flex items-center gap-3 text-[12.5px] text-mute"><span className="w-24"><Bar value={v.weight} color="#c9c5bf" /></span>weight {v.weight.toFixed(2)}, {ago(v.observed_at)} <Refs codes={v.evidence} /></span></li>)}</ul>
            {d.sources_without_verdict.length > 0 && <p className="mt-4 text-[12.5px] text-mute">No verdict from {d.sources_without_verdict.join(', ')}.</p>}
          </Panel>
          <Panel title="Recommended checks"><ol className="space-y-4">{r.recommendations.map((x) => <li key={x.text} className="flex gap-3 text-[14px]"><span className="mt-1.5"><Cell state={x.priority === 1 ? 'lit' : x.priority === 2 ? 'slit' : 'off'} /></span><span className="min-w-0 [overflow-wrap:anywhere]">{x.text}<span className="mt-1 block text-[13px] text-mute">{x.why}</span><span className="mt-1.5 block"><Refs codes={x.evidence} max={3} /></span></span></li>)}</ol></Panel>
        </div>
      </motion.div>

      <motion.div {...step(4)} className="grid gap-4 lg:grid-cols-3">
        <Panel title="Infrastructure"><Load q={detail}>{(x) => { const rows = Object.entries(x.attributes).flatMap(([g, a]) => Object.entries(a).filter(([, v]) => v !== null).map(([k, v]) => [KEYS[k] ?? words(k), Array.isArray(v) ? v.join(', ') : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? day(v) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v), g] as const)); return rows.length ? <dl className="space-y-2.5 text-[13.5px]">{rows.map(([k, v, g]) => <div key={g + k} className="grid grid-cols-[122px_1fr] gap-3"><dt className="text-mute first-letter:uppercase">{k}</dt><dd className="value text-[12.5px]">{v}</dd></div>)}</dl> : <Empty title="No infrastructure records" /> }}</Load></Panel>
        <Panel title="Sources queried">{r.providers.length ? <ul className="space-y-3 text-[13.5px]">{r.providers.map((p) => <li key={p.source}><div className="flex justify-between gap-3"><span>{p.name}</span><span className="capitalize text-mute">{words(p.status)}</span></div><p className="text-[12.5px] text-mute">{p.message || `${plural(p.findings, 'finding')}, ${plural(p.links, 'link')}, ${p.latency_ms} ms`}</p></li>)}</ul> : <Empty title="No sources enabled">Set LIVE_PROVIDERS=true on the backend to query public intelligence services.</Empty>}</Panel>
        <Panel title="Related incidents and feedback">
          {r.related_incidents.length ? <ul className="space-y-3">{r.related_incidents.slice(0, 4).map((i) => <li key={i.id} className="text-[14px]"><Link className="hover:text-glow" to={`/incidents/${i.id}`}>INC-{String(i.number).padStart(3, '0')} {i.title}</Link><div className="mt-0.5 flex items-center gap-3 text-[12.5px] text-mute"><SeverityMark severity={i.severity} />{i.hops ? `${plural(i.hops, 'step')} away` : 'directly linked'}</div></li>)}</ul> : <p className="text-[14px] text-mute">No past incident is connected.</p>}
          {canWrite(user) && <div className="mt-5 border-t border-line pt-4"><p className="mb-2 text-[13px] text-mute">Your verdict</p><div className="flex flex-wrap gap-2">{[['confirm_malicious', 'Malicious'], ['false_positive', 'False positive'], ['needs_review', 'Needs review']].map(([v, l]) => <button key={v} className="btn btn-line !min-h-9 !px-3 !text-[13px]" disabled={fb.isPending} onClick={() => fb.mutate(v)}>{l}</button>)}</div>{detail.data?.feedback[0] && <p className="mt-2 text-[12.5px] text-mute">Latest: {words(detail.data.feedback[0].verdict)}, {ago(detail.data.feedback[0].at)}</p>}</div>}
        </Panel>
      </motion.div>
      <ReportDialog id={report ? inv.id : null} onClose={() => setReport(false)} />
    </div>
  )
}

export default function Investigate() {
  const [params, setParams] = useSearchParams()
  const user = useSession((s) => s.user)
  const qc = useQueryClient()
  const id = params.get('v')
  const [text, setText] = useState(params.get('prefill') ?? params.get('submit') ?? '')
  const [fresh, setFresh] = useState<string | null>(null)
  const auto = useRef(false)
  const type = guessType(text)
  const overview = useQuery({ queryKey: ['overview'], queryFn: analytics.overview })
  const recent = useQuery({ queryKey: ['investigations', 'list'], queryFn: () => investigations.list(1, 12), enabled: !id })
  const inv = useQuery({ queryKey: ['investigation', id], queryFn: () => investigations.one(id!), enabled: !!id, refetchInterval: (q) => (['queued', 'running'].includes(q.state.data?.status ?? '') ? 350 : false) })
  const run = useMutation({
    mutationFn: intel.analyze,
    onSuccess: (r) => { play('scan'); setFresh(r.id); qc.setQueryData(['investigation', r.id], r); setParams({ v: r.id }) },
    onError: () => play('error'),
  })
  const status = inv.data?.status
  const done = inv.data?.stages.filter((s) => s.status === 'completed').length ?? 0
  useEffect(() => { if (status === 'running' && fresh === id) play('scan') }, [done])
  useEffect(() => {
    if (!inv.data) return
    setFocus(inv.data.indicator.id)
    if (status === 'completed' && fresh === id) { play('impact'); for (const k of ['graph', 'overview', 'investigations', 'search', 'evidence-list', 'activity', 'indicator']) void qc.invalidateQueries({ queryKey: [k] }) }
  }, [status, id])
  useEffect(() => { const s = params.get('submit'); if (s && !auto.current) { auto.current = true; run.mutate(s) } }, [])
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim()) run.mutate(text.trim()) }
  const busy = run.isPending || status === 'queued' || status === 'running'
  return (
    <div>
      <section className={`transition-[padding] duration-500 ${id ? 'pb-6' : 'pb-10 pt-[7vh]'}`}>
        <h1 className={`transition-all duration-500 ${id ? 'text-[26px]' : 'max-w-[13ch] text-[clamp(40px,7vw,96px)] !leading-[0.94] tracking-[-0.04em]'}`}>What are we looking at?</h1>
        <form onSubmit={submit} className={id ? 'mt-4 max-w-3xl' : 'mt-8 max-w-4xl'}>
          <div className={`flex flex-col gap-px sm:flex-row ${busy ? 'scanning' : ''}`}>
            <input aria-label="Indicator" aria-describedby="ind-hint" className={`field flex-1 font-mono ${id ? '' : '!min-h-16 !px-5 !text-[17px]'}`} placeholder="Domain, URL, address, hash or email" autoComplete="off" autoCapitalize="off" spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); if (run.error) run.reset() }} />
            <button className={`btn btn-hot ${id ? '' : '!min-h-16 !px-9 !text-[16px]'}`} disabled={busy || !text.trim() || !canWrite(user)}>{busy ? 'Investigating' : 'Investigate'}</button>
          </div>
          <p id="ind-hint" className="mt-2.5 min-h-5 text-[13px] text-mute">{text.trim() ? (type ? <span className="flex items-center gap-2"><Cell size={10} />Reads as {TYPE[type]}. Nothing at this address will be contacted.</span> : 'Not recognised yet. Defanged forms such as hxxp and [.] are fine.') : 'IPv4, IPv6, MD5, SHA-1 and SHA-256 are supported. ThreatLens never visits what you submit.'}</p>
        </form>
        {run.error && <div className="mt-3 max-w-3xl"><Failure error={run.error} /></div>}
        {!id && overview.data?.workspace.suggested.map((s) => <p key={s} className="mt-5 text-[14px] text-mute">Waiting to be looked at: <button className="value ml-1 border-b border-signal text-ink hover:text-glow" onClick={() => setText(s)}>{s}</button></p>)}
      </section>
      {id ? (inv.error ? <Failure error={inv.error} retry={() => void inv.refetch()} /> : !inv.data ? <Loading rows={4} /> : (
        <div className="space-y-4">
          <Stages stages={inv.data.stages} running={status === 'queued' || status === 'running'} />
          {status === 'failed' && <Failure error={null} retry={() => run.mutate(inv.data!.indicator.value)} />}
          {status === 'failed' && <p className="text-[14px] text-mute">{inv.data.error}</p>}
          {inv.data.result && <Result key={inv.data.id} inv={inv.data} fresh={fresh === id} />}
        </div>
      )) : (
        <Panel title="Past investigations"><Load q={recent} empty={(d) => !d.items.length && <Empty title="None yet">Your first submission will appear here.</Empty>}>{(d) => <ul>{d.items.map((i) => <li key={i.id}><button onClick={() => setParams({ v: i.id })} className="row-link -mx-2 grid min-h-12 w-[calc(100%+16px)] grid-cols-[1fr_auto] items-center gap-x-6 px-2 py-2 text-left sm:grid-cols-[90px_1fr_170px_60px_90px]"><span className="hidden text-[13px] text-mute sm:block">{TYPE[i.indicator.type]}</span><span className="value min-w-0 text-[14px]">{middle(i.indicator.value, 64)}</span><span className="hidden sm:block"><VerdictMark verdict={i.indicator.classification} critical={i.indicator.critical_confirmed} /></span><span className="font-tele text-[14px]">{i.indicator.risk_score ?? 'n/a'}</span><span className="hidden text-[13px] text-mute sm:block">{ago(i.created_at)}</span></button></li>)}</ul>}</Load></Panel>
      )}
    </div>
  )
}
