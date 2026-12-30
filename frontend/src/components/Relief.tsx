import { useEffect, useRef } from 'react'
import { random } from '@/lib/random'
import { useReduced } from '@/state/prefs'

/** Slab field behind each module's title. It re-forms once when the module changes, then stops drawing. */
export function Relief({ seed }: { seed: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const from = useRef<number[] | null>(null)
  const still = useReduced()
  useEffect(() => {
    const cv = ref.current!, g = cv.getContext('2d')!
    const S = 26, W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(devicePixelRatio, 2)
    if (!W) return
    cv.width = W * dpr; cv.height = H * dpr
    g.scale(dpr, dpr)
    const cols = Math.ceil(W / S), rows = Math.ceil(H / S), rnd = random(seed * 971 + 3)
    const to = Array.from({ length: cols * rows }, () => rnd())
    const start = from.current?.length === to.length ? from.current : to.map(() => 0)
    const cur = [...start]
    let raf = 0, t0 = 0
    const draw = (t: number) => {
      t0 ||= t
      const p = still ? 1 : Math.min(1, (t - t0) / 900)
      g.clearRect(0, 0, W, H)
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const i = y * cols + x, k = Math.min(1, Math.max(0, p * 1.8 - (x / cols) * 0.8)), e = 1 - (1 - k) ** 3
        const v = (cur[i] = start[i] + (to[i] - start[i]) * e)
        const l = 13 + v * 12
        g.fillStyle = `rgb(${l},${l},${l + 2})`
        g.fillRect(x * S, y * S, S - 1, S - 1)
        if (v > 0.93) { g.fillStyle = '#ff8a32'; v > 0.975 ? g.fillRect(x * S + 11, y * S + 5, 3, 15) : g.fillRect(x * S + 9, y * S + 9, 7, 7) }
      }
      if (p < 1) raf = requestAnimationFrame(draw)
      else from.current = to
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); from.current = cur }
  }, [seed, still])
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute right-0 top-0 h-[182px] w-[min(720px,70%)] opacity-70" style={{ maskImage: 'linear-gradient(105deg, transparent 12%, #000 90%), linear-gradient(#000 35%, transparent)', maskComposite: 'intersect' }} />
}
