import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import * as intel from '@/api/intelligence'
import type { History } from '@/api/types'
import { play } from '@/audio/engine'
import { GraphCanvas, GraphLegend } from '@/components/GraphCanvas'
import { IndicatorPicker, useFocus } from '@/components/IndicatorPicker'
import { PageHead } from '@/components/Shell'
import { Cell, Counter, Empty, Failure, Loading, Panel, Refs, RiskColumn, VerdictMark } from '@/components/ui'
import { day, plural, riskColor, shortDay } from '@/lib/format'

function Dial({ h, value, onChange }: { h: History; value: number; onChange(v: number): void }) {
  const a = +new Date(h.first!), b = +new Date(h.last!), x = (t: number) => ((t - a) / Math.max(1, b - a)) * 1000
  return (
    <div>
      <svg viewBox="0 0 1000 130" preserveAspectRatio="none" className="block h-32 w-full" aria-hidden>
        {h.risk.map((r, i) => { const x0 = i ? x(+new Date(h.risk[i - 1].at)) : 0, x1 = x(+new Date(r.at)), on = +new Date(r.at) <= value; return <rect key={r.at} x={x0 + 1} y={120 - r.score * 1.15} width={Math.max(1, x1 - x0 - 2)} height={r.score * 1.15} fill={on ? riskColor(r.score) : '#26262a'} style={{ transition: 'fill .2s' }} /> })}
        {h.changes.map((c, i) => <rect key={i} x={x(+new Date(c.at)) - 1} y={122} width={3} height={8} fill={+new Date(c.at) <= value ? '#ffb15c' : '#4a4a52'} />)}
        <rect x={x(value) - 1} y={0} width={2} height={130} fill="#f5f3f0" />
      </svg>
      <input type="range" aria-label="Date" aria-valuetext={day(value)} min={a} max={b} step={(b - a) / 400} value={value} onChange={(e) => onChange(+e.target.value)} className="h-11 w-full accent-signal" />
      <div className="flex flex-wrap justify-between gap-y-2 text-[12.5px] text-mute"><span>{shortDay(a)}</span><span className="order-last w-full sm:order-none sm:w-auto">Bars show risk as it would have been scored. Marks below show new evidence.</span><span>{shortDay(b)}</span></div>
    </div>
  )
}

export default function TimeMachine() {
  const focus = useFocus()
  const h = useQuery({ queryKey: ['history', focus.id], queryFn: () => intel.history(focus.id!), enabled: !!focus.id })
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => setAt(null), [focus.id])
  const end = h.data?.last ? +new Date(h.data.last) : 0, start = h.data?.first ? +new Date(h.data.first) : 0
  const value = at ?? end
  // Snapshots are requested on a grid of moments, so scrubbing reuses the cache.
  const settled = useDeferredValue(value)
  const slot = end ? Math.round(start + (Math.ceil(((Math.min(end, Math.max(start, settled || end)) - start) / Math.max(1, end - start)) * 40) / 40) * (end - start)) : 0
  const snap = useQuery({ queryKey: ['snapshot', focus.id, slot], queryFn: () => intel.snapshot(focus.id!, new Date(slot).toISOString()), enabled: !!focus.id && !!slot, placeholderData: keepPreviousData, staleTime: Infinity })
  const s = snap.data
  const count = useRef(0)
  useEffect(() => { if (s) { if (count.current && s.graph.edges.length > count.current) play('link'); count.current = s.graph.edges.length } }, [s])
  const past = useMemo(() => h.data?.changes.filter((c) => +new Date(c.at) <= value) ?? [], [h.data, value])
  return (
    <div>
      <PageHead path="/time-machine"><IndicatorPicker value={focus.id} onChange={focus.set} /></PageHead>
      {focus.none ? <Empty title="No analysed indicators yet" /> : h.error ? <Failure error={h.error} /> : !h.data ? <Loading rows={8} /> : !h.data.available ? <Panel><Empty title="No history available">{h.data.message}</Empty></Panel> : (
        <div className="space-y-4">
          <Panel><div className="mb-5 flex flex-wrap items-end justify-between gap-4"><div><p className="text-[13px] text-mute">Intelligence as it stood on</p><p className="font-display text-[clamp(32px,5vw,64px)] leading-none tracking-[-0.035em] tabular-nums">{day(value)}</p></div>{at !== null && <button className="btn btn-line" onClick={() => setAt(null)}>Return to today</button>}</div><Dial h={h.data} value={value} onChange={setAt} /></Panel>
          {snap.error ? <Failure error={snap.error} /> : !s ? <Loading rows={5} /> : (
            <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
              <Panel pad={false}><div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-6"><h2 className="text-[17px]">What was connected</h2><span className="text-[13px] text-mute">{plural(s.graph.nodes.length, 'entity', 'entities')}, {plural(s.graph.edges.length, 'relationship')}</span></div><GraphCanvas key={focus.id} graph={s.graph} root={focus.id} selected={null} className="h-[440px]" label={`Graph on ${day(value)}: ${s.graph.nodes.length} entities`} /><div className="px-6 pb-6"><GraphLegend /></div></Panel>
              <div className="space-y-4">
                <Panel><p className="text-[13px] text-mute">Risk on this date</p><p className="mb-4 font-display text-[56px] leading-none"><Counter value={s.risk.score} digits={1} /></p><RiskColumn score={s.risk.score} label={false} /><div className="mt-4 flex justify-between text-[13px]"><VerdictMark verdict={s.risk.classification} critical={s.risk.critical_confirmed} /><span className="text-mute">{plural(s.observation_count, 'observation')}</span></div><p className="mt-3 text-[13px] text-mute">Recomputed with {s.risk.model_version} from evidence dated on or before this day.</p></Panel>
                <Panel title="Known so far"><ol className="max-h-[330px] space-y-3.5 overflow-y-auto">{[...past].reverse().map((c, i) => <li key={c.at + i} className="flex gap-3 text-[13.5px]"><span className="mt-1"><Cell state={c.kind === 'relationship' ? 'slit' : 'lit'} size={10} color={c.kind === 'relationship' ? '#ffb15c' : '#ff5a1f'} /></span><span className="min-w-0 [overflow-wrap:anywhere]">{c.text}<span className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-mute">{day(c.at)} <Refs codes={c.evidence} max={1} /></span></span></li>)}</ol></Panel>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
