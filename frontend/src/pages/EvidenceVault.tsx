import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useRef, useState, type FormEvent } from 'react'
import * as evidence from '@/api/evidence'
import { IndicatorPicker } from '@/components/IndicatorPicker'
import { PageHead } from '@/components/Shell'
import { Bar, Cell, Empty, Failure, Field, Load, Overlay, Segments, toast, useInspector } from '@/components/ui'
import { day, pct, plural, stamp, words } from '@/lib/format'
import { canWrite, useSession } from '@/state/session'

export const Pager = ({ page, pages, set }: { page: number; pages: number; set(n: number): void }) => pages > 1 ? <div className="flex items-center justify-between p-4 text-[13px] text-mute"><button className="btn btn-line" disabled={page <= 1} onClick={() => set(page - 1)}>Previous</button>Page {page} of {pages}<button className="btn btn-line" disabled={page >= pages} onClick={() => set(page + 1)}>Next</button></div> : null

function AddEvidence({ open, onClose }: { open: boolean; onClose(): void }) {
  const qc = useQueryClient(), inspect = useInspector((s) => s.open)
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  const [f, setF] = useState({ type: 'analyst_note', summary: '', source_name: '', reference: '', observed_at: now })
  const [ind, setInd] = useState<string | null>(null)
  const m = useMutation({ mutationFn: () => evidence.create({ ...f, observed_at: new Date(f.observed_at).toISOString(), ...(ind && { indicator_id: ind }) }), onSuccess: (e) => { void qc.invalidateQueries({ queryKey: ['evidence-list'] }); toast(`${e.code} was hashed and stored.`); onClose(); inspect(e.code) } })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Overlay open={open} onClose={onClose} title="Record evidence"><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }}>
      <Field label="What was observed">{(id) => <textarea id={id} className="field min-h-24" required minLength={3} maxLength={2000} value={f.summary} onChange={set('summary')} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Source">{(id) => <input id={id} className="field" required minLength={2} value={f.source_name} onChange={set('source_name')} placeholder="Mail gateway log" />}</Field><Field label="Type">{(id) => <select id={id} className="field" value={f.type} onChange={set('type')}>{['analyst_note', 'log_entry', 'telemetry', 'screenshot_reference', 'external_report'].map((t) => <option key={t} value={t}>{words(t)}</option>)}</select>}</Field><Field label="Observed at (your time)">{(id) => <input id={id} type="datetime-local" className="field" required max={now} value={f.observed_at} onChange={set('observed_at')} />}</Field><Field label="Reference (optional)">{(id) => <input id={id} className="field" value={f.reference} onChange={set('reference')} />}</Field></div>
      <IndicatorPicker value={ind} onChange={setInd} label="Related indicator (optional)" />
      {m.error && <Failure error={m.error} />}<button className="btn btn-hot" disabled={m.isPending}>{m.isPending ? 'Storing' : 'Store evidence'}</button>
    </form></Overlay>
  )
}

function Audit() {
  const [page, setPage] = useState(1)
  const q = useQuery({ queryKey: ['audit', page], queryFn: () => evidence.audit(page), placeholderData: keepPreviousData })
  return <Load q={q} rows={8}>{(d) => <div><p className={`mb-4 flex items-center gap-3 px-4 py-3 text-[14px] ${d.chain.valid ? 'bg-ok/8' : 'bg-danger/12'}`}><Cell state={d.chain.valid ? 'lit' : 'solid'} color={d.chain.valid ? '#62d99b' : '#ff3939'} />{d.chain.valid ? `Chain intact. ${plural(d.chain.entries!, 'entry', 'entries')}, each sealed with the hash of the one before.` : `The chain breaks at entry ${d.chain.broken_at}. That entry or the one before it was altered.`}</p><div className="slab overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[13.5px]"><thead className="text-mute"><tr>{['#', 'When', 'Who', 'Action', 'Target', 'Hash'].map((h) => <th key={h} className="px-4 py-3 font-normal">{h}</th>)}</tr></thead><tbody>{d.items.map((a) => <tr key={a.seq} className="border-t border-line"><td className="px-4 py-2.5 font-tele text-[12px]">{a.seq}</td><td className="whitespace-nowrap px-4 text-mute">{stamp(a.at)}</td><td className="px-4">{a.actor}</td><td className="px-4">{a.action}</td><td className="value px-4 text-[12.5px]">{a.target}</td><td className="px-4 font-tele text-[11.5px] text-mute">{a.hash.slice(0, 12)}</td></tr>)}</tbody></table></div><Pager page={page} pages={d.pages} set={setPage} /></div>}</Load>
}

export default function EvidenceVault() {
  const user = useSession((s) => s.user), open = useInspector((s) => s.open)
  const [tab, setTab] = useState<'records' | 'audit'>('records'), [add, setAdd] = useState(false)
  const [q, setQ] = useState(''), [type, setType] = useState(''), [source, setSource] = useState(''), [page, setPage] = useState(1)
  const term = useDeferredValue(q.trim())
  useEffect(() => setPage(1), [term, type, source])
  const list = useQuery({ queryKey: ['evidence-list', term, type, source, page], queryFn: () => evidence.list({ q: term, type, source, page, page_size: 25 }), placeholderData: keepPreviousData })
  // Records that arrived since the page opened pulse once.
  const seen = useRef<Set<string> | null>(null)
  const isNew = (id: string) => !!seen.current && !seen.current.has(id)
  useEffect(() => { if (list.data && page === 1 && !term && !type && !source) { const s = seen.current ?? new Set<string>(); list.data.items.forEach((i) => s.add(i.id)); seen.current = s } }, [list.data])
  return (
    <div>
      <PageHead path="/evidence"><div className="flex flex-wrap items-center justify-between gap-3"><Segments label="View" value={tab} onChange={setTab} options={[{ value: 'records', label: 'Records' }, { value: 'audit', label: 'Audit chain' }]} />{canWrite(user) && <button className="btn btn-hot" onClick={() => setAdd(true)}>Record evidence</button>}</div></PageHead>
      {tab === 'audit' ? <Audit /> : <>
        <div className="mb-4 grid gap-px sm:grid-cols-[1fr_200px_260px]"><input type="search" aria-label="Search evidence" placeholder="Summary, EV- code or hash" className="field" value={q} onChange={(e) => setQ(e.target.value)} /><select aria-label="Type" className="field" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{list.data?.facets.types.map((t) => <option key={t} value={t}>{words(t)}</option>)}</select><select aria-label="Source" className="field" value={source} onChange={(e) => setSource(e.target.value)}><option value="">All sources</option>{list.data?.facets.sources.map((s) => <option key={s}>{s}</option>)}</select></div>
        <Load q={list} rows={8} empty={(d) => !d.items.length && <Empty title={term || type || source ? 'No records match' : 'The vault is empty'}>{!(term || type || source) && 'Investigations store what each source said here.'}</Empty>}>{(d) => (
          <div className="slab"><p className="px-4 pt-4 text-[13px] text-mute">{plural(d.total, 'record')}</p><ul>{d.items.map((e) => <li key={e.id} className={`border-t border-line first:border-0 ${isNew(e.id) ? 'scanning' : ''}`}><button onClick={() => open(e.code)} className="row-link grid w-full gap-x-5 gap-y-1 px-4 py-3 text-left lg:grid-cols-[110px_110px_1fr_230px_110px]"><span className="font-tele text-[12.5px] text-glow">{e.code}</span><span className="text-[13px] text-mute">{day(e.observed_at)}</span><span className="min-w-0 text-[14px] [overflow-wrap:anywhere]">{e.summary}</span><span className="text-[13px] text-mute">{e.source}</span><span className="hidden items-center gap-2 text-[12.5px] text-mute lg:flex" title="Source reliability"><span className="w-12"><Bar value={e.reliability} color="#c9c5bf" /></span>{pct(e.reliability)}</span></button></li>)}</ul><Pager page={page} pages={d.pages} set={setPage} /></div>)}</Load>
      </>}
      {add && <AddEvidence open onClose={() => setAdd(false)} />}
    </div>
  )
}
