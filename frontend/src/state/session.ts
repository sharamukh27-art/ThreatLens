import { create } from 'zustand'
import * as auth from '@/api/auth'
import { bindSession, refreshSession, setToken } from '@/api/client'
import type { Session, User } from '@/api/types'
import { queryClient } from '@/lib/query'

interface State {
  user: User | null
  status: 'unknown' | 'in' | 'out'
  accept(s: Session): void
  restore(): Promise<void>
  signOut(): Promise<void>
}

export const useSession = create<State>((set, get) => ({
  user: null,
  status: 'unknown',
  accept(s) { queryClient.clear(); setToken(s.access_token); set({ user: s.user, status: 'in' }) },
  async restore() {
    if (get().status !== 'unknown') return
    try { if (!(await refreshSession())) set({ status: 'out' }) } catch { set({ status: 'out' }) }
  },
  async signOut() {
    await auth.logout().catch(() => {})
    setToken(null)
    queryClient.clear()
    set({ user: null, status: 'out' })
  },
}))

bindSession((s) => useSession.setState(s ? { user: s.user, status: 'in' } : { user: null, status: 'out' }))
export const canWrite = (u: User | null) => u?.role === 'analyst' || u?.role === 'admin'
