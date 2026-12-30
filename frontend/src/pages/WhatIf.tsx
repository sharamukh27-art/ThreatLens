import { useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import * as graphApi from '@/api/graph'
import * as sim from '@/api/simulation'
import type { SimAction, SimResult } from '@/api/types'
import { play } from '@/audio/engine'
import { GraphCanvas, GraphLegend } from '@/components/GraphCanvas'
import { IndicatorPicker, useFocus } from '@/components/IndicatorPicker'
import { PageHead } from '@/components/Shell'
import { Certainty, Counter, Empty, Failure, Load, Panel, Refs, Segments } from '@/components/ui'
import { day, middle, pct, plural, stamp, TYPE, words } from '@/lib/format'
import { canWrite, useSession } from '@/state/session'

type Kind = SimAction['type']
const KINDS: { value: Kind; label: string }[] = [{ value: 'block_indicator', label: 'Block indicator' }, { value: 'isolate_asset', label: 'Isolate asset' }, { value: 'remove_relationship', label: 'Remove relationship' }, { value: 'set_condition', label: 'Assume verdict' }]
type Draft = SimAction & { text: string }

function Outcome({ r }: { r: SimResult }) {
  const rows = [['modelled_exposure', 'Modelled exposure'], ['exposed_assets', 'Exposed assets'], ['threatening_nodes', 'Threatening entities'], ['largest_component', 'Largest connected group'], ['components', 'Separate groups'], ['edges', 'Relationships']] as const
  return (
    <div className="space-y-4">
      <div className="grid gap-px sm:grid-cols-3">
        {[['Exposure', r.baseline.modelled_exposure, r.simulated.modelled_exposure], ['Largest group', r.baseline.largest_component, r.simulated.largest_component], ['Focus risk', r.focus_risk.before, r.focus_risk.after]].map(([l, a, b]) => <div key={l as string} className="slab p-5"><p className="text-[13px] text-mute">{l}</p><p className="mt-2 flex items-baseline gap-3 font-display"><span className="text-[24px] text-mute">{a}</span><span className="text-[46px] leading-none text-ice">{b == null ? 'Blocked' : <Counter value={b as number} digits={(b as number) % 1 ? 1 : 0} />}</span></p></div>)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Asset exposure" note="Grey is today. Cyan is the simulated state."><ul className="space-y-4">{r.baseline.assets.map((a) => { const b = r.simulated.assets.find((x) => x.id === a.id)?.exposure ?? 0; return <li key={a.id} className="text-[14px]"><div className="mb-1.5 flex justify-between gap-3"><span>{a.name}</span><span className="font-tele text-[12.5px]"><span className="text-mute">{a.exposure}</span> → {b}</span></div><div className="relative h-3 bg-[#1c1c1f]"><div className="absolute inset-y-0 left-0 bg-[#4a4a52]" style={{ width: `${a.exposure}%` }} /><div className="absolute inset-y-[3px] left-0 bg-[#2fb4c8] transition-[width] duration-1000" style={{ width: `${b}%` }} /></div></li> })}{!r.baseline.assets.length && <li className="text-mute">No asset has recorded contact with this part of the graph.</li>}</ul></Panel>
        <Panel title="Before and after"><table className="w-full text-[14px]"><thead className="text-left text-[13px] text-mute"><tr><th className="py-2 font-normal">Measure</th><th className="font-normal">Baseline</th><th className="font-normal">Simulated</th><th className="font-normal">Change</th></tr></thead><tbody>{rows.map(([k, l]) => <tr key={k} className="border-t border-line"><td className="py-2.5">{l}</td><td className="font-tele text-[13px]">{r.baseline[k]}</td><td className="font-tele text-[13px]">{r.simulated[k]}</td><td className="font-tele text-[13px]">{r.delta[k] > 0 ? '+' : ''}{r.delta[k]}</td></tr>)}</tbody></table></Panel>
      </div>
      {r.counterfactual.requested && <Panel title="If you had acted earlier" note={r.counterfactual.note}>{r.counterfactual.events.length ? <ul className="space-y-3">{r.counterfactual.events.map((e) => <li key={e.id} className="text-[14px]"><span className="tele mr-2 text-mute">{stamp(e.at)}</span>{e.title} <Refs codes={e.evidence} /></li>)}</ul> : <p className="text-[14px] text-mute">No recorded event involved the blocked indicator after that date.</p>}</Panel>}
      <p className="text-[13px] text-mute">{r.note} {r.assumptions.join(' ')}</p>
    </div>
  )
}

export default function WhatIf() {
  const focus = useFocus()
  const user = useSession((s) => s.user)
  const [kind, setKind] = useState<Kind>('block_indicator')
  const [actions, setActions] = useState<Draft[]>([])
  const [target, setTarget] = useState(''), [verdict, setVerdict] = useState<'malicious' | 'suspicious' | 'benign'>('benign'), [date, setDate] = useState('')
  const [show, setShow] = useState<'baseline' | 'simulated'>('simulated')
  const graph = useQuery({ queryKey: ['graph', focus.id, 4], queryFn: () => graphApi.around(focus.id!, 4), enabled: !!focus.id })
  const assets = useQuery({ queryKey: ['assets'], queryFn: sim.assets })
  const run = useMutation({ mutationFn: async () => sim.run((await sim.create({ name: actions.map((a) => a.text).join(', ').slice(0, 160), focus_indicator_id: focus.id!, actions: actions.map(({ text: _, ...a }) => a) })).id), onSuccess: () => { play('simulate'); setShow('simulated') }, onError: () => play('error') })
  const result = run.data?.result ?? null
  const nodes = useMemo(() => new Map(graph.data?.nodes.map((n) => [n.id, n])), [graph.data])
  const removed = useMemo(() => new Set(show === 'simulated' && result ? [...result.removed_nodes, ...result.removed_edges] : []), [result, show])
  const label = (id: string) => middle(nodes.get(id)?.value ?? '', 34)
  const options = kind === 'isolate_asset' ? (assets.data ?? []).map((a) => ({ id: a.id, text: `${a.name}, ${plural(a.events, 'event')}` })) : kind === 'remove_relationship' ? (graph.data?.edges ?? []).map((e) => ({ id: e.id, text: `${label(e.source)} ${words(e.type)} ${label(e.target)}` })) : (graph.data?.nodes ?? []).map((n) => ({ id: n.id, text: `${TYPE[n.type]}: ${middle(n.value, 50)}` }))
  const current = options.some((o) => o.id === target) ? target : (kind === 'block_indicator' || kind === 'set_condition') && focus.id && nodes.has(focus.id) ? focus.id : options[0]?.id ?? ''
  const add = () => {
    const o = options.find((x) => x.id === current)
    if (!o || actions.some((a) => a.type === kind && a.target_id === o.id)) return
    const name = o.text.replace(/^[^:]+: /, '')
    setActions([...actions, { type: kind, target_id: o.id, ...(kind === 'set_condition' && { value: verdict }), ...(kind === 'block_indicator' && date && { at: new Date(date).toISOString() }), text: kind === 'block_indicator' ? `Block ${name}${date ? ` from ${day(date)}` : ''}` : kind === 'isolate_asset' ? `Isolate ${name.split(', ')[0]}` : kind === 'set_condition' ? `Assume ${name} is ${verdict}` : `Remove: ${name}` }])
    run.reset(); play('click')
  }
  return (
    <div>
      <PageHead path="/what-if"><IndicatorPicker value={focus.id} onChange={(id) => { focus.set(id); setActions([]); run.reset() }} label="Centre the simulation on" /></PageHead>
      {focus.none ? <Empty title="No analysed indicators yet" /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-dashed border-ice/50 px-5 py-3.5 text-[14px]"><Certainty label="SIMULATED" /><span>Everything here runs on a copy of the graph. No firewall, host or account is touched.</span></div>
          <div className="grid gap-4 lg:grid-cols-[1fr_390px]">
            <Panel pad={false} className="order-2 lg:order-1"><div className="flex min-h-[68px] flex-wrap items-center justify-between gap-3 px-6 pt-4"><h2 className="text-[17px]">{result ? (show === 'simulated' ? 'Simulated state' : 'Baseline state') : 'Baseline state'}</h2>{result && <Segments label="State" value={show} onChange={(v) => { setShow(v); play('simulate') }} options={[{ value: 'baseline', label: 'Baseline' }, { value: 'simulated', label: 'Simulated' }]} />}</div><Load q={graph}>{(g) => <GraphCanvas graph={g} root={focus.id} selected={null} removed={removed} className="h-[460px] lg:h-[560px]" label={`Simulation graph with ${g.nodes.length} entities. ${removed.size} elements removed.`} />}</Load><div className="px-6 pb-6"><GraphLegend /></div></Panel>
            <Panel title="Defensive actions" className="order-1 lg:order-2">
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-px" role="radiogroup" aria-label="Action">{KINDS.map((k) => <button key={k.value} role="radio" aria-checked={kind === k.value} onClick={() => setKind(k.value)} className={`min-h-11 px-2 text-[13px] ${kind === k.value ? 'bg-line2' : 'bg-base text-mute hover:text-ink'}`}>{k.label}</button>)}</div>
                <div><label htmlFor="target" className="mb-1.5 block text-[13px] text-mute">Target</label><select id="target" className="field text-[14px]" value={current} onChange={(e) => setTarget(e.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.text}</option>)}</select></div>
                {kind === 'set_condition' && <Segments label="Assumed verdict" value={verdict} onChange={setVerdict} options={[{ value: 'benign', label: 'Benign' }, { value: 'suspicious', label: 'Suspicious' }, { value: 'malicious', label: 'Malicious' }]} />}
                {kind === 'block_indicator' && <div><label htmlFor="from" className="mb-1.5 block text-[13px] text-mute">As if blocked on (optional)</label><input id="from" type="date" className="field" max={new Date().toISOString().slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} /><p className="mt-1.5 text-[12.5px] text-mute">Shows which recorded events a past block would have met.</p></div>}
                <button className="btn btn-line w-full" onClick={add} disabled={!current}>Add action</button>
              </div>
              <ul className="my-5 space-y-px">{actions.map((a, i) => <li key={i} className="flex min-h-11 items-center justify-between gap-2 bg-line pl-3 text-[13.5px]"><span className="min-w-0 [overflow-wrap:anywhere]">{a.text}</span><button className="btn btn-quiet !min-h-11 !text-[13px]" aria-label={`Remove action: ${a.text}`} onClick={() => { setActions(actions.filter((_, n) => n !== i)); run.reset() }}>Remove</button></li>)}{!actions.length && <li className="text-[14px] text-mute">Add at least one action to run a simulation.</li>}</ul>
              <button className="btn btn-hot w-full" disabled={!actions.length || run.isPending || !canWrite(user)} onClick={() => run.mutate()}>{run.isPending ? 'Running' : 'Run simulation'}</button>
              {run.error && <div className="mt-3"><Failure error={run.error} /></div>}
              {result && <p className="mt-4 text-[14px]" role="status">Exposure falls from {result.baseline.modelled_exposure} to {result.simulated.modelled_exposure} ({pct(1 - result.simulated.modelled_exposure / Math.max(result.baseline.modelled_exposure, 0.1))} lower).</p>}
            </Panel>
          </div>
          {result && <Outcome r={result} />}
        </div>
      )}
    </div>
  )
}
