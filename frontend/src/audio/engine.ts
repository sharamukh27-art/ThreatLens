/**
 * All sound is synthesised here with the Web Audio API: no samples, no licences, nothing to download.
 * Nothing plays until the person turns sound on.
 */
import { usePrefs } from '@/state/prefs'

export type Cue = 'click' | 'open' | 'confirm' | 'error' | 'scan' | 'node' | 'link' | 'impact' | 'sweep' | 'simulate'
const GAP: Record<Cue, number> = { click: 60, open: 180, confirm: 400, error: 500, scan: 700, node: 90, link: 110, impact: 1200, sweep: 900, simulate: 900 }
const MAX_VOICES = 7

let ctx: AudioContext | null = null
let master: GainNode, fx: GainNode, bed: GainNode, space: ConvolverNode
let voices = 0
let note = 0
const last: Partial<Record<Cue, number>> = {}

function boot() {
  ctx = new AudioContext()
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -14, ratio: 12, attack: 0.004, release: 0.2 })
  master = new GainNode(ctx, { gain: 0 })
  fx = new GainNode(ctx)
  bed = new GainNode(ctx, { gain: 0 })
  space = new ConvolverNode(ctx)
  const n = ctx.sampleRate * 2.6
  const ir = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.2 }
  space.buffer = ir
  const wet = new GainNode(ctx, { gain: 0.32 })
  fx.connect(master)
  fx.connect(space).connect(wet).connect(master)
  bed.connect(master)
  master.connect(limiter).connect(ctx.destination)
  drone()
}

/** Low, slowly beating drone with filtered noise that breathes. */
function drone() {
  const a = ctx!
  const low = new BiquadFilterNode(a, { type: 'lowpass', frequency: 190, Q: 0.6 })
  low.connect(bed)
  for (const [f, g] of [[43.65, 0.3], [43.9, 0.3], [65.4, 0.12], [87.5, 0.07]] as const) {
    const o = new OscillatorNode(a, { type: 'sawtooth', frequency: f })
    o.connect(new GainNode(a, { gain: g })).connect(low)
    o.start()
  }
  const lfo = new OscillatorNode(a, { frequency: 0.045 })
  lfo.connect(new GainNode(a, { gain: 70 })).connect(low.frequency)
  lfo.start()
  const buf = a.createBuffer(1, a.sampleRate * 4, a.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0, b = 0; i < d.length; i++) { b = 0.985 * b + 0.015 * (Math.random() * 2 - 1); d[i] = b * 5 }
  const air = new AudioBufferSourceNode(a, { buffer: buf, loop: true })
  const band = new BiquadFilterNode(a, { type: 'bandpass', frequency: 620, Q: 0.8 })
  air.connect(band).connect(new GainNode(a, { gain: 0.1 })).connect(bed)
  air.start()
}

function tone(f: number, to: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0) {
  const t = ctx!.currentTime + delay
  const o = new OscillatorNode(ctx!, { type, frequency: f })
  const g = new GainNode(ctx!, { gain: 0 })
  o.frequency.setValueAtTime(f, t)
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(gain, t + Math.min(0.012, dur / 4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(fx)
  voices++
  o.onended = () => { voices--; g.disconnect() }
  o.start(t)
  o.stop(t + dur + 0.02)
}

function hiss(dur: number, gain: number, from: number, to: number) {
  const t = ctx!.currentTime
  const n = Math.ceil(ctx!.sampleRate * dur)
  const buf = ctx!.createBuffer(1, n, ctx!.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
  const s = new AudioBufferSourceNode(ctx!, { buffer: buf })
  const f = new BiquadFilterNode(ctx!, { type: 'bandpass', Q: 1.4, frequency: from })
  const g = new GainNode(ctx!, { gain: 0 })
  f.frequency.exponentialRampToValueAtTime(to, t + dur)
  g.gain.linearRampToValueAtTime(gain, t + dur * 0.35)
  g.gain.linearRampToValueAtTime(0, t + dur)
  s.connect(f).connect(g).connect(fx)
  voices++
  s.onended = () => { voices--; g.disconnect() }
  s.start()
}

const SCALE = [220, 261.6, 293.7, 329.6, 392, 440, 523.3]
const CUES: Record<Cue, () => void> = {
  click: () => { tone(1900, 700, 0.035, 0.06, 'triangle'); hiss(0.02, 0.05, 3200, 1800) },
  open: () => { tone(180, 320, 0.22, 0.07); hiss(0.25, 0.03, 500, 2200) },
  confirm: () => { tone(440, 440, 0.22, 0.07); tone(659, 659, 0.42, 0.06, 'sine', 0.09) },
  error: () => { tone(196, 147, 0.3, 0.1, 'triangle') },
  scan: () => { tone(330, 318, 0.9, 0.075); tone(165, 160, 0.7, 0.05) },
  node: () => { tone(SCALE[note++ % SCALE.length], SCALE[note % SCALE.length], 0.28, 0.045) },
  link: () => { const f = SCALE[note++ % SCALE.length]; tone(f, f * 1.5, 0.34, 0.04, 'triangle') },
  impact: () => { tone(92, 30, 1.9, 0.5); tone(46, 28, 2.3, 0.35, 'triangle'); hiss(0.9, 0.1, 900, 90) },
  sweep: () => { hiss(1.6, 0.13, 160, 2600); tone(55, 110, 1.5, 0.14, 'triangle') },
  simulate: () => { tone(110, 55, 0.9, 0.22, 'triangle'); hiss(0.7, 0.07, 2200, 300) },
}

export function play(cue: Cue) {
  if (!usePrefs.getState().sound || !ctx || ctx.state !== 'running' || voices > MAX_VOICES) return
  const now = performance.now()
  if (now - (last[cue] ?? -1e9) < GAP[cue]) return
  last[cue] = now
  CUES[cue]()
}

function apply() {
  if (!ctx) return
  const p = usePrefs.getState()
  const t = ctx.currentTime
  master.gain.setTargetAtTime(p.sound && !document.hidden ? 1 : 0, t, 0.25)
  bed.gain.setTargetAtTime(p.ambient * 0.42, t, 0.4)
  fx.gain.setTargetAtTime(p.interface * 1.3, t, 0.05)
}

/** Must be called from a click so the browser allows audio. */
export async function setSound(on: boolean) {
  if (on && !ctx) boot()
  if (on) await ctx!.resume()
  usePrefs.getState().set({ sound: on })
  if (on) play('confirm')
}

usePrefs.subscribe(apply)
document.addEventListener('visibilitychange', () => {
  apply()
  if (ctx && usePrefs.getState().sound) void (document.hidden ? ctx.suspend() : ctx.resume())
})
