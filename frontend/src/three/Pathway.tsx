import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { COMMON, type World } from './world'

/** A curtain of light between pylons. It is drawn only as far as the signal has travelled. */
export function Pathway({ world, points, height = 1.9 }: { world: World; points: THREE.Vector3[]; height?: number }) {
  const { geo, mat } = useMemo(() => {
    const pos: number[] = [], run: number[] = [], v: number[] = [], idx: number[] = []
    let dist = 0
    points.slice(1).forEach((b, i) => {
      const a = points[i], len = a.distanceTo(b)
      const n = pos.length / 3
      for (const [p, d, y] of [[a, dist, 0], [b, dist + len, 0], [a, dist, 1], [b, dist + len, 1]] as const) {
        pos.push(p.x, p.y + 0.15 + y * height, p.z)
        run.push(d)
        v.push(y)
      }
      idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2)
      dist += len
    })
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('aRun', new THREE.Float32BufferAttribute(run, 1))
    geo.setAttribute('aV', new THREE.Float32BufferAttribute(v, 1))
    geo.setIndex(idx)
    const mat = new THREE.ShaderMaterial({
      uniforms: world, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aRun, aV; varying float vRun, vV; varying vec3 vWorld; void main() { vRun = aRun; vV = aV; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        varying float vRun, vV; varying vec3 vWorld;
        ${COMMON}
        float streak(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          float ahead = uLit - vRun;
          if (ahead < 0.0) discard;
          float flow = uTime * 5.0;
          float n = streak(vec2(vRun * 0.35 - flow * 0.5, vV * 26.0)) * 0.6 + streak(vec2(vRun * 1.6 - flow, vV * 70.0)) * 0.4;
          float rim = smoothstep(0.93, 1.0, vV) + smoothstep(0.05, 0.0, vV) * 0.7;
          float head = exp(-ahead * 0.55);
          vec3 c = mix(EMBER * 0.75, AMBER * 1.25, n * (0.35 + 0.65 * vV));
          c += HOT * (rim * 2.4 + head * 3.2) + HOT * pow(n, 5.0) * 0.8;
          // Pulse that keeps running along the finished path
          float beat = exp(-abs(mod(vRun - uTime * 13.0, 64.0) - 6.0) * 0.45);
          c += HOT * beat * 0.8;
          float dist = distance(vWorld, cameraPosition);
          float a = (0.6 + 0.4 * n) * uPathGain * (1.0 - smoothstep(uFogNear * 1.6, uFogFar * 1.25, dist)) * smoothstep(0.2, 2.2, dist);
          gl_FragColor = vec4(c * a, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    return { geo, mat }
  }, [world, points, height])
  useEffect(() => () => { geo.dispose(); mat.dispose() }, [geo, mat])
  return <mesh geometry={geo} material={mat} frustumCulled={false} />
}

/** Dark towers with lit slits at every turn of the path. `scale` lets the timeline encode severity as height. */
export function Pylons({ world, points, scale, active }: { world: World; points: THREE.Vector3[]; scale?: number[]; active?: { value: number } }) {
  const mesh = useMemo(() => {
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
    const run = new Float32Array(points.length), size = new Float32Array(points.length), id = new Float32Array(points.length)
    const uniforms = { ...world, uActive: active ?? { value: -1 } }
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `attribute float aRun, aSize, aId; varying float vRun, vSize, vId; varying vec3 vLocal, vN, vWorld; void main() { vRun = aRun; vSize = aSize; vId = aId; vLocal = position; vN = normal; vec4 w = instanceMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform float uActive;
        varying float vRun, vSize, vId; varying vec3 vLocal, vN, vWorld;
        ${COMMON}
        void main() {
          float on = smoothstep(0.05, 1.2, uLit - vRun) * uPathGain;
          float focus = 1.0 - smoothstep(0.0, 0.5, abs(vId - uActive));
          float side = abs(vN.y) > 0.5 ? 0.0 : (abs(vN.x) > 0.5 ? vLocal.z : vLocal.x);
          vec3 c = vec3(0.02, 0.02, 0.024) * (0.5 + 0.7 * max(dot(vN, normalize(vec3(-0.5, 0.7, 0.4))), 0.0));
          c += EMBER * on * 0.09 * (1.0 - vLocal.y);
          if (abs(vN.y) < 0.5) {
            float slit = 1.0 - smoothstep(0.035, 0.055, abs(side + 0.17));
            float slim = 1.0 - smoothstep(0.012, 0.024, abs(side - 0.27));
            float rise = smoothstep(vLocal.y - 0.06, vLocal.y, on * 1.06);
            c += (HOT * slit * 4.6 + AMBER * slim * 3.0 + EMBER * exp(-abs(side + 0.17) * 11.0) * 0.6) * rise * (0.55 + focus * 1.3);
          } else {
            vec2 t = abs(vLocal.xz);
            float sq = 1.0 - smoothstep(0.17, 0.2, max(t.x, t.y));
            c += HOT * sq * on * (2.5 + focus * 4.0);
          }
          gl_FragColor = vec4(fogged(c * smoothstep(0.0, 0.5, uReveal), vWorld), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    const m = new THREE.InstancedMesh(geo, mat, points.length)
    const o = new THREE.Object3D()
    let d = 0
    points.forEach((p, i) => {
      if (i) d += p.distanceTo(points[i - 1])
      const h = 3.1 * (scale?.[i] ?? 1)
      o.position.set(p.x, p.y - 0.2, p.z)
      o.scale.set(1.05, h, 1.05)
      o.rotation.y = 0.35 + i * 0.4
      o.updateMatrix()
      m.setMatrixAt(i, o.matrix)
      run[i] = d
      size[i] = h
      id[i] = i
    })
    geo.setAttribute('aRun', new THREE.InstancedBufferAttribute(run, 1))
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 1))
    geo.setAttribute('aId', new THREE.InstancedBufferAttribute(id, 1))
    m.frustumCulled = false
    return m
  }, [world, points, scale, active])
  useEffect(() => () => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose() }, [mesh])
  return <primitive object={mesh} />
}
