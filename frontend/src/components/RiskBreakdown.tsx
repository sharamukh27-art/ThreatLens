import type { DimensionKey, Risk } from '@/api/types'
import { cap, pct, riskColor } from '@/lib/format'
import { Bar, Counter, Refs, RiskColumn } from './ui'

const PARTS: Record<string, string> = { coverage: 'Data coverage', source_count: 'Source count', freshness: 'Freshness', agreement: 'Source agreement' }

export function RiskHead({ risk }: { risk: Risk }) {
  const open = risk.category === 'undetermined'
  return (
    <div>
      <div className="flex items-end gap-3"><span className="font-display text-[84px] leading-[0.8] tracking-[-0.05em]">{open ? 'n/a' : <Counter value={risk.score} digits={risk.score % 1 ? 1 : 0} />}</span><span className="pb-1 text-[14px]"><span className="block first-letter:uppercase" style={{ color: riskColor(open ? null : risk.score) }}>{open ? 'Not enough evidence' : `${risk.category} risk`}</span><span className="text-mute">{pct(risk.confidence)} confidence</span></span></div>
      <div className="mt-5"><RiskColumn score={open ? null : risk.score} /></div>
      <h3 className="mb-3 mt-8 text-[14px]">What the confidence rests on</h3>
      <ul className="space-y-2.5 text-[13px] text-mute">{Object.entries(risk.confidence_parts).map(([k, v]) => <li key={k} className="grid grid-cols-[120px_1fr_36px] items-center gap-3"><span>{PARTS[k] ?? cap(k)}</span><Bar value={v} color="#c9c5bf" /><span className="text-right font-tele text-[12px]">{pct(v)}</span></li>)}</ul>
    </div>
  )
}

export function RiskBreakdown({ risk }: { risk: Risk }) {
  const dims = (Object.entries(risk.dimensions) as [DimensionKey, Risk['dimensions'][DimensionKey]][]).sort((a, b) => b[1].contribution - a[1].contribution)
  return (
    <div>
      <ul className="divide-y divide-line">
        {dims.map(([k, d]) => (
          <li key={k}>
            <details className="group" open={k === dims[0][0]}>
              <summary className="grid min-h-12 cursor-pointer list-none grid-cols-[110px_1fr_84px] items-center gap-3 py-2 text-[14px] [&::-webkit-details-marker]:hidden">
                <span>{cap(k)}</span>
                <span className="h-2 bg-[#242428]">{d.score != null && <span className="block h-full" style={{ width: `${d.score}%`, background: riskColor(d.score) }} />}</span>
                <span className="text-right font-tele text-[12.5px]">{d.score == null ? <span className="text-mute">no data</span> : `+${d.contribution.toFixed(1)}`}</span>
              </summary>
              <div className="pb-4 text-[13.5px]">
                {d.missing ? <p className="text-mute">{d.missing} Its {pct(d.base_weight)} weight was shared among the other dimensions.</p> : d.factors.length ? <ul className="space-y-2.5">{d.factors.map((f) => <li key={f.text} className="grid grid-cols-[46px_1fr] gap-3"><span className="font-tele text-[12px] text-glow">{f.points.toFixed(0)}</span><span className="[overflow-wrap:anywhere]">{f.text} <Refs codes={f.evidence} max={3} /></span></li>)}</ul> : <p className="text-mute">Checked. Nothing raised the score.</p>}
                {!d.missing && <p className="mt-2 text-[12.5px] text-mute">Scores {d.score} of 100, weighted {pct(d.effective_weight)}.</p>}
              </div>
            </details>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] text-mute">{risk.note} Model {risk.model_version}.</p>
    </div>
  )
}
