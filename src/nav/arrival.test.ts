import { describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Scene } from 'three'
import { Orchestrator, type OrchestratorOptions } from './orchestrator'
import { buildArtifact } from '../artifact/parts'
import { OrbitalRing } from '../artifact/ring'
import { StudioEnvironment } from '../studio/environment'
import { Bench } from '../overview/bench'
import { ARRIVAL, FEEL, STORAGE } from '../feel/constants'

/** Build a WebGL-free orchestrator (no DOM) for arrival-wiring assertions. */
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

/** A tiny in-memory localStorage stand-in. */
function fakeStorage(seed: Record<string, string> = {}): {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  map: Record<string, string>
} {
  const map: Record<string, string> = { ...seed }
  return { map, getItem: (k) => (k in map ? map[k]! : null), setItem: (k, v) => void (map[k] = v) }
}

function toLock(o: Orchestrator): void {
  for (let i = 0; i < 200 && o.choreo.isMorphing; i++) o.update(16, i * 16)
}

describe('Arrival — first visit vs return-visit compression (spec §9)', () => {
  it('a first visit plays the full 1.4s assembly, marks visited, and teaches at LOCK (not t≈0.4s)', () => {
    const storage = fakeStorage()
    const onTeach = vi.fn()
    const o = makeOrchestrator({ storage, hooks: { onTeach } })
    o.arrive()
    expect(o.choreo.isMorphing).toBe(true)
    expect(o.choreo.lockMs).toBe(FEEL.arrivalAssemblyMs) // 1400
    expect(storage.map[STORAGE.visited]).toBe('1') // next visit will compress
    expect(onTeach).not.toHaveBeenCalled() // deferred to the arrival lock (spec §9 ~t=2.3s)
    toLock(o)
    expect(onTeach).toHaveBeenCalledTimes(1) // fired once the SIGNATURE seated
  })

  it('a return visit plays the compressed 0.9s assembly and does NOT teach', () => {
    const storage = fakeStorage({ [STORAGE.visited]: '1' })
    const onTeach = vi.fn()
    const o = makeOrchestrator({ storage, hooks: { onTeach } })
    o.arrive()
    expect(o.choreo.isMorphing).toBe(true)
    expect(o.choreo.lockMs).toBe(ARRIVAL.returnAssemblyMs) // 900
    toLock(o)
    expect(onTeach).not.toHaveBeenCalled()
  })

  it('the teaching beat fires a 10% pre-tension nudge toward Form 01 at the arrival lock (spec §9)', () => {
    const storage = fakeStorage()
    const o = makeOrchestrator({ storage })
    o.arrive()
    let sawSettle = false
    for (let i = 0; i < 200 && o.choreo.isMorphing; i++) {
      o.update(16, i * 16)
      if (o.choreo.state === 'refunding') sawSettle = true // the nudge settling back
    }
    expect(sawSettle).toBe(true) // the pre-tension nudge really ran (not the chevron alone)
    expect(o.choreo.state).toBe('idle') // and it resolves cleanly back to rest
    expect(o.current).toBe(6) // the nudge never counts as leaving SIGNATURE
    expect(o.hasNavigatedAway).toBe(false)
  })
})

describe('Deep-link arrival compression (spec §9/§10)', () => {
  it('a boot deep link marks visited and uses the compressed assembly, not the full 1.4s', () => {
    const storage = fakeStorage()
    const o = makeOrchestrator({ storage })
    o.applyHash('#/ai', true)
    expect(o.current).toBe(3)
    expect(o.choreo.isMorphing).toBe(true) // assembling in, not an instant snap
    expect(o.choreo.lockMs).toBe(ARRIVAL.returnAssemblyMs) // compressed (0.9s), not 1400
    expect(storage.map[STORAGE.visited]).toBe('1') // the next home visit also compresses
  })
})

describe('Arrival — prefers-reduced-motion path (spec §9)', () => {
  it('the no-hash boot seats the home form with NO choreography', () => {
    const onMorphCommit = vi.fn()
    const o = makeOrchestrator({ reducedMotion: true, hooks: { onMorphCommit } })
    o.applyHash('', true) // boot-time application
    expect(o.choreo.isMorphing).toBe(false)
    expect(o.choreo.state).toBe('idle')
    expect(o.choreo.progress).toBe(1)
    expect(o.current).toBe(6)
    expect(onMorphCommit).not.toHaveBeenCalled()
  })

  it('a deep-linked reduced-motion boot seats the target form immediately (no morph)', () => {
    const o = makeOrchestrator({ reducedMotion: true })
    o.applyHash('#/ai', true)
    expect(o.choreo.isMorphing).toBe(false)
    expect(o.current).toBe(3)
    expect(o.state.formIndex).toBe(3)
  })

  it('reduced motion never teaches even on a first visit', () => {
    const storage = fakeStorage()
    const onTeach = vi.fn()
    const o = makeOrchestrator({ reducedMotion: true, storage, hooks: { onTeach } })
    o.arrive()
    toLock(o)
    expect(onTeach).not.toHaveBeenCalled()
  })
})

describe('SIGNATURE home framing — hasNavigatedAway (spec §2)', () => {
  it('starts false at boot and flips true after the first navigation', () => {
    const o = makeOrchestrator({ startForm: 6 })
    expect(o.hasNavigatedAway).toBe(false)
    o.stepForm(1) // swipe to FORM 01
    expect(o.hasNavigatedAway).toBe(true)
  })

  it('an overview ghost-select also counts as navigating away', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.enterOverview()
    o.selectGhost(2)
    expect(o.hasNavigatedAway).toBe(true)
  })

  it('a same-form re-target during the arrival keeps the SIGNATURE home framing (spec §2)', () => {
    const o = makeOrchestrator({ startForm: 6 })
    o.arrive() // assembling FORM 06
    o.update(200, 0) // mid-assembly, still morphing
    o.jumpTo(6) // tap ring-tick 06 — the SAME form
    expect(o.hasNavigatedAway).toBe(false) // never left 06 → title stays the wordmark reveal
  })
})

describe('Title + haptic hooks fire on a real morph (spec §4)', () => {
  it('onMorphCommit / onMorphProgress / onFormChange fire with the destination form', () => {
    const onMorphCommit = vi.fn()
    const onMorphProgress = vi.fn()
    const onFormChange = vi.fn()
    const o = makeOrchestrator({ startForm: 1, hooks: { onMorphCommit, onMorphProgress, onFormChange } })
    o.navTo(3)
    expect(onMorphCommit).toHaveBeenCalledWith(1, 3, expect.any(Number)) // left form 1, heading to 3
    toLock(o)
    expect(onMorphProgress.mock.calls.length).toBeGreaterThan(3)
    expect(onMorphProgress.mock.calls.at(-1)![0]).toBeCloseTo(1, 5)
    expect(onMorphProgress.mock.calls.at(-1)![1]).toBe(3)
    expect(onFormChange).toHaveBeenLastCalledWith(3)
  })

  it('a post-boot re-seat settles the title/mirror immediately via onFormChange', () => {
    const onFormChange = vi.fn()
    const o = makeOrchestrator({ startForm: 6, hooks: { onFormChange } })
    o.seatForm(2)
    expect(onFormChange).toHaveBeenLastCalledWith(2)
  })

  it('drives the commit + lock haptics (navigator.vibrate 10 / 20 — spec §4)', () => {
    const vibrate = vi.fn()
    const o = makeOrchestrator({ startForm: 1, vibrate })
    o.navTo(2)
    expect(vibrate).toHaveBeenCalledWith(10) // commit
    toLock(o)
    expect(vibrate).toHaveBeenCalledWith(20) // lock
  })
})

describe('Arrival — ring beat: hidden through assembly, calibrates in at lock (spec §9)', () => {
  /** Build a WebGL-free orchestrator AND return its ring for opacity assertions. */
  function build(opts: OrchestratorOptions = {}): { o: Orchestrator; ring: OrbitalRing } {
    const scene = new Scene()
    const artifact = buildArtifact()
    const ring = new OrbitalRing(6)
    const camera = new PerspectiveCamera(35, 393 / 852, 0.1, 100)
    camera.position.set(0, 0, 2.8)
    const env = new StudioEnvironment()
    const bench = new Bench(null)
    scene.add(artifact.root, ring.root, bench.root, env.root, env.lights)
    return { o: new Orchestrator({ scene, artifact, ring, camera, env, bench }, opts), ring }
  }

  it('a first visit hides the ring during the fly-in, then fades + calibrates it back to idle', () => {
    const storage = fakeStorage()
    const { o, ring } = build({ storage })
    o.arrive()
    expect(ring.opacityValue).toBe(0) // absent while the parts assemble
    toLock(o)
    for (let i = 0; i < 80; i++) o.update(16, i * 16) // let the calibration spin + fade complete
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityIdle, 3)
    expect(ring.activeForm).toBe(6) // parked on SIGNATURE at the reticle
  })

  it('a return visit keeps the ring parked + visible — no hide, no calibration spin', () => {
    const storage = fakeStorage({ [STORAGE.visited]: '1' })
    const { o, ring } = build({ storage })
    o.arrive()
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityIdle, 6)
  })
})
