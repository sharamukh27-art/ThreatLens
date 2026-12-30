import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import * as evidence from '@/api/evidence'
import { pct, stamp, words } from '@/lib/format'
import { Bar, Cell, Certainty, Load, Overlay, Refs, useInspector } from './ui'

export function EvidenceInspector() {
  const { code, close } = useInspector()
  const q = useQuery({ queryKey: ['evidence', code], queryFn: () => evidence.one(code!), enabled: !!code })
  return (
    <Overlay side open={!!code} onClose={close} title={<span className="font-tele text-[15px]">{code}</span>}>
      <Load q={q} rows={6}>{(e) => (
        <div className="space-y-6">
          <p className="text-[16px]">{e.summary}</p>
          <div className={`flex items-start gap-3 p-4 ${e.integrity.valid ? 'bg-ok/8' : 'bg-danger/12'}`}>
            <span className="mt-1"><Cell state={e.integrity.valid ? 'lit' : 'solid'} color={e.integrity.valid ? '#62d99b' : '#ff3939'} size={14} /></span>
            <div className="min-w-0"><p className="text-[14px]">{e.integrity.valid ? 'Integrity verified. The record hashes to its stored value.' : 'Integrity check failed. This record changed after it was collected.'}</p><p className="value mt-1 text-[11.5px] text-mute">SHA-256 {e.integrity.recomputed}</p></div>
          </div>
          <dl className="grid grid-cols-[120px_1fr] gap-y-2.5 text-[14px]">
            <dt className="text-mute">Source</dt><dd>{e.source}{e.synthetic && <span className="text-mute"> (synthetic)</span>}</dd>
            <dt className="text-mute">Type</dt><dd className="capitalize">{words(e.type)}</dd>
            <dt className="text-mute">Observed</dt><dd>{stamp(e.observed_at)}</dd>
            <dt className="text-mute">Collected</dt><dd>{stamp(e.collected_at)}</dd>
            {e.reference && <><dt className="text-mute">Reference</dt><dd className="value">{e.reference}</dd></>}
            <dt className="text-mute">Reliability</dt><dd className="flex items-center gap-3"><span className="w-24"><Bar value={e.reliability} color="#c9c5bf" /></span>{pct(e.reliability)}</dd>
            <dt className="text-mute">Confidence</dt><dd className="flex items-center gap-3"><span className="w-24"><Bar value={e.confidence} color="#c9c5bf" /></span>{pct(e.confidence)}</dd>
            {e.indicator && <><dt className="text-mute">Indicator</dt><dd><Link onClick={close} className="value text-glow hover:underline" to={`/graph?i=${e.indicator.id}`}>{e.indicator.value}</Link></dd></>}
            {e.incident && <><dt className="text-mute">Incident</dt><dd><Link onClick={close} className="text-glow hover:underline" to={`/incidents/${e.incident.id}`}>{e.incident.code}: {e.incident.title}</Link></dd></>}
          </dl>
          <section><h3 className="mb-2 text-[15px]">Conclusions this record supports</h3>{e.supports.length ? <ul className="space-y-3">{e.supports.map((s) => <li key={s.id} className="text-[14px]"><div className="mb-1 flex items-center gap-2"><Certainty label={s.status} /><span className="tele text-mute">{pct(s.confidence)}</span></div>{s.text}</li>)}</ul> : <p className="text-[14px] text-mute">No relationship depends on it. It may still contribute to a risk score.</p>}</section>
          {e.corroborating.length > 0 && <section><h3 className="mb-2 text-[15px]">Other sources that agree</h3><ul className="space-y-2">{e.corroborating.map((c) => <li key={c.code} className="flex items-start gap-2 text-[14px]"><Refs codes={[c.code]} /><span>{c.source}: {c.summary}</span></li>)}</ul></section>}
          <section><h3 className="mb-2 text-[15px]">Original record</h3><pre className="value max-h-72 overflow-auto bg-base p-4 text-[12px] whitespace-pre-wrap">{JSON.stringify(e.payload, null, 2)}</pre></section>
        </div>
      )}</Load>
    </Overlay>
  )
}
