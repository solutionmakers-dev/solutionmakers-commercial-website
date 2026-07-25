/**
 * Boot (spec §3, §4, §6, §8, §11) — T3: living object.
 *
 * Composes the renderer, post chain, studio environment, adaptive quality and a
 * fixed product-photography camera, builds the instanced artifact + the orbital
 * ring, and wires the morph choreographer + living-idle scheduler. Gestures land in
 * T4; here a DEV-only harness drives motion so it is screenshotable:
 *   window.__smForm(i)              — statically seat form i (frozen, no idle)
 *   window.__smMorph(i)             — real-time choreographed morph to form i
 *   window.__smSeek(from,to,atMs,m) — deterministic mid-morph pose at atMs (frozen)
 *   window.__smResume()             — leave frozen mode (idle + morph advance again)
 */
import './style.css'
import { Color, PerspectiveCamera, Scene } from 'three'
import { ACCENTS, FEEL, IDLE, MATERIALS, RENDER, STUDIO } from './feel/constants'
import { FORMS } from './content/content'
import { buildArtifact } from './artifact/parts'
import { FORM_LAYOUTS, layoutForForm, type FormLayout } from './artifact/forms'
import { Choreographer, type Direction } from './artifact/choreographer'
import { Idle } from './artifact/idle'
import { OrbitalRing } from './artifact/ring'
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

  // — The real artifact + the orbital ring (spec §1, §6) —
  const artifact = buildArtifact()
  scene.add(artifact.root)
  const ring = new OrbitalRing(6)
  scene.add(ring.root)

  // ---------------------------------------------------------------- //
  // Choreographer — drives the 70 parts (spec §4)                     //
  // ---------------------------------------------------------------- //
  const _fromCol = new Color()
  const _toCol = new Color()
  const _lerpCol = new Color()
  let fromAccentHex: number = ACCENTS.signature
  let toAccentHex: number = ACCENTS.signature

  /** Instantly seat all accent surfaces to a form's hue. */
  function applyAccent(hex: number, isContact: boolean): void {
    artifact.setAccent(hex)
    artifact.setInkAccent(isContact ? ACCENTS.sealCrimson : hex)
    env.setAccent(hex)
    ring.setAccent(hex)
  }

  const choreo = new Choreographer({
    apply: (t) => artifact.applyTransforms(t),
    hooks: {
      onCommit: (targetIndex) => {
        const form = FORMS[targetIndex - 1]!
        fromAccentHex = toAccentHex
        toAccentHex = form.accent
        ring.setOpacityState('gesture')
        artifact.setInkAccent(form.id === 'contact' ? ACCENTS.sealCrimson : form.accent)
        vibrate(10)
      },
      onProgress: (p) => {
        // Outgoing→incoming hue crossfade over the middle 40% (spec §3, §4).
        const k = Math.max(0, Math.min(1, (p - 0.3) / 0.4))
        _fromCol.set(fromAccentHex)
        _toCol.set(toAccentHex)
        _lerpCol.copy(_fromCol).lerp(_toCol, k)
        const hex = _lerpCol.getHex()
        artifact.setAccent(hex)
        env.setAccent(hex)
        ring.setAccent(hex)
      },
      onLock: (targetIndex) => {
        const form = FORMS[targetIndex - 1]!
        applyAccent(form.accent, form.id === 'contact')
        const layout = layoutForForm(form.id)
        idle.setForm(layout.idleActions, layout.bestFaceYaw)
        ring.setOpacityState('idle')
        vibrate(20)
      },
    },
  })

  // ---------------------------------------------------------------- //
  // Idle — the living machine (spec §8)                               //
  // ---------------------------------------------------------------- //
  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const idle = new Idle(
    {
      getYaw: () => artifact.root.rotation.y,
      setYaw: (y) => (artifact.root.rotation.y = y),
      setKeyIntensity: (m) => (env.keyLight.intensity = STUDIO.keyIntensity * m),
      setSeamEmissive: (m) => (artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity * m),
      applyPartOffset: (id, pos, axis, deg, scale) => choreo.applyPartOffset(id, pos ?? undefined, axis ?? undefined, deg, scale),
      clearPartOffset: (id) => choreo.clearPartOffset(id),
      setTilt: (x, y) => {
        env.setTilt(x, y)
        ring.root.rotation.z = x * 1.3 * (Math.PI / 180) // ring parallax 1.3× (spec §6)
      },
      onInvitation: () => {
        // Teaching nudge (spec §8 layer 5): a 15% partial morph toward the next
        // form + a 10° ring rotation, settling back over 800ms. Consumes the
        // invitation constants directly — a fuller preview than the 10% pre-tension
        // coupling cap the scrub normally enforces (the peak override is reserved
        // for this idle flourish).
        const nextIdx = (currentForm % 6) + 1
        const next = layoutForForm(FORMS[nextIdx - 1]!.id)
        choreo.scrub(
          IDLE.invitationPeakProgress,
          next.transforms,
          { targetIndex: nextIdx, direction: 1 },
          IDLE.invitationPeakProgress,
        )
        ring.nudge(IDLE.invitationRingDeg, 1)
        choreo.refund(IDLE.invitationSettleMs)
        ring.refund(IDLE.invitationSettleMs)
      },
      isMorphing: () => choreo.isMorphing,
    },
    { reducedMotion },
  )

  // ---------------------------------------------------------------- //
  // Seat the home form (FORM 06 / SIGNATURE) — the monogram (spec §1) //
  // ---------------------------------------------------------------- //
  let currentForm = 6
  function seatForm(index1to6: number): void {
    const form = FORMS[(((index1to6 - 1) % 6) + 6) % 6]!
    const layout = layoutForForm(form.id)
    choreo.seat(layout.transforms, form.index)
    applyAccent(form.accent, form.id === 'contact')
    artifact.root.rotation.y = layout.bestFaceYaw
    ring.seat(form.index)
    idle.setForm(layout.idleActions, layout.bestFaceYaw)
    fromAccentHex = form.accent
    toAccentHex = form.accent
    currentForm = form.index
  }
  seatForm(6)

  /** Forward/backward + step-count for a from→to navigation (shortest sweep). */
  function routeTo(target: number): { direction: Direction; steps: number; layout: FormLayout } {
    const from = currentForm
    const fwd = ((target - from) % 6 + 6) % 6
    const direction: Direction = fwd === 0 || fwd <= 3 ? 1 : -1
    const steps = fwd === 0 ? 1 : direction === 1 ? fwd : 6 - fwd
    return { direction, steps, layout: layoutForForm(FORMS[target - 1]!.id) }
  }

  function navTo(target: number, mode: 'standard' | 'fast' | 'wrap' = 'standard'): void {
    if (target === currentForm) return
    const { direction, steps, layout } = routeTo(target)
    const wrap = mode === 'wrap' || (direction === 1 && currentForm === 6 && target === 1)
    choreo.morphTo(layout.transforms, { targetIndex: target, direction, mode: wrap ? 'wrap' : mode })
    ring.morphTo(target, direction, steps, choreo.lockMs)
    currentForm = target
  }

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

  // ---------------------------------------------------------------- //
  // Frame loop — choreographer + idle + ring advance, then render     //
  // ---------------------------------------------------------------- //
  let frozen = false // DEV seek/seat mode: hold the pose, no auto-advance
  let last = performance.now()
  function frame(now: number): void {
    const dt = Math.min(64, now - last) // clamp long tab-switch gaps
    last = now
    quality.sample(dt)
    if (!frozen) {
      choreo.update(dt)
      ring.update(dt)
      idle.update(dt)
    }
    post.render()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  function vibrate(ms: number): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms)
  }

  if (import.meta.env.DEV) {
    const w = window as unknown as Record<string, unknown>
    w.__smE2E = { renderer, scene, camera, env, quality, post, artifact, choreo, ring, idle }

    // Static seat (frozen — no idle drift), for hero framing.
    w.__smForm = (i: number) => {
      frozen = true
      seatForm(i)
      post.render()
    }
    // Real-time choreographed morph (for headed recording).
    w.__smMorph = (i: number, mode?: 'standard' | 'fast' | 'wrap') => {
      frozen = false
      navTo(i, mode ?? 'standard')
    }
    // Deterministic mid-morph pose at atMs (frozen), for screenshot gates. Steps in
    // ~16ms frames so time-integrated effects (the ring's traversed-arc glow decay)
    // read correctly at atMs — a single big-dt update would fire AND fully decay the
    // 400ms glow inside one call. The per-frame choreo/bezel poses are functions of
    // the accumulated clock, so the mid-morph pose is identical either way.
    w.__smSeek = (from: number, to: number, atMs: number, mode?: 'standard' | 'fast' | 'wrap') => {
      frozen = false
      seatForm(from)
      navTo(to, mode ?? 'standard')
      frozen = true
      let t = 0
      while (t < atMs) {
        const dt = Math.min(16, atMs - t)
        choreo.update(dt)
        ring.update(dt)
        t += dt
      }
      post.render()
    }
    // Deterministic arrival assembly at atMs (frozen), for the arrival gate.
    w.__smArrival = (atMs: number) => {
      frozen = false
      const sig = layoutForForm('contact')
      choreo.morphTo(sig.transforms, { targetIndex: 6, direction: 1, mode: 'arrival' })
      currentForm = 6
      frozen = true
      choreo.update(atMs)
      ring.update(atMs)
      post.render()
    }
    w.__smResume = () => {
      frozen = false
      last = performance.now()
    }
    void FORM_LAYOUTS // keep the eager layout build referenced
  }
}
