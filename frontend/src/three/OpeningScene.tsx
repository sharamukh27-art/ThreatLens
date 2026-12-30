import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { Core } from './Core'
import { Effects } from './Effects'
import { Particles } from './Particles'
import { Pathway, Pylons } from './Pathway'
import type { Tier } from './quality'
import type { Stage } from './stage'
import { Sky, Terrain } from './Terrain'
import { createUniforms, pathLength } from './world'


const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const PATH = [V(-58, 0, 40), V(-38, 0, 27), V(-22, 0, 33), V(-6, 0, 15), V(13, 0, 11), V(20, 0, -7), V(6, 0, -15), V(0, 0, -30)]
const CORE = V(0, 13.2, -30)

const curve = (p: THREE.Vector3[]) => new THREE.CatmullRomCurve3(p, false, 'centripetal')
// Low flight beside the path, then a climb that turns to face the core.
const EYE = curve([V(-66, 7.5, 53), V(-51, 3.4, 42), V(-33, 3.2, 38), V(-17, 4.6, 33), V(-6, 8, 27), V(0, 11.2, 14)])
const LOOK = curve([V(-50, 0, 34), V(-33, 1.2, 27), V(-12, 1.6, 21), V(6, 3, 6), V(5, 9, -20), V(0, 12.4, -30)])
// After the reveal, scrolling orbits the core and drops back to the ground.
const EYE_S = curve([V(0, 11.2, 14), V(20, 9, 4), V(25, 4.2, -18), V(7, 26, -2), V(0, 13, -4)])
const LOOK_S = curve([V(0, 12.4, -30), V(-7, 12, -30), V(4, 5, -20), V(2, 3, -20), V(0, 13.2, -30)])

function Director({ stage, tier }: { stage: Stage; tier: Tier }) {
  const world = useMemo(() => { const w = createUniforms(PATH); w.uCore.value.copy(CORE); return w }, [])
  const build = useMemo(() => ({ value: 0 }), [])
  const sparks = useMemo(() => ({ value: 0 }), [])
  const group = useMemo(() => new THREE.Group(), [])
  const { camera, size } = useThree()
  const len = pathLength(world)
  const eye = useMemo(() => V(0, 0, 0), []), look = useMemo(() => V(0, 0, 0), []), aim = useMemo(() => V(0, 0, 0), [])
  const mouse = useMemo(() => new THREE.Vector2(), [])

  useFrame(({ pointer }, dt) => {
    const d = Math.min(dt, 0.05)
    world.uTime.value += d
    world.uReveal.value = stage.reveal
    world.uWake.value = stage.wake
    world.uLit.value = stage.signal * (len + 1)
    world.uCoreGain.value = stage.core * (1 + stage.dive * 2)
    build.value = stage.core
    sparks.value = stage.sparks
    group.rotation.y += d * 0.07
    group.rotation.x = 0.22
    if (stage.scroll > 0) { EYE_S.getPoint(stage.scroll, eye); LOOK_S.getPoint(stage.scroll, look) } else { EYE.getPoint(stage.cam, eye); LOOK.getPoint(stage.cam, look) }
    // Portrait screens need more distance to fit the core.
    if (size.width < size.height) eye.lerp(aim.copy(CORE).lerp(eye, 1.5), stage.cam)
    mouse.lerp(pointer, 0.03)
    eye.x += mouse.x * 0.8 * stage.cam
    eye.y += mouse.y * 0.4 * stage.cam
    if (stage.dive > 0) { eye.lerp(CORE, stage.dive * 0.93); look.lerp(CORE, Math.min(1, stage.dive * 3)) }
    camera.position.copy(eye)
    camera.lookAt(look)
    const cam = camera as THREE.PerspectiveCamera
    const fov = 46 + stage.dive * 34
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix() }
  })

  return (
    <>
      <Sky world={world} />
      <Terrain world={world} detail={tier === 'high' ? 1 : 2} extent={tier === 'high' ? 80 : 64} clear={PATH} />
      <Pathway world={world} points={PATH} />
      <Pylons world={world} points={PATH} />
      <Particles world={world} count={tier === 'high' ? 2200 : 600} gain={sparks} spread={60} height={24} />
      <primitive object={group} position={CORE}><Core world={world} build={build} detail={tier === 'high' ? 12 : 8} /></primitive>
    </>
  )
}

/** Development aid: `?step` renders only when a script asks, for stills and film capture. */
const STEP = import.meta.env.DEV && new URLSearchParams(location.search).has('step')

export function OpeningScene({ stage, tier, onReady, active = true }: { stage: Stage; tier: Tier; onReady(): void; active?: boolean }) {
  return (
    <Canvas dpr={tier === 'high' ? [1, 1.75] : [1, 1.35]} camera={{ fov: 46, near: 0.1, far: 220, position: [-66, 7.5, 53] }} gl={{ antialias: tier === 'low', powerPreference: 'high-performance' }} frameloop={active && !STEP ? 'always' : 'never'} aria-hidden>
      <color attach="background" args={['#050505']} />
      <Director stage={stage} tier={tier} />
      {tier === 'high' && <Effects bloom={1.25} />}
      <Ready onReady={onReady} />
    </Canvas>
  )
}

function Ready({ onReady }: { onReady(): void }) {
  const { gl, scene, camera, advance } = useThree()
  useEffect(() => { if (STEP) Object.assign(window, { __advance: advance }) }, [advance])
  useEffect(() => {
    let live = true
    // Compile shaders before the film starts so its first seconds do not stutter.
    gl.compileAsync(scene, camera).catch(() => {}).then(() => { if (live) onReady() })
    return () => { live = false }
  }, [gl, scene, camera, onReady])
  return null
}
