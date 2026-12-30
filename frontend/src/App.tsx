import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { BrowserRouter, MemoryRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { RECORDED } from '@/api/client'
import { Shell } from '@/components/Shell'
import { Loading, Toasts } from '@/components/ui'
import { useReduced } from '@/state/prefs'
import { useSession } from '@/state/session'

const Opening = lazy(() => import('@/pages/Opening')), Enter = lazy(() => import('@/pages/Enter')), Overview = lazy(() => import('@/pages/Overview')), Investigate = lazy(() => import('@/pages/Investigate'))
const ThreatGraph = lazy(() => import('@/pages/ThreatGraph')), Dna = lazy(() => import('@/pages/Dna')), Reconstruction = lazy(() => import('@/pages/ReconstructionPage')), Predictions = lazy(() => import('@/pages/Predictions'))
const TimeMachine = lazy(() => import('@/pages/TimeMachine')), WhatIf = lazy(() => import('@/pages/WhatIf')), Copilot = lazy(() => import('@/pages/Copilot')), EvidenceVault = lazy(() => import('@/pages/EvidenceVault')), Analytics = lazy(() => import('@/pages/Analytics'))
const Incidents = lazy(() => import('@/pages/Incidents').then((m) => ({ default: m.Incidents }))), IncidentPage = lazy(() => import('@/pages/Incidents').then((m) => ({ default: m.IncidentPage })))

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <div className="grid min-h-dvh place-items-center p-6 text-center"><div><h1 className="text-[28px]">This view stopped working</h1><p className="mt-2 text-mute">Your saved work is not affected.</p><button className="btn btn-hot mt-5" onClick={() => location.reload()}>Reload</button></div></div> : this.props.children }
}

function Guard() {
  const { status } = useSession(), loc = useLocation()
  if (status === 'unknown') return <div className="p-8"><Loading rows={5} label="Restoring your session" /></div>
  return status === 'in' ? <Outlet /> : <Navigate to={`/enter?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
}
const page = (el: ReactNode) => <Suspense fallback={<Loading rows={8} />}>{el}</Suspense>

// The recorded preview runs inside a frame that owns the address bar, so it routes in memory.
const Router = RECORDED ? MemoryRouter : BrowserRouter

export function App() {
  const restore = useSession((s) => s.restore), reduced = useReduced()
  useEffect(() => { void restore() }, [restore])
  useEffect(() => { document.documentElement.dataset.motion = reduced ? 'reduced' : 'full' }, [reduced])
  return (
    <Boundary><Router>
      <Routes>
        <Route path="/" element={<Suspense fallback={null}><Opening /></Suspense>} />
        <Route path="/enter" element={<Suspense fallback={null}><Enter /></Suspense>} />
        <Route element={<Guard />}><Route element={<Shell />}>
          <Route path="/overview" element={page(<Overview />)} /><Route path="/investigate" element={page(<Investigate />)} /><Route path="/graph" element={page(<ThreatGraph />)} /><Route path="/dna" element={page(<Dna />)} />
          <Route path="/reconstruction" element={page(<Reconstruction />)} /><Route path="/predictions" element={page(<Predictions />)} /><Route path="/time-machine" element={page(<TimeMachine />)} /><Route path="/what-if" element={page(<WhatIf />)} />
          <Route path="/evidence" element={page(<EvidenceVault />)} /><Route path="/copilot" element={page(<Copilot />)} /><Route path="/incidents" element={page(<Incidents />)} /><Route path="/incidents/:id" element={page(<IncidentPage />)} /><Route path="/analytics" element={page(<Analytics />)} />
        </Route></Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toasts />
    </Router></Boundary>
  )
}
