import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import * as auth from '@/api/auth'
import * as incidents from '@/api/incidents'
import * as investigations from '@/api/investigations'
import * as intel from '@/api/intelligence'
import * as sim from '@/api/simulation'
import type { IncidentDetail, IncidentStatus, Severity } from '@/api/types'
import { IndicatorPicker } from '@/components/IndicatorPicker'
import { ReportDialog } from '@/components/ReportDialog'
import { PageHead } from '@/components/Shell'
import { Cell, Empty, Failure, Field, Load, Loading, Overlay, Panel, Refs, Segments, SeverityMark, toast, toastError, VerdictMark } from '@/components/ui'
import { ago, day, middle, plural, stamp, words } from '@/lib/format'
import { canWrite, useSession } from '@/state/session'

const STATUS: IncidentStatus[] = ['open', 'investigating', 'contained', 'closed'], SEVERITY: Severity[] = ['low', 'medium', 'high', 'critical']

function NewIncident({ open, onClose, seed }: { open: boolean; onClose(): void; seed: string | null }) {
  const nav = useNavigate(), qc = useQueryClient()
  const [f, setF] = useState({ title: '', description: '', severity: 'medium' as Severity }), [ind, setInd] = useState<string | null>(seed)
  const m = useMutation({ mutationFn: () => incidents.create({ ...f, indicator_ids: ind ? [ind] : [] }), onSuccess: (i) => { void qc.invalidateQueries({ queryKey: ['incidents'] }); toast(`${i.code} opened.`); nav(`/incidents/${i.id}`) } })
  return <Overlay open={open} onClose={onClose} title="Open incident"><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }}><Field label="Title">{(id) => <input id={id} data-autofocus className="field" required minLength={3} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field><Field label="What happened">{(id) => <textarea id={id} className="field min-h-24" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field><div><p className="mb-1.5 text-[13px] text-mute">Severity</p><Segments label="Severity" value={f.severity} onChange={(severity) => setF({ ...f, severity })} options={SEVERITY.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} /></div><IndicatorPicker value={ind} onChange={setInd} label="Indicator (optional)" />{m.error && <Failure error={m.error} />}<button className="btn btn-hot" disabled={m.isPending}>{m.isPending ? 'Opening' : 'Open incident'}</button></form></Overlay>
}

export function Incidents() {
  const [params, setParams] = useSearchParams(), user = useSession((s) => s.user)
  const [status, setStatus] = useState<'' | IncidentStatus>('')
  const q = useQuery({ queryKey: ['incidents', status], queryFn: () => incidents.list({ status, page_size: 100 }) })
  const creating = params.has('new')
  return (
    <div>
      <PageHead path="/incidents"><div className="flex flex-wrap items-center justify-between gap-3"><Segments label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, ...STATUS.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))]} />{canWrite(user) && <button className="btn btn-hot" onClick={() => setParams({ new: '' })}>Open incident</button>}</div></PageHead>
      <Load q={q} rows={5} empty={(d) => !d.items.length && <Panel><Empty title={status ? `No ${status} incidents` : 'No incidents'} /></Panel>}>{(d) => <ul className="space-y-px">{d.items.map((i) => <li key={i.id}><Link to={`/incidents/${i.id}`} className="slab row-link grid gap-x-6 gap-y-2 p-5 md:grid-cols-[90px_1fr_120px_130px_140px] md:items-center"><span className="font-tele text-[13px] text-mute">{i.code}</span><span className="min-w-0"><span className="font-display text-[18px]">{i.title}</span><span className="block text-[13px] text-mute">{plural(i.indicator_count ?? 0, 'indicator')}, {i.assignee ? `assigned to ${i.assignee}` : 'unassigned'}</span></span><SeverityMark severity={i.severity} /><span className="text-[14px] capitalize">{i.status}</span><span className="text-[13px] text-mute">Opened {day(i.created_at)}</span></Link></li>)}</ul>}</Load>
      {creating && <NewIncident open seed={params.get('new') || null} onClose={() => setParams({})} />}
    </div>
  )
}

function AddEvent({ inc, onClose }: { inc: IncidentDetail; onClose(): void }) {
  const qc = useQueryClient(), now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  const types = useQuery({ queryKey: ['event-types'], queryFn: investigations.eventTypes }), assets = useQuery({ queryKey: ['assets'], queryFn: sim.assets })
  const [f, setF] = useState({ occurred_at: now, type: 'note', title: '', severity: 2, status: 'observed', indicator_id: '', asset_id: '' })
  const m = useMutation({ mutationFn: () => incidents.addEvent(inc.id, { ...f, occurred_at: new Date(f.occurred_at).toISOString(), indicator_id: f.indicator_id || undefined, asset_id: f.asset_id || undefined }), onSuccess: (r) => { for (const k of ['incident', 'reconstruction', 'evidence-list']) void qc.invalidateQueries({ queryKey: [k] }); toast(`Event saved with evidence ${r.evidence}.`); onClose() } })
  return <Overlay open onClose={onClose} title="Add event"><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }}><Field label="What happened">{(id) => <input id={id} data-autofocus className="field" required minLength={3} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field><div className="grid gap-4 sm:grid-cols-2"><Field label="When (your time)">{(id) => <input id={id} type="datetime-local" className="field" required max={now} value={f.occurred_at} onChange={(e) => setF({ ...f, occurred_at: e.target.value })} />}</Field><Field label="Type">{(id) => <select id={id} className="field" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{(types.data ?? ['note']).map((t) => <option key={t} value={t}>{words(t)}</option>)}</select>}</Field><Field label="Indicator">{(id) => <select id={id} className="field" value={f.indicator_id} onChange={(e) => setF({ ...f, indicator_id: e.target.value })}><option value="">None</option>{inc.indicators.map((i) => <option key={i.id} value={i.id}>{middle(i.value, 50)}</option>)}</select>}</Field><Field label="Asset">{(id) => <select id={id} className="field" value={f.asset_id} onChange={(e) => setF({ ...f, asset_id: e.target.value })}><option value="">None</option>{assets.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field><Field label="Severity, 1 to 5">{(id) => <input id={id} type="number" min={1} max={5} className="field" value={f.severity} onChange={(e) => setF({ ...f, severity: +e.target.value })} />}</Field><Field label="Certainty">{(id) => <select id={id} className="field" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="observed">Observed</option><option value="unconfirmed">Unconfirmed</option></select>}</Field></div>{m.error && <Failure error={m.error} />}<button className="btn btn-hot" disabled={m.isPending}>Save event</button></form></Overlay>
}

export function IncidentPage() {
  const { id = '' } = useParams(), qc = useQueryClient(), user = useSession((s) => s.user), edit = canWrite(user)
  const q = useQuery({ queryKey: ['incident', id], queryFn: () => incidents.one(id) })
  const people = useQuery({ queryKey: ['members'], queryFn: auth.members })
  const [note, setNote] = useState(''), [event, setEvent] = useState(false), [report, setReport] = useState<string | null>(null), [draft, setDraft] = useState<string | null>(null)
  const done = (d: IncidentDetail) => { qc.setQueryData(['incident', id], d); void qc.invalidateQueries({ queryKey: ['incidents'] }); void qc.invalidateQueries({ queryKey: ['overview'] }) }
  const change = useMutation({ mutationFn: (b: incidents.IncidentChange) => incidents.update(id, b), onSuccess: (d) => { done(d); setDraft(null); toast('Incident updated.') }, onError: toastError })
  const addNote = useMutation({ mutationFn: () => incidents.addNote(id, note.trim()), onSuccess: (d) => { done(d); setNote('') }, onError: toastError })
  const make = useMutation({ mutationFn: async () => { for (const i of q.data!.indicators) { const d = await intel.detail(i.id); if (d.latest_investigation_id) return d.latest_investigation_id } return null }, onSuccess: (v) => (v ? setReport(v) : toast('Investigate one of the linked indicators first.', true)), onError: toastError })
  useEffect(() => { if (q.data) document.title = `${q.data.code} · ThreatLens by Shar` }, [q.data])
  if (q.error) return <Failure error={q.error} retry={() => void q.refetch()} />
  const d = q.data
  if (!d) return <Loading rows={8} />
  const pick = (label: string, value: string, options: [string, string][], on: (v: string) => void) => <Field label={label}>{(fid) => <select id={fid} className="field capitalize" disabled={!edit || change.isPending} value={value} onChange={(e) => on(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
  return (
    <div className="space-y-4">
      <header className="mb-6"><p className="flex items-center gap-4 text-[13px]"><span className="font-tele">{d.code}</span><SeverityMark severity={d.severity} /></p><h1 className="mt-2 max-w-[24ch] text-[clamp(28px,4vw,50px)]">{d.title}</h1><div className="mt-5 flex flex-wrap gap-2"><Link className="btn btn-hot" to={`/reconstruction?case=${d.id}`}>Replay the timeline</Link>{edit && <button className="btn btn-line" onClick={() => setEvent(true)}>Add event</button>}{edit && <button className="btn btn-line" disabled={make.isPending || !d.indicators.length} onClick={() => make.mutate()}>Create report</button>}</div></header>
      <div className="grid gap-4 lg:grid-cols-[1fr_350px]">
        <div className="min-w-0 space-y-4">
          <Panel title="Summary" action={edit && draft === null && <button className="btn btn-quiet !min-h-9" onClick={() => setDraft(d.description)}>Edit</button>}>{draft === null ? <p className="max-w-[72ch]">{d.description || <span className="text-mute">No summary written.</span>}</p> : <div><textarea aria-label="Summary" className="field min-h-28" value={draft} onChange={(e) => setDraft(e.target.value)} /><div className="mt-2 flex gap-2"><button className="btn btn-hot" onClick={() => change.mutate({ description: draft })}>Save</button><button className="btn btn-quiet" onClick={() => setDraft(null)}>Cancel</button></div></div>}</Panel>
          <Panel title="Indicators">{d.indicators.length ? <ul>{d.indicators.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-2.5"><Link to={`/graph?i=${i.id}`} className="value min-w-0 text-[13.5px] hover:text-glow">{middle(i.value, 60)}</Link><span className="flex items-center gap-4"><VerdictMark verdict={i.classification} critical={i.critical_confirmed} /><span className="w-9 font-tele text-[13px]">{i.risk_score}</span>{edit && <button aria-label={`Unlink ${i.value}`} className="btn btn-quiet !min-h-9 !text-[13px]" onClick={() => change.mutate({ remove_indicator_ids: [i.id] })}>Unlink</button>}</span></li>)}</ul> : <Empty title="No indicators linked" />}{edit && <div className="mt-4"><IndicatorPicker value={null} onChange={(i) => change.mutate({ add_indicator_ids: [i] })} label="Link an indicator" /></div>}</Panel>
          <Panel title="Evidence" note={plural(d.evidence.length, 'record')}>{d.evidence.length ? <ul>{d.evidence.map((e) => <li key={e.id} className="grid grid-cols-[104px_1fr] gap-3 border-t border-line py-2.5 text-[14px]"><Refs codes={[e.code]} /><span className="min-w-0">{e.summary}<span className="block text-[12.5px] text-mute">{stamp(e.observed_at)}</span></span></li>)}</ul> : <Empty title="No evidence attached" />}</Panel>
        </div>
        <div className="space-y-4">
          <Panel title="Case"><div className="space-y-4">{pick('Status', d.status, STATUS.map((s) => [s, s]), (v) => change.mutate({ status: v as IncidentStatus }))}{pick('Severity', d.severity, SEVERITY.map((s) => [s, s]), (v) => change.mutate({ severity: v as Severity }))}{pick('Assigned to', d.assignee_id ?? '', [['', 'Nobody'], ...(people.data ?? []).map((p) => [p.id, p.name] as [string, string])], (v) => change.mutate({ assignee_id: v || null }))}<p className="text-[13px] text-mute">Opened {stamp(d.created_at)}{d.closed_at && <>. Closed {stamp(d.closed_at)}</>}</p></div></Panel>
          <Panel title="Notes">{edit && <form className="mb-4" onSubmit={(e) => { e.preventDefault(); if (note.trim()) addNote.mutate() }}><textarea aria-label="New note" className="field min-h-20" placeholder="Add what you checked or decided" value={note} onChange={(e) => setNote(e.target.value)} /><button className="btn btn-line mt-2" disabled={!note.trim() || addNote.isPending}>Add note</button></form>}<ul className="space-y-4">{d.notes.map((n) => <li key={n.id} className="text-[14px]">{n.body}<span className="mt-1 block text-[12.5px] text-mute">{n.author ?? 'Former member'}, {ago(n.at)}</span></li>)}{!d.notes.length && <li className="text-[14px] text-mute">No notes yet.</li>}</ul></Panel>
          <Panel title="History"><ol className="space-y-3">{d.history.map((h, i) => <li key={i} className="flex gap-3 text-[13.5px]"><span className="mt-1"><Cell state="off" size={10} /></span><span>{h.actor ?? 'System'}: {words(h.action.replace('incident.', ''))}<span className="block text-[12.5px] text-mute">{stamp(h.at)}</span></span></li>)}{!d.history.length && <li className="text-[14px] text-mute">No changes recorded since this case was imported.</li>}</ol></Panel>
        </div>
      </div>
      {event && <AddEvent inc={d} onClose={() => setEvent(false)} />}
      <ReportDialog id={report} onClose={() => setReport(null)} />
    </div>
  )
}
