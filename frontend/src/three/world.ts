import * as THREE from 'three'

export const MAX_POINTS = 24

export { random } from '@/lib/random'

/** Shared by every material in a scene. Mutated once per frame by the scene's director. */
export function createUniforms(path: THREE.Vector3[]) {
  const cum = [0]
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
  const pad = <T,>(a: T[], fill: T) => [...a, ...Array(MAX_POINTS - a.length).fill(fill)] as T[]
  return {
    uTime: { value: 0 },
    /** 0 to 1: how much of the landscape is visible at all */
    uReveal: { value: 0 },
    /** Radius around the path's start inside which cells have switched on */
    uWake: { value: 0 },
    uPath: { value: pad(path, path[path.length - 1]) },
    uCum: { value: pad(cum, cum[cum.length - 1]) },
    uCount: { value: path.length },
    /** Length of path that carries energy */
    uLit: { value: 0 },
    uPathGain: { value: 1 },
    uCore: { value: new THREE.Vector3(0, 13, -30) },
    uCoreGain: { value: 0 },
    /** Short pulse when something real happens in the application */
    uPulse: { value: 0 },
    uFogNear: { value: 18 },
    uFogFar: { value: 92 },
  }
}
export type World = ReturnType<typeof createUniforms>
export const pathLength = (w: World) => w.uCum.value[w.uCount.value - 1]

export const COMMON = /* glsl */ `
  uniform float uTime, uReveal, uWake, uLit, uPathGain, uCoreGain, uPulse, uFogNear, uFogFar;
  uniform vec3 uPath[${MAX_POINTS}];
  uniform float uCum[${MAX_POINTS}];
  uniform int uCount;
  uniform vec3 uCore;
  const vec3 EMBER = vec3(1.0, 0.16, 0.022);
  const vec3 AMBER = vec3(1.0, 0.27, 0.035);
  const vec3 HOT = vec3(1.0, 0.47, 0.1);
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec3 haze(vec3 dir) {
    float h = exp(-max(dir.y, 0.0) * 5.5);
    float toward = pow(max(dot(normalize(dir), normalize(uCore - cameraPosition)), 0.0), 7.0);
    return vec3(0.0028, 0.0026, 0.003) + EMBER * h * (0.008 + 0.03 * uPathGain * smoothstep(0.0, 40.0, uLit)) + EMBER * toward * 0.045 * uCoreGain;
  }
  vec3 fogged(vec3 c, vec3 world) {
    vec3 d = world - cameraPosition;
    float f = smoothstep(uFogNear, uFogFar, length(d));
    return mix(c, haze(d) * uReveal, f);
  }
`
