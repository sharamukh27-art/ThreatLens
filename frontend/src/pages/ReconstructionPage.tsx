import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as incidents from '@/api/incidents'
import * as investigations from '@/api/investigations'
import type { Reconstruction } from '@/api/types'
import { play } from '@/audio/engine'
import { PageHead } from '@/components/Shell'
import { Cell, Certainty, Empty, Load, Loading, Panel, Refs, SeverityMark, useVisible } from '@/components/ui'
import { middle, pct, plural, stamp, words } from '@/lib/format'
import { useReduced } from '@/state/prefs'
import { detectTier, hasWebGL } from '@/three/quality'

const TimelineScene = lazy(() => import('@/three/TimelineScene'))
const gap = (a: string, b: string) => { const m = (+new Date(b) - +new Date(a)) / 60000; return m < 60 ? `${Math.round(m)} min later` : m < 2880 ? `${Math.round(m / 60)} h later` : `${Math.round(m / 1440)} days later` }

function Timeline({ data }: { data: Reconstruction }) {
  const [verdicts, setVerdicts] = useState(false)
  const all = useMemo(() => data.timeline.filter((t) => verdicts || t.kind === 'event').slice(-24), [data, verdicts])
  const [i, setI] = useState(0)
  const reduced = useReduced(), tier = useMemo(detectTier, []), gl = useMemo(hasWebGL, [])
  const [ref, visible] = useVisible<HTMLDivElement>()
  const [auto, setAuto] = useState(false)
  useEffect(() => { setI(0); setAuto(false) }, [all])
  useEffect(() => { if (!auto) return; const t = setInterval(() => setI((n) => { if (n >= all.length - 1) { setAuto(false); return n } play('node'); return n + 1 }), 1900); return () => clearInterval(t) }, [auto, all.length])
  if (!all.length) return <Panel><Empty title="No recorded events">Add events to the incident to build its timeline. Nothing is filled in by guesswork.</Empty></Panel>
  const e = all[Math.min(i, all.length - 1)]
  const links = data.links.filter((l) => l.source === e.id || l.target === e.id)
  const byId = new Map(data.timeline.map((t) => [t.id, t]))
  const go = (n: number) => { setAuto(false); setI(Math.max(0, Math.min(all.length - 1, n))); play('click') }
  return (
    <div className="space-y-4">
      <section className="slab overflow-hidden">
        <div ref={ref} className="relative h-[46vh] min-h-[320px]">
          {gl ? <Suspense fallback={null}><TimelineScene severities={all.map((t) => t.severity)} index={i} reduced={reduced} tier={tier} visible={visible} /></Suspense> : null}
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-void/85 to-transparent p-5 pb-16 sm:p-7 sm:pb-20"><p className="tele text-glow">{stamp(e.at)}</p><p className="mt-1 max-w-[26ch] font-display text-[clamp(22px,3vw,38px)] leading-[1.06]">{e.title}</p></div>
        </div>
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          <button className="btn btn-hot !min-h-11" onClick={() => { if (i === all.length - 1) setI(0); setAuto(!auto) }}>{auto ? 'Pause' : 'Replay'}</button>
          <button className="btn btn-line !min-h-11" onClick={() => go(i - 1)} disabled={i === 0}>Back</button><button className="btn btn-line !min-h-11" onClick={() => go(i + 1)} disabled={i === all.length - 1}>Next</button>
          <input type="range" aria-label="Timeline position" aria-valuetext={`${e.title}, ${stamp(e.at)}`} min={0} max={all.length - 1} value={i} onChange={(x) => go(+x.target.value)} className="h-11 min-w-40 flex-1 accent-signal" />
          <span className="tele text-mute">{i + 1} / {all.length}</span>
          <label className="flex min-h-11 items-center gap-2 text-[13px] text-mute"><input type="checkbox" className="size-4 accent-signal" checked={verdicts} onChange={(x) => setVerdicts(x.target.checked)} />Include source verdicts</label>
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Panel title="Selected event">
          <div className="flex flex-wrap items-center gap-3"><Certainty label={e.label} /><span className="text-[13px] text-mute">{pct(e.confidence)} confidence, severity {e.severity} of 5</span></div>
          <dl className="mt-4 grid grid-cols-[100px_1fr] gap-y-2.5 text-[14px]"><dt className="text-mute">Type</dt><dd className="first-letter:uppercase">{words(e.type)}</dd>{e.asset && <><dt className="text-mute">Asset</dt><dd>{e.asset}</dd></>}{e.indicator && <><dt className="text-mute">Indicator</dt><dd><Link className="value text-[13px] text-glow hover:underline" to={`/graph?i=${e.indicator.id}`}>{e.indicator.value}</Link></dd></>}{Object.entries(e.attributes).map(([k, v]) => <div key={k} className="contents"><dt className="text-mute first-letter:uppercase">{words(k)}</dt><dd>{String(v)}</dd></div>)}<dt className="text-mute">Evidence</dt><dd>{e.evidence.length ? <Refs codes={e.evidence} /> : 'None attached'}</dd></dl>
          {e.technique && <div className="mt-5 bg-base p-4 text-[14px]"><div className="flex flex-wrap items-center gap-2"><span className="font-tele text-[13px] text-glow">{e.technique.id}</span><Certainty label="INFERRED" /></div><p className="mt-1.5">{e.technique.name}</p><p className="text-[13px] text-mute">{e.technique.tactic}, MITRE ATT&CK mapping at {pct(e.technique.confidence)} confidence</p></div>}
          <h3 className="mb-2 mt-6 text-[15px]">Possible links to other events</h3>
          {links.length ? <ul className="space-y-3">{links.map((l) => { const o = byId.get(l.source === e.id ? l.target : l.source)!, n = all.findIndex((x) => x.id === o.id); return <li key={l.source + l.target} className="text-[14px]"><button className="text-left hover:text-glow" onClick={() => n >= 0 && go(n)}>{o.title}</button><span className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-mute"><Certainty label={l.label} />{l.reason} {pct(l.confidence)}</span></li> })}</ul> : <p className="text-[14px] text-mute">No supported link to another event.</p>}
        </Panel>
        <Panel title="Sequence">
          <ol className="max-h-[520px] overflow-y-auto">{all.map((t, n) => <li key={t.id}>{n > 0 && <span className="block pl-[5px]"><span className={`block border-l-2 py-1 pl-4 text-[12px] text-mute ${n <= i ? 'border-signal' : 'border-line2'}`}>{gap(all[n - 1].at, t.at)}</span></span>}<button aria-current={n === i} onClick={() => go(n)} className={`flex w-full gap-3 py-1 text-left text-[14px] ${n === i ? 'text-ink' : 'text-mute hover:text-ink'}`}><span className="mt-1.5"><Cell state={n === i ? 'solid' : t.severity >= 4 ? 'lit' : 'slit'} color={n <= i ? '#ff8a32' : '#77777d'} /></span><span className="min-w-0">{middle(t.title, 90)}{t.label === 'UNCONFIRMED' && <span className="ml-2"><Certainty label="UNCONFIRMED" /></span>}</span></button></li>)}</ol>
          <div className="mt-6 border-t border-line pt-4"><h3 className="mb-2 text-[15px]">Tactics seen</h3><p className="flex flex-wrap gap-1.5">{data.tactics.map((t) => <span key={t.tactic} className="bg-line px-2 py-1 text-[13px]">{t.tactic} <span className="font-tele text-[12px] text-glow">{t.events}</span></span>)}</p>{data.gaps.length > 0 && <p className="mt-3 text-[13px] text-mute">No recorded event for {data.gaps.join(', ')}. A gap is missing evidence, not proof of a step.</p>}<p className="mt-2 text-[13px] text-mute">{data.note}</p></div>
        </Panel>
      </div>
    </div>
  )
}

export default function ReconstructionPage() {
  const [params, setParams] = useSearchParams()
  const list = useQuery({ queryKey: ['incidents', 'all'], queryFn: () => incidents.list({ page_size: 50 }) })
  const id = params.get('case') ?? list.data?.items.find((i) => i.severity === 'critical')?.id ?? list.data?.items[0]?.id
  const q = useQuery({ queryKey: ['reconstruction', id], queryFn: () => investigations.reconstruct({ incident_id: id }), enabled: !!id })
  const inc = list.data?.items.find((i) => i.id === id)
  return (
    <div>
      <PageHead path="/reconstruction"><Load q={list} rows={1}>{(l) => l.items.length ? <div className="flex flex-wrap items-end gap-5"><div className="w-full max-w-xl"><label htmlFor="case" className="mb-1.5 block text-[13px] text-mute">Incident</label><select id="case" className="field" value={id} onChange={(e) => setParams({ case: e.target.value })}>{l.items.map((i) => <option key={i.id} value={i.id}>{i.code}: {i.title}</option>)}</select></div>{inc && <div className="flex min-h-[42px] items-center gap-4 text-[13px]"><SeverityMark severity={inc.severity} /><span className="text-mute">{plural(inc.indicator_count ?? 0, 'indicator')}</span><Link className="text-glow hover:underline" to={`/incidents/${inc.id}`}>Open case</Link></div>}</div> : <Empty title="No incidents to reconstruct" action={<Link className="btn btn-hot" to="/incidents">Open an incident</Link>} />}</Load></PageHead>
      {id && (q.data ? <Timeline key={id} data={q.data} /> : q.error ? null : <Loading rows={8} />)}
    </div>
  )
}
