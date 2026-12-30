import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { random, type World } from './world'

/** Drifting sparks. The square sprite matches the lit cells they rise from. */
export function Particles({ world, count = 1400, spread = 46, height = 20, centre = [0, 0, 0], gain }: { world: World; count?: number; spread?: number; height?: number; centre?: [number, number, number]; gain: { value: number } }) {
  const { geo, mat } = useMemo(() => {
    const rnd = random(77), pos = new Float32Array(count * 3), seed = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      pos.set([centre[0] + (rnd() * 2 - 1) * spread, centre[1] + rnd() * height, centre[2] + (rnd() * 2 - 1) * spread], i * 3)
      seed[i] = rnd()
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: world.uTime, uGain: gain, uHeight: { value: height }, uBase: { value: centre[1] }, uScale: { value: Math.min(devicePixelRatio, 2) } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aSeed; uniform float uTime, uHeight, uBase, uScale, uGain; varying float vA, vS;
        void main() { vec3 p = position; p.y = uBase + mod(p.y - uBase + uTime * (0.12 + aSeed * 0.4), uHeight); p.x += sin(uTime * 0.18 + aSeed * 60.0) * 1.6; p.z += cos(uTime * 0.14 + aSeed * 90.0) * 1.6;
          vec4 mv = viewMatrix * vec4(p, 1.0); float d = -mv.z; float life = (p.y - uBase) / uHeight;
          vS = aSeed; vA = smoothstep(0.0, 0.15, life) * smoothstep(1.0, 0.6, life) * smoothstep(0.6, 3.0, d) * smoothstep(75.0, 30.0, d) * smoothstep(aSeed, aSeed + 0.15, uGain * 1.15) * (0.45 + 0.55 * sin(uTime * (0.7 + aSeed) + aSeed * 90.0));
          gl_PointSize = min(uScale * (14.0 + aSeed * 46.0) / d, 16.0 * uScale); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA, vS; void main() { vec2 q = abs(gl_PointCoord - 0.5) * 2.0; float s = 1.0 - smoothstep(0.35, 0.95, max(q.x, q.y)); vec3 c = vS > 0.93 ? vec3(0.25, 0.75, 0.9) : mix(vec3(1.0, 0.2, 0.03), vec3(1.0, 0.62, 0.25), vS); gl_FragColor = vec4(c * 2.0 * s * max(vA, 0.0), s * max(vA, 0.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    })
    return { geo, mat }
  }, [world, count, spread, height, centre[0], centre[1], centre[2], gain])
  useEffect(() => () => { geo.dispose(); mat.dispose() }, [geo, mat])
  return <points geometry={geo} material={mat} frustumCulled={false} />
}
