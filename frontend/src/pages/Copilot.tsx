import { useMutation, useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import * as intel from '@/api/intelligence'
import * as investigations from '@/api/investigations'
import type { CopilotAnswer } from '@/api/types'
import { play } from '@/audio/engine'
import { IndicatorPicker, useFocus } from '@/components/IndicatorPicker'
import { PageHead } from '@/components/Shell'
import { Cell, Empty, Failure, Loading, Panel, Refs, RiskColumn, VerdictMark } from '@/components/ui'
import { plural } from '@/lib/format'

const ASK = ['Why was this indicator classified this way?', 'Which related indicators deserve further investigation?', 'What evidence supports this risk score?', 'Are there conflicting intelligence sources?', 'What patterns appear in the historical observations?', 'What defensive checks should be performed?']
const BASIS = { verified: { t: 'Recorded by your organisation', s: 'solid', c: '#62d99b' }, third_party: { t: 'Claimed by a source', s: 'lit', c: '#c9c5bf' }, inference: { t: 'Derived', s: 'slit', c: '#ff8a32' } } as const

function Finding({ a }: { a: CopilotAnswer }) {
  return (
    <article>
      <h3 className="text-[20px]">{a.question}</h3>
      {a.notice && <p className="mt-2 text-[13px] text-warn">{a.notice}</p>}
      <ol className="mt-4 space-y-px">{a.claims.map((c, i) => <motion.li key={i} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.09 }} className="grid gap-x-5 gap-y-2 bg-base p-4 md:grid-cols-[1fr_210px]"><p className="text-[15px] [overflow-wrap:anywhere]">{c.text}</p><div className="space-y-2 text-[12.5px] text-mute"><span className="flex items-center gap-2"><Cell state={BASIS[c.basis].s} color={BASIS[c.basis].c} size={10} />{BASIS[c.basis].t}</span><Refs codes={c.refs} max={4} /></div></motion.li>)}</ol>
      <p className="mt-3 max-w-[80ch] text-[13px] text-mute">{a.uncertainty} {plural(a.records_searched, 'record')} searched. {a.mode === 'llm' ? `Written by ${a.model}.` : a.mode === 'rules' ? 'Composed by rules, without a language model.' : ''}</p>
    </article>
  )
}

export default function Copilot() {
  const focus = useFocus()
  const [q, setQ] = useState(''), [log, setLog] = useState<CopilotAnswer[]>([])
  const detail = useQuery({ queryKey: ['indicator', focus.id], queryFn: () => intel.detail(focus.id!), enabled: !!focus.id })
  const inv = detail.data?.latest_investigation_id
  const ask = useMutation({ mutationFn: (text: string) => investigations.ask(inv!, text), onSuccess: (a) => { setLog((l) => [a, ...l]); setQ(''); play('confirm') }, onError: () => play('error') })
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { setLog([]); ask.reset() }, [focus.id])
  const send = (t: string) => { if (!t.trim() || ask.isPending) return; play('scan'); ask.mutate(t.trim()); top.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }
  return (
    <div>
      <PageHead path="/copilot"><IndicatorPicker value={focus.id} onChange={focus.set} label="Investigation" /></PageHead>
      {focus.none ? <Empty title="No investigations yet" /> : detail.error ? <Failure error={detail.error} /> : !detail.data ? <Loading rows={6} /> : (
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <div className="min-w-0 space-y-4" ref={top}>
            <Panel>
              {inv ? <form onSubmit={(e: FormEvent) => { e.preventDefault(); send(q) }}><label htmlFor="ask" className="mb-1.5 block text-[13px] text-mute">Question</label><div className="flex flex-col gap-2 sm:flex-row"><input id="ask" className="field flex-1" maxLength={600} value={q} onChange={(e) => setQ(e.target.value)} placeholder="What do you want to know about this indicator?" /><button className="btn btn-hot" disabled={!q.trim() || ask.isPending}>{ask.isPending ? 'Reading evidence' : 'Ask'}</button></div><div className="mt-3 flex flex-wrap gap-1.5">{ASK.map((s) => <button type="button" key={s} disabled={ask.isPending} onClick={() => send(s)} className="min-h-9 bg-line px-3 py-1.5 text-left text-[13px] text-ink/85 hover:bg-line2">{s}</button>)}</div></form> : <Empty title="Investigate this indicator first" action={<Link className="btn btn-hot" to={`/investigate?prefill=${encodeURIComponent(detail.data.value)}`}>Investigate</Link>}>The copilot answers from the records an investigation collects.</Empty>}
            </Panel>
            {ask.isPending && <div className="scanning slab p-6 text-mute" role="status">Searching the evidence for “{ask.variables}”</div>}
            {ask.error && <Failure error={ask.error} retry={() => send(ask.variables!)} />}
            {log.map((a, i) => <Panel key={log.length - i}><Finding a={a} /></Panel>)}
          </div>
          <aside className="space-y-4"><Panel title="In context"><p className="value text-[14px]">{detail.data.value}</p><div className="mt-3"><VerdictMark verdict={detail.data.classification} critical={detail.data.critical_confirmed} /></div><p className="mb-3 mt-5 font-display text-[44px] leading-none">{detail.data.risk_score ?? 'n/a'}</p><RiskColumn score={detail.data.risk_score} label={false} /><p className="mt-4 text-[13.5px] text-mute">{detail.data.disagreement.explanation}</p><p className="mt-3 text-[13.5px] text-mute">{plural(detail.data.observations.length, 'observation')} on record.</p></Panel><p className="px-1 text-[13px] text-mute">Answers use only this workspace's records. An answer cannot cite evidence that does not exist.</p></aside>
        </div>
      )}
    </div>
  )
}
