import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom'
import { create } from 'zustand'
import { RECORDED } from '@/api/client'
import { streamActivity } from '@/api/stream'
import type { Activity } from '@/api/types'
import { play } from '@/audio/engine'
import { GROUPS, MODULES } from '@/lib/nav'
import { useSession } from '@/state/session'
import { CommandBar } from './CommandBar'
import { EvidenceInspector } from './EvidenceInspector'
import { Wordmark, Mark } from './Logo'
import { Relief } from './Relief'
import { Settings, SoundToggle } from './Settings'
import { Cell, Overlay } from './ui'

/** Connection state of the live activity stream, plus a counter that visuals react to. */
export const useLive = create<{ live: boolean; beat: number; latest: Activity | null }>(() => ({ live: false, beat: 0, latest: null }))

function useActivityStream() {
  const qc = useQueryClient()
  useEffect(() => streamActivity((a) => {
    useLive.setState((s) => ({ beat: s.beat + 1, latest: a }))
    qc.setQueryData<Activity[]>(['activity'], (old) => (old ? [a, ...old.filter((x) => x.id !== a.id)].slice(0, 40) : old))
    void qc.invalidateQueries({ queryKey: ['overview'] })
    if (a.kind === 'relationship_discovered' || a.kind === 'investigation_completed') void qc.invalidateQueries({ queryKey: ['graph'] })
  }, (live) => useLive.setState({ live })), [qc])
}

const Nav = ({ onGo }: { onGo?(): void }) => (
  <nav aria-label="Modules" className="space-y-5">
    {GROUPS.map((g) => (
      <div key={g}>
        <div className="mb-1 px-3 text-[12px] text-[#7f7f85]">{g}</div>
        {MODULES.filter((m) => m.group === g).map((m) => (
          <NavLink key={m.path} to={m.path} onClick={() => { play('open'); onGo?.() }} className={({ isActive }) => `group flex min-h-11 items-center gap-3 px-3 text-[14px] transition-colors lg:min-h-9 ${isActive ? 'bg-line text-ink' : 'text-mute hover:text-ink'}`}>
            {({ isActive }) => <><Cell state={isActive ? 'lit' : 'off'} color="#ff5a1f" size={10} />{m.short}</>}
          </NavLink>
        ))}
      </div>
    ))}
  </nav>
)

export function Shell() {
  useActivityStream()
  const { user, signOut } = useSession()
  const loc = useLocation(), nav = useNavigate(), outlet = useOutlet()
  const [cmd, setCmd] = useState(false), [menu, setMenu] = useState(false), [prefs, setPrefs] = useState(false)
  const mod = MODULES.find((m) => loc.pathname.startsWith(m.path)) ?? MODULES[0]
  useEffect(() => { document.title = `${mod.short} · ThreatLens by Shar`; window.scrollTo(0, 0) }, [loc.pathname, mod])
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName))) { e.preventDefault(); setCmd(true) } }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [])
  const leave = () => void signOut().then(() => nav('/'))
  return (
    <div className="min-h-dvh lg:pl-[212px]">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:bg-signal focus:px-4 focus:py-2 focus:text-void">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[212px] flex-col overflow-y-auto bg-base px-3 py-5 lg:flex">
        <Link to="/" className="mb-7 px-2" aria-label="ThreatLens by Shar, opening page"><Wordmark /></Link>
        <Nav />
        <div className="mt-auto pt-6 text-[13px]"><div className="px-3"><div className="truncate">{user?.name}</div><div className="truncate text-mute">{user?.organisation.name}, <span className="capitalize">{user?.role}</span></div></div><button className="btn btn-quiet !min-h-9 !px-3" onClick={leave}>Sign out</button></div>
      </aside>
      <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-3 bg-void/90 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3 text-[13px]"><Link to="/" className="lg:hidden" aria-label="Opening page"><Mark /></Link><ol aria-label="Breadcrumb" className="hidden items-center gap-2 text-mute sm:flex"><li>{mod.group}</li><li aria-hidden>/</li><li className={loc.pathname === mod.path ? 'text-ink' : ''}>{loc.pathname === mod.path ? mod.short : <Link to={mod.path}>{mod.short}</Link>}</li>{loc.pathname !== mod.path && <><li aria-hidden>/</li><li className="text-ink">Case</li></>}</ol></div>
        <div className="flex items-center gap-1">
          {user?.organisation.is_demo && <span title="Reserved names and documentation address ranges only" className="mr-1 flex items-center gap-2 whitespace-nowrap bg-ice/10 px-2.5 py-1 text-[12px] text-ice"><Cell state="slit" color="#62d8e8" size={9} />{RECORDED ? 'Recorded demo' : 'Synthetic data'}</span>}
          <button onClick={() => setCmd(true)} className="btn btn-quiet !min-h-11" aria-label="Search and commands"><span className="hidden sm:inline">Search</span><kbd className="bg-line px-1.5 py-0.5 font-tele text-[11px] text-ink">/</kbd></button>
          <SoundToggle compact />
          <button className="btn btn-quiet !hidden !min-h-11 sm:!inline-flex" onClick={() => setPrefs(true)}>Settings</button>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="relative px-4 pb-28 pt-6 outline-none sm:px-6 lg:pb-16">
        <Relief seed={mod.seed} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={loc.pathname} className="relative mx-auto max-w-[1480px]" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}>{outlet}</motion.div>
        </AnimatePresence>
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 bg-base pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_#232327] lg:hidden">
        {['/overview', '/investigate', '/graph', '/incidents'].map((p) => { const m = MODULES.find((x) => x.path === p)!; return <NavLink key={p} to={p} className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-1.5 text-[11.5px] ${isActive ? 'text-ink' : 'text-mute'}`}>{({ isActive }) => <><Cell state={isActive ? 'lit' : 'off'} size={12} />{p === '/graph' ? 'Graph' : m.short}</>}</NavLink> })}
        <button onClick={() => setMenu(true)} className="flex min-h-14 flex-col items-center justify-center gap-1.5 text-[11.5px] text-mute"><Cell state="slit" color="#9b9b9f" />More</button>
      </nav>
      <Overlay open={menu} onClose={() => setMenu(false)} title="Modules" side><Nav onGo={() => setMenu(false)} /><div className="mt-6 flex flex-wrap gap-2"><button className="btn btn-line" onClick={() => { setMenu(false); setPrefs(true) }}>Sound and motion</button><button className="btn btn-line" onClick={leave}>Sign out</button></div></Overlay>
      <CommandBar open={cmd} onClose={() => setCmd(false)} />
      <Settings open={prefs} onClose={() => setPrefs(false)} />
      <EvidenceInspector />
    </div>
  )
}

export function PageHead({ path, children }: { path: string; children?: ReactNode }) {
  const m = MODULES.find((x) => x.path === path)!
  return <header className="mb-7"><h1 className="text-[clamp(30px,4.4vw,52px)] font-medium leading-[1.02]">{m.name}</h1><p className="mt-2 max-w-[60ch] text-mute">{m.about}</p>{children && <div className="mt-5">{children}</div>}</header>
}
