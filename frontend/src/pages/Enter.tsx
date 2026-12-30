import { useMutation, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import * as auth from '@/api/auth'
import { RECORDED } from '@/api/client'
import type { Session } from '@/api/types'
import { play } from '@/audio/engine'
import { Wordmark } from '@/components/Logo'
import { Relief } from '@/components/Relief'
import { Failure, Field, Segments } from '@/components/ui'
import { useSession } from '@/state/session'

export default function Enter() {
  const nav = useNavigate(), [params] = useSearchParams()
  const { accept, status } = useSession()
  const [mode, setMode] = useState<'in' | 'new'>('in')
  const [f, setF] = useState({ email: '', password: '', name: '', organisation: '' })
  const health = useQuery({ queryKey: ['health'], queryFn: auth.health, retry: 0 })
  // Only paths inside the app are accepted as a return target.
  const next = params.get('next'), to = next?.startsWith('/') && !next.startsWith('//') ? next : '/overview'
  const done = { onSuccess: (s: Session) => { play('impact'); accept(s); nav(to, { replace: true }) }, onError: () => play('error') }
  const submit = useMutation({ mutationFn: () => (mode === 'in' ? auth.login(f.email, f.password) : auth.register(f)), ...done })
  const demo = useMutation({ mutationFn: auth.demo, ...done })
  if (status === 'in') return <Navigate to={to} replace />
  const text = (k: keyof typeof f, label: string, type: string, auto: string, hint?: string) => <Field label={label} hint={hint}>{(id) => <input id={id} className="field" type={type} required autoComplete={auto} minLength={k === 'password' && mode === 'new' ? 12 : undefined} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>
  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-10">
      <Relief seed={41} />
      <main className="relative w-full max-w-[940px]">
        <Link to="/?skip" className="mb-10 inline-block"><Wordmark /></Link>
        <h1 className="sr-only">Sign in to ThreatLens</h1>
        {health.error ? <div className="mb-6"><Failure error={health.error} retry={() => void health.refetch()} /></div> : null}
        <div className={`grid gap-4 ${RECORDED ? '' : 'md:grid-cols-2'}`}>
          <section className="flex flex-col justify-between gap-8 bg-signal p-7 text-[#120603]">
            <div><h2 className="text-[32px] leading-[1.04]">Open the demo workspace</h2><p className="mt-3 max-w-[44ch] text-[15px]">Three incidents, 32 indicators and one lead nobody has looked at yet. All data is synthetic{RECORDED ? '. This preview replays answers recorded from the real backend, so new submissions and edits are off.' : ' and every result comes from the real engines.'}</p></div>
            <div><button className="btn w-full bg-[#120603] text-ink hover:bg-[#2b1008] sm:w-auto" disabled={demo.isPending || health.data?.demo_available === false} onClick={() => demo.mutate()}>{demo.isPending ? 'Opening' : 'Enter demo workspace'}</button>{health.data?.demo_available === false && <p className="mt-3 text-[13px]">Not seeded on this server. Run the seed command from the README.</p>}{demo.error && <p role="alert" className="mt-3 text-[13px]">{demo.error.message}</p>}</div>
          </section>
          {!RECORDED && (
            <section className="slab p-7">
              <Segments label="Account" value={mode} onChange={(m) => { setMode(m); submit.reset() }} options={[{ value: 'in', label: 'Sign in' }, { value: 'new', label: 'Create workspace' }]} />
              <form className="mt-5 space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); submit.mutate() }}>
                {mode === 'new' && <>{text('organisation', 'Organisation', 'text', 'organization')}{text('name', 'Your name', 'text', 'name')}</>}
                {text('email', 'Email', 'email', 'email')}
                {text('password', 'Password', 'password', mode === 'in' ? 'current-password' : 'new-password', mode === 'new' ? 'At least 12 characters.' : undefined)}
                {submit.error && <Failure error={submit.error} />}
                <button className="btn btn-line w-full" disabled={submit.isPending}>{submit.isPending ? 'Checking' : mode === 'in' ? 'Sign in' : 'Create workspace'}</button>
              </form>
            </section>
          )}
        </div>
      </main>
    </div>
  )
}
