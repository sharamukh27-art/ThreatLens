/** Everything the opening's timeline animates. GSAP writes it; the scene reads it once per frame. */
export interface Stage { reveal: number; sparks: number; wake: number; signal: number; core: number; cam: number; scroll: number; dive: number }
export const START: Stage = { reveal: 0, sparks: 0, wake: 0, signal: 0, core: 0, cam: 0, scroll: 0, dive: 0 }
export const SETTLED: Stage = { reveal: 1, sparks: 1, wake: 170, signal: 1, core: 1, cam: 1, scroll: 0, dive: 0 }
