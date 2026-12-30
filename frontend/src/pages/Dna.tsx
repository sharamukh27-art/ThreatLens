import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { useState } from 'react'
import * as intel from '@/api/intelligence'
import type { Dna, GeneGroup } from '@/api/types'
import { IndicatorPicker, useFocus } from '@/components/IndicatorPicker'
import { PageHead } from '@/components/Shell'
import { Bar, Certainty, Empty, Failure, Load, Loading, Panel, Refs, VerdictMark } from '@/components/ui'
import { cap, day, middle, pct, TYPE, words } from '@/lib/format'

const GROUPS: GeneGroup[] = ['infrastructure', 'certificate', 'naming', 'classification', 'associations', 'behaviour']

/**
 * Six bands, 48 positions. A trait always lights the same position, so two indicators with a trait in common
 * light the same cell. With a partner, shared traits are bright and the rest recede.
 */
function Strand({ dna, shared, flip }: { dna: Dna; shared?: Set<string>; flip?: boolean }) {
  const [hover, setHover] = useState<Dna['strand'][number] | null>(null)
  return (
    <figure>
      <svg viewBox="0 0 960 250" className="block w-full" role="img" aria-label={`Fingerprint of ${dna.indicator.value} with ${dna.strand.length} traits. Traits are listed below.`} style={flip ? { transform: 'scaleY(-1)' } : undefined}>
        {GROUPS.map((g, r) => Array.from({ length: 48 }, (_, i) => <rect key={`${g}${i}`} x={i * 20 + 1} y={r * 42 + 1} width="18" height="38" fill="#18181b" />))}
        {dna.strand.map((s, i) => {
          const r = GROUPS.indexOf(s.group), hit = shared?.has(s.trait), dim = shared && !hit
          return <motion.g key={s.trait} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.15 + i * 0.03 }} onPointerEnter={() => setHover(s)} onPointerLeave={() => setHover(null)}>
            <rect x={s.position * 20 + 1} y={r * 42 + 1} width="18" height="38" fill={dim ? '#3a3a41' : hit ? '#ffb15c' : '#ff5a1f'} opacity={dim ? 0.8 : 0.35 + s.intensity * 0.65} />
            <rect x={s.position * 20 + 7} y={r * 42 + 6} width="6" height={28 * s.intensity} fill={dim ? '#5a5a62' : '#ffd9a8'} />
          </motion.g>
        })}
      </svg>
      <figcaption className="mt-2 flex min-h-5 flex-wrap justify-between gap-x-4 text-[12.5px] text-mute"><span className="value">{hover ? `${cap(hover.group)}: ${hover.trait}` : `${dna.strand.length} traits in six groups`}</span><span className="tele" title={dna.fingerprint}>{dna.fingerprint.slice(0, 24)}</span></figcaption>
    </figure>
  )
}

function Compare({ a, b }: { a: string; b: string }) {
  const q = useQuery({ queryKey: ['dna', a, b], queryFn: () => intel.compareDna(a, b) })
  return (
    <Load q={q} rows={6}>{(c) => {
      const shared = new Set(c.groups.flatMap((g) => g.shared))
      return (
        <div className="space-y-4">
          <Panel>
            <div className="grid gap-8 lg:grid-cols-[1fr_260px]">
              <div className="min-w-0 space-y-3"><p className="value text-[14px]">{c.a.indicator.value}</p><Strand dna={c.a} shared={shared} /><Strand dna={c.b} shared={shared} flip /><p className="value text-[14px]">{c.b.indicator.value}</p></div>
              <div><p className="text-[13px] text-mute">Similarity</p><p className="font-display text-[80px] leading-[0.9] tracking-[-0.05em]">{Math.round(c.similarity * 100)}<span className="text-[34px]">%</span></p><p className="mt-4 text-[14px]">{c.explanation}</p><p className="mt-4 border-l-2 border-warn pl-3 text-[13px] text-mute">{c.caution}</p></div>
            </div>
          </Panel>
          <Panel title="What was compared" note="Overlap divided by all traits in each group, then weighted.">
            <ul className="divide-y divide-line">{c.groups.map((g) => <li key={g.group} className="grid gap-3 py-4 text-[13.5px] md:grid-cols-[150px_120px_1fr]"><span>{cap(g.group)}<span className="block text-[12.5px] text-mute">weight {pct(g.weight)}</span></span><span className="flex items-center gap-3 md:block">{g.similarity == null ? <span className="text-mute">Neither has data</span> : <><span className="font-tele">{pct(g.similarity)}</span><span className="mt-2 block w-24"><Bar value={g.similarity} color="#ffb15c" /></span></>}</span><span className="grid gap-2 sm:grid-cols-3">{([['Shared', g.shared], ['Only first', g.only_a], ['Only second', g.only_b]] as const).map(([l, xs]) => <span key={l} className="min-w-0"><span className="text-[12.5px] text-mute">{l}</span>{xs.length ? xs.map((x) => <span key={x} className={`value block text-[12px] ${l === 'Shared' ? 'text-glow' : ''}`}>{middle(x, 44)}</span>) : <span className="block text-[12px] text-mute">None</span>}</span>)}</span></li>)}</ul>
          </Panel>
        </div>
      )
    }}</Load>
  )
}

export default function DnaPage() {
  const focus = useFocus()
  const [other, setOther] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['dna', focus.id], queryFn: () => intel.dna(focus.id!), enabled: !!focus.id })
  return (
    <div>
      <PageHead path="/dna"><div className="grid gap-4 md:grid-cols-2"><IndicatorPicker value={focus.id} onChange={(id) => { focus.set(id); if (id === other) setOther(null) }} label="Indicator" /><div className="flex items-end gap-2"><IndicatorPicker value={other} onChange={setOther} label="Compare with" exclude={focus.id ?? undefined} />{other && <button className="btn btn-quiet" onClick={() => setOther(null)}>Clear</button>}</div></div></PageHead>
      {focus.none ? <Empty title="No analysed indicators yet" /> : other && focus.id ? <Compare a={focus.id} b={other} /> : q.error ? <Failure error={q.error} /> : !q.data ? <Loading rows={6} /> : (
        <div className="space-y-4">
          <Panel><div className="mb-5 flex flex-wrap items-baseline justify-between gap-3"><div><p className="text-[13px] text-mute">{TYPE[q.data.indicator.type]}</p><h2 className="value text-[22px]">{q.data.indicator.value}</h2></div><div className="text-[13px] text-mute">{q.data.first_seen && <>Seen {day(q.data.first_seen)} to {day(q.data.last_seen!)}</>}</div></div><Strand key={q.data.indicator.id} dna={q.data} /></Panel>
          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Panel title="Traits"><dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">{GROUPS.map((g) => <div key={g} className="min-w-0"><dt className="mb-1.5 text-[13px] text-mute">{cap(g)}</dt><dd>{q.data.genes[g].length ? q.data.genes[g].map((t) => <span key={t} className="value block py-0.5 text-[12.5px]">{middle(t, 52)}</span>) : <span className="text-[13px] text-mute">Nothing recorded</span>}</dd></div>)}</dl></Panel>
            <Panel title="Closest profiles" note="Among indicators of the same type. Select one to compare."><ul>{q.data.closest!.map((c) => <li key={c.id}><button className="row-link w-full border-t border-line py-3 text-left" onClick={() => setOther(c.id)}><span className="flex justify-between gap-3"><span className="value min-w-0 text-[13.5px]">{c.value}</span><span className="font-tele text-[13px]">{pct(c.similarity)}</span></span><span className="mt-2 block"><Bar value={c.similarity} color="#ffb15c" /></span></button></li>)}{!q.data.closest!.length && <li className="text-[14px] text-mute">No other profile shares a trait.</li>}</ul></Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Reputation history">{q.data.reputation_history.length ? <ol className="space-y-3.5">{q.data.reputation_history.map((h, i) => <li key={i} className="grid grid-cols-[92px_1fr] gap-3 text-[13.5px]"><span className="tele text-mute">{day(h.at)}</span><span className="min-w-0"><VerdictMark verdict={h.classification} /><span className="mt-0.5 block text-mute">{h.source} <Refs codes={h.evidence} /></span></span></li>)}</ol> : <Empty title="No verdicts recorded" />}</Panel>
            <Panel title="Associated indicators"><ul className="max-h-[420px] overflow-y-auto">{q.data.associated.map((a) => <li key={a.id + a.relationship} className="flex items-center justify-between gap-3 border-t border-line py-2.5"><button className="value min-w-0 text-left text-[13px] hover:text-glow" onClick={() => focus.set(a.id)}>{middle(a.value, 46)}<span className="block font-sans text-[12.5px] text-mute">{words(a.relationship)}</span></button><Certainty label={a.status} /></li>)}{!q.data.associated.length && <li className="text-[14px] text-mute">None on record.</li>}</ul></Panel>
          </div>
        </div>
      )}
    </div>
  )
}
