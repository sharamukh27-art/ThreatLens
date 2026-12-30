import { setSound } from '@/audio/engine'
import { usePrefs, type Motion } from '@/state/prefs'
import { Overlay, Segments } from './ui'

export function SoundToggle({ compact }: { compact?: boolean }) {
  const on = usePrefs((s) => s.sound)
  return (
    <button onClick={() => void setSound(!on)} aria-pressed={on} aria-label={on ? 'Turn sound off' : 'Turn sound on'} className="btn btn-quiet !min-h-11">
      <span aria-hidden className="flex h-4 items-center gap-[3px]">{[0.5, 1, 0.65, 0.85].map((h, i) => <span key={i} className={`w-[3px] transition-all duration-300 ${on ? 'ember bg-signal' : 'bg-mute'}`} style={{ height: on ? `${h * 100}%` : '3px', animationDelay: `${i * 170}ms` }} />)}</span>
      {!compact && <span className="hidden sm:inline">{on ? 'Sound on' : 'Sound off'}</span>}
    </button>
  )
}

export function Settings({ open, onClose }: { open: boolean; onClose(): void }) {
  const p = usePrefs()
  const slider = (key: 'ambient' | 'interface', label: string) => (
    <label className="block text-[14px]"><span className="mb-2 flex justify-between"><span>{label}</span><span className="tele text-mute">{Math.round(p[key] * 100)}%</span></span><input type="range" min={0} max={1} step={0.05} value={p[key]} onChange={(e) => p.set({ [key]: +e.target.value })} className="h-11 w-full accent-signal" /></label>
  )
  return (
    <Overlay open={open} onClose={onClose} title="Sound and motion">
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4"><div><h3 className="text-[15px]">Sound</h3><p className="text-[13px] text-mute">Generated live in your browser. Off at the start of every visit.</p></div><SoundToggle /></div>
        {slider('ambient', 'Ambience')}
        {slider('interface', 'Interface and intelligence cues')}
        <div><h3 className="mb-2 text-[15px]">Motion</h3><Segments<Motion> label="Motion" value={p.motion} onChange={(motion) => p.set({ motion })} options={[{ value: 'system', label: 'Match system' }, { value: 'full', label: 'Full' }, { value: 'reduced', label: 'Reduced' }]} /></div>
      </div>
    </Overlay>
  )
}
