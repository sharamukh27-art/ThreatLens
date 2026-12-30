import { useMutation } from '@tanstack/react-query'
import { useEffect } from 'react'
import { RECORDED } from '@/api/client'
import * as investigations from '@/api/investigations'
import { stamp } from '@/lib/format'
import { Failure, Loading, Overlay, Refs, toastError } from './ui'

const BASIS = { verified: 'Verified here', third_party: 'Third-party claim', inference: 'Derived' }
function save(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function ReportDialog({ id, onClose }: { id: string | null; onClose(): void }) {
  const make = useMutation({ mutationFn: investigations.report })
  const pdf = useMutation({ mutationFn: investigations.reportPdf, onSuccess: (b, rid) => save(b, `threatlens-report-${rid.slice(0, 8)}.pdf`), onError: toastError })
  useEffect(() => { if (id) make.mutate(id) }, [id])
  const r = make.data
  return (
    <Overlay open={!!id} onClose={onClose} title="Investigation report" wide>
      {make.error ? <Failure error={make.error} /> : !r || make.isPending ? <Loading rows={6} label="Writing the report" /> : (
        <article>
          <p className="value text-[16px]">{r.content.title.replace('Investigation report: ', '')}</p>
          <p className="mt-1 text-[13px] text-mute">Generated {stamp(r.content.generated_at)}. SHA-256 <span className="value">{r.sha256.slice(0, 24)}…</span></p>
          {!RECORDED && <div className="mt-4 flex gap-2"><button className="btn btn-hot" disabled={pdf.isPending} onClick={() => pdf.mutate(r.id)}>{pdf.isPending ? 'Preparing' : 'Download PDF'}</button><button className="btn btn-line" onClick={() => save(new Blob([JSON.stringify(r.content, null, 2)], { type: 'application/json' }), `threatlens-report-${r.id.slice(0, 8)}.json`)}>Download JSON</button></div>}
          {r.content.sections.map((s) => <section key={s.number} className="mt-7"><h3 className="mb-3 text-[17px]">{s.title}</h3><ul className="space-y-3">{s.items.map((i, n) => <li key={n} className="text-[14px]"><p className="[overflow-wrap:anywhere]">{i.text}</p><p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-mute">{BASIS[i.basis]}<Refs codes={i.evidence} max={3} /></p></li>)}</ul></section>)}
        </article>
      )}
    </Overlay>
  )
}
