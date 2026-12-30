import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import * as intel from '@/api/intelligence'
import type { Prediction } from '@/api/types'
import { AXIS, CYAN, GRID, Key, Tip } from '@/components/charts'
import { IndicatorPicker, useFocus } from '@/components/IndicatorPicker'
import { PageHead } from '@/components/Shell'
import { Bar, Certainty, Empty, Failure, Loading, Panel, Refs, VerdictMark } from '@/components/ui'
import { day, pct, plural, shortDay, stamp, TYPE } from '@/lib/format'
import { useReduced } from '@/state/prefs'

interface Row { t: number; past?: number; mid?: number; range?: [number, number] }

function Trajectory({ p }: { p: Prediction }) {
  const still = useReduced()
  const last = p.history[p.history.length - 1]
  const rows: Row[] = [...p.history.slice(0, -1).map((h) => ({ t: +new Date(h.at), past: h.score })), ...(last ? [{ t: +new Date(last.at), past: last.score, ...(p.forecast.available && { mid: last.score, range: [last.score, last.score] as [number, number] }) }] : []), ...p.forecast.points.map((f) => ({ t: +new Date(f.at), mid: f.score, range: [f.low, f.high] as [number, number] }))]
  if (!rows.length) return <Empty title="No dated evidence to plot" />
  return (
    <>
      <div className="h-[320px]" role="img" aria-label={`Risk score history${p.forecast.available ? ` and forecast. Latest ${last.score}, expected ${p.forecast.points[2].score} in 28 days, range ${p.forecast.points[2].low} to ${p.forecast.points[2].high}` : ''}`}>
        <ResponsiveContainer><ComposedChart data={rows} margin={{ top: 14, right: 12, left: -18, bottom: 0 }}>
          <CartesianGrid {...GRID} /><XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={shortDay} {...AXIS} minTickGap={44} /><YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...AXIS} />
          <Tooltip cursor={{ stroke: '#5a5a62' }} content={({ active, payload }) => { const r = payload?.[0]?.payload as Row | undefined; return active && r ? <Tip>{day(r.t)}<br />{r.past != null ? `Scored ${r.past}` : `Expected ${r.mid}, range ${r.range![0]} to ${r.range![1]}`}</Tip> : null }} />
          {last && <ReferenceLine x={+new Date(last.at)} stroke="#5a5a62" label={{ value: 'now', fill: '#9b9b9f', fontSize: 11, position: 'insideTopLeft' }} />}
          <Area dataKey="range" stroke="none" fill={CYAN} fillOpacity={0.16} isAnimationActive={!still} connectNulls={false} />
          <Line dataKey="past" stroke="#ff5a1f" strokeWidth={2} dot={{ r: 3, fill: '#ff5a1f', strokeWidth: 0 }} isAnimationActive={!still} />
          <Line dataKey="mid" stroke={CYAN} strokeWidth={2} strokeDasharray="6 5" dot={{ r: 3.5, fill: '#111113', stroke: CYAN, strokeDasharray: '0' }} isAnimationActive={!still} />
        </ComposedChart></ResponsiveContainer>
      </div>
      <Key items={[{ color: '#ff5a1f', label: 'Score recomputed from evidence at each date' }, ...(p.forecast.available ? [{ color: CYAN, label: 'Possible path and 80% range', dash: true }] : [])]} />
      <p className="mt-3 text-[13px] text-mute">{p.forecast.available ? `Tested on this indicator's own past: average miss of ${p.forecast.backtest_mae} points over ${p.forecast.backtest_points} checks. ${p.forecast.interval}` : p.forecast.reason}</p>
    </>
  )
}

export default function Predictions() {
  const focus = useFocus()
  const q = useQuery({ queryKey: ['prediction', focus.id], queryFn: () => intel.prediction(focus.id!), enabled: !!focus.id })
  const p = q.data
  return (
    <div>
      <PageHead path="/predictions"><IndicatorPicker value={focus.id} onChange={focus.set} /></PageHead>
      {focus.none ? <Empty title="No analysed indicators yet" /> : q.error ? <Failure error={q.error} retry={() => void q.refetch()} /> : !p ? <Loading rows={8} /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-dashed border-ice/50 px-5 py-3.5 text-[14px]"><Certainty label="PREDICTION" /><span>{p.disclaimer}</span><span className="text-mute">Overall confidence {pct(p.confidence)}.</span></div>
          <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]">
            <Panel title="Risk trajectory"><Trajectory p={p} /></Panel>
            <Panel title="Possible developments">
              {p.scenarios.length ? <ul className="space-y-7">{p.scenarios.map((s, n) => (
                <motion.li key={s.kind} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + n * 0.15 }}>
                  <div className="flex items-start justify-between gap-4"><h3 className="text-[17px]">{s.title}</h3><span className="font-display text-[34px] leading-none text-ice">{pct(s.probability)}</span></div>
                  <div className="mt-3 flex gap-[3px]" role="img" aria-label={`Estimated probability ${pct(s.probability)}`}>{Array.from({ length: 20 }, (_, i) => <motion.span key={i} className="h-3 flex-1" initial={{ backgroundColor: '#242428' }} animate={{ backgroundColor: i < Math.round(s.probability * 20) ? CYAN : '#242428' }} transition={{ delay: 0.3 + n * 0.15 + i * 0.03 }} />)}</div>
                  <p className="mt-2 text-[13px] text-mute">Model confidence {pct(s.confidence)}. {s.uncertainty}</p>
                  <details className="mt-2 text-[13.5px]"><summary className="min-h-9 cursor-pointer content-center text-glow">Support and assumptions</summary><ul className="mt-1 space-y-2">{s.supporting.map((x) => <li key={x.text}>{x.text} <Refs codes={x.evidence} /></li>)}{s.assumptions.map((a) => <li key={a} className="text-mute">Assumes: {a}</li>)}</ul></details>
                  <p className="mt-2 text-[14px]"><span className="text-mute">To check: </span>{s.verify}</p>
                </motion.li>))}</ul> : <Empty title="Not enough history">No scenario has the support it needs.</Empty>}
            </Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Potential related indicators" note="Not linked today, but they share neighbours with this one.">{p.related.length ? <ul>{p.related.map((r) => <li key={r.id} className="border-t border-line py-3"><div className="flex items-start justify-between gap-3"><button className="value min-w-0 text-left text-[13.5px] hover:text-glow" onClick={() => focus.set(r.id)}>{r.value}</button><span className="font-tele text-[13px] text-ice">{pct(r.score)}</span></div><div className="mt-1 flex flex-wrap items-center gap-x-4 text-[12.5px] text-mute"><VerdictMark verdict={r.classification} />{TYPE[r.type]}, {plural(r.shared.length, 'shared neighbour')}</div></li>)}</ul> : <Empty title="No candidates" />}</Panel>
            <Panel title="Similar past incidents">{p.similar_incidents.length ? <ul>{p.similar_incidents.map((s) => <li key={s.incident_id} className="border-t border-line py-3 text-[14px]"><div className="flex justify-between gap-3"><Link className="hover:text-glow" to={`/incidents/${s.incident_id}`}>INC-{String(s.number).padStart(3, '0')} {s.title}</Link><span className="font-tele text-[13px]">{pct(s.similarity)}</span></div><div className="my-2"><Bar value={s.similarity} color="#ffb15c" /></div><p className="text-[13px] text-mute">{s.why}</p></li>)}</ul> : <Empty title="Nothing similar on record" />}<div className="mt-5 text-[13px] text-mute"><h3 className="mb-1 text-[14px] text-ink">Limits</h3>{p.uncertainty.join(' ')} Forecast made {stamp(p.as_of)}, {p.model_version}.</div></Panel>
          </div>
        </div>
      )}
    </div>
  )
}
