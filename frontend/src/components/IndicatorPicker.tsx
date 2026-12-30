import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { create } from 'zustand'
import * as intel from '@/api/intelligence'
import type { Indicator } from '@/api/types'
import { middle, TYPE } from '@/lib/format'
import { VerdictMark } from './ui'

const useLast = create<{ id: string | null; set(id: string): void }>((set) => ({ id: null, set: (id) => set({ id }) }))
export const setFocus = (id: string) => useLast.getState().set(id)

/** The indicator in focus follows the analyst from module to module. The URL wins, so links can be shared. */
export function useFocus() {
  const [params, setParams] = useSearchParams()
  const last = useLast()
  const fallback = useQuery({ queryKey: ['search', 'default-focus'], queryFn: () => intel.search({ state: 'analysed', sort: '-risk_score', page_size: 1 }), enabled: !params.get('i') && !last.id })
  const id = params.get('i') ?? last.id ?? fallback.data?.items[0]?.id ?? null
  useEffect(() => { if (id && id !== last.id) last.set(id) }, [id])
  return { id, none: !id && fallback.isSuccess, loading: !id && fallback.isPending, set: (v: string) => { last.set(v); setParams((p) => { p.set('i', v); return p }, { replace: true }) } }
}

export function IndicatorPicker({ value, onChange, label = 'Indicator', exclude, analysedOnly }: { value: string | null; onChange(id: string, i: Indicator): void; label?: string; exclude?: string; analysedOnly?: boolean }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const id = useId(), box = useRef<HTMLDivElement>(null)
  const current = useQuery({ queryKey: ['indicator', value], queryFn: () => intel.detail(value!), enabled: !!value })
  const results = useQuery({ queryKey: ['search', q, analysedOnly], queryFn: ({ signal }) => intel.search({ q, state: analysedOnly ? 'analysed' : undefined, page_size: 30, sort: '-risk_score' }, signal), enabled: open, placeholderData: (p) => p })
  const items = (results.data?.items ?? []).filter((i) => i.id !== exclude)
  useEffect(() => { const f = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }; document.addEventListener('pointerdown', f); return () => document.removeEventListener('pointerdown', f) }, [])
  const pick = (i: Indicator) => { onChange(i.id, i); setOpen(false); setQ('') }
  return (
    <div ref={box} className="relative w-full max-w-xl">
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-mute">{label}</label>
      <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-l`} aria-activedescendant={open && items[at] ? `${id}-${at}` : undefined} autoComplete="off" spellCheck={false} className="field font-mono text-[14px]"
        value={open ? q : current.data ? middle(current.data.value, 56) : ''} placeholder={open && current.data ? middle(current.data.value, 40) : 'Search indicators'}
        onFocus={() => { setOpen(true); setAt(0) }} onChange={(e) => { setQ(e.target.value); setOpen(true); setAt(0) }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, items.length - 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, n - 1)) } else if (e.key === 'Enter' && open && items[at]) { e.preventDefault(); pick(items[at]) } else if (e.key === 'Escape') setOpen(false) }} />
      {open && (
        <ul id={`${id}-l`} role="listbox" className="absolute z-30 mt-1 max-h-80 w-full overflow-y-auto bg-line shadow-2xl">
          {items.map((i, n) => <li key={i.id} id={`${id}-${n}`} role="option" aria-selected={n === at} onPointerDown={(e) => { e.preventDefault(); pick(i) }} onPointerEnter={() => setAt(n)} className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 ${n === at ? 'bg-line2' : ''}`}><span className="min-w-0"><span className="block truncate font-mono text-[13px]">{i.value}</span><span className="text-[12px] text-mute">{TYPE[i.type]}</span></span><span className="hidden sm:block"><VerdictMark verdict={i.classification} critical={i.critical_confirmed} /></span></li>)}
          {!items.length && <li className="px-3 py-3 text-[14px] text-mute">{results.isPending ? 'Searching' : 'No indicators match.'}</li>}
        </ul>
      )}
    </div>
  )
}
