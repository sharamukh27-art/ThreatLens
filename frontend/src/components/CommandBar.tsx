import { useQuery } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as incidents from '@/api/incidents'
import * as intel from '@/api/intelligence'
import { guessType, TYPE } from '@/lib/format'
import { MODULES } from '@/lib/nav'
import { canWrite, useSession } from '@/state/session'
import { Overlay } from './ui'

interface Item { key: string; label: string; hint: string; mono?: boolean; go(): void }

export function CommandBar({ open, onClose }: { open: boolean; onClose(): void }) {
  const nav = useNavigate()
  const user = useSession((s) => s.user)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const term = useDeferredValue(q.trim())
  useEffect(() => { if (open) { setQ(''); setAt(0) } }, [open])
  const found = useQuery({ queryKey: ['search', 'command', term], queryFn: ({ signal }) => intel.search({ q: term, page_size: 6, sort: '-risk_score' }, signal), enabled: open && term.length > 1, placeholderData: (p) => p })
  const cases = useQuery({ queryKey: ['incidents', 'command'], queryFn: () => incidents.list({ page_size: 50 }), enabled: open })
  const go = (to: string) => { onClose(); nav(to) }
  const type = guessType(q), low = term.toLowerCase()
  const items: Item[] = [
    ...(type && canWrite(user) ? [{ key: 'run', label: q.trim(), hint: `Investigate this ${TYPE[type].toLowerCase()}`, mono: true, go: () => go(`/investigate?submit=${encodeURIComponent(q.trim())}`) }] : []),
    ...MODULES.filter((m) => !low || m.name.toLowerCase().includes(low)).map((m) => ({ key: m.path, label: m.name, hint: m.about, go: () => go(m.path) })),
    ...(term.length > 1 ? found.data?.items ?? [] : []).map((i) => ({ key: i.id, label: i.value, hint: `${TYPE[i.type]} in the graph`, mono: true, go: () => go(`/graph?i=${i.id}`) })),
    ...(low ? cases.data?.items ?? [] : []).filter((i) => `${i.code} ${i.title}`.toLowerCase().includes(low)).map((i) => ({ key: i.id, label: i.title, hint: i.code, go: () => go(`/incidents/${i.id}`) })),
  ]
  const sel = Math.min(at, items.length - 1)
  return (
    <Overlay open={open} onClose={onClose} title="Search and commands">
      <input data-autofocus role="combobox" aria-expanded aria-controls="cmd" aria-activedescendant={items[sel] ? `cmd-${sel}` : undefined} aria-label="Search modules, indicators and incidents, or paste an indicator" className="field font-mono" placeholder="Module, indicator or incident" spellCheck={false} value={q}
        onChange={(e) => { setQ(e.target.value); setAt(0) }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(sel + 1, items.length - 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, sel - 1)) } if (e.key === 'Enter') items[sel]?.go() }} />
      <ul id="cmd" role="listbox" className="mt-3 max-h-[52dvh] overflow-y-auto">
        {items.map((i, n) => <li key={i.key} id={`cmd-${n}`} role="option" aria-selected={n === sel} onClick={i.go} onPointerMove={() => setAt(n)} className={`flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-x-4 px-3 py-2 ${n === sel ? 'bg-line2' : ''}`}><span className={`min-w-0 truncate ${i.mono ? 'font-mono text-[13.5px]' : ''}`}>{i.label}</span><span className="text-[12.5px] text-mute">{i.hint}</span></li>)}
        {!items.length && <li className="px-3 py-4 text-mute">Nothing matches.</li>}
      </ul>
    </Overlay>
  )
}
