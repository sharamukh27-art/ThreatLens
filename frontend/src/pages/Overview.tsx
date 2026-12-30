import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { lazy, Suspense, useMemo } from 'react'
import { Link } from 'react-router-dom'
import * as analytics from '@/api/analytics'
import * as graphApi from '@/api/graph'
import * as investigations from '@/api/investigations'
import type { Activity, Graph, Trends } from '@/api/types'
import { useLive } from '@/components/Shell'
import { Cell, Counter, Empty, Load, Panel, useVisible, VerdictMark } from '@/components/ui'
import { ago, CRITICAL, middle, plural, shortDay, VERDICT } from '@/lib/format'
import { useReduced } from '@/state/prefs'
import { detectTier, hasWebGL } from '@/three/quality'

const CoreScene = lazy(() => import('@/three/CoreScene'))
const LEVEL: Record<Activity['level'], { c: string; s: 'off' | 'slit' | 'lit' | 'solid' }> = { info: { c: '#9b9b9f', s: 'off' }, signal: { c: '#ff8a32', s: 'slit' }, warning: { c: '#ff5a1f', s: 'lit' }, critical: { c: CRITICAL, s: 'solid' } }

function NetworkCore({ graph }: { graph: Graph }) {
  const beat = useLive((s) => s.beat)
  const reduced = useReduced()
  const tier = useMemo(detectTier, []), gl = useMemo(hasWebGL, [])
  const [ref, visible] = useVisible<HTMLDivElement>()
  const { cells, arcs } = useMemo(() => {
    const nodes = graph.nodes.filter((n) => n.kind === 'indicator'), at = new Map(nodes.map((n, i) => [n.id, i]))
    return {
      cells: nodes.map((n) => ({ color: n.critical_confirmed ? CRITICAL : n.classification === 'unknown' ? '#62d8e8' : VERDICT[n.classification as keyof typeof VERDICT]?.color ?? '#62d8e8', level: n.classification === 'unknown' ? 0.5 : n.classification === 'benign' ? 0.45 : 0.6 + (n.risk_score ?? 40) / 160 })),
      arcs: graph.edges.filter((e) => at.has(e.source) && at.has(e.target)).map((e) => ({ from: at.get(e.source)!, to: at.get(e.target)!, status: e.status })),
    }
  }, [graph])
  return (
    <div ref={ref} className="absolute inset-0" role="img" aria-label={`Intelligence core. ${plural(cells.length, 'indicator')} and ${plural(arcs.length, 'relationship')} from this workspace. The threat graph lists them all.`}>
      {gl ? <Suspense fallback={null}><CoreScene cells={cells} arcs={arcs} pulse={beat} reduced={reduced} tier={tier} visible={visible} /></Suspense> : <Empty title="3D is not available in this browser">Open the threat graph for the same data in 2D.</Empty>}
    </div>
  )
}

function Timeline({ data }: { data: Trends }) {
  const b = data.buckets, max = Math.max(1, ...b.map((x) => x.malicious + x.suspicious + x.benign), ...b.map((x) => x.events))
  return (
    <div>
      <div className="flex h-40 items-stretch gap-[3px]">
        {b.map((x) => (
          <div key={x.start} tabIndex={0} className="group relative flex flex-1 flex-col outline-none" aria-label={`Week of ${shortDay(x.start)}: ${x.malicious} malicious, ${x.suspicious} suspicious and ${x.benign} benign verdicts, ${x.events} telemetry events`}>
            <div className="flex flex-1 flex-col justify-end gap-[2px]">{(['benign', 'suspicious', 'malicious'] as const).map((k) => x[k] > 0 && <div key={k} style={{ height: `${(x[k] / max) * 100}%`, background: VERDICT[k].color }} />)}</div>
            <div className="h-px bg-line2" />
            <div className="h-[38%] pt-[2px]"><div className="bg-[#4a4a52]" style={{ height: `${(x.events / max) * 100}%` }} /></div>
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 hidden w-max -translate-x-1/2 bg-line p-2.5 text-[12px] shadow-xl group-hover:block group-focus:block"><b className="font-medium">Week of {shortDay(x.start)}</b><br />{x.malicious} malicious, {x.suspicious} suspicious, {x.benign} benign<br />{plural(x.events, 'event')} in telemetry</div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[12px] text-mute"><span>{shortDay(b[0].start)}</span><span>Now</span></div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-mute">{(['malicious', 'suspicious', 'benign'] as const).map((k) => <span key={k} className="flex items-center gap-1.5"><span className="size-2.5" style={{ background: VERDICT[k].color }} />{VERDICT[k].label} verdicts</span>)}<span className="flex items-center gap-1.5"><span className="size-2.5 bg-[#4a4a52]" />Telemetry events, below the line</span></div>
    </div>
  )
}

export default function Overview() {
  const overview = useQuery({ queryKey: ['overview'], queryFn: analytics.overview })
  const graph = useQuery({ queryKey: ['graph', 'whole'], queryFn: graphApi.whole })
  const trends = useQuery({ queryKey: ['trends'], queryFn: () => analytics.trends(120) })
  const feed = useQuery({ queryKey: ['activity'], queryFn: () => analytics.activity(30) })
  const recent = useQuery({ queryKey: ['investigations', 'recent'], queryFn: () => investigations.list(1, 6) })
  const live = useLive((s) => s.live)
  const o = overview.data
  const metric = (label: string, value: number, note: string, to: string) => <Link to={to} className="row-link block bg-void/55 px-4 py-3"><div className="text-[13px] text-mute">{label}</div><div className="font-display text-[34px] leading-tight"><Counter value={value} /></div><div className="text-[12.5px] text-mute">{note}</div></Link>
  return (
    <div className="space-y-4">
      <section className="relative -mx-4 -mt-6 overflow-hidden sm:-mx-6">
        <div className="relative h-[min(72vh,560px)] lg:h-[max(690px,min(76vh,760px))]">
          {graph.data && graph.data.nodes.length > 0 && <div className="absolute inset-x-0 bottom-0 top-28 lg:top-0"><NetworkCore graph={graph.data} /></div>}
          <div className="pointer-events-none absolute left-4 top-6 z-10 sm:left-6">
            <h1 className="text-[clamp(30px,4.6vw,60px)] lg:max-w-[9ch] leading-[0.98]">Intelligence overview</h1>
            {o && <p className="mt-2 max-w-[44ch] text-[14px] lg:mt-3 lg:max-w-[30ch] text-mute">{o.indicators.total ? <>Each lit cell is one of {o.indicators.total} indicators. Each arc is a stored relationship.</> : 'No indicators yet.'}</p>}
          </div>
        </div>
        <div className="relative z-10 px-4 sm:px-6 lg:absolute lg:inset-y-0 lg:right-0 lg:flex lg:w-[230px] lg:items-center">
          <Load q={overview} rows={4}>{(d) => <div className="grid w-full grid-cols-2 gap-px lg:grid-cols-1">
            {metric('Indicators analysed', d.indicators.analysed, `${d.indicators.total} known in total`, '/graph')}
            {metric('Suspicious or worse', d.indicators.suspicious, `${d.indicators.critical} confirmed by two sources`, '/analytics')}
            {metric('Active investigations', d.investigations.active, `${d.investigations.total} run so far`, '/investigate')}
            {metric('New relationships', d.relationships.new_30d, `30 days, ${d.relationships.derived} derived overall`, '/graph')}
            {metric('High-risk incidents', d.incidents.high_risk, `${d.incidents.open} open cases`, '/incidents')}
            {metric('Sources healthy', d.sources.healthy, d.sources.total ? `of ${d.sources.total} connected` : 'none enabled', '/analytics')}
          </div>}</Load>
        </div>
      </section>

      {o && !o.indicators.total && <Panel><Empty title="This workspace is empty" action={<Link className="btn btn-hot" to="/investigate">Investigate an indicator</Link>}>Submit a domain, address, URL or file hash. Results and relationships will collect here.</Empty></Panel>}
      {o?.workspace.suggested.map((s) => <Link key={s} to={`/investigate?prefill=${encodeURIComponent(s)}`} className="flex flex-wrap items-center justify-between gap-4 bg-signal px-5 py-4 text-[#120603] transition-colors hover:bg-amber"><span className="min-w-0"><span className="font-display text-[19px]">One lead is waiting</span><br /><span className="value text-[14px]">{s}</span></span><span className="btn !bg-[#120603] !text-ink">Investigate it</span></Link>)}

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Threat activity by week" note="Verdicts published by sources, above telemetry recorded by your organisation."><Load q={trends}>{(d) => <Timeline data={d} />}</Load></Panel>
        <Panel title="Activity" action={<span className="flex items-center gap-2 text-[12.5px] text-mute"><Cell state={live ? 'lit' : 'off'} color="#62d99b" size={10} pulse={live} />{live ? 'Live' : 'Not streaming'}</span>}>
          <Load q={feed} empty={(d) => !d.length && <Empty title="No activity yet" />}>{(d) => <ol className="max-h-[262px] space-y-3 overflow-y-auto pr-2"><AnimatePresence initial={false}>{d.map((a) => <motion.li layout="position" key={a.id} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} className="flex gap-3 text-[14px]"><span className="mt-1.5"><Cell state={LEVEL[a.level].s} color={LEVEL[a.level].c} size={10} /></span><span className="min-w-0"><span className="[overflow-wrap:anywhere]">{a.message}</span><span className="tele ml-2 whitespace-nowrap text-mute">{ago(a.at)}</span></span></motion.li>)}</AnimatePresence></ol>}</Load>
        </Panel>
      </div>
      <Panel title="Recent investigations" action={<Link className="btn btn-line !min-h-9" to="/investigate">New investigation</Link>}>
        <Load q={recent} empty={(d) => !d.items.length && <Empty title="Nothing investigated yet" />}>{(d) => <ul>{d.items.map((i) => <li key={i.id}><Link to={`/investigate?v=${i.id}`} className="row-link -mx-2 grid min-h-12 grid-cols-[1fr_auto] items-center gap-x-6 px-2 py-2 sm:grid-cols-[1fr_170px_70px_90px]"><span className="value min-w-0 text-[14px]">{middle(i.indicator.value, 60)}</span><span className="hidden sm:block"><VerdictMark verdict={i.indicator.classification} critical={i.indicator.critical_confirmed} /></span><span className="font-tele text-[15px]">{i.indicator.risk_score ?? 'n/a'}</span><span className="hidden text-[13px] text-mute sm:block">{ago(i.created_at)}</span></Link></li>)}</ul>}</Load>
      </Panel>
    </div>
  )
}
