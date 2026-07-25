import { describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Scene } from 'three'
import { Orchestrator, parseDeepLink, type OrchestratorOptions } from './orchestrator'
import { buildArtifact, PART_COUNT } from '../artifact/parts'
import { OrbitalRing } from '../artifact/ring'
import { StudioEnvironment } from '../studio/environment'
import { Bench } from '../overview/bench'
import { layoutForForm } from '../artifact/forms'
import { FEEL } from '../feel/constants'

/** Build a fully wired orchestrator with real (WebGL-free) scene primitives. */
function makeOrchestrator(opts: OrchestratorOptions = {}): Orchestrator {
  const scene = new Scene()
  const artifact = buildArtifact()
  const ring = new OrbitalRing(6)
  const camera = new PerspectiveCamera(35, 393 / 852, 0.1, 100)
  camera.position.set(0, 0, 2.8)
  const env = new StudioEnvironment()
  const bench = new Bench(null)
  scene.add(artifact.root, ring.root, bench.root, env.root, env.lights)
  return new Orchestrator({ scene, artifact, ring, camera, env, bench }, opts)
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
  it('applyHash lands assembled on the linked form (compressed arrival)', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.applyHash('#/ai')
    expect(o.current).toBe(3)
    expect(o.state.mode).toBe('idle') // seated, not mid-morph
  })
  it('applyHash overview opens the bench', () => {
    const o = makeOrchestrator({ startForm: 1 })
    o.applyHash('#/overview')
    expect(o.state.isOverview).toBe(true)
  })
})
