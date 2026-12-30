import { animate, AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { ApiError } from '@/api/client'
import type { LinkStatus, Severity, Verdict } from '@/api/types'
import { play } from '@/audio/engine'
import { CRITICAL, pct, riskColor, VERDICT } from '@/lib/format'
import { useReduced } from '@/state/prefs'

/**
 * The cell is the product's status mark, taken from the terrain: a dark slab that is unlit, slit or fully lit.
 * Shape carries the state as well as colour.
 */
export function Cell({ state = 'lit', color = '#ff5a1f', size = 12, pulse }: { state?: 'off' | 'slit' | 'lit' | 'solid'; color?: string; size?: number; pulse?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden className={`shrink-0 ${pulse ? 'ember' : ''}`}>
      <rect width="12" height="12" fill={state === 'solid' ? color : '#2b2b30'} />
      {state === 'lit' && <rect x="3.5" y="3.5" width="5" height="5" fill={color} />}
      {state === 'slit' && <rect x="5" y="2" width="2" height="8" fill={color} />}
    </svg>
  )
}

export function VerdictMark({ verdict, critical }: { verdict: Verdict; critical?: boolean }) {
  const v = VERDICT[verdict]
  const state = verdict === 'malicious' ? (critical ? 'solid' : 'lit') : verdict === 'suspicious' ? 'slit' : verdict === 'benign' ? 'lit' : 'off'
  return <span className="inline-flex items-center gap-2 whitespace-nowrap text-[13px]"><Cell state={state} color={critical ? CRITICAL : v.color} />{critical ? 'Confirmed malicious' : v.label}</span>
}

const SEV: Record<Severity, { c: string; s: 'off' | 'slit' | 'lit' | 'solid' }> = { low: { c: '#9b9b9f', s: 'off' }, medium: { c: '#ffad42', s: 'slit' }, high: { c: '#ff5a1f', s: 'lit' }, critical: { c: CRITICAL, s: 'solid' } }
export const SeverityMark = ({ severity }: { severity: Severity }) => <span className="inline-flex items-center gap-2 text-[13px] capitalize"><Cell state={SEV[severity].s} color={SEV[severity].c} />{severity}</span>

const LINK: Record<string, string> = {
  OBSERVED: 'border-ink/40 text-ink', CORRELATED: 'border-amber/70 text-glow', INFERRED: 'border-dashed border-amber/60 text-amber', UNCONFIRMED: 'border-dotted border-mute text-mute',
  PREDICTION: 'border-dashed border-ice/70 text-ice', SIMULATED: 'border-dashed border-ice/70 text-ice',
}
/** Certainty label. The border style repeats what the word says: solid, dashed or dotted. */
export function Certainty({ label }: { label: LinkStatus | string }) {
  const l = label.toUpperCase()
  return <span className={`inline-block border px-1.5 py-px font-mono text-[10.5px] tracking-wider ${LINK[l] ?? LINK.UNCONFIRMED}`}>{l}</span>
}

export function Panel({ title, note, action, children, className = '', pad = true }: { title?: ReactNode; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`slab min-w-0 ${pad ? 'p-5 sm:p-6' : ''} ${className}`}>
      {(title || action) && (
        <header className={`flex items-start justify-between gap-4 ${pad ? 'mb-4' : 'p-5 sm:p-6'}`}>
          <div className="min-w-0"><h2 className="text-[17px]">{title}</h2>{note && <p className="mt-1 max-w-[64ch] text-[13px] text-mute">{note}</p>}</div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function Counter({ value, digits = 0 }: { value: number; digits?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const still = useReduced()
  useEffect(() => {
    const el = ref.current!
    if (still) { el.textContent = value.toFixed(digits); from.current = value; return }
    const c = animate(from.current, value, { duration: 0.9, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => { el.textContent = v.toFixed(digits); from.current = v } })
    return () => c.stop()
  }, [value, digits, still])
  return <span ref={ref} className="tabular-nums">{(still ? value : 0).toFixed(digits)}</span>
}

/** Risk as twenty slabs that light up to the score. Reads as a level even without colour. */
export function RiskColumn({ score, label = true }: { score: number | null; label?: boolean }) {
  const lit = score == null ? 0 : Math.round(score / 5)
  return (
    <div role="img" aria-label={score == null ? 'Risk not scored' : `Risk ${score} of 100`}>
      <div className="flex h-9 items-end gap-[3px]">
        {Array.from({ length: 20 }, (_, i) => <span key={i} className="w-full transition-[background-color,box-shadow] duration-500" style={{ height: `${35 + i * 3.4}%`, transitionDelay: `${i * 28}ms`, background: i < lit ? riskColor(i * 5 + 1) : '#242428', boxShadow: i === lit - 1 ? `0 0 14px ${riskColor(i * 5 + 1)}` : 'none' }} />)}
      </div>
      {label && <div className="mt-1.5 flex justify-between font-tele text-[11px] text-mute"><span>0</span><span>50</span><span>100</span></div>}
    </div>
  )
}

export function Bar({ value, color = '#ff5a1f', max = 1 }: { value: number; color?: string; max?: number }) {
  return <div className="h-1.5 w-full bg-[#242428]"><motion.div className="h-full" style={{ background: color }} initial={{ width: 0 }} animate={{ width: `${Math.min(100, (value / max) * 100)}%` }} transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }} /></div>
}

export function Loading({ label = 'Loading', rows = 3 }: { label?: string; rows?: number }) {
  return <div role="status" className="space-y-2.5"><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, i) => <div key={i} className="scanning h-9 bg-char" style={{ opacity: 1 - i * 0.22 }} />)}</div>
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 py-8"><Cell state="off" size={26} /><h3 className="text-[17px]">{title}</h3>{children && <div className="max-w-[56ch] text-[14px] text-mute">{children}</div>}{action}</div>
}

export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  const text = error instanceof ApiError ? error.message : 'Something unexpected happened. Try again.'
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-danger bg-danger/8 px-4 py-3 text-[14px]"><span>{text}</span>{retry && <button className="btn btn-line !min-h-9" onClick={retry}>Try again</button>}</div>
}

/** Loading, failure and empty handling for one query. */
export function Load<T>({ q, children, rows, empty }: { q: { data?: T; error: unknown; isPending: boolean; refetch(): unknown }; children(d: T): ReactNode; rows?: number; empty?: (d: T) => ReactNode | false }) {
  if (q.data === undefined) return q.error ? <Failure error={q.error} retry={() => void q.refetch()} /> : <Loading rows={rows} />
  return <>{empty?.(q.data) || children(q.data)}</>
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children(id: string): ReactNode }) {
  const id = useId()
  return <div><label htmlFor={id} className="mb-1.5 block text-[13px] text-mute">{label}</label>{children(id)}{hint && <p className="mt-1.5 text-[12.5px] text-mute">{hint}</p>}</div>
}

export function Segments<T extends string>({ options, value, onChange, label }: { options: { value: NoInfer<T>; label: string }[]; value: T; onChange(v: NoInfer<T>): void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto bg-base p-1">
      {options.map((o) => <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => { play('click'); onChange(o.value) }} className={`min-h-9 whitespace-nowrap px-3 text-[13px] transition-colors ${value === o.value ? 'bg-line2 text-ink' : 'text-mute hover:text-ink'}`}>{o.label}</button>)}
    </div>
  )
}

export function Overlay({ open, onClose, title, side, children, wide }: { open: boolean; onClose(): void; title: ReactNode; side?: boolean; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const back = document.activeElement as HTMLElement | null
    const el = box.current!
    const items = () => [...el.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex="0"]')].filter((x) => !x.hasAttribute('disabled') && x.offsetParent !== null)
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current() }
      if (e.key === 'Tab') {
        const f = items()
        if (!f.length) return
        const first = f[0], last = f[f.length - 1]
        if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    el.addEventListener('keydown', key)
    document.body.style.overflow = 'hidden'
    return () => { el.removeEventListener('keydown', key); document.body.style.overflow = ''; back?.focus?.() }
  }, [open])
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex">
          <motion.div className="absolute inset-0 bg-black/70" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div ref={box} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} tabIndex={-1}
            className={`relative flex flex-col bg-raised shadow-2xl outline-none ${side ? 'ml-auto h-full w-full max-w-[520px]' : `m-auto max-h-[92dvh] w-[calc(100%-24px)] ${wide ? 'max-w-3xl' : 'max-w-xl'}`}`}
            initial={side ? { x: 60, opacity: 0 } : { y: 16, opacity: 0 }} animate={{ x: 0, y: 0, opacity: 1 }} exit={side ? { x: 60, opacity: 0 } : { y: 10, opacity: 0 }} transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}>
            <div className="h-px w-full bg-gradient-to-r from-signal via-glow to-transparent" />
            <header className="flex items-center justify-between gap-4 px-5 py-3"><div className="min-w-0 truncate font-display text-[17px]">{title}</div><button className="btn btn-quiet !min-h-11" onClick={onClose}>Close</button></header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

/** The evidence inspector is global: any EV- code anywhere opens it. */
export const useInspector = create<{ code: string | null; open(c: string): void; close(): void }>((set) => ({ code: null, open: (code) => { play('open'); set({ code }) }, close: () => set({ code: null }) }))
export function Refs({ codes, max = 6 }: { codes: string[]; max?: number }) {
  const open = useInspector((s) => s.open)
  if (!codes.length) return null
  return <span className="inline-flex flex-wrap items-start gap-1.5 self-start">{codes.slice(0, max).map((c) => <button key={c} onClick={() => open(c)} title="Inspect this evidence" className="bg-line px-1.5 py-0.5 font-tele text-[11px] text-ink/80 hover:bg-signal hover:text-void">{c}</button>)}{codes.length > max && <span className="tele text-mute">+{codes.length - max}</span>}</span>
}

export const useToasts = create<{ list: { id: number; text: string; bad?: boolean }[]; add(text: string, bad?: boolean): void; drop(id: number): void }>((set, get) => ({
  list: [],
  add(text, bad) { const id = Date.now() + Math.random(); set({ list: [...get().list.slice(-2), { id, text, bad }] }); play(bad ? 'error' : 'confirm'); setTimeout(() => get().drop(id), 6000) },
  drop: (id) => set({ list: get().list.filter((t) => t.id !== id) }),
}))
export const toast = (text: string, bad?: boolean) => useToasts.getState().add(text, bad)
export const toastError = (e: unknown) => toast(e instanceof ApiError ? e.message : 'That did not work. Try again.', true)
export function Toasts() {
  const { list, drop } = useToasts()
  return (
    <div aria-live="polite" className="fixed bottom-20 right-4 z-[60] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2 lg:bottom-5">
      <AnimatePresence>{list.map((t) => <motion.button layout key={t.id} onClick={() => drop(t.id)} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-start gap-3 bg-line px-4 py-3 text-left text-[14px] shadow-xl"><span className="mt-1"><Cell state={t.bad ? 'solid' : 'lit'} color={t.bad ? CRITICAL : '#ff8a32'} /></span>{t.text}</motion.button>)}</AnimatePresence>
    </div>
  )
}

export const Confidence = ({ value }: { value: number }) => <span className="inline-flex items-center gap-2 text-[13px] text-mute"><span className="w-14"><Bar value={value} color="#c9c5bf" /></span>{pct(value)}</span>

export function useVisible<T extends Element>() {
  const ref = useRef<T>(null)
  const [on, set] = useState(true)
  useEffect(() => {
    let seen = true
    const sync = () => set(seen && !document.hidden)
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; sync() })
    if (ref.current) io.observe(ref.current)
    document.addEventListener('visibilitychange', sync)
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', sync) }
  }, [])
  return [ref, on] as const
}
