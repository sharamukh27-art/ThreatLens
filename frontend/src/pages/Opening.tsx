import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { play } from '@/audio/engine'
import { Wordmark } from '@/components/Logo'
import { SoundToggle } from '@/components/Settings'
import { useReduced, usePrefs } from '@/state/prefs'
import { useSession } from '@/state/session'
import { detectTier, hasWebGL } from '@/three/quality'
import { SETTLED, START, type Stage } from '@/three/stage'

const OpeningScene = lazy(() => import('@/three/OpeningScene').then((m) => ({ default: m.OpeningScene })))
gsap.registerPlugin(ScrollTrigger)

const CHAPTERS = [
  { title: 'The digital world is never silent.', body: 'Every threat leaves a signal: a reused certificate, a moved address, a name that imitates another. ThreatLens collects those signals and keeps the record of where each one came from.' },
  { title: 'One indicator opens the network.', body: 'Submit a suspicious domain. The correlation engine follows shared certificates, hosting and reports to find links that no single source stated, and explains each one.' },
  { title: 'Every score shows its working.', body: 'Risk is built from five dimensions, each tied to evidence you can open and verify. When sources disagree, you see the disagreement instead of an average.' },
  { title: 'Look back. Look ahead. Test the defence.', body: 'Replay what was known on any past date, weigh what could happen next, and simulate a block before you make it.' },
]

export default function Opening() {
  const nav = useNavigate()
  const reduced = useReduced()
  const seen = usePrefs((s) => s.introSeen)
  const signedIn = useSession((s) => s.status === 'in')
  const tier = useMemo(detectTier, [])
  const gl = useMemo(hasWebGL, [])
  const jump = reduced || !gl || new URLSearchParams(location.search).has('skip')
  const stage = useMemo<Stage>(() => ({ ...(jump ? SETTLED : START) }), [])
  const [ready, setReady] = useState(!gl)
  const [phase, setPhase] = useState<'film' | 'brand' | 'leaving'>(jump ? 'brand' : 'film')
  const film = useRef<gsap.core.Timeline | null>(null)
  const root = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null)
  const onReady = useCallback(() => setReady(true), [])

  const settle = useCallback(() => { setPhase((p) => (p === 'film' ? 'brand' : p)); usePrefs.getState().set({ introSeen: true }) }, [])

  // The film. Four scenes on one timeline: void, signal, core, name.
  useEffect(() => {
    if (!ready || jump) return
    const t = gsap.timeline({ onComplete: settle })
    film.current = t
    if (import.meta.env.DEV) Object.assign(window, { __film: t, __stage: stage })
    t.to(stage, { sparks: 0.5, duration: 3, ease: 'power1.in' }, 0)
      .to(stage, { reveal: 1, duration: 6, ease: 'power2.inOut' }, 1.1)
      .to(stage, { wake: 170, duration: 12, ease: 'none' }, 1.6)
      .call(() => play('impact'), [], 2.2)
      .to(stage, { cam: 1, duration: 14.5, ease: 'sine.inOut' }, 1.2)
      .call(() => play('sweep'), [], 5)
      .to(stage, { signal: 1, duration: 8, ease: 'power1.inOut' }, 5)
      .to(stage, { sparks: 1, duration: 6 }, 6)
      .to(stage, { core: 1, duration: 4.6, ease: 'power2.out' }, 11)
      .call(() => play('impact'), [], 11.4)
      .call(settle, [], 14.6)
    return () => { t.kill() }
  }, [ready, jump, stage, settle])

  const skip = useCallback(() => {
    film.current?.kill()
    gsap.to(stage, { ...SETTLED, duration: 1.3, ease: 'power3.out' })
    settle()
  }, [stage, settle])

  // Scrolling unlocks once the name is on screen.
  useEffect(() => {
    document.documentElement.style.overflow = phase === 'brand' ? '' : 'hidden'
    if (phase !== 'brand') return () => { document.documentElement.style.overflow = '' }
    const ctx = gsap.context(() => {
      gsap.to(stage, { scroll: 1, ease: 'none', immediateRender: false, scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom bottom', scrub: reduced ? true : 1.1 } })
      gsap.utils.toArray<HTMLElement>('[data-chapter]').forEach((el) => {
        if (reduced) return
        gsap.from(el.children, { y: 46, opacity: 0, duration: 1, stagger: 0.12, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 72%', toggleActions: 'play none none reverse' } })
      })
    }, root)
    let lenis: Lenis | null = null
    const tick = (t: number) => lenis?.raf(t * 1000)
    if (!reduced) { lenis = new Lenis({ lerp: 0.11 }); lenis.on('scroll', ScrollTrigger.update); gsap.ticker.add(tick) }
    return () => { ctx.revert(); gsap.ticker.remove(tick); lenis?.destroy(); document.documentElement.style.overflow = '' }
  }, [phase, reduced, stage])

  const enter = () => {
    const to = signedIn ? '/overview' : '/enter'
    if (reduced || !gl) return nav(to)
    setPhase('leaving')
    play('sweep')
    gsap.timeline({ onComplete: () => nav(to) }).to(stage, { dive: 1, duration: 1.5, ease: 'power3.in' }, 0).to(veil.current, { opacity: 1, duration: 0.55, ease: 'power2.in' }, 0.95)
  }

  return (
    <div ref={root} className="relative bg-void">
      <div className="fixed inset-0">{gl ? <Suspense fallback={null}><OpeningScene stage={stage} tier={tier} onReady={onReady} /></Suspense> : <div className="h-full bg-[radial-gradient(circle_at_50%_40%,#5a1c08,#070707_60%)]" />}</div>
      <div ref={veil} className="pointer-events-none fixed inset-0 z-30 bg-[radial-gradient(circle,#ffb15c,#ff5a1f_45%,#3a0f03)] opacity-0" />
      {!ready && <div role="status" className="fixed inset-x-0 bottom-10 z-20 text-center text-[14px] text-mute"><span className="ember">Preparing the environment</span></div>}

      <header className="fixed inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-4 sm:px-8">
        <span className={`transition-opacity duration-700 ${phase === 'film' ? 'opacity-0' : ''}`}><Wordmark /></span>
        <div className="flex items-center gap-2">
          <SoundToggle />
          {phase === 'film' ? <button onClick={skip} className="btn btn-line bg-void/60">{seen ? 'Skip' : 'Skip intro'}</button> : <button onClick={enter} className="btn btn-line bg-void/60">Enter</button>}
        </div>
      </header>

      <main className={phase === 'film' ? 'invisible' : ''} aria-hidden={phase === 'film'}>
        <section className="relative z-10 flex min-h-dvh flex-col items-center justify-end px-5 pb-[9vh] text-center">
          {phase !== 'film' && (
            <div className={`flex flex-col items-center transition-opacity duration-500 ${phase === 'leaving' ? 'opacity-0' : ''}`}>
              <h1 className="font-display text-[clamp(38px,8.4vw,124px)] font-medium leading-[0.92] tracking-[-0.045em] [text-shadow:0_2px_40px_#070707]">
                {['The invisible', 'has a pattern.'].map((l, i) => <span key={l} className="block overflow-hidden pb-[0.08em]"><span className="rise block" style={{ animationDuration: '1.1s', animationDelay: `${0.1 + i * 0.16}s` }}>{l}</span></span>)}
              </h1>
              <p className="rise mt-5 max-w-[58ch] [text-wrap:balance] text-[clamp(15px,1.5vw,19px)] text-ink/90 [text-shadow:0_1px_14px_#070707]" style={{ animationDelay: '0.55s' }}>Discover the connections. Understand the threat. See what comes next.</p>
              <div className="rise mt-8 flex flex-wrap justify-center gap-3" style={{ animationDelay: '0.75s' }}>
                <button onClick={enter} disabled={phase === 'leaving'} className="btn btn-hot !min-h-12 !px-7 !text-[15px]">Enter intelligence</button>
                <button onClick={() => document.getElementById('system')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })} className="btn btn-line !min-h-12 bg-void/60 !px-7 !text-[15px]">Explore the system</button>
              </div>
            </div>
          )}
        </section>
        <div id="system" className="relative z-10">
          {CHAPTERS.map((c, i) => (
            <section key={c.title} className={`flex min-h-dvh items-center px-5 sm:px-[7vw] ${i % 2 ? 'justify-end' : ''}`}>
              <div data-chapter className="max-w-[560px] bg-void/70 p-6 sm:bg-transparent sm:p-0">
                <h2 className="text-[clamp(32px,4.8vw,68px)] leading-[1] tracking-[-0.035em] [text-shadow:0_2px_30px_#070707]">{c.title}</h2>
                <p className="mt-5 text-[17px] leading-relaxed text-ink/90 [text-shadow:0_1px_14px_#070707]">{c.body}</p>
              </div>
            </section>
          ))}
          <section className="flex min-h-dvh flex-col items-center justify-center px-5 text-center">
            <div data-chapter className="flex flex-col items-center"><h2 className="text-[clamp(40px,8vw,116px)] leading-[0.94] tracking-[-0.045em] [text-shadow:0_2px_40px_#070707]">See beyond the signal.</h2><button onClick={enter} className="btn btn-hot mt-9 !min-h-12 !px-7 !text-[15px]">Enter intelligence</button></div>
          </section>
        </div>
      </main>
    </div>
  )
}
