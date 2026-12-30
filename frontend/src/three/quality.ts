export type Tier = 'high' | 'low'

/** Phones, small windows and weak GPUs get fewer tiles, no bloom pass and a lower pixel ratio. */
export function detectTier(): Tier {
  const forced = new URLSearchParams(location.search).get('quality')
  if (forced === 'high' || forced === 'low') return forced
  const nav = navigator as Navigator & { deviceMemory?: number }
  return matchMedia('(pointer: coarse)').matches || innerWidth < 820 || (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4 ? 'low' : 'high'
}

export function hasWebGL(): boolean {
  try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false }
}
