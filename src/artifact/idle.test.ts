import { describe, expect, it } from 'vitest'
import { Idle, type IdleConfig, type IdleDeps } from './idle'
import { FEEL, IDLE } from '../feel/constants'
import type { IdleAction } from './forms'

// ------------------------------------------------------------------ //
// A recording mock of the injected dependency set. Every layer of the //
// living machine (spec §8) reaches the world only through these, so a  //
// mock captures the whole scheduler under jsdom — no WebGL.           //
// ------------------------------------------------------------------ //

interface Recorder extends IdleDeps {
  log: {
    yaw: number
    setYawCount: number
    key: number[]
    seam: number[]
    tilt: Array<[number, number]>
    /** part ids offset this frame (reset by the harness each update). */
    frameOffsets: number[]
    /** every offset id ever, in order. */
    offsets: number[]
    clears: number[]
    invitations: number
    morphing: boolean
  }
}

function makeDeps(): Recorder {
  const log: Recorder['log'] = {
    yaw: 0,
    setYawCount: 0,
    key: [],
    seam: [],
    tilt: [],
    frameOffsets: [],
    offsets: [],
    clears: [],
    invitations: 0,
    morphing: false,
  }
  return {
    log,
    getYaw: () => log.yaw,
    setYaw: (y) => {
      log.yaw = y
      log.setYawCount++
    },
    setKeyIntensity: (m) => log.key.push(m),
    setSeamEmissive: (m) => log.seam.push(m),
    applyPartOffset: (id) => {
      log.frameOffsets.push(id)
      log.offsets.push(id)
    },
    clearPartOffset: (id) => log.clears.push(id),
    setTilt: (x, y) => log.tilt.push([x, y]),
    onInvitation: () => log.invitations++,
    isMorphing: () => log.morphing,
  }
}

/** Two non-blink actions so applyPartOffset is observable. */
const ACTIONS: IdleAction[] = [
  { partId: 5, kind: 'rotate', axis: [0, 1, 0], amount: 4, periodMs: 6000 },
  { partId: 9, kind: 'shift', axis: [0, 1, 0], amount: 0.01, periodMs: 5000 },
]

function newIdle(deps: Recorder, config: IdleConfig = {}): Idle {
  const idle = new Idle(deps, { seed: 12345, ...config })
  idle.setForm(ACTIONS, 0)
  return idle
}

/** Step the scheduler `ms` in 16ms frames, resetting the per-frame offset log. */
function run(idle: Idle, deps: Recorder, ms: number, step = 16): void {
  const frames = Math.round(ms / step)
  for (let f = 0; f < frames; f++) {
    deps.log.frameOffsets = []
    idle.update(step)
  }
}

// ------------------------------------------------------------------ //

describe('Idle — layer 2 light breathing (the ONLY layer under reduced motion)', () => {
  it('always drives key + seam every frame, incommensurately around 1.0', () => {
    const deps = makeDeps()
    const idle = newIdle(deps)
    run(idle, deps, 2000)
    expect(deps.log.key.length).toBeGreaterThan(100)
    expect(deps.log.seam.length).toBe(deps.log.key.length)
    // ±7% key band; ±10% seam band (plus any active blink, but ACTIONS has none).
    for (const k of deps.log.key) {
      expect(k).toBeGreaterThan(1 - IDLE.breatheKeyAmplitude - 1e-6)
      expect(k).toBeLessThan(1 + IDLE.breatheKeyAmplitude + 1e-6)
    }
    // the sum-of-two-sines actually varies (not a constant)
    expect(new Set(deps.log.key.map((v) => Math.round(v * 1000))).size).toBeGreaterThan(5)
  })
})

describe('Idle — reduced motion runs layer 2 only (spec §8)', () => {
  it('never touches yaw, part offsets, tilt or the invitation', () => {
    const deps = makeDeps()
    const idle = newIdle(deps, { reducedMotion: true })
    run(idle, deps, 60_000) // well past the micro-action + invitation windows
    expect(deps.log.setYawCount).toBe(0)
    expect(deps.log.offsets.length).toBe(0)
    expect(deps.log.tilt.length).toBe(0)
    expect(deps.log.invitations).toBe(0)
    // but the light still breathes
    expect(deps.log.key.length).toBeGreaterThan(1000)
    expect(deps.log.seam.length).toBeGreaterThan(1000)
  })
})

describe('Idle — layer 3 micro-mechanics (never overlapping, spec §8)', () => {
  it('never runs two part-actions in the same frame', () => {
    const deps = makeDeps()
    const idle = newIdle(deps)
    for (let f = 0; f < 60_000 / 16; f++) {
      deps.log.frameOffsets = []
      idle.update(16)
      expect(new Set(deps.log.frameOffsets).size).toBeLessThanOrEqual(1)
    }
    // Over a minute, several 600ms actions DID fire.
    expect(deps.log.offsets.length).toBeGreaterThan(0)
    expect(deps.log.clears.length).toBeGreaterThan(0)
  })

  it('fires the first action inside the authored interval window [8s,20s]', () => {
    const deps = makeDeps()
    const idle = newIdle(deps)
    run(idle, deps, FEEL.idleMicroActionIntervalMinS * 1000 - 500)
    expect(deps.log.offsets.length).toBe(0) // nothing before the min interval
    run(idle, deps, (FEEL.idleMicroActionIntervalMaxS - FEEL.idleMicroActionIntervalMinS) * 1000 + 1000)
    expect(deps.log.offsets.length).toBeGreaterThan(0) // fired by the max interval
  })

  it('cycles through the authored action set in order (cursor advances)', () => {
    const deps = makeDeps()
    const idle = newIdle(deps)
    run(idle, deps, 90_000)
    // Both authored parts (5 then 9) have driven at least once.
    expect(deps.log.offsets).toContain(5)
    expect(deps.log.offsets).toContain(9)
  })
})

describe('Idle — pausing rules (spec §8)', () => {
  it('a sheet open pauses layers 1+3 (drift + micro), clearing any running action', () => {
    const deps = makeDeps()
    const idle = newIdle(deps)
    // Advance until a micro-action is running.
    let guard = 0
    while (!idle.microActive && guard++ < 3000) run(idle, deps, 16, 16)
    expect(idle.microActive).toBe(true)
    const clearsBefore = deps.log.clears.length
    idle.setSheetOpen(true)
    expect(idle.microActive).toBe(false)
    expect(deps.log.clears.length).toBe(clearsBefore + 1) // the running action was cleared
    // While the sheet is open: no new drift, no new part offsets.
    const yawBefore = deps.log.setYawCount
    const offsetsBefore = deps.log.offsets.length
    run(idle, deps, 30_000)
    expect(deps.log.setYawCount).toBe(yawBefore)
    expect(deps.log.offsets.length).toBe(offsetsBefore)
    // Reopening resumes the machine.
    idle.setSheetOpen(false)
    run(idle, deps, 30_000)
    expect(deps.log.setYawCount).toBeGreaterThan(yawBefore)
    expect(deps.log.offsets.length).toBeGreaterThan(offsetsBefore)
  })

  it('an in-flight morph pauses layers 1+3+5 but keeps layers 2+4 live', () => {
    const deps = makeDeps()
    deps.log.morphing = true
    const idle = newIdle(deps)
    run(idle, deps, 60_000)
    // Choreographer owns motion: no drift, no part offsets, no invitation.
    expect(deps.log.setYawCount).toBe(0)
    expect(deps.log.offsets.length).toBe(0)
    expect(deps.log.invitations).toBe(0)
    // Layer 2 (light) + layer 4 (tilt) stay alive.
    expect(deps.log.key.length).toBeGreaterThan(1000)
    expect(deps.log.tilt.length).toBeGreaterThan(1000)
  })
})

describe('Idle — layer 1 drift (spec §8)', () => {
  it('yaws in the inherited fling direction ~0.6°/s', () => {
    const depsF = makeDeps()
    const fwd = newIdle(depsF, { driftDirection: 1 })
    run(fwd, depsF, 1000)
    expect(depsF.log.yaw).toBeGreaterThan(0)
    expect(depsF.log.yaw).toBeLessThan((FEEL.idleDriftDegPerS * 1.5 * Math.PI) / 180) // ~0.6°/s, correction is tiny

    const depsB = makeDeps()
    const bwd = newIdle(depsB, { driftDirection: -1 })
    run(bwd, depsB, 1000)
    expect(depsB.log.yaw).toBeLessThan(0)
  })

  it('setDriftDirection flips the drift sign', () => {
    const deps = makeDeps()
    const idle = newIdle(deps, { driftDirection: 1 })
    idle.setDriftDirection(-1)
    run(idle, deps, 1000)
    expect(deps.log.yaw).toBeLessThan(0)
  })
})

describe('Idle — layer 4 tilt parallax (always live)', () => {
  it('drives the virtual-tilt fallback sine every frame within the tilt gain range', () => {
    const deps = makeDeps()
    const idle = newIdle(deps)
    run(idle, deps, 3000)
    expect(deps.log.tilt.length).toBeGreaterThan(100)
    const norm = IDLE.virtualTiltDeg / FEEL.tiltGainDeg
    for (const [x, y] of deps.log.tilt) {
      expect(Math.abs(x)).toBeLessThanOrEqual(norm + 1e-6)
      expect(Math.abs(y)).toBeLessThanOrEqual(norm + 1e-6)
    }
  })
})

describe('Idle — layer 5 invitation (spec §8)', () => {
  function memStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
    const m = new Map<string, string>()
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }
  }

  it('fires after invitationDelayS, at most twice ever, persisting the count', () => {
    const deps = makeDeps()
    const store = memStorage()
    const idle = newIdle(deps, { storage: store })
    run(idle, deps, FEEL.invitationDelayS * 1000 - 500)
    expect(deps.log.invitations).toBe(0) // not before the delay
    run(idle, deps, 1000)
    expect(deps.log.invitations).toBe(1) // first fires just after 30s
    expect(store.getItem('sm_invite_count')).toBe('1')
    run(idle, deps, FEEL.invitationDelayS * 1000 + 1000)
    expect(deps.log.invitations).toBe(2) // second
    run(idle, deps, FEEL.invitationDelayS * 1000 * 3)
    expect(deps.log.invitations).toBe(2) // never a third (capped at invitationMaxCount)
    expect(store.getItem('sm_invite_count')).toBe(String(IDLE.invitationMaxCount))
  })

  it('the first real swipe cancels the invitation forever', () => {
    const deps = makeDeps()
    const idle = newIdle(deps, { storage: memStorage() })
    run(idle, deps, 20_000)
    idle.notifySwiped()
    run(idle, deps, 60_000)
    expect(deps.log.invitations).toBe(0)
  })

  it('respects a stored cap from a prior visit (never invites again)', () => {
    const deps = makeDeps()
    const store = memStorage()
    store.setItem('sm_invite_count', String(IDLE.invitationMaxCount))
    const idle = newIdle(deps, { storage: store })
    run(idle, deps, FEEL.invitationDelayS * 1000 * 3)
    expect(deps.log.invitations).toBe(0)
  })
})
