import { RECORDED, raw } from './client'
import type { Activity } from './types'

/** Server-Sent Events over fetch, so the bearer token stays in a header instead of the URL. */
export function streamActivity(onEvent: (a: Activity) => void, onState: (live: boolean) => void): () => void {
  if (RECORDED) { onState(false); return () => {} }
  const stop = new AbortController()
  void (async () => {
    let wait = 1000
    while (!stop.signal.aborted) {
      try {
        const r = await raw('GET', '/activity/stream', undefined, stop.signal)
        const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader()
        onState(true)
        wait = 1000
        for (let buf = ''; ;) {
          const { done, value } = await reader.read()
          if (done) break
          buf += value
          const frames = buf.split('\n\n')
          buf = frames.pop()!
          for (const f of frames) {
            const data = f.split('\n').find((l) => l.startsWith('data: '))
            if (data) onEvent(JSON.parse(data.slice(6)))
          }
        }
      } catch { /* fall through to the retry below */ }
      onState(false)
      if (!stop.signal.aborted) await new Promise((res) => setTimeout(res, wait))
      wait = Math.min(wait * 2, 30_000)
    }
  })()
  return () => stop.abort()
}
