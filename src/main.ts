/**
 * Boot (spec §3–§9) — T4: the interactive machine.
 *
 * Assembles the scene primitives (renderer, post chain, studio environment, adaptive
 * quality, fixed product camera, instanced artifact, orbital ring, overview bench) and
 * hands them to the Orchestrator — the composition brain that wires gestures → nav
 * state → choreographer / ring / idle / camera. main.ts owns no interaction logic; it
 * only builds, boots the arrival assembly, runs the frame loop, and exposes the DEV
 * screenshot seams:
 *   window.__smForm(i)              — statically seat form i (frozen)
 *   window.__smMorph(i)             — real-time choreographed morph to form i
 *   window.__smSeek(from,to,atMs,m) — deterministic mid-morph pose at atMs (frozen)
 *   window.__smArrival(atMs)        — deterministic arrival assembly pose (frozen)
 *   window.__smOverview(i)          — seat form i, open the overview bench (frozen)
 *   window.__smFocusSatellite(i)    — seat ORRERY, focus satellite i (frozen)
 *   window.__smResume()             — leave frozen mode
 */
import './style.css'
import { PerspectiveCamera, Scene } from 'three'
import { ARRIVAL, BENCH, RENDER } from './feel/constants'
import { buildArtifact } from './artifact/parts'
import { OrbitalRing } from './artifact/ring'
import { Bench } from './overview/bench'
import { Orchestrator } from './nav/orchestrator'
import { Post } from './core/post'
import { QualityManager } from './core/quality'
import { clampPixelRatio, createRenderer, resizeRenderer } from './core/renderer'
import { StudioEnvironment } from './studio/environment'
import { TitleLayer, titleModelFor } from './ui/type'
import { SheetLayer } from './ui/sheets'
import { MirrorLayer } from './ui/mirror'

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
  const camera = new PerspectiveCamera(
    RENDER.cameraFovDeg,
    window.innerWidth / window.innerHeight,
    RENDER.cameraNear,
    RENDER.cameraFar,
  )
  camera.position.set(0, 0, RENDER.cameraDistanceZ)
  camera.lookAt(0, 0, 0)

  const env = new StudioEnvironment()
  scene.add(env.root, env.lights)
  env.applyEnvironment(renderer, scene)

  const artifact = buildArtifact()
  scene.add(artifact.root)
  const ring = new OrbitalRing(6)
  scene.add(ring.root)

  const ui = document.getElementById('ui')
  const bench = new Bench(ui)
  scene.add(bench.root)

  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  const requestTilt = makeTiltRequester()
  const storage = safeStorage()

  // — DOM overlay layers (title / sheets / a11y mirror) — built BEFORE the
  // orchestrator so its hooks can drive them (spec §2, §4, §5, §10). —
  const title = ui ? new TitleLayer(ui, { storage, reducedMotion }) : null
  let orchestratorRef: Orchestrator | null = null
  const sheet = ui
    ? new SheetLayer(ui, { onRequestClose: () => orchestratorRef?.closeSheet(), reducedMotion })
    : null
  const mirrorEl = document.getElementById('mirror')
  const mirror = mirrorEl ? new MirrorLayer(mirrorEl) : null

  const orchestrator = new Orchestrator(
    { scene, artifact, ring, camera, env, bench },
    {
      startForm: 6,
      reducedMotion,
      storage,
      vibrate,
      requestTilt,
      hooks: {
        onOpenSheet: (form, satelliteId) => {
          sheet?.show(form, satelliteId)
          title?.setHidden(true) // the lower-third title sits behind the sheet
        },
        onCloseSheet: () => {
          sheet?.hide()
          title?.setHidden(false)
        },
        onFormChange: (form) => {
          title?.settle(titleModelFor(form, { hasNavigatedAway: orchestrator.hasNavigatedAway }))
          sheet?.onFormChange(form)
          mirror?.announceForm(form)
        },
        onMorphCommit: (_from, to, lockMs) => {
          title?.beginMorph(titleModelFor(to, { hasNavigatedAway: orchestrator.hasNavigatedAway }), lockMs)
        },
        onMorphProgress: (p) => title?.progress(p),
        onTeach: () => title?.teach(),
      },
    },
  )
  orchestratorRef = orchestrator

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
    orchestrator.reframe()
  }
  resize()
  window.addEventListener('resize', resize)

  // attach() applies the boot hash (spec §9, §10): the home arrival when there is no
  // hash, a compressed arrival on a deep-linked form, or the overview — reduced motion
  // seats without choreography. main.ts no longer decides the arrival itself.
  orchestrator.attach(canvas)

  // A11y baseline: announce the seated form even before any interaction (spec §5).
  mirror?.announceForm(orchestrator.current)
  // prefers-reduced-motion (spec §9): no assembly choreography played, so seat the
  // title immediately (all information) and fade the whole scene in over 400ms.
  if (reducedMotion) {
    title?.set(titleModelFor(orchestrator.current, { hasNavigatedAway: orchestrator.hasNavigatedAway }))
    document.documentElement.style.setProperty('--sm-fade-ms', `${ARRIVAL.reducedFadeMs}ms`)
    document.documentElement.classList.add('sm-reduced')
  }

  // ---------------------------------------------------------------- //
  // Frame loop                                                        //
  // ---------------------------------------------------------------- //
  let last = performance.now()
  function frame(now: number): void {
    // Clamp dt to >= 0: under emulated/SwiftShader GL the FIRST rAF timestamp runs
    // ~1.7s BEHIND performance.now(), so `now - last` is a large NEGATIVE value that
    // integrates fixed-duration ramps (ring opacity, etc.) past their targets and blew
    // the ring to a flat white band (T4 review R1 blocking 1).
    const dt = Math.max(0, Math.min(64, now - last))
    last = now
    quality.sample(dt)
    orchestrator.update(dt, now)
    // While frozen (DEV screenshot mode) the seam has already rendered the pose once;
    // skip the render so the GPU idles and a headless-SwiftShader ReadPixels capture
    // is not starved by the continuous loop.
    if (!orchestrator.isFrozen) {
      if (bench.opacityValue > 0 || bench.isOpen) bench.updateLabels(camera, window.innerWidth, window.innerHeight)
      post.render()
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  if (import.meta.env.DEV) installDevSeams()

  // ---------------------------------------------------------------- //
  // DEV screenshot seams (tree-shaken from prod)                      //
  // ---------------------------------------------------------------- //
  function installDevSeams(): void {
    const w = window as unknown as Record<string, unknown>
    w.__smE2E = { renderer, scene, camera, env, quality, post, artifact, ring, bench, orchestrator, title, sheet, mirror }

    w.__smForm = (i: number): void => {
      orchestrator.setFrozen(false)
      orchestrator.seatForm(i)
      orchestrator.setFrozen(true)
      post.render()
    }
    w.__smMorph = (i: number): void => {
      orchestrator.setFrozen(false)
      orchestrator.jumpTo(i)
    }
    w.__smSeek = (from: number, to: number, atMs: number): void => {
      orchestrator.setFrozen(false)
      orchestrator.seatForm(from)
      orchestrator.jumpTo(to)
      orchestrator.setFrozen(true)
      // Drive the choreographer/ring directly (frozen skips the auto-advance).
      let t = 0
      while (t < atMs) {
        const dt = Math.min(16, atMs - t)
        orchestrator.choreo.update(dt)
        ring.update(dt)
        t += dt
      }
      post.render()
    }
    w.__smArrival = (atMs: number): void => {
      orchestrator.setFrozen(false)
      orchestrator.arrive()
      orchestrator.setFrozen(true)
      // Step in small increments so the choreographer's onLock (which fires the ring
      // calibration beat, spec §9) lands at the right time and the ring's calibration
      // spin + fade-in advance frame-accurately after it — one big update would seat the
      // ring instantly and hide the beat.
      let t = 0
      while (t < atMs) {
        const dt = Math.min(16, atMs - t)
        orchestrator.choreo.update(dt)
        ring.update(dt)
        t += dt
      }
      post.render()
    }
    w.__smOverview = (i: number): void => {
      orchestrator.setFrozen(false)
      orchestrator.seatForm(i)
      orchestrator.enterOverview()
      orchestrator.setFrozen(true)
      // Fast-forward the bench fade + place its labels for the frame.
      for (let k = 0; k < Math.ceil(BENCH.fadeMs / 16) + 1; k++) bench.update(16)
      bench.updateLabels(camera, window.innerWidth, window.innerHeight)
      post.render()
    }
    w.__smFocusSatellite = (i: number): void => {
      orchestrator.setFrozen(false)
      orchestrator.seatForm(5)
      orchestrator.focusSatellite(i)
      orchestrator.settleFocus() // snap the swing to full focus for the frozen frame
      orchestrator.setFrozen(true)
      post.render()
    }
    w.__smSheet = (i: number, satelliteId?: string): void => {
      orchestrator.setFrozen(false)
      orchestrator.seatForm(i)
      orchestrator.openSheet(i, satelliteId)
      // Advance the camera sheet-raise (~320ms) to rest for the frozen frame; the DOM
      // sheet's own CSS transition settles during the capture wait.
      for (let k = 0; k < 40; k++) orchestrator.update(16, k * 16)
      orchestrator.setFrozen(true)
      post.render()
    }
    w.__smResume = (): void => {
      orchestrator.setFrozen(false)
      last = performance.now()
    }
  }

  function vibrate(ms: number): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms)
  }
}

/** iOS 13+ gates DeviceOrientation behind a user-gesture permission prompt. Returns a
 * requester (or undefined where no permission is needed — the orchestrator then
 * attaches deviceorientation directly). */
function makeTiltRequester(): (() => Promise<boolean>) | undefined {
  const DOE = (typeof window !== 'undefined' ? window.DeviceOrientationEvent : undefined) as
    | (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> })
    | undefined
  if (DOE && typeof DOE.requestPermission === 'function') {
    return async () => {
      try {
        return (await DOE.requestPermission!()) === 'granted'
      } catch {
        return false
      }
    }
  }
  return undefined
}

function safeStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void } | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {
    /* storage blocked (private mode) */
  }
  return null
}
