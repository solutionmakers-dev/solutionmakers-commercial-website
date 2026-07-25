/**
 * Boot (spec §3, §11) — T2: the real 70-part artifact.
 *
 * Composes the renderer, post chain, studio environment, adaptive quality and a
 * fixed product-photography camera, then builds the instanced artifact and seats
 * it in one of the six forms. Morph choreography, gestures and idle land in later
 * stages; here a DEV-only switcher (`window.__smForm(1..6)`) statically poses the
 * object so each form can be hero-framed and screenshotted.
 */
import './style.css'
import { PerspectiveCamera, Scene } from 'three'
import { ACCENTS, RENDER } from './feel/constants'
import { FORMS } from './content/content'
import { buildArtifact } from './artifact/parts'
import { layoutForForm } from './artifact/forms'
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
  // Fixed product-photography camera: 1u nominal height ≈ 60% of the portrait
  // viewport at this fov/z (spec §1). Real camera rig (raise-on-tap, tilt) lands later.
  const camera = new PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 100)
  camera.position.set(0, 0, 2.8)
  camera.lookAt(0, 0, 0)

  const env = new StudioEnvironment()
  scene.add(env.root, env.lights)
  env.applyEnvironment(renderer, scene)

  // — The real artifact: 8 instanced meshes, 70 parts (spec §1, §2, §3) —
  const artifact = buildArtifact()
  scene.add(artifact.root)

  /** Statically pose the object in form 1..6 (wraps) — accent, best-face, seat. */
  function showForm(index1to6: number): void {
    const form = FORMS[(((index1to6 - 1) % 6) + 6) % 6]!
    const layout = layoutForForm(form.id)
    artifact.applyTransforms(layout.transforms)
    artifact.setAccent(form.accent)
    // SIGNATURE (contact) carries Seal Crimson on the ink-drop; every other form's
    // ink-drop follows the division accent (one saturated hue on screen — spec §2).
    artifact.setInkAccent(form.id === 'contact' ? ACCENTS.sealCrimson : form.accent)
    env.setAccent(form.accent)
    artifact.root.rotation.y = layout.bestFaceYaw
  }
  // Boot as FORM 06 / SIGNATURE — the monogram is home (spec §1, §9).
  showForm(6)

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
    post.render()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  if (import.meta.env.DEV) {
    const w = window as unknown as { __smE2E?: unknown; __smForm?: (i: number) => void }
    w.__smE2E = { renderer, scene, camera, env, quality, post, artifact }
    // Temporary T2 form switcher (removed when the nav state machine lands).
    w.__smForm = showForm
  }
}
