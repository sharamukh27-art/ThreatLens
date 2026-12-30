import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { Effects } from './Effects'
import { Particles } from './Particles'
import { Pathway, Pylons } from './Pathway'
import type { Tier } from './quality'
import { Sky, Terrain } from './Terrain'
import { createUniforms, MAX_POINTS } from './world'

export const MAX_EVENTS = MAX_POINTS

/** One pylon per recorded event, in order. Height is severity. Energy reaches as far as the scrubber. */
function Rig({ severities, index, reduced, tier }: { severities: number[]; index: number; reduced: boolean; tier: Tier }) {
  const points = useMemo(() => {
    const n = Math.max(severities.length, 2), step = Math.min(9, 110 / n)
    return Array.from({ length: n }, (_, i) => new THREE.Vector3((i - (n - 1) / 2) * step, 0, (i % 2 ? 1 : -1) * 2.6 + Math.sin(i * 1.7) * 1.4))
  }, [severities.length])
  const scale = useMemo(() => severities.map((s) => 0.45 + s * 0.24), [severities])
  const world = useMemo(() => { const w = createUniforms(points); w.uReveal.value = 1; w.uWake.value = 400; w.uFogNear.value = 14; w.uFogFar.value = 60; w.uCore.value.set(0, 6, -60); return w }, [points])
  const active = useMemo(() => ({ value: index }), [])
  const gain = useMemo(() => ({ value: 0.7 }), [])
  const look = useMemo(() => new THREE.Vector3(), []), eye = useMemo(() => new THREE.Vector3(), [])
  const { camera, invalidate } = useThree()
  useEffect(() => { invalidate() }, [index, invalidate])
  useFrame((_, dt) => {
    const k = reduced ? 1 : 1 - Math.exp(-Math.min(dt, 0.05) * 3.2)
    if (!reduced) world.uTime.value += Math.min(dt, 0.05)
    const i = THREE.MathUtils.clamp(index, 0, points.length - 1)
    active.value += (i - active.value) * k
    world.uLit.value += (world.uCum.value[i] + 0.7 - world.uLit.value) * k
    const p = points[i]
    look.lerp(eye.set(p.x + 2.5, 1.7, p.z * 0.4), look.lengthSq() ? k : 1)
    camera.position.lerp(eye.set(p.x - 5.5, 5.4, 14.5), look.lengthSq() ? k : 1)
    camera.lookAt(look)
  })
  return (
    <>
      <Sky world={world} />
      <Terrain world={world} extent={tier === 'high' ? 64 : 48} detail={tier === 'high' ? 1 : 2} clear={points} />
      <Pathway world={world} points={points} height={0.9} />
      <Pylons world={world} points={points} scale={scale} active={active} />
      <Particles world={world} count={tier === 'high' ? 700 : 240} spread={50} height={12} gain={gain} />
    </>
  )
}

export default function TimelineScene(p: { severities: number[]; index: number; reduced: boolean; tier: Tier; visible: boolean }) {
  return (
    <Canvas key={p.severities.length} dpr={p.tier === 'high' ? [1, 1.6] : [1, 1.35]} camera={{ fov: 42, position: [0, 6, 15], near: 0.1, far: 160 }} gl={{ antialias: p.tier === 'low' }} frameloop={!p.visible ? 'never' : p.reduced ? 'demand' : 'always'} aria-hidden>
      <color attach="background" args={['#060606']} />
      <Rig {...p} />
      {p.tier === 'high' && <Effects bloom={0.8} />}
    </Canvas>
  )
}
