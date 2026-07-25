import { describe, expect, it } from 'vitest'
import { InstancedMesh, Matrix4, Raycaster, Scene, Vector3 } from 'three'
import { OrbitalRing, activeFormForAngle, seatAngleFor } from './ring'
import { FEEL, RING } from '../feel/constants'

const DEG = Math.PI / 180

/** Drive the ring `ms` in 16ms frames. */
function run(ring: OrbitalRing, ms: number, step = 16): void {
  const frames = Math.round(ms / step)
  for (let f = 0; f < frames; f++) ring.update(step)
}

// ------------------------------------------------------------------ //

describe('ring angle math — the watch-bezel seat (spec §6)', () => {
  it('seatAngleFor places each of the six ticks a 60° step apart', () => {
    expect(seatAngleFor(1)).toBe(RING.reticleAngleDeg) // 270
    for (let f = 1; f < 6; f++) {
      expect(seatAngleFor(f + 1)).toBeCloseTo(seatAngleFor(f) - RING.tickSpacingDeg, 6)
    }
  })

  it('activeFormForAngle is the exact inverse of seatAngleFor for all six forms', () => {
    for (let f = 1; f <= 6; f++) {
      expect(activeFormForAngle(seatAngleFor(f))).toBe(f)
    }
  })
})

describe('OrbitalRing — construction (spec §6)', () => {
  it('tilts the ring so it passes BEHIND at top, IN FRONT at bottom (occlusion is diegetic)', () => {
    const ring = new OrbitalRing(6)
    // Negative tilt about X — the sign is load-bearing (spec §6, review round 1).
    expect(ring.root.rotation.x).toBeCloseTo(-RING.tiltDeg * DEG, 6)
    // Occlusion direction: the TOP arc (local +Y) must sit AWAY from the +z camera
    // (world z < 0 → drawn behind the object); the BOTTOM arc (local −Y, where the
    // reticle lives) toward it (world z > 0 → drawn in front). The old +tilt flipped
    // both, parking the reticle on the far side.
    const top = new Vector3(0, 1, 0).applyEuler(ring.root.rotation)
    const bottom = new Vector3(0, -1, 0).applyEuler(ring.root.rotation)
    expect(top.z).toBeLessThan(0) // behind at top
    expect(bottom.z).toBeGreaterThan(0) // in front at bottom
    ring.dispose()
  })

  it('carries invisible ≥44px tick colliders on a DEDICATED raycast layer (0 draw calls)', () => {
    const ring = new OrbitalRing(6)
    const colliders = ring.root.getObjectByName('ringColliders') as InstancedMesh
    expect(colliders).toBeTruthy()
    expect(colliders.count).toBe(RING.tickCount)
    expect(colliders.visible).toBe(false) // no draw call
    expect(colliders.layers.isEnabled(RING.raycastLayer)).toBe(true)
    // NOT on the default layer 0 — so it never intersects an ordinary object ray.
    expect(colliders.layers.isEnabled(0)).toBe(false)
    ring.dispose()
  })

  it('seats the tick InstancedMesh with 6 studs + 4 ORRERY sub-ticks', () => {
    const ring = new OrbitalRing(6)
    const ticks = ring.root.getObjectByName('ringTicks') as InstancedMesh
    expect(ticks.count).toBe(RING.tickCount + RING.subTickCount)
    ring.dispose()
  })

  it('boots seated on the start form', () => {
    const ring = new OrbitalRing(6)
    expect(ring.activeForm).toBe(6)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seatAngleFor(6), 6)
    ring.dispose()
  })
})

describe('OrbitalRing — seat + sub-tick logic (spec §2, §6)', () => {
  it('grows the mint sub-ticks only while ORRERY (form 05) is active', () => {
    const ring = new OrbitalRing(6)
    ring.seat(5)
    expect(ring.subTicksVisible).toBe(true)
    ring.seat(3)
    expect(ring.subTicksVisible).toBe(false)
    ring.dispose()
  })

  it('a snap-seat parks the bezel at the exact seat angle with no motion', () => {
    const ring = new OrbitalRing(6)
    ring.seat(3)
    expect(ring.activeForm).toBe(3)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seatAngleFor(3), 6)
    ring.dispose()
  })
})

describe('OrbitalRing — bezel morph target angles (spec §6)', () => {
  it('rotates one 60° step forward, seating the next tick at the reticle', () => {
    const ring = new OrbitalRing(1)
    ring.morphTo(2, 1, 1, FEEL.morphDurationMs)
    expect(ring.bezelTargetDeg).toBeCloseTo(seatAngleFor(2), 6)
    ring.dispose()
  })

  it('rotates the other way for a backward step', () => {
    const ring = new OrbitalRing(2)
    ring.morphTo(1, -1, 1, FEEL.morphDurationMs)
    expect(ring.bezelTargetDeg).toBeCloseTo(seatAngleFor(1), 6)
    ring.dispose()
  })

  it('a multi-step jump sweeps through the intermediate ticks (monotone accumulator)', () => {
    const ring = new OrbitalRing(1)
    ring.morphTo(4, 1, 3, FEEL.morphDurationMs) // jump 01 → 04
    expect(ring.bezelTargetDeg).toBeCloseTo(seatAngleFor(4), 6)
    // Sample the sweep: strictly decreasing, passing tick-2 and tick-3 angles.
    const samples: number[] = [ring.bezelCurrentDeg]
    for (let i = 0; i < 8; i++) {
      run(ring, FEEL.morphDurationMs / 8)
      samples.push(ring.bezelCurrentDeg)
    }
    // Monotone through the bulk of the tween (ignore the tiny detent wobble at the end).
    for (let i = 1; i < samples.length - 1; i++) {
      expect(samples[i]!).toBeLessThan(samples[i - 1]! + 1e-6)
    }
    // The sweep crossed the intermediate seat angles for forms 02 and 03.
    const min = Math.min(...samples)
    const max = Math.max(...samples)
    expect(max).toBeGreaterThanOrEqual(seatAngleFor(2))
    expect(min).toBeLessThanOrEqual(seatAngleFor(3))
    ring.dispose()
  })

  it('arrives seated at the lock frame, updating activeForm and firing the traversed-arc glow', () => {
    const ring = new OrbitalRing(1)
    ring.setAccent(0x46e3ff)
    expect(ring.arcGlowVisible).toBe(false) // dark until a morph completes
    ring.morphTo(2, 1, 1, FEEL.morphDurationMs)
    run(ring, FEEL.morphDurationMs + 32)
    expect(ring.activeForm).toBe(2)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seatAngleFor(2), 4)
    expect(ring.glowAmount).toBeGreaterThan(0) // "you came from there" pulse just fired
    expect(ring.arcGlowVisible).toBe(true)
    // A single-step morph lights a 60° arc SEGMENT — not the whole torus.
    expect(ring.arcGlowSpanDeg).toBe(RING.tickSpacingDeg)
    ring.dispose()
  })

  it('grows sub-ticks after a morph that LANDS on ORRERY, and drops them leaving it', () => {
    const ring = new OrbitalRing(4)
    ring.morphTo(5, 1, 1, FEEL.morphDurationMs)
    run(ring, FEEL.morphDurationMs + 32)
    expect(ring.subTicksVisible).toBe(true)
    ring.morphTo(6, 1, 1, FEEL.morphDurationMs)
    run(ring, FEEL.morphDurationMs + 32)
    expect(ring.subTicksVisible).toBe(false)
    ring.dispose()
  })
})

describe('OrbitalRing — bezel detent (spec §6, 1° overshoot)', () => {
  it('overshoots the seat angle by ≤ ringDetentDeg during the settle, then damps to it', () => {
    const ring = new OrbitalRing(1)
    ring.morphTo(2, 1, 1, FEEL.morphDurationMs)
    const tween = FEEL.morphDurationMs - FEEL.settleDurationMs
    run(ring, tween + FEEL.settleDurationMs * 0.5) // mid-settle
    const overshoot = ring.bezelCurrentDeg - seatAngleFor(2)
    // Travel is negative (270→210); the overshoot continues PAST the target (< it).
    expect(overshoot).toBeLessThan(0)
    expect(Math.abs(overshoot)).toBeLessThanOrEqual(FEEL.ringDetentDeg + 1e-6)
    // By the lock frame it is seated exactly.
    run(ring, FEEL.settleDurationMs)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seatAngleFor(2), 4)
    ring.dispose()
  })
})

describe('OrbitalRing — traversed-arc glow SEGMENT (spec §6, "you came from there")', () => {
  it('is a real arc segment sized to the traversed step count, not the whole torus', () => {
    const ring = new OrbitalRing(1)
    ring.morphTo(4, 1, 3, FEEL.morphDurationMs) // jump 01 → 04, three steps
    run(ring, FEEL.morphDurationMs + 32)
    expect(ring.arcGlowVisible).toBe(true)
    expect(ring.arcGlowSpanDeg).toBe(3 * RING.tickSpacingDeg) // 180°
    expect(ring.arcGlowSpanDeg).toBeLessThan(360) // a segment, never the full ring
    ring.dispose()
  })

  it('decays over glowMs and then hides the segment (0 draw calls at rest)', () => {
    const ring = new OrbitalRing(1)
    ring.morphTo(2, 1, 1, FEEL.morphDurationMs)
    run(ring, FEEL.morphDurationMs + 32)
    expect(ring.arcGlowVisible).toBe(true)
    run(ring, RING.glowMs + 64)
    expect(ring.glowAmount).toBe(0)
    expect(ring.arcGlowVisible).toBe(false) // hidden → no draw call once faded
    ring.dispose()
  })

  it('a refund never fires the glow (a cancelled scrub is not an arrival)', () => {
    const ring = new OrbitalRing(1)
    ring.scrub(FEEL.preTensionMaxProgress, 1)
    ring.refund()
    run(ring, FEEL.refundDurationMs + 64)
    expect(ring.arcGlowVisible).toBe(false)
    expect(ring.glowAmount).toBe(0)
    ring.dispose()
  })
})

describe('OrbitalRing — pre-tension scrub + refund (spec §6)', () => {
  it('scrub rotates ≤ scrubMaxDeg, proportional to progress', () => {
    const ring = new OrbitalRing(1)
    const seated = seatAngleFor(1)
    ring.scrub(FEEL.preTensionMaxProgress, 1) // full pre-tension
    expect(Math.abs(ring.bezelCurrentDeg - seated)).toBeCloseTo(RING.scrubMaxDeg, 6)
    ring.scrub(FEEL.preTensionMaxProgress * 0.5, 1) // half
    expect(Math.abs(ring.bezelCurrentDeg - seated)).toBeCloseTo(RING.scrubMaxDeg * 0.5, 6)
    ring.dispose()
  })

  it('never exceeds scrubMaxDeg even past the pre-tension cap', () => {
    const ring = new OrbitalRing(1)
    const seated = seatAngleFor(1)
    ring.scrub(1.0, 1) // way past the cap
    expect(Math.abs(ring.bezelCurrentDeg - seated)).toBeLessThanOrEqual(RING.scrubMaxDeg + 1e-6)
    ring.dispose()
  })

  it('refund returns the scrub rotation to the seated angle', () => {
    const ring = new OrbitalRing(1)
    const seated = seatAngleFor(1)
    ring.scrub(FEEL.preTensionMaxProgress, 1)
    ring.refund()
    run(ring, FEEL.refundDurationMs + 32)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seated, 4)
    ring.dispose()
  })
})

describe('OrbitalRing — opacity states (spec §6)', () => {
  it('ramps toward the idle/gesture/sheet targets over ~150ms', () => {
    const ring = new OrbitalRing(6)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityIdle, 6)
    ring.setOpacityState('gesture')
    run(ring, RING.opacityRampMs + 32)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityGesture, 4)
    ring.setOpacityState('sheet')
    run(ring, RING.opacityRampMs + 32)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacitySheet, 4)
    ring.setOpacityState('idle')
    run(ring, RING.opacityRampMs + 32)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityIdle, 4)
    ring.dispose()
  })

  it('a large NEGATIVE dt never drives opacity out of [0,1] (emulated-GL first-frame guard, review R1)', () => {
    // Under SwiftShader the FIRST rAF timestamp runs ~1.7s BEHIND performance.now(),
    // handing the frame loop a large negative dt. The span-signed ramp integrated it
    // to −3.2 and material opacity < 0 blew the ring to a flat white band.
    const ring = new OrbitalRing(6)
    ring.setOpacityState('gesture') // target 1.0, span +0.35
    ring.update(-1708)
    expect(ring.opacityValue).toBeGreaterThanOrEqual(0)
    expect(ring.opacityValue).toBeLessThanOrEqual(1)
    // Normal frames still converge to the target.
    run(ring, 600)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityGesture, 4)
    ring.dispose()
  })

  it('the ramp is gradual, not instantaneous', () => {
    const ring = new OrbitalRing(6)
    ring.setOpacityState('gesture')
    ring.update(16) // one frame — the ramp is still mid-transit
    expect(ring.opacityValue).toBeGreaterThan(FEEL.ringOpacityIdle)
    expect(ring.opacityValue).toBeLessThan(FEEL.ringOpacityGesture)
    ring.dispose()
  })

  it('takes the full opacityRampMs for EVERY transition — fixed DURATION, not fixed rate', () => {
    // Fixed-rate would finish the narrow idle→gesture span (0.35) in ~52ms, so it
    // would already be pinned at gesture by the half-window mark; a fixed-DURATION
    // ramp is only ~halfway. This asserts the spec §6 "150ms ramps" reading.
    const ring = new OrbitalRing(6) // idle 0.65
    ring.setOpacityState('gesture')
    run(ring, RING.opacityRampMs / 2, 15) // 75ms, five 15ms frames
    const mid = ring.opacityValue
    expect(mid).toBeLessThan(FEEL.ringOpacityGesture - 0.05) // NOT already complete
    expect(mid).toBeCloseTo((FEEL.ringOpacityIdle + FEEL.ringOpacityGesture) / 2, 1) // ~half the span
    ring.dispose()
  })
})

describe('OrbitalRing — arrival calibration beat (spec §9)', () => {
  it('hideForArrival drops opacity to 0 immediately (the ring is absent during the assembly)', () => {
    const ring = new OrbitalRing(6)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityIdle, 6)
    ring.hideForArrival()
    expect(ring.opacityValue).toBe(0)
    ring.dispose()
  })

  it('calibrate fades the ring in and spins one full turn, parking the active tick back at the reticle', () => {
    const ring = new OrbitalRing(6)
    ring.hideForArrival()
    const seated = ring.bezelCurrentDeg // seat angle for form 6
    ring.calibrate()
    // Starts a full spin off the seat (RING.calibrateSpinDeg) and hidden (opacity 0).
    expect(ring.bezelCurrentDeg).toBeCloseTo(seated + RING.calibrateSpinDeg, 4)
    expect(ring.opacityValue).toBe(0)
    // After the calibration window it has landed exactly back on the seated angle and
    // faded up to the idle opacity.
    run(ring, RING.calibrateMs + FEEL.settleDurationMs + 32)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seated, 3)
    expect(ring.opacityValue).toBeCloseTo(FEEL.ringOpacityIdle, 4)
    expect(ring.activeForm).toBe(6)
    ring.dispose()
  })
})

describe('OrbitalRing — invitation nudge + detent-free refund (spec §8, §4)', () => {
  it('nudge rotates the bezel off the seated angle by the requested degrees', () => {
    const ring = new OrbitalRing(1)
    const seated = seatAngleFor(1)
    ring.nudge(10, 1)
    expect(Math.abs(ring.bezelCurrentDeg - seated)).toBeCloseTo(10, 6)
    ring.dispose()
  })

  it('a refund settles straight back with NO detent overshoot (nothing bounces on a cancel)', () => {
    const ring = new OrbitalRing(1)
    const seated = seatAngleFor(1)
    ring.nudge(10, 1)
    ring.refund(FEEL.refundDurationMs)
    // Sample the whole settle: the bezel approaches the seat monotonically from one
    // side and never crosses past it (a detent would overshoot to the far side).
    const start = ring.bezelCurrentDeg
    const sideSign = Math.sign(start - seated)
    let crossed = false
    for (let i = 0; i < 20; i++) {
      run(ring, FEEL.refundDurationMs / 12, FEEL.refundDurationMs / 12)
      if (Math.sign(ring.bezelCurrentDeg - seated) === -sideSign && Math.abs(ring.bezelCurrentDeg - seated) > 1e-4) crossed = true
    }
    expect(crossed).toBe(false)
    expect(ring.bezelCurrentDeg).toBeCloseTo(seated, 4)
    ring.dispose()
  })
})

describe('OrbitalRing — tick colliders raycast on the dedicated layer (spec §6)', () => {
  it('picks the tick under a ray aimed at the raycast layer, and nothing on the default layer', () => {
    const ring = new OrbitalRing(6)
    const scene = new Scene()
    scene.add(ring.root)
    scene.updateMatrixWorld(true)

    const colliders = ring.root.getObjectByName('ringColliders') as InstancedMesh
    // World position of collider instance 0.
    const local = new Matrix4()
    colliders.getMatrixAt(0, local)
    const world = colliders.matrixWorld.clone().multiply(local)
    const center = new Vector3().setFromMatrixPosition(world)

    // Fire a ray straight through the sphere centre from +Z.
    const ray = new Raycaster(new Vector3(center.x, center.y, center.z + 3), new Vector3(0, 0, -1))

    // Default layers (layer 0) must NOT see the layer-2 collider.
    expect(ring.pickTick(ray)).toBeNull()

    // Aimed at the dedicated raycast layer, it returns the 1-based form (tick 0 → 1).
    ray.layers.set(RING.raycastLayer)
    expect(ring.pickTick(ray)).toBe(1)

    // A ray nowhere near a collider returns null.
    const miss = new Raycaster(new Vector3(50, 50, 50), new Vector3(0, 0, -1))
    miss.layers.set(RING.raycastLayer)
    expect(ring.pickTick(miss)).toBeNull()

    ring.dispose()
  })
})
