import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { COMMON, random, type World } from './world'

interface Tile { x: number; z: number; w: number; d: number; h: number; s: number }

/** Recursive subdivision: broad slabs that break into fine machinery, denser in patches. */
function tiles(extent: number, min: number): Tile[] {
  const rnd = random(20261)
  const out: Tile[] = []
  const split = (x: number, z: number, size: number) => {
    const patch = Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.13 - 0.6)
    const chance = size > 8 ? 1 : size > 4 ? 0.82 : size > 2 ? 0.5 + patch * 0.3 : 0.28 + patch * 0.34
    if (size > min && rnd() < chance) {
      const h = size / 2
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) split(x + a * h, z + b * h, h)
      return
    }
    const wide = size > min && rnd() < 0.18
    const tall = rnd() ** 3.2
    out.push({ x: x + size / 2, z: z + (wide ? size * 0.25 : size / 2), w: size - 0.045, d: (wide ? size * 0.5 : size) - 0.045, h: 0.25 + tall * (0.7 + size * 0.24), s: rnd() })
    if (wide) out.push({ x: x + size / 2, z: z + size * 0.75, w: size - 0.045, d: size * 0.5 - 0.045, h: 0.2 + rnd() * 0.5, s: rnd() })
  }
  for (let x = -extent; x < extent; x += 16) for (let z = -extent; z < extent; z += 16) split(x, z, 16)
  return out
}

export function Terrain({ world, extent = 80, detail = 1, clear }: { world: World; extent?: number; detail?: number; clear?: THREE.Vector3[] }) {
  const mesh = useMemo(() => {
    const list = tiles(extent, detail)
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
    const size = new Float32Array(list.length * 3)
    const seed = new Float32Array(list.length)
    const mat = new THREE.ShaderMaterial({
      uniforms: world,
      vertexShader: /* glsl */ `
        attribute vec3 aSize; attribute float aSeed;
        varying vec3 vWorld, vNormalW, vLocal; flat varying vec3 vSize; flat varying float vSeed;
        ${COMMON}
        void main() {
          vLocal = position; vNormalW = normal; vSize = aSize; vSeed = aSeed;
          vec4 w = instanceMatrix * vec4(position, 1.0);
          float d = distance(w.xz, uPath[0].xz);
          float wave = exp(-pow((d - uWake) * 0.16, 2.0));
          w.y += (wave * 0.5 + sin(uTime * 0.35 + aSeed * 40.0) * 0.035) * step(0.5, position.y);
          w.y -= (1.0 - smoothstep(0.0, 1.0, uReveal * 1.7 - aSeed * 0.7)) * 1.6;
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vWorld, vNormalW, vLocal; flat varying vec3 vSize; flat varying float vSeed;
        ${COMMON}
        void main() {
          vec3 n = normalize(vNormalW), view = normalize(cameraPosition - vWorld);
          bool top = n.y > 0.5;
          vec2 uv = top ? vLocal.xz + 0.5 : vec2(abs(n.x) > 0.5 ? vLocal.z + 0.5 : vLocal.x + 0.5, vLocal.y);
          vec2 dim = top ? vSize.xz : vec2(abs(n.x) > 0.5 ? vSize.z : vSize.x, vSize.y);
          vec2 e2 = min(uv, 1.0 - uv) * dim;
          float edge = 1.0 - smoothstep(0.0, 0.055, min(e2.x, e2.y));

          // Engraved panel lines on larger tops
          float rough = top ? 0.8 + 0.4 * hash(floor(uv * dim * 1.6 + 0.001) + vSeed * 13.0) : 1.0;
          float groove = 0.0;
          if (top && vSize.x > 1.5) {
            vec2 g = fract(uv * dim * (vSeed > 0.5 ? 0.5 : 0.8) + vSeed);
            groove = (1.0 - smoothstep(0.0, 0.03, min(g.x, g.y))) * 0.65;
          }
          vec3 base = mix(vec3(0.0125, 0.0125, 0.0155), vec3(0.026, 0.026, 0.031), hash(vec2(vSeed, 3.1))) * rough * (1.0 - groove);

          // Cool key light from high left
          vec3 key = normalize(vec3(-0.5, 0.75, 0.35));
          float spec = pow(max(dot(reflect(-key, n), view), 0.0), 18.0);
          vec3 col = base * (0.35 + 1.15 * max(dot(n, key), 0.0)) + vec3(0.05, 0.055, 0.075) * spec * 0.5 + vec3(0.03, 0.03, 0.036) * edge * (top ? 1.0 : 0.45);

          // Light thrown by the energised part of the path
          vec3 thrown = vec3(0.0);
          for (int i = 0; i < uCount - 1; i++) {
            float len = uCum[i + 1] - uCum[i];
            float lit = clamp((uLit - uCum[i]) / max(len, 0.001), 0.0, 1.0);
            if (lit <= 0.0) break;
            vec3 a = uPath[i], ab = uPath[i + 1] - a;
            float t = clamp(dot(vWorld - a, ab) / dot(ab, ab), 0.0, lit);
            vec3 p = a + ab * t + vec3(0.0, 1.1, 0.0), l = p - vWorld;
            float d = length(l); l /= d;
            float face = max(dot(n, l), 0.0) * 0.85 + 0.15;
            float shine = pow(max(dot(reflect(-l, n), view), 0.0), 26.0);
            float fall = 1.0 / (1.0 + 0.16 * d + 0.09 * d * d);
            thrown += mix(EMBER, AMBER, fall) * fall * (face * 0.55 + shine * 0.9);
          }
          col += thrown * uPathGain * (0.55 + edge * 0.8) * (1.0 - groove * 0.7) * rough;

          // Light from the core
          vec3 s = uCore - vWorld; float sd = length(s); s /= sd;
          float sf = 300.0 / (300.0 + sd * sd);
          col += EMBER * uCoreGain * sf * (max(dot(n, s), 0.0) * 0.22 + pow(max(dot(reflect(-s, n), view), 0.0), 14.0) * 0.6 + edge * 0.14);

          // Lit cells: a square or a slit set into the slab. They switch on as the wake passes.
          if (top && vSeed > 0.83 && vSize.x < 5.0) {
            float d = distance(vWorld.xz, uPath[0].xz);
            float on = smoothstep(0.0, 5.0, uWake - d - fract(vSeed * 91.7) * 14.0);
            vec2 c = abs(uv - 0.5) * dim;
            vec2 half2 = vSeed > 0.955 ? vec2(0.07, min(dim.y * 0.32, 0.7)) : vec2(min(dim.x * 0.17, 0.34));
            float inside = 1.0 - smoothstep(0.0, 0.025, max(c.x - half2.x, c.y - half2.y));
            float halo = exp(-length(max(c - half2, 0.0)) * 5.5);
            float flick = 0.8 + 0.2 * sin(uTime * (0.6 + fract(vSeed * 17.0) * 1.4) + vSeed * 200.0);
            col += on * flick * (HOT * inside * 5.0 + EMBER * halo * 0.5) * (1.0 + uPulse);
          }
          gl_FragColor = vec4(fogged(col * smoothstep(0.0, 0.5, uReveal), vWorld), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    const m = new THREE.InstancedMesh(geo, mat, list.length)
    const o = new THREE.Object3D()
    list.forEach((t, i) => {
      let h = t.h
      // Keep the camera's route and the ground under the path clear of tall slabs.
      for (const p of clear ?? []) { const d = Math.hypot(p.x - t.x, p.z - t.z); if (d < 9) h = Math.min(h, 0.28 + d * 0.11) }
      o.position.set(t.x, -0.2, t.z)
      o.scale.set(t.w, h, t.d)
      o.updateMatrix()
      m.setMatrixAt(i, o.matrix)
      size.set([t.w, h, t.d], i * 3)
      seed[i] = t.s
    })
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 3))
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1))
    m.frustumCulled = false
    return m
  }, [world, extent, detail, clear])
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose() }, [mesh])
  return <primitive object={mesh} />
}

/** Gradient sky that carries the same haze as the ground, so the horizon has no seam. */
export function Sky({ world }: { world: World }) {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    uniforms: world, side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `varying vec3 vDir; ${COMMON} void main() { gl_FragColor = vec4(haze(normalize(vDir)) * uReveal, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  }), [world])
  useEffect(() => () => mat.dispose(), [mat])
  return <mesh material={mat} frustumCulled={false} renderOrder={-1}><sphereGeometry args={[50, 24, 16]} /></mesh>
}
