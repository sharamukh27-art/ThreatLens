import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { World } from './world'
import { random } from './world'

export interface CoreCell { color: string; level: number }
export interface CoreArc { from: number; to: number; status: 'observed' | 'correlated' | 'inferred' }

/** Dual of a subdivided icosahedron: hexagons, plus the twelve pentagons geometry insists on. */
function hexSphere(detail: number, radius: number) {
  const ico = new THREE.IcosahedronGeometry(1, detail).getAttribute('position')
  const key = (x: number, y: number, z: number) => `${Math.round(x * 5e3)},${Math.round(y * 5e3)},${Math.round(z * 5e3)}`
  const cells = new Map<string, { c: THREE.Vector3; ring: THREE.Vector3[] }>()
  const v = [0, 1, 2].map(() => new THREE.Vector3())
  for (let i = 0; i < ico.count; i += 3) {
    v.forEach((p, k) => p.fromBufferAttribute(ico, i + k))
    const mid = new THREE.Vector3().add(v[0]).add(v[1]).add(v[2]).normalize()
    for (const p of v) {
      const k = key(p.x, p.y, p.z)
      if (!cells.has(k)) cells.set(k, { c: p.clone(), ring: [] })
      cells.get(k)!.ring.push(mid)
    }
  }
  const list = [...cells.values()]
  const pos: number[] = [], centre: number[] = [], cell: number[] = [], inner: number[] = [], idx: number[] = []
  list.forEach(({ c, ring }, n) => {
    const u = new THREE.Vector3(0, 1, 0).cross(c).normalize()
    if (!Number.isFinite(u.x) || u.lengthSq() < 0.5) u.set(1, 0, 0)
    const w = c.clone().cross(u)
    ring.sort((a, b) => Math.atan2(a.dot(w), a.dot(u)) - Math.atan2(b.dot(w), b.dot(u)))
    const start = pos.length / 3
    const push = (p: THREE.Vector3, k: number) => { pos.push(p.x * radius, p.y * radius, p.z * radius); centre.push(c.x * radius, c.y * radius, c.z * radius); cell.push(n); inner.push(k) }
    ring.forEach((p) => { push(c.clone().lerp(p, 0.95), 0); push(c.clone().lerp(p, 0.8), 1) })
    push(c, 2)
    const m = ring.length
    for (let i = 0; i < m; i++) {
      const a = start + i * 2, b = start + ((i + 1) % m) * 2
      idx.push(a, b, a + 1, b, b + 1, a + 1, a + 1, b + 1, start + m * 2)
    }
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('aCentre', new THREE.Float32BufferAttribute(centre, 3))
  geo.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 1))
  geo.setAttribute('aInner', new THREE.Float32BufferAttribute(inner, 1))
  geo.setIndex(idx)
  return { geo, centres: list.map((x) => x.c) }
}

const NOISE = `float h1(float n) { return fract(sin(n * 78.233) * 43758.5453); }`

/**
 * The intelligence core. With `cells` it shows workspace data: one lit cell per indicator, coloured by verdict,
 * and one arc per stored relationship. Without data it only carries a neutral sweep.
 */
export function Core({ world, radius = 9, detail = 11, build, cells, arcs }: { world: World; radius?: number; detail?: number; build: { value: number }; cells?: CoreCell[]; arcs?: CoreArc[] }) {
  const base = useMemo(() => hexSphere(detail, radius), [detail, radius])

  const spots = useMemo(() => {
    // Spread indicators evenly over the sphere (golden angle), snapped to the nearest free cell.
    const n = cells?.length ?? 0
    const used = new Set<number>()
    return Array.from({ length: n }, (_, i) => {
      const y = 1 - ((i + 0.5) / n) * 1.7 - 0.15, r = Math.sqrt(1 - y * y), a = i * 2.39996
      const p = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
      let best = 0, bd = -2
      base.centres.forEach((c, k) => { const d = c.dot(p); if (d > bd && !used.has(k)) { bd = d; best = k } })
      used.add(best)
      return best
    })
  }, [cells?.length, base])

  const shell = useMemo(() => {
    const count = base.geo.getAttribute('position').count
    const tint = new Float32Array(count * 4)
    if (cells) {
      const byCell = new Map(spots.map((s, i) => [s, cells[i]]))
      const id = base.geo.getAttribute('aCell')
      const c = new THREE.Color()
      for (let i = 0; i < count; i++) { const x = byCell.get(id.getX(i)); if (x) { c.set(x.color); tint.set([c.r, c.g, c.b, x.level], i * 4) } }
    }
    const geo = base.geo.clone()
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 4))
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: world.uTime, uPulse: world.uPulse, uBuild: build }, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aCentre; attribute float aCell, aInner; attribute vec4 aTint;
        uniform float uBuild, uTime;
        varying float vInner, vFace, vIn; flat varying float vCell; varying vec4 vTint; varying vec3 vDir;
        ${NOISE}
        void main() {
          float r = h1(aCell);
          float k = clamp(uBuild * 1.9 - r * 0.9, 0.0, 1.0); k = 1.0 - pow(1.0 - k, 3.0);
          vec3 out1 = aCentre * (1.0 + (1.0 - k) * (0.6 + r * 2.4)) + vec3(sin(r * 40.0), cos(r * 60.0), sin(r * 90.0)) * (1.0 - k) * 5.0;
          vec3 p = mix(aCentre, position, mix(0.25, 1.0, k)) - aCentre + out1;
          p *= 1.0 + aTint.a * 0.012;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vec3 n = normalize(normalMatrix * aCentre);
          vFace = dot(n, normalize(-mv.xyz)); vInner = aInner; vCell = aCell; vIn = k; vTint = aTint; vDir = normalize(aCentre);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uPulse;
        varying float vInner, vFace, vIn; flat varying float vCell; varying vec4 vTint; varying vec3 vDir;
        ${NOISE}
        void main() {
          float rim = pow(1.0 - abs(vFace), 2.4), back = vFace < 0.0 ? 0.22 : 1.0;
          float frame = vInner <= 1.0 ? 1.0 : 0.0;
          vec3 axis = normalize(vec3(sin(uTime * 0.21), 0.55, cos(uTime * 0.17)));
          float wave = exp(-abs(dot(vDir, axis) - sin(uTime * 0.5) * 0.95) * 13.0);
          float ripple = uPulse * exp(-pow((acos(clamp(vDir.y, -1.0, 1.0)) - (1.0 - uPulse) * 3.4) * 4.0, 2.0));
          float twinkle = 0.55 + 0.45 * sin(uTime * (0.4 + h1(vCell + 3.0)) + h1(vCell) * 40.0);
          vec3 ember = vec3(1.0, 0.17, 0.025), hot = vec3(1.0, 0.42, 0.09);
          vec3 c = ember * frame * (0.1 + rim * 1.9 + 0.1 * twinkle) + hot * frame * (pow(rim, 2.5) * 1.6 + wave * 0.55 + ripple * 2.2);
          c += ember * (1.0 - frame) * (rim * 0.16 + wave * 0.05);
          c += vTint.rgb * vTint.a * (frame * 0.9 + 1.5 * (0.75 + 0.25 * twinkle));
          c *= back * smoothstep(0.0, 0.25, vIn);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    return { geo, mat }
  }, [base, cells, spots, world, build])

  const lines = useMemo(() => {
    if (!arcs?.length) return null
    const pos: number[] = [], prog: number[] = [], kind: number[] = [], id: number[] = []
    const rnd = random(5)
    arcs.forEach((a) => {
      const p = base.centres[spots[a.from]], q = base.centres[spots[a.to]]
      if (!p || !q) return
      const seed = rnd(), lift = 0.05 + p.distanceTo(q) * 0.14
      const at = (t: number) => p.clone().lerp(q, t).normalize().multiplyScalar(radius * (1.01 + Math.sin(Math.PI * t) * lift))
      for (let i = 0; i < 40; i++) for (const t of [i / 40, (i + 1) / 40]) {
        const v = at(t)
        pos.push(v.x, v.y, v.z); prog.push(t); id.push(seed); kind.push(a.status === 'observed' ? 0 : a.status === 'correlated' ? 1 : 2)
      }
    })
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('aT', new THREE.Float32BufferAttribute(prog, 1))
    geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1))
    geo.setAttribute('aId', new THREE.Float32BufferAttribute(id, 1))
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: world.uTime, uPulse: world.uPulse, uBuild: build }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aT, aKind, aId; varying float vT, vKind, vId, vF; void main() { vT = aT; vKind = aKind; vId = aId; vec4 mv = modelViewMatrix * vec4(position, 1.0); vF = dot(normalize(normalMatrix * position), normalize(-mv.xyz)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uPulse, uBuild; varying float vT, vKind, vId, vF;
        void main() {
          if (vKind > 1.5 && fract(vT * 14.0) > 0.5) discard;
          float run = exp(-abs(fract(vT - uTime * 0.16 - vId) - 0.5) * 16.0);
          vec3 c = vKind < 0.5 ? vec3(0.62, 0.6, 0.6) * 0.5 : vec3(1.0, 0.36, 0.08) * 1.5;
          c = c * (0.75 + uPulse) + vec3(1.0, 0.7, 0.35) * run * 1.6;
          float a = smoothstep(0.75, 1.0, uBuild) * (vF < -0.05 ? 0.12 : 1.0);
          gl_FragColor = vec4(c * a, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    return { geo, mat }
  }, [arcs, base, spots, radius, world, build])

  const heart = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uBuild: build, uTime: world.uTime }, transparent: true, depthWrite: false,
    vertexShader: `varying float vF; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vF = dot(normalize(normalMatrix * normal), normalize(-mv.xyz)); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uBuild, uTime; varying float vF; void main() { float f = 1.0 - max(vF, 0.0); vec3 c = mix(vec3(0.028, 0.005, 0.002), vec3(0.62, 0.075, 0.01), pow(f, 2.1)); c *= 0.92 + 0.08 * sin(uTime * 0.8); gl_FragColor = vec4(c, 0.9 * smoothstep(0.45, 1.0, uBuild));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  }), [build, world])

  useEffect(() => () => { base.geo.dispose() }, [base])
  useEffect(() => () => { shell.geo.dispose(); shell.mat.dispose() }, [shell])
  useEffect(() => () => { lines?.geo.dispose(); lines?.mat.dispose() }, [lines])
  useEffect(() => () => heart.dispose(), [heart])
  return (
    <group>
      <mesh material={heart} renderOrder={1}><sphereGeometry args={[radius * 0.97, 64, 48]} /></mesh>
      <mesh geometry={shell.geo} material={shell.mat} renderOrder={2} frustumCulled={false} />
      {lines && <lineSegments geometry={lines.geo} material={lines.mat} renderOrder={3} frustumCulled={false} />}
    </group>
  )
}
