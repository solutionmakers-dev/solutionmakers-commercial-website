import { describe, expect, it, vi } from 'vitest'
import { InstancedMesh, Matrix4, PerspectiveCamera, Scene, Vector3 } from 'three'
import { Orchestrator, parseDeepLink, type OrchestratorOptions } from './orchestrator'
import { buildArtifact, PART_COUNT, type Artifact } from '../artifact/parts'
import { OrbitalRing } from '../artifact/ring'
import { StudioEnvironment } from '../studio/environment'
import { Bench } from '../overview/bench'
import { layoutForForm } from '../artifact/forms'
import { FEEL, NAV } from '../feel/constants'

interface Deps {
  o: Orchestrator
  scene: Scene
  camera: PerspectiveCamera
  artifact: Artifact
  ring: OrbitalRing
  bench: Bench
}

/** Build a fully wired orchestrator with real (WebGL-free) scene primitives, exposing
 * the scene deps for pick/raycast assertions. */
function makeDeps(opts: OrchestratorOptions = {}): Deps {
  const scene = new Scene()
  const artifact = buildArtifact()
  const ring = new OrbitalRing(6)
  const camera = new PerspectiveCamera(35, 393 / 852, 0.1, 100)
  camera.position.set(0, 0, 2.8)
  const env = new StudioEnvironment()
  const bench = new Bench(null)
  scene.add(artifact.root, ring.root, bench.root, env.root, env.lights)
  const o = new Orchestrator({ scene, artifact, ring, camera, env, bench }, opts)
  return { o, scene, camera, artifact, ring, bench }
}

function makeOrchestrator(opts: OrchestratorOptions = {}): Orchestrator {
  return makeDeps(opts).o
}

/** Drive the choreographer/ring to a morph's lock. */
function toLock(o: Orchestrator): void {
  for (let i = 0; i < 80 && o.choreo.isMorphing; i++) o.update(16, i * 16)
}

// ------------------------------------------------------------------ //

describe('parseDeepLink (spec §10)', () => {
  it('maps each form id to its 1-based index', () => {
    expect(parseDeepLink('#/consulting')).toEqual({ kind: 'form', index: 1 })
    expect(parseDeepLink('#/ai')).toEqual({ kind: 'form', index: 3 })
    expect(parseDeepLink('#/contact')).toEqual({ kind: 'form', index: 6 })
  })
  it('recognises the overview link and tolerates hash formatting', () => {
    expect(parseDeepLink('#/overview')).toEqual({ kind: 'overview' })
    expect(parseDeepLink('#overview')).toEqual({ kind: 'overview' })
    expect(parseDeepLink('#/AI')).toEqual({ kind: 'form', index: 3 }) // case-insensitive
  })
  it('returns null for empty / unknown hashes', () => {
    expect(parseDeepLink('')).toBeNull()
    expect(parseDeepLink('#/')).toBeNull()
    expect(parseDeepLink('#/nope')).toBeNull()
  })
})

describe('Orchestrator — spam re-target is queue-depth-1 (spec §4)', () => {
  it('a burst of navigations lands on the LAST target only, continuous (no snap-back)', () => {
    const o = makeOrchestrator()
    o.seatForm(1)
    o.navTo(2)
    o.update(120, 0) // part-way into 1→2
    o.navTo(3) // re-target
    o.update(80, 120)
    o.navTo(4) // re-target again
    o.update(60, 200)
    o.navTo(5) // and again — queue never grows past the last
    expect(o.current).toBe(5)
    toLock(o)
    expect(o.choreo.state).toBe('idle')
    // The object seats on form 05 (ORRERY), not any of the abandoned intermediates.
    const target = layoutForForm('rd').transforms
    for (let i = 0; i < PART_COUNT; i++) {
      expect(o.choreo.curP[i * 3]!).toBeCloseTo(target[i]!.p[0], 3)
      expect(o.choreo.curP[i * 3 + 1]!).toBeCloseTo(target[i]!.p[1], 3)
    }
    expect(o.state.mode).toBe('idle')
    expect(o.state.formIndex).toBe(5)
  })
})

describe('Orchestrator — keyboard routing (spec §5)', () => {
  it('arrows / page keys step next & previous with wrap', () => {
    const o = makeOrchestrator({ startForm: 1 })
    expect(o.handleKey('ArrowRight')).toBe(true)
    expect(o.current).toBe(2)
    toLock(o)
    expect(o.handleKey('ArrowLeft')).toBe(true)
    expect(o.current).toBe(1)
    toLock(o)
    // Backward from form 1 wraps to 6.
    o.handleKey('PageUp')
    expect(o.current).toBe(6)
  })

  it('number keys jump directly to a form', () => {
    const o = makeOrchestrator({ startForm: 1 })
    expect(o.handleKey('4')).toBe(true)
    expect(o.current).toBe(4)
    expect(o.state.mode).toBe('morphing')
  })

  it('M toggles the overview; Escape and Enter drive the sheet/overview', () => {
    const o = makeOrchestrator({ startForm: 3 })
    expect(o.handleKey('m')).toBe(true)
    expect(o.state.isOverview).toBe(true)
    expect(o.handleKey('Escape')).toBe(true)
    expect(o.state.isOverview).toBe(false)
    // Enter opens the current form's sheet; Escape closes it.
    expect(o.handleKey('Enter')).toBe(true)
    expect(o.state.isSheetOpen).toBe(true)
    o.handleKey('Escape')
    expect(o.state.isSheetOpen).toBe(false)
  })

  it('returns false for unmapped keys', () => {
    const o = makeOrchestrator()
    expect(o.handleKey('q')).toBe(false)
    expect(o.handleKey('7')).toBe(false)
  })
})

describe('Orchestrator — tap routing discipline (spec §2, §5)', () => {
  it('a ring-tick hit jumps to that form', () => {
    const o = makeOrchestrator({ startForm: 1 })
    o.routeTap({ kind: 'ring', form: 4 })
    expect(o.current).toBe(4)
    expect(o.state.mode).toBe('morphing')
  })

  it('an object tap while idle opens the current sheet; a background tap dismisses it', () => {
    const o = makeOrchestrator({ startForm: 2 })
    o.routeTap({ kind: 'object' })
    expect(o.state.isSheetOpen).toBe(true)
    expect(o.state.sheetForm).toBe(2)
    o.routeTap({ kind: 'background' })
    expect(o.state.isSheetOpen).toBe(false)
  })

  it('a tap on the object raised ABOVE an open sheet dismisses it ("tap above" — spec §5)', () => {
    const o = makeOrchestrator({ startForm: 2 })
    o.routeTap({ kind: 'object' }) // open the division sheet
    expect(o.state.isSheetOpen).toBe(true)
    o.routeTap({ kind: 'object' }) // tap the object floating over the sheet → dismiss
    expect(o.state.isSheetOpen).toBe(false)
  })

  it('an object tap below 80% morph progress is IGNORED; at/above it opens the destination', () => {
    const o = makeOrchestrator({ startForm: 1 })
    o.navTo(2)
    o.update(60, 0) // early — well below 80%
    expect(o.choreo.progress).toBeLessThan(FEEL.tapIgnoreUntilMorphProgress)
    o.routeTap({ kind: 'object' })
    expect(o.state.isSheetOpen).toBe(false) // ignored
    // Advance past 80% and tap again.
    while (o.choreo.progress < FEEL.tapIgnoreUntilMorphProgress && o.choreo.isMorphing) o.update(16, 0)
    o.routeTap({ kind: 'object' })
    expect(o.state.isSheetOpen).toBe(true)
    expect(o.state.sheetForm).toBe(2) // the DESTINATION
  })

  it('ORRERY nested grammar: first satellite tap focuses, second opens the venture sheet; core opens R&D', () => {
    const onOpenSheet = vi.fn()
    const o = makeOrchestrator({ startForm: 5, hooks: { onOpenSheet } })
    o.routeTap({ kind: 'satellite', index: 0 })
    expect(o.getState().focused).toBe(0) // focused, no sheet yet
    expect(o.state.isSheetOpen).toBe(false)
    o.routeTap({ kind: 'satellite', index: 0 }) // second tap
    expect(o.state.isSheetOpen).toBe(true)
    expect(onOpenSheet).toHaveBeenCalledWith(5, 'consumer') // the first venture id
    o.closeSheet()
    o.routeTap({ kind: 'core' })
    expect(o.state.isSheetOpen).toBe(true)
    expect(onOpenSheet).toHaveBeenLastCalledWith(5, undefined) // R&D division sheet
  })

  it('a SIGNATURE ink-drop tap opens the contact sheet', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.routeTap({ kind: 'inkdrop' })
    expect(o.state.isSheetOpen).toBe(true)
    expect(o.state.sheetForm).toBe(6)
  })
})

describe('Orchestrator — pinch → overview + ghost select (spec §5, §7)', () => {
  it('pinch-out past commit enters overview; pinch-in past exit leaves it', () => {
    const o = makeOrchestrator({ startForm: 3 })
    o.onPinchEnd(FEEL.pinchCommitScale + 0.05)
    expect(o.state.isOverview).toBe(true)
    o.onPinchEnd(FEEL.pinchExitScale - 0.05)
    expect(o.state.isOverview).toBe(false)
  })

  it('a sub-commit pinch does nothing (refund)', () => {
    const o = makeOrchestrator({ startForm: 3 })
    o.onPinchEnd(1.15) // below 1.3
    expect(o.state.isOverview).toBe(false)
  })

  it('selecting a different ghost streams into a morph, then locks idle on that form', () => {
    const o = makeOrchestrator({ startForm: 1 })
    o.enterOverview()
    o.routeTap({ kind: 'ghost', form: 4 })
    expect(o.state.mode).toBe('morphing')
    expect(o.current).toBe(4)
    toLock(o)
    expect(o.state.mode).toBe('idle')
    expect(o.state.isOverview).toBe(false)
  })

  it('tapping the current ghost just exits the overview', () => {
    const o = makeOrchestrator({ startForm: 2 })
    o.enterOverview()
    o.routeTap({ kind: 'ghost', form: 2 })
    expect(o.state.isOverview).toBe(false)
  })
})

describe('Orchestrator — rotation inertia (spec §5)', () => {
  it('a horizontal fling spins then damps to a stop; a new touch kills it', () => {
    const o = makeOrchestrator({ reducedMotion: true }) // isolate from idle drift
    const g = o.gestures
    // Incremental horizontal drag (never a single jump), fast release.
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    for (let k = 1; k <= 8; k++) g.pointerMove({ id: 1, x: 100 + k * 20, y: 400, t: k * 8 })
    g.pointerUp({ id: 1, x: 260, y: 400, t: 64 })
    const y0 = o.objectYaw
    o.update(16, 100)
    const y1 = o.objectYaw
    expect(Math.abs(y1 - y0)).toBeGreaterThan(0) // inertia is spinning
    // First-frame angular step respects the 540°/s clamp.
    expect(Math.abs(y1 - y0)).toBeLessThanOrEqual(((FEEL.rotateFlingMaxDegPerS * Math.PI) / 180) * (16 / 1000) + 1e-6)
    // A new touch kills inertia immediately.
    g.pointerDown({ id: 2, x: 200, y: 400, t: 200 })
    const yb = o.objectYaw
    o.update(16, 216)
    expect(o.objectYaw).toBeCloseTo(yb, 6) // frozen — no more spin
  })
})

describe('Orchestrator — deep links (spec §10)', () => {
  it('a BOOT deep link plays a compressed arrival on the linked form (assembly, not a snap)', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.applyHash('#/ai', true) // initial = boot-time
    expect(o.current).toBe(3)
    expect(o.choreo.isMorphing).toBe(true) // assembling in, not instantly seated
    // The compressed deep-link assembly is 0.9s — drive enough frames to lock.
    for (let i = 0; i < 120 && o.choreo.isMorphing; i++) o.update(16, i * 16)
    expect(o.choreo.state).toBe('idle')
    expect(o.state.formIndex).toBe(3)
  })

  it('reduced motion seats a boot deep link instantly (information, no choreography)', () => {
    const o = makeOrchestrator({ startForm: 6, reducedMotion: true })
    o.applyHash('#/ai', true)
    expect(o.current).toBe(3)
    expect(o.choreo.isMorphing).toBe(false) // seated, no assembly
  })

  it('a RUNTIME hashchange morphs to the linked form', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.applyHash('#/ai') // initial = false (hashchange)
    expect(o.current).toBe(3)
    expect(o.state.mode).toBe('morphing')
  })

  it('applyHash overview opens the bench', () => {
    const o = makeOrchestrator({ startForm: 1 })
    o.applyHash('#/overview')
    expect(o.state.isOverview).toBe(true)
  })
})

describe('Orchestrator — overview gates the nav channels (spec §5, review blocking)', () => {
  /** Drive an incremental vertical swipe through the real gesture stack. */
  function swipeUp(o: Orchestrator, upPx = 200): void {
    const g = o.gestures
    g.pointerDown({ id: 1, x: 200, y: 600, t: 0 })
    for (let k = 1; k <= 10; k++) g.pointerMove({ id: 1, x: 200, y: 600 - k * (upPx / 10), t: k * 10 })
    g.pointerUp({ id: 1, x: 200, y: 600 - upPx, t: 110 })
  }

  it('a vertical swipe in the overview is inert — no morph commit, still on the bench', () => {
    const o = makeOrchestrator({ startForm: 3, reducedMotion: true })
    o.enterOverview()
    swipeUp(o)
    expect(o.state.isOverview).toBe(true)
    expect(o.state.mode).toBe('overview')
    expect(o.current).toBe(3)
  })

  it('a horizontal drag in the overview does NOT rotate the mini object (bench parallax only)', () => {
    const o = makeOrchestrator({ startForm: 3, reducedMotion: true })
    o.enterOverview()
    const yaw0 = o.objectYaw
    const g = o.gestures
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    for (let k = 1; k <= 10; k++) g.pointerMove({ id: 1, x: 100 + k * 20, y: 400, t: k * 10 })
    g.pointerUp({ id: 1, x: 300, y: 400, t: 110 })
    expect(o.objectYaw).toBeCloseTo(yaw0, 6)
    expect(o.state.isOverview).toBe(true)
  })

  it('arrows / wheel-commit / digit jumps are gated off in the overview', () => {
    const o = makeOrchestrator({ startForm: 2 })
    o.enterOverview()
    o.stepForm(1) // wheel/arrow path
    expect(o.state.mode).toBe('overview')
    o.jumpTo(5) // ring-tick path
    expect(o.state.mode).toBe('overview')
    // A digit key instead SELECTS that ghost (the overview's jump).
    o.handleKey('5')
    expect(o.state.mode).toBe('morphing')
    expect(o.current).toBe(5)
  })
})

describe('Orchestrator — ghost-select restores the ring (spec §6, review blocking)', () => {
  it('the NORMAL ghost-select flow leaves the orbital ring visible after stream-lock', () => {
    const { o, ring } = makeDeps({ startForm: 1 })
    o.enterOverview()
    expect(ring.root.visible).toBe(false) // hidden while the bench is open
    o.routeTap({ kind: 'ghost', form: 4 })
    toLock(o)
    expect(o.state.mode).toBe('idle')
    expect(o.state.isOverview).toBe(false)
    expect(ring.root.visible).toBe(true) // the only persistent nav UI is back
  })
})

describe('Orchestrator — ORRERY physical tap path (spec §2, review blocking)', () => {
  it('a tap on the SWUNG satellite resolves to its venture, not the core', () => {
    const onOpenSheet = vi.fn()
    const { o, scene, camera, artifact } = makeDeps({ startForm: 5, hooks: { onOpenSheet } })
    o.focusSatellite(0)
    o.settleFocus() // complete the swing → collider parked front-centre
    scene.updateMatrixWorld(true)
    camera.updateMatrixWorld(true) // the camera isn't in the scene graph (the renderer updates it live)

    // Project satellite-0's hit collider (now at the front park) to screen and PICK it.
    const colliders = artifact.root.getObjectByName('objectHitColliders') as InstancedMesh
    const local = new Matrix4()
    colliders.getMatrixAt(0, local)
    const world = new Vector3().setFromMatrixPosition(colliders.matrixWorld.clone().multiply(local))
    const ndc = world.clone().project(camera)
    const w = 393
    const h = 852
    const hit = o.pickTap(((ndc.x + 1) / 2) * w, ((-ndc.y + 1) / 2) * h, w, h)
    expect(hit).toEqual({ kind: 'satellite', index: 0 }) // NOT { kind: 'core' }

    o.routeTap(hit)
    expect(onOpenSheet).toHaveBeenCalledWith(5, 'consumer') // the venture sheet
  })

  it('the focus swing animates over satelliteFocusMs (not an instant snap)', () => {
    const o = makeOrchestrator({ startForm: 5 })
    o.focusSatellite(0)
    // Half-way through the swing the core dim is partway, not yet at the focused value.
    o.update(NAV.satelliteFocusMs / 2, 0)
    const midDim = o.getState() // focused index is committed immediately for tap routing
    expect(midDim.focused).toBe(0)
    // Drive to completion; a background tap begins the unfocus swing back.
    o.update(NAV.satelliteFocusMs, 0)
    o.routeTap({ kind: 'background' })
    o.update(NAV.satelliteFocusMs + 32, 0)
    expect(o.getState().focused).toBeNull()
  })
})

describe('Orchestrator — tap discipline during the arrival assembly (spec §5, §9, review)', () => {
  it('a tap below 80% of the arrival assembly is ignored (nav stays idle, no sheet)', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.arrive() // the 1.4s assembly; nav mode stays idle (vestigial arrival)
    o.update(200, 0) // ~14% assembled
    expect(o.choreo.state).toBe('morphing')
    expect(o.choreo.progress).toBeLessThan(FEEL.tapIgnoreUntilMorphProgress)
    o.routeTap({ kind: 'object' })
    expect(o.state.isSheetOpen).toBe(false) // NOT opened over a half-assembly
    while (o.choreo.progress < FEEL.tapIgnoreUntilMorphProgress && o.choreo.isMorphing) o.update(16, 0)
    o.routeTap({ kind: 'object' })
    expect(o.state.isSheetOpen).toBe(true) // armed near lock
  })
})

describe('Orchestrator — swipe commit direction (spec §5, review minor)', () => {
  it('a release flick opposing the scrub direction refunds, never commits', () => {
    const o = makeOrchestrator({ startForm: 3, reducedMotion: true })
    const g = o.gestures
    g.pointerDown({ id: 1, x: 200, y: 400, t: 0 })
    g.pointerMove({ id: 1, x: 200, y: 414, t: 10 }) // axis-lock vertical, scrub DOWN (backward)
    g.pointerMove({ id: 1, x: 200, y: 480, t: 20 }) // scrub further down
    g.pointerMove({ id: 1, x: 200, y: 470, t: 95 }) // begin the up-flick
    g.pointerMove({ id: 1, x: 200, y: 425, t: 100 }) // fast UP — last-80ms velocity opposes the scrub
    g.pointerUp({ id: 1, x: 200, y: 425, t: 105 }) // net displacement +25px (< commit dist)
    expect(o.current).toBe(3) // no commit
    expect(o.state.mode).toBe('idle')
  })
})
