import { create } from 'zustand'

export type Motion = 'system' | 'full' | 'reduced'
export interface Prefs { sound: boolean; ambient: number; interface: number; motion: Motion; introSeen: boolean }
const KEY = 'threatlens.prefs'
const DEFAULTS: Prefs = { sound: false, ambient: 0.5, interface: 0.6, motion: 'system', introSeen: false }

function load(): Prefs {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return DEFAULTS }
}

export const usePrefs = create<Prefs & { set(p: Partial<Prefs>): void }>((set, get) => ({
  // Sound always starts off: browsers need a gesture first, and the choice is offered again on each visit.
  ...load(), sound: false,
  set(p) {
    set(p)
    const { set: _, ...rest } = get()
    try { localStorage.setItem(KEY, JSON.stringify(rest)) } catch { /* storage can be unavailable */ }
  },
}))

const media = window.matchMedia('(prefers-reduced-motion: reduce)')
export const reducedMotion = () => { const m = usePrefs.getState().motion; return m === 'reduced' || (m === 'system' && media.matches) }
export const useReduced = () => { const m = usePrefs((s) => s.motion); return m === 'reduced' || (m === 'system' && media.matches) }
