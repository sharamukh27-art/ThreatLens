import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Core, type CoreArc, type CoreCell } from './Core'
import { Effects } from './Effects'
import { Particles } from './Particles'
import type { Tier } from './quality'
import { createUniforms } from './world'

function Rig({ cells, arcs, pulse, reduced, tier }: { cells: CoreCell[]; arcs: CoreArc[]; pulse: number; reduced: boolean; tier: Tier }) {
  const world = useMemo(() => createUniforms([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), [])
  const build = useMemo(() => ({ value: reduced ? 1 : 0 }), [])
  const gain = useMemo(() => ({ value: reduced ? 0.5 : 0 }), [])
  const group = useRef<THREE.Group>(null!)
  const drag = useRef({ on: false, x: 0, y: 0, vx: 0, vy: 0 })
  const { gl, invalidate, camera, size } = useThree()
  // Keep the whole sphere in view on narrow screens.
  useEffect(() => { camera.position.z = 31 * Math.max(1, 1.02 / (size.width / size.height)); invalidate() }, [camera, size, invalidate])
  useEffect(() => { if (pulse) { world.uPulse.value = reduced ? 0.25 : 1; invalidate() } }, [pulse])
  useEffect(() => { invalidate() }, [cells, arcs])
  useEffect(() => {
    const el = gl.domElement, d = drag.current
    const down = (e: PointerEvent) => { d.on = true; d.x = e.clientX; d.y = e.clientY }
    const move = (e: PointerEvent) => { if (!d.on) return; d.vx = (e.clientX - d.x) * 0.006; d.vy = (e.clientY - d.y) * 0.004; d.x = e.clientX; d.y = e.clientY; group.current.rotation.y += d.vx; group.current.rotation.x = THREE.MathUtils.clamp(group.current.rotation.x + d.vy, -0.9, 0.9); invalidate() }
    const up = () => { d.on = false }
    el.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
    return () => { el.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) }
  }, [gl, invalidate])
  useFrame((_, dt) => {
    const d = Math.min(dt, 0.05), g = drag.current
    if (reduced) return
    world.uTime.value += d
    build.value = Math.min(1, build.value + d * 0.55)
    gain.value = Math.min(0.8, gain.value + d * 0.4)
    world.uPulse.value *= Math.exp(-d * 1.1)
    if (!g.on) { g.vx *= 0.94; group.current.rotation.y += d * 0.09 + g.vx }
  })
  return (
    <>
      <group ref={group} rotation={[0.25, 0, 0]}><Core world={world} radius={9} detail={tier === 'high' ? 11 : 8} build={build} cells={cells} arcs={arcs} /></group>
      <Particles world={world} count={tier === 'high' ? 380 : 140} spread={17} height={26} centre={[0, -13, 0]} gain={gain} />
    </>
  )
}

export default function CoreScene({ cells, arcs, pulse, reduced, tier, visible }: { cells: CoreCell[]; arcs: CoreArc[]; pulse: number; reduced: boolean; tier: Tier; visible: boolean }) {
  return (
    <Canvas dpr={tier === 'high' ? [1, 1.75] : [1, 1.5]} camera={{ fov: 38, position: [0, 0, 31], near: 1, far: 90 }} gl={{ antialias: tier === 'low', powerPreference: 'high-performance' }} frameloop={!visible ? 'never' : reduced ? 'demand' : 'always'} style={{ touchAction: 'pan-y', cursor: 'grab' }} aria-hidden>
      <color attach="background" args={['#070707']} />
      <Rig cells={cells} arcs={arcs} pulse={pulse} reduced={reduced} tier={tier} />
      {tier === 'high' && <Effects bloom={0.7} />}
    </Canvas>
  )
}
