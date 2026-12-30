import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as graphApi from '@/api/graph'
import * as intel from '@/api/intelligence'
import type { GraphEdge, GraphNode, LinkStatus } from '@/api/types'
import { GraphCanvas, GraphLegend, type GraphHandle } from '@/components/GraphCanvas'
import { setFocus } from '@/components/IndicatorPicker'
import { useLive } from '@/components/Shell'
import { Certainty, Confidence, Empty, Failure, Load, Loading, Refs, RiskColumn, SeverityMark, VerdictMark } from '@/components/ui'
import { day, middle, pct, plural, TYPE, words } from '@/lib/format'

const STATUSES: LinkStatus[] = ['observed', 'correlated', 'inferred']

function NodePanel({ n, edges, nodes, onPick }: { n: GraphNode; edges: GraphEdge[]; nodes: Map<string, GraphNode>; onPick(id: string): void }) {
  const q = useQuery({ queryKey: ['indicator', n.id], queryFn: () => intel.detail(n.id), enabled: n.kind === 'indicator' })
  const mine = edges.filter((e) => e.source === n.id || e.target === n.id).sort((a, b) => b.confidence - a.confidence)
  return (
    <div className="space-y-6">
      <div><p className="text-[13px] text-mute">{TYPE[n.type]}</p><h2 className="value mt-1 text-[18px] !leading-snug">{n.value}</h2>{n.title && <p className="mt-1">{n.title}</p>}<div className="mt-3">{n.kind === 'incident' ? <SeverityMark severity={n.severity!} /> : <VerdictMark verdict={n.classification as never} critical={n.critical_confirmed} />}</div></div>
      {n.kind === 'incident' ? <Link className="btn btn-line" to={`/incidents/${n.id}`}>Open case</Link> : <>
        <div><div className="mb-2 flex items-baseline justify-between"><span className="text-[13px] text-mute">Risk</span><span className="font-display text-[28px] leading-none">{n.risk_score ?? 'n/a'}</span></div><RiskColumn score={n.risk_score} label={false} />{n.confidence != null && <div className="mt-2 flex items-center justify-between text-[13px] text-mute">Confidence <Confidence value={n.confidence} /></div>}</div>
        {n.first_seen && <p className="text-[13px] text-mute">Seen {day(n.first_seen)} to {day(n.last_seen!)}</p>}
        <div className="flex flex-wrap gap-2">{q.data?.latest_investigation_id ? <Link className="btn btn-hot !min-h-10" to={`/investigate?v=${q.data.latest_investigation_id}`}>Open investigation</Link> : <Link className="btn btn-hot !min-h-10" to={`/investigate?prefill=${encodeURIComponent(n.value)}`}>Investigate</Link>}<Link className="btn btn-line !min-h-10" to={`/dna?i=${n.id}`}>Threat DNA</Link><Link className="btn btn-line !min-h-10" to={`/time-machine?i=${n.id}`}>History</Link></div>
        {q.data && q.data.observations.length > 0 && <section><h3 className="mb-2 text-[15px]">Latest observations</h3><ul className="space-y-3 text-[13.5px]">{q.data.observations.slice(-3).reverse().map((o, i) => <li key={i}>{o.summary}<span className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-mute">{o.source}, {day(o.at)}<Refs codes={o.evidence} /></span></li>)}</ul></section>}
      </>}
      <section><h3 className="mb-1 text-[15px]">{plural(mine.length, 'relationship')}</h3><ul>{mine.map((e) => { const o = nodes.get(e.source === n.id ? e.target : e.source); return o && <li key={e.id} className="border-t border-line"><button onClick={() => onPick(o.id)} className="row-link w-full py-2.5 text-left"><span className="value block text-[13px]">{middle(o.value, 46)}</span><span className="mt-1 flex items-center gap-2 text-[12.5px] text-mute"><Certainty label={e.status} />{words(e.type)}, {pct(e.confidence)}</span></button></li> })}</ul></section>
    </div>
  )
}

function EdgePanel({ e, nodes, onPick }: { e: GraphEdge; nodes: Map<string, GraphNode>; onPick(id: string): void }) {
  return (
    <div className="space-y-5">
      <div><p className="text-[13px] text-mute">Relationship</p><h2 className="mt-1 text-[20px] first-letter:uppercase">{words(e.type)}</h2><div className="mt-3 flex items-center gap-3"><Certainty label={e.status} /><Confidence value={e.confidence} /></div></div>
      {[e.source, e.target].map((id) => <button key={id} onClick={() => onPick(id)} className="value block w-full bg-line px-3 py-2.5 text-left text-[13px] hover:bg-line2">{nodes.get(id)?.value}</button>)}
      <p className="text-[14px]">{e.explanation}</p>
      <dl className="grid grid-cols-[90px_1fr] gap-y-2 text-[13.5px]"><dt className="text-mute">Origin</dt><dd>{e.origin}</dd><dt className="text-mute">First seen</dt><dd>{day(e.first_seen)}</dd><dt className="text-mute">Last seen</dt><dd>{day(e.last_seen)}</dd></dl>
      {e.evidence.length > 0 && <div><h3 className="mb-2 text-[15px]">Evidence</h3><Refs codes={e.evidence} max={12} /></div>}
    </div>
  )
}

export default function ThreatGraph() {
  const [params, setParams] = useSearchParams()
  const q = useQuery({ queryKey: ['graph', 'whole'], queryFn: graphApi.whole })
  const clusters = useQuery({ queryKey: ['graph', 'clusters'], queryFn: graphApi.clusters })
  const beat = useLive((s) => s.beat)
  const handle = useRef<GraphHandle>(null)
  const [edge, setEdge] = useState<string | null>(null)
  const [statuses, setStatuses] = useState<Set<string>>(new Set(STATUSES))
  const [types, setTypes] = useState<Set<string> | null>(null)
  const [cluster, setCluster] = useState<number | null>(null)
  const [find, setFind] = useState('')
  const [until, setUntil] = useState(100)
  const [table, setTable] = useState(false)
  const selected = params.get('i')
  const g = q.data
  const nodes = useMemo(() => new Map(g?.nodes.map((n) => [n.id, n]) ?? []), [g])
  const known = useRef<Set<string> | null>(null)
  const fresh = useMemo(() => {
    if (!g) return undefined
    const ids = [...g.nodes.map((n) => n.id), ...g.edges.map((e) => e.id)], old = known.current
    known.current = new Set(ids)
    return old ? new Set(ids.filter((i) => !old.has(i))) : undefined
  }, [g])
  const span = useMemo(() => { const t = g?.edges.map((e) => +new Date(e.first_seen)) ?? []; return t.length ? [Math.min(...t), Date.now()] : [0, 1] }, [g])
  const cutoff = span[0] + ((span[1] - span[0]) * until) / 100
  const allTypes = useMemo(() => [...new Set(g?.nodes.map((n) => n.type) ?? [])], [g])
  const dimmed = useMemo(() => {
    const out = new Set<string>()
    if (!g) return out
    const term = find.trim().toLowerCase()
    for (const n of g.nodes) if ((types && !types.has(n.type)) || (cluster != null && n.cluster !== cluster) || (term && !n.value.toLowerCase().includes(term)) || (until < 100 && n.first_seen && +new Date(n.first_seen) > cutoff)) out.add(n.id)
    for (const e of g.edges) if (!statuses.has(e.status) || out.has(e.source) || out.has(e.target) || (until < 100 && +new Date(e.first_seen) > cutoff)) out.add(e.id)
    return out
  }, [g, statuses, types, cluster, find, until, cutoff])
  const pick = (id: string | null) => { setEdge(null); if (id && nodes.get(id)?.kind === 'indicator') setFocus(id); setParams((p) => { id ? p.set('i', id) : p.delete('i'); return p }, { replace: true }); if (id) handle.current?.focus(id) }
  useEffect(() => { if (selected && g) setTimeout(() => handle.current?.focus(selected), 60) }, [!!g])
  const toggle = (s: Set<string>, v: string) => { const n = new Set(s); n.has(v) ? n.delete(v) : n.add(v); return n }
  const sel = selected ? nodes.get(selected) : null, selEdge = edge ? g?.edges.find((e) => e.id === edge) : null
  const chip = (on: boolean) => `min-h-9 px-3 text-[13px] transition-colors ${on ? 'bg-line2 text-ink' : 'bg-raised text-mute hover:text-ink'}`
  if (q.error) return <Failure error={q.error} retry={() => void q.refetch()} />
  if (!g) return <Loading rows={8} />
  if (!g.nodes.length) return <><h1 className="text-[40px]">Threat graph</h1><Empty title="No entities yet" action={<Link className="btn btn-hot" to="/investigate">Investigate an indicator</Link>}>The graph grows with every investigation.</Empty></>
  return (
    <div className="space-y-4" data-beat={beat}>
      <div className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-[clamp(28px,3.6vw,44px)]">Threat graph</h1><p className="mt-1 text-[14px] text-mute">{plural(g.nodes.length, 'entity', 'entities')}, {plural(g.edges.length, 'relationship')}{g.truncated && '. Showing the most connected'}</p></div>
        <input type="search" aria-label="Find in graph" placeholder="Find in graph" className="field !w-full font-mono text-[14px] sm:!w-72" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { const m = g.nodes.find((n) => n.value.toLowerCase().includes(find.toLowerCase())); if (m) pick(m.id) } }} /></div>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <div role="group" aria-label="Relationship certainty" className="flex gap-px">{STATUSES.map((s) => <button key={s} aria-pressed={statuses.has(s)} className={`${chip(statuses.has(s))} capitalize`} onClick={() => setStatuses(toggle(statuses, s))}>{s}</button>)}</div>
        <div role="group" aria-label="Entity types" className="flex flex-wrap gap-px">{allTypes.map((t) => <button key={t} aria-pressed={!types || types.has(t)} className={chip(!types || types.has(t))} onClick={() => setTypes(types?.size === 1 && types.has(t) ? null : types ? toggle(types, t) : new Set([t]))}>{TYPE[t]}</button>)}{types && <button className={chip(false)} onClick={() => setTypes(null)}>All types</button>}</div>
      </div>
      <div className="grid gap-px lg:grid-cols-[1fr_370px]">
        <div className="slab min-w-0">
          <div className="relative">
            <GraphCanvas ref={handle} graph={g} root={null} selected={edge ?? selected} dimmed={dimmed} fresh={fresh} onSelect={(id, k) => { if (k === 'edge') { if (!id!.includes(':')) setEdge(id) } else pick(id) }} className="h-[56vh] min-h-[380px] lg:h-[68vh]" label={`Threat graph with ${g.nodes.length} entities and ${g.edges.length} relationships. Use the table view below for a list.`} />
            <div className="absolute right-3 top-3 flex flex-col gap-px">{([['+', 'Zoom in', () => handle.current?.zoom(1.3)], ['−', 'Zoom out', () => handle.current?.zoom(0.77)], ['⤢', 'Fit to view', () => handle.current?.fit()]] as const).map(([t, l, f]) => <button key={l} aria-label={l} title={l} onClick={f} className="size-10 bg-line text-[17px] hover:bg-line2">{t}</button>)}</div>
          </div>
          <div className="space-y-4 px-5 pb-5"><label className="block text-[13px] text-mute"><span className="flex justify-between"><span>Known by {day(cutoff)}</span>{until < 100 && <button className="text-glow" onClick={() => setUntil(100)}>Show today</button>}</span><input type="range" min={0} max={100} value={until} onChange={(e) => setUntil(+e.target.value)} className="h-9 w-full accent-signal" /></label><GraphLegend /></div>
        </div>
        <aside aria-live="polite" className="slab max-h-[88vh] overflow-y-auto p-6">
          {selEdge ? <EdgePanel e={selEdge} nodes={nodes} onPick={pick} /> : sel ? <NodePanel n={sel} edges={g.edges} nodes={nodes} onPick={pick} /> : (
            <><h2 className="text-[19px]">Clusters</h2><p className="mt-1 text-[13.5px] text-mute">Groups that are more connected to each other than to the rest. Select one, or tap any entity.</p>
              <Load q={clusters}>{(cs) => <ul className="mt-4">{cs.map((c) => <li key={c.cluster}><button aria-pressed={cluster === c.cluster} onClick={() => setCluster(cluster === c.cluster ? null : c.cluster)} className={`w-full border-t border-line px-3 py-3.5 text-left ${cluster === c.cluster ? 'bg-line2' : 'row-link'}`}><span className="value block text-[13.5px]">{middle(c.hub.value, 40)}</span><span className="mt-1.5 flex items-center gap-3 text-[12.5px] text-mute"><span className="flex h-1.5 w-16 bg-[#2b2b30]"><span className="bg-signal" style={{ width: `${c.suspicious_ratio * 100}%` }} /></span>{c.suspicious_or_malicious} of {c.size} suspicious or worse</span></button></li>)}</ul>}</Load></>
          )}
        </aside>
      </div>
      <button className="btn btn-line" aria-expanded={table} onClick={() => setTable(!table)}>{table ? 'Hide table' : 'View as table'}</button>
      {table && <div className="slab overflow-x-auto"><table className="w-full min-w-[680px] text-left text-[13.5px]"><thead className="text-mute"><tr>{['Entity', 'Type', 'Verdict', 'Risk', 'Relationships'].map((h) => <th key={h} className="px-4 py-3 font-normal">{h}</th>)}</tr></thead><tbody>{g.nodes.filter((n) => !dimmed.has(n.id)).map((n) => <tr key={n.id} className="border-t border-line"><td className="px-4 py-2.5"><button className="value text-left hover:text-glow" onClick={() => { pick(n.id); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>{middle(n.value, 60)}</button></td><td className="px-4">{TYPE[n.type]}</td><td className="px-4">{n.kind === 'indicator' ? <VerdictMark verdict={n.classification as never} critical={n.critical_confirmed} /> : 'Case'}</td><td className="px-4 font-tele">{n.risk_score ?? ''}</td><td className="px-4 font-tele">{g.edges.filter((e) => e.source === n.id || e.target === n.id).length}</td></tr>)}</tbody></table></div>}
    </div>
  )
}
