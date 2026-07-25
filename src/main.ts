/**
 * Boot (spec §3, §11) — T1 scaffold.
 *
 * Composes the renderer, post chain, studio environment, adaptive quality and a
 * fixed product-photography camera. A TEMPORARY reflective placeholder cluster
 * stands at the origin to validate the lighting/specular/bloom story; it is
 * removed in T2 when the real 70-part artifact arrives.
 */
import './style.css'
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
} from 'three'
import { ACCENTS, RENDER, STUDIO } from './feel/constants'
import { Post } from './core/post'
import { QualityManager } from './core/quality'
import { clampPixelRatio, createRenderer, resizeRenderer } from './core/renderer'
import { StudioEnvironment } from './studio/environment'

const canvas = document.getElementById('scene') as HTMLCanvasElement | null
if (canvas) {
  try {
    boot(canvas)
  } catch (err) {
    console.error('[artifact] WebGL boot failed', err)
    document.getElementById('mirror')?.setAttribute('data-fallback', 'true')
  }
}

function boot(canvas: HTMLCanvasElement): void {
  const renderer = createRenderer(canvas)

  const scene = new Scene()
  const camera = new PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 100)
  camera.position.set(0, 0, 2.8)
  camera.lookAt(0, 0, 0)

  const env = new StudioEnvironment()
  scene.add(env.root, env.lights)
  env.applyEnvironment(renderer, scene)
  env.setAccent(ACCENTS.cortex) // T1: validate accent plumbing; T2+ drives this per form

  // — TEMPORARY placeholder cluster (removed in T2) —
  const placeholder = buildPlaceholder()
  scene.add(placeholder)

  const post = new Post(renderer, scene, camera)

  const quality = new QualityManager({
    onChange: (_tier, s) => {
      post.setBloomEnabled(s.bloom)
      post.setGrainEnabled(s.grain)
      env.setFloorMirrorEnabled(s.floorMirror)
      resize()
    },
  })

  function resize(): void {
    const w = window.innerWidth
    const h = window.innerHeight
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    const dpr = quality.effectiveDpr(clampPixelRatio(), RENDER.maxPixelRatio)
    resizeRenderer(renderer, w, h, dpr)
    post.setSize(w, h, dpr)
    env.resize(camera, w, h)
  }
  resize()
  window.addEventListener('resize', resize)

  let last = performance.now()
  function frame(now: number): void {
    const dt = now - last
    last = now
    quality.sample(dt)
    // Slow idle spin so the KEY highlight drags one long streak across the satin
    // metal (specular-story check); real idle choreography lands in a later stage.
    placeholder.rotation.y += 0.0022 * (dt / 16.67)
    post.render()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  if (import.meta.env.DEV) {
    ;(window as unknown as { __smE2E?: unknown }).__smE2E = { renderer, scene, camera, env, quality, post }
  }
}

/** A few metal spheres/boxes + one emissive seam — validates the 3 PBR families. */
function buildPlaceholder(): Group {
  const group = new Group()
  group.name = 'placeholder'

  // Family A — Machined Satin Alloy.
  const satin = () =>
    new MeshStandardMaterial({
      color: STUDIO.metalSatinAlloyHex,
      metalness: 1.0,
      roughness: 0.35,
      envMapIntensity: 1.0,
    })
  // Family B — Anodized Graphite.
  const graphite = () =>
    new MeshStandardMaterial({
      color: STUDIO.metalGraphiteHex,
      metalness: 0.9,
      roughness: 0.55,
      envMapIntensity: 0.65,
    })
  // Family C — Emissive Seam (the only material past the bloom threshold).
  const seam = new MeshStandardMaterial({
    color: 0x05070a,
    metalness: 0,
    roughness: 0.2,
    emissive: ACCENTS.cortex,
    emissiveIntensity: 2.2,
  })

  const core = new Mesh(new SphereGeometry(0.34, 48, 32), satin())
  const boxL = new Mesh(new BoxGeometry(0.34, 0.34, 0.34), graphite())
  boxL.position.set(-0.52, 0.08, 0.06)
  boxL.rotation.set(0.4, 0.6, 0.2)
  const boxR = new Mesh(new BoxGeometry(0.3, 0.5, 0.3), satin())
  boxR.position.set(0.5, -0.06, -0.08)
  boxR.rotation.set(-0.3, -0.4, 0.15)
  const node = new Mesh(new SphereGeometry(0.09, 24, 16), seam)
  node.position.set(0.02, 0.46, 0.22)
  const capsuleTop = new Mesh(new BoxGeometry(0.7, 0.06, 0.14), graphite())
  capsuleTop.position.set(-0.05, -0.42, 0.02)
  capsuleTop.rotation.z = 0.08

  group.add(core, boxL, boxR, node, capsuleTop)
  return group
}
