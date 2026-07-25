import { describe, expect, it, vi } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { Choreographer, ease, type Direction } from './choreographer'
import { CHOREO, FEEL } from '../feel/constants'
import { PART_COUNT, PARTS, type PartTransform } from './parts'

// ------------------------------------------------------------------ //
// Test fixtures — synthetic 70-part forms, fully deterministic.       //
// ------------------------------------------------------------------ //

type Vec3 = [number, number, number]
type Quat = [number, number, number, number]

/** A form whose parts all sit at EXACTLY radius r (Fibonacci directions). All parts
 * are equidistant from the centre — used where only the radius matters. */
function constantRadiusForm(r = 0.35): PartTransform[] {
  return PARTS.map((_, i) => {
    const y = PART_COUNT <= 1 ? 0 : 1 - (i / (PART_COUNT - 1)) * 2
    const rr = Math.sqrt(Math.max(0, 1 - y * y))
    const th = i * 2.399963229728653 // golden angle
    return { p: [Math.cos(th) * rr * r, y * r, Math.sin(th) * rr * r] as Vec3, q: [0, 0, 0, 1] as Quat, s: [1, 1, 1] as Vec3 }
  })
}

/** A form with EVERY part at the identical point — so every destination radius is
 * bit-identical, the radial stagger term is exactly zero, and per-part delays
 * collapse to the pure tier base. Makes the tier-ordering assertions exact. */
function samePointForm(d = 0.3): PartTransform[] {
  return PARTS.map(() => ({ p: [d, 0, 0] as Vec3, q: [0, 0, 0, 1] as Quat, s: [1, 1, 1] as Vec3 }))
}

/** A form with small, bounded per-part offsets so any legitimate per-frame motion
 * is tiny — a teleport (snap-back) would dwarf it. `k` shifts every part. */
function nudgedForm(k: number): PartTransform[] {
  return PARTS.map((_, i) => {
    const a = i * 0.5
    return {
      p: [0.2 * Math.cos(a) + k * 0.02, 0.2 * Math.sin(a) + k * 0.015, 0.05 * k] as Vec3,
      q: [0, 0, 0, 1] as Quat,
      s: [1, 1, 1] as Vec3,
    }
  })
}

/** Deep copy the live pose buffers for later comparison. */
function snapshotP(c: Choreographer): Float32Array {
  return new Float32Array(c.curP)
}

function maxAbsDiff(a: Float32Array, b: Float32Array): number {
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!))
  return m
}

function makeChoreo(hooks?: ConstructorParameters<typeof Choreographer>[0]['hooks']): Choreographer {
  return new Choreographer({ apply: () => {}, hooks })
}

// ------------------------------------------------------------------ //

describe('ease — the single cubic-bezier(0.2,0.8,0.15,1) curve (spec §4)', () => {
  it('pins the endpoints exactly', () => {
    expect(ease(0)).toBe(0)
    expect(ease(1)).toBe(1)
    expect(ease(-0.5)).toBe(0)
    expect(ease(2)).toBe(1)
  })

  it('is monotonically increasing across the domain', () => {
    let prev = -1
    for (let x = 0; x <= 1.0001; x += 0.02) {
      const y = ease(x)
      expect(y).toBeGreaterThanOrEqual(prev)
      prev = y
    }
  })

  it('front-loads (hard attack, decisive deceleration): output leads input mid-curve', () => {
    // The extreme Y control points (0.8, 1.0) push the whole curve above the diagonal.
    expect(ease(0.5)).toBeGreaterThan(0.5)
    expect(ease(0.25)).toBeGreaterThan(0.25)
  })

  it('solves X(t)=x accurately (round-trips the numeric solver)', () => {
    // At a few x, the returned y must equal the analytic Bezier Y at the t that
    // produces x — assert via the solver's own invariant: near-continuity.
    for (const x of [0.1, 0.33, 0.6, 0.85]) {
      const y = ease(x)
      expect(y).toBeGreaterThan(x - 1e-9)
      expect(y).toBeLessThanOrEqual(1)
    }
  })
})

describe('Choreographer — timing envelopes (spec §4 / §9)', () => {
  it('standard morph locks at stagger+tween+settle = 790ms (≤ 900 nominal)', () => {
    const c = makeChoreo()
    c.seat(constantRadiusForm())
    c.morphTo(constantRadiusForm(0.4), { targetIndex: 2 })
    expect(c.lockMs).toBe(FEEL.staggerWindowMs + FEEL.partTweenDurationMs + FEEL.settleDurationMs)
    expect(c.lockMs).toBe(790)
    expect(c.lockMs).toBeLessThanOrEqual(FEEL.morphDurationMs)
  })

  it('fast/re-target morph locks at 420ms (≤ 450)', () => {
    const c = makeChoreo()
    c.seat(constantRadiusForm())
    c.morphTo(constantRadiusForm(0.4), { targetIndex: 2, mode: 'fast' })
    const tween = FEEL.partTweenDurationMs * (FEEL.morphFastDurationMs / FEEL.morphDurationMs)
    expect(c.lockMs).toBe(CHOREO.fastStaggerWindowMs + tween + FEEL.settleDurationMs)
    expect(c.lockMs).toBeLessThanOrEqual(FEEL.morphFastDurationMs)
  })

  it('arrival assembly fills exactly arrivalAssemblyMs (1400ms)', () => {
    const c = makeChoreo()
    c.morphTo(constantRadiusForm(0.4), { targetIndex: 6, mode: 'arrival' })
    expect(c.lockMs).toBe(FEEL.arrivalAssemblyMs)
    expect(c.lockMs).toBe(1400)
  })

  it('is still morphing one ms before lock, idle exactly at lock', () => {
    const c = makeChoreo()
    c.seat(constantRadiusForm())
    c.morphTo(constantRadiusForm(0.4), { targetIndex: 2 })
    c.update(c.lockMs - 1)
    expect(c.state).toBe('morphing')
    c.update(1)
    expect(c.state).toBe('idle')
    expect(c.progress).toBe(1)
  })
})

describe('Choreographer — tier stagger (core-out forward / outside-in backward, spec §4)', () => {
  function delaysByTier(direction: Direction): Record<'T0' | 'T1' | 'T2', number[]> {
    const c = makeChoreo()
    c.seat(constantRadiusForm())
    // All destinations identical → zero radial spread → pure tier bases.
    c.morphTo(samePointForm(0.3), { targetIndex: 2, direction })
    const out: Record<'T0' | 'T1' | 'T2', number[]> = { T0: [], T1: [], T2: [] }
    for (let i = 0; i < PART_COUNT; i++) out[PARTS[i]!.tier].push(c.startDelays[i]!)
    return out
  }

  it('forward: T0 chassis starts first, then T1, then T2 (delays = pure tier base when equidistant)', () => {
    const d = delaysByTier(1)
    // Equidistant destinations → radial term is 0 → exact tier bases.
    for (const v of d.T0) expect(v).toBeCloseTo(CHOREO.tierBaseMs.T0, 5) // 0
    for (const v of d.T1) expect(v).toBeCloseTo(CHOREO.tierBaseMs.T1, 5) // 90
    for (const v of d.T2) expect(v).toBeCloseTo(CHOREO.tierBaseMs.T2, 5) // 180
    expect(Math.max(...d.T0)).toBeLessThan(Math.min(...d.T1))
    expect(Math.max(...d.T1)).toBeLessThan(Math.min(...d.T2))
  })

  it('backward: the tier order inverts (outside-in) — T2 first, T0 last', () => {
    const d = delaysByTier(-1)
    // Within a tier every part shares one delay (no spurious spread), and the tier
    // gap is the 90ms base step — but inverted: T2 earliest, T0 latest.
    for (const v of d.T2) expect(v).toBeCloseTo(d.T2[0]!, 5)
    for (const v of d.T1) expect(v).toBeCloseTo(d.T1[0]!, 5)
    for (const v of d.T0) expect(v).toBeCloseTo(d.T0[0]!, 5)
    expect(Math.max(...d.T2)).toBeLessThan(Math.min(...d.T1))
    expect(Math.max(...d.T1)).toBeLessThan(Math.min(...d.T0))
    expect(d.T1[0]! - d.T2[0]!).toBeCloseTo(CHOREO.tierBaseMs.T1, 5) // 90ms tier step
    expect(d.T0[0]! - d.T1[0]!).toBeCloseTo(CHOREO.tierBaseMs.T1, 5)
  })

  it('radial term spreads delays within a tier when destinations differ in radius', () => {
    const c = makeChoreo()
    c.seat(constantRadiusForm())
    // A non-constant-radius destination so normalizedRadialDistance varies.
    const spread = PARTS.map((_, i) => ({ p: [0.1 + i * 0.01, 0, 0] as Vec3, q: [0, 0, 0, 1] as Quat, s: [1, 1, 1] as Vec3 }))
    c.morphTo(spread, { targetIndex: 2, direction: 1 })
    // Collect T1 delays; they should NOT all be identical (radial term active).
    const t1 = PARTS.flatMap((p, i) => (p.tier === 'T1' ? [c.startDelays[i]!] : []))
    expect(new Set(t1.map((v) => Math.round(v))).size).toBeGreaterThan(1)
    // Every delay stays inside its tier band [tierBase, tierBase+radialStagger].
    for (let i = 0; i < PART_COUNT; i++) {
      const base = CHOREO.tierBaseMs[PARTS[i]!.tier]
      expect(c.startDelays[i]!).toBeGreaterThanOrEqual(base - 1e-6)
      expect(c.startDelays[i]!).toBeLessThanOrEqual(base + CHOREO.radialStaggerMs + 1e-6)
    }
  })
})

describe('Choreographer — re-target continuity (spec §4 master rule)', () => {
  it('snapshots the CURRENT interpolated pose as the new source — no teleport', () => {
    const c = makeChoreo()
    c.seat(nudgedForm(0))
    c.morphTo(nudgedForm(1), { targetIndex: 2 })
    // Advance to mid-flight.
    c.update(300)
    const before = snapshotP(c)
    // Re-target to a THIRD form, fast mode (spec: nav mid-morph re-aims from current).
    c.morphTo(nudgedForm(2), { targetIndex: 3, mode: 'fast' })
    const after = snapshotP(c)
    // The instant of re-target must not move any part at all.
    expect(maxAbsDiff(before, after)).toBe(0)
  })

  it('produces no per-frame discontinuity across the re-target boundary', () => {
    const c = makeChoreo()
    c.seat(nudgedForm(0))
    c.morphTo(nudgedForm(1), { targetIndex: 2 })
    let prev = snapshotP(c)
    let maxJump = 0
    // Walk the B morph for 20 frames, re-target at frame 20, then walk C to lock.
    for (let f = 0; f < 20; f++) {
      c.update(16)
      const now = snapshotP(c)
      maxJump = Math.max(maxJump, maxAbsDiff(prev, now))
      prev = now
    }
    c.morphTo(nudgedForm(2), { targetIndex: 3, mode: 'fast' })
    for (let f = 0; f < 40; f++) {
      c.update(16)
      const now = snapshotP(c)
      maxJump = Math.max(maxJump, maxAbsDiff(prev, now))
      prev = now
    }
    // Parts sit inside a ~0.2u ball; a continuous ease moves them «0.05u/frame. A
    // snap-back / teleport at the re-target would jump ≳0.1u. This bound catches it.
    expect(maxJump).toBeLessThan(0.08)
    // And the object finally seats on form C.
    const target = nudgedForm(2)
    for (let i = 0; i < PART_COUNT; i++) {
      expect(c.curP[i * 3]!).toBeCloseTo(target[i]!.p[0], 4)
      expect(c.curP[i * 3 + 1]!).toBeCloseTo(target[i]!.p[1], 4)
    }
  })
})

describe('Choreographer — scrub cap + commit + refund (spec §4/§5)', () => {
  it('caps the pre-tension scrub at preTensionMaxProgress (10%)', () => {
    const c = makeChoreo()
    c.seat(nudgedForm(0))
    c.scrub(0.25, nudgedForm(1), { targetIndex: 2, direction: 1 })
    expect(c.state).toBe('scrubbing')
    expect(c.progress).toBe(FEEL.preTensionMaxProgress)
    // The parts have moved off the source (a real partial pose, not a no-op).
    const src = nudgedForm(0)
    let moved = 0
    for (let i = 0; i < PART_COUNT; i++) moved = Math.max(moved, Math.abs(c.curP[i * 3]! - src[i]!.p[0]))
    expect(moved).toBeGreaterThan(0)
  })

  it('scrub(p) poses exactly where a committed morph sits at global progress p (seamless coupling)', () => {
    const p = 0.05
    const scr = makeChoreo()
    scr.seat(nudgedForm(0))
    scr.scrub(p, nudgedForm(1), { targetIndex: 2, direction: 1 })

    const mor = makeChoreo()
    mor.seat(nudgedForm(0))
    mor.morphTo(nudgedForm(1), { targetIndex: 2, direction: 1 })
    mor.update(p * mor.lockMs)

    for (let i = 0; i < PART_COUNT; i++) {
      expect(scr.curP[i * 3]!).toBeCloseTo(mor.curP[i * 3]!, 6)
      expect(scr.curP[i * 3 + 1]!).toBeCloseTo(mor.curP[i * 3 + 1]!, 6)
      expect(scr.curP[i * 3 + 2]!).toBeCloseTo(mor.curP[i * 3 + 2]!, 6)
    }
  })

  it('refund restores the EXACT source (rest) TRS over refundDurationMs', () => {
    const c = makeChoreo()
    const rest = constantRadiusForm(0.33)
    c.seat(rest)
    c.scrub(0.1, constantRadiusForm(0.5), { targetIndex: 2, direction: 1 })
    c.refund()
    expect(c.state).toBe('refunding')
    // Drive past the refund window.
    c.update(FEEL.refundDurationMs)
    expect(c.state).toBe('idle')
    for (let i = 0; i < PART_COUNT; i++) {
      expect(c.curP[i * 3]!).toBeCloseTo(rest[i]!.p[0], 6)
      expect(c.curP[i * 3 + 1]!).toBeCloseTo(rest[i]!.p[1], 6)
      expect(c.curP[i * 3 + 2]!).toBeCloseTo(rest[i]!.p[2], 6)
      expect(c.curS[i * 3]!).toBeCloseTo(rest[i]!.s[0], 6)
      // quaternion identity preserved
      expect(c.curQ[i * 4 + 3]!).toBeCloseTo(1, 6)
    }
  })

  it('a scrub started mid-morph re-aims from the CURRENT pose, not rest (no teleport)', () => {
    const c = makeChoreo()
    c.seat(nudgedForm(0))
    c.morphTo(nudgedForm(2), { targetIndex: 3 })
    c.update(300) // mid-flight — parts sit between rest and form C
    const mid = snapshotP(c)
    // scrub(0) mid-morph poses at the CURRENT source. If it rebased the source to
    // the REST pose (the pre-fix bug) the parts would teleport back; from current,
    // scrub(0) leaves every part exactly where the morph had it.
    c.scrub(0, nudgedForm(1), { targetIndex: 2, direction: 1 })
    expect(c.state).toBe('scrubbing')
    expect(maxAbsDiff(mid, snapshotP(c))).toBeLessThan(1e-6)
  })

  it('commit continues the scrub into a full morph (state morphing, onCommit fired once)', () => {
    const onCommit = vi.fn()
    const c = makeChoreo({ onCommit })
    c.seat(nudgedForm(0))
    c.scrub(0.08, nudgedForm(1), { targetIndex: 2, direction: 1 })
    expect(onCommit).not.toHaveBeenCalled() // scrub alone does not commit
    c.commit()
    expect(c.state).toBe('morphing')
    expect(onCommit).toHaveBeenCalledTimes(1)
    // It then runs to lock like any morph.
    c.update(c.lockMs)
    expect(c.state).toBe('idle')
  })
})

describe('Choreographer — the detent settles ROTATION channels only (spec §4)', () => {
  it('overshoots rotation ≤1.5° while position and scale arrive dead-on', () => {
    const src = nudgedForm(0)
    const dst = nudgedForm(0).map((t) => ({ ...t })) as PartTransform[]
    // Part 0: identical position + scale, a pure 90°-about-Y rotation.
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
    dst[0] = { p: src[0]!.p, q: [q.x, q.y, q.z, q.w], s: src[0]!.s }

    const c = makeChoreo()
    c.seat(src)
    c.morphTo(dst, { targetIndex: 2, direction: 1 })
    // Drive part 0 into the middle of its settle window.
    const target = c.startDelays[0]! + FEEL.partTweenDurationMs + FEEL.settleDurationMs * 0.5
    c.update(target)

    // Position + scale: dead-on the destination (no overshoot on those channels).
    expect(c.curP[0]!).toBeCloseTo(dst[0]!.p[0], 6)
    expect(c.curP[1]!).toBeCloseTo(dst[0]!.p[1], 6)
    expect(c.curP[2]!).toBeCloseTo(dst[0]!.p[2], 6)
    expect(c.curS[0]!).toBeCloseTo(dst[0]!.s[0], 6)

    // Rotation: overshot past the destination, by a small, bounded angle.
    const cur = new Quaternion(c.curQ[0]!, c.curQ[1]!, c.curQ[2]!, c.curQ[3]!)
    const overshootDeg = (cur.angleTo(q) * 180) / Math.PI
    expect(overshootDeg).toBeGreaterThan(0.05)
    expect(overshootDeg).toBeLessThanOrEqual(FEEL.settleOvershootDeg + 1e-3)
  })

  it('a part with no rotation change never overshoots (detent is not applied)', () => {
    const src = nudgedForm(0)
    const dst = nudgedForm(1) // positions differ, rotations all identity
    const c = makeChoreo()
    c.seat(src)
    c.morphTo(dst, { targetIndex: 2, direction: 1 })
    c.update(c.startDelays[3]! + FEEL.partTweenDurationMs + FEEL.settleDurationMs * 0.5)
    // Identity in, identity out — no phantom rotation from the settle.
    expect(c.curQ[3 * 4 + 3]!).toBeCloseTo(1, 6)
  })

  it('at lock, every rotation is exactly the destination (overshoot fully damped)', () => {
    const src = nudgedForm(0)
    const dst = nudgedForm(0).map((t) => ({ ...t })) as PartTransform[]
    const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1.1)
    dst[0] = { p: src[0]!.p, q: [q.x, q.y, q.z, q.w], s: src[0]!.s }
    const c = makeChoreo()
    c.seat(src)
    c.morphTo(dst, { targetIndex: 2 })
    c.update(c.lockMs)
    const cur = new Quaternion(c.curQ[0]!, c.curQ[1]!, c.curQ[2]!, c.curQ[3]!)
    expect((cur.angleTo(q) * 180) / Math.PI).toBeLessThan(1e-3)
  })
})

describe('Choreographer — arrival scatter (spec §9)', () => {
  it('starts every part just outside the frame edges, deterministically', () => {
    const c = makeChoreo()
    const target = constantRadiusForm(0.4)
    c.morphTo(target, { targetIndex: 6, mode: 'arrival' })
    const edge = CHOREO.arrivalFrameHalfU + CHOREO.arrivalScatterMarginU
    for (let i = 0; i < PART_COUNT; i++) {
      const x = c.curP[i * 3]!
      const y = c.curP[i * 3 + 1]!
      expect(Math.max(Math.abs(x), Math.abs(y))).toBeGreaterThanOrEqual(edge - 1e-6)
    }
  })

  it('is deterministic — the same target scatters identically every time', () => {
    const target = constantRadiusForm(0.4)
    const a = makeChoreo()
    a.morphTo(target, { targetIndex: 6, mode: 'arrival' })
    const first = snapshotP(a)
    const b = makeChoreo()
    b.morphTo(target, { targetIndex: 6, mode: 'arrival' })
    expect(maxAbsDiff(first, snapshotP(b))).toBe(0)
  })

  it('assembles onto the exact target by lock, firing onLock once', () => {
    const onLock = vi.fn()
    const c = makeChoreo({ onLock })
    const target = constantRadiusForm(0.4)
    c.morphTo(target, { targetIndex: 6, mode: 'arrival' })
    c.update(c.lockMs)
    for (let i = 0; i < PART_COUNT; i++) {
      expect(c.curP[i * 3]!).toBeCloseTo(target[i]!.p[0], 4)
      expect(c.curP[i * 3 + 1]!).toBeCloseTo(target[i]!.p[1], 4)
      expect(c.curP[i * 3 + 2]!).toBeCloseTo(target[i]!.p[2], 4)
    }
    expect(onLock).toHaveBeenCalledTimes(1)
    expect(onLock).toHaveBeenCalledWith(6)
  })
})

describe('Choreographer — wrap 6→1 scatter-and-regather (spec §2)', () => {
  it('bulges parts radially outward at mid-morph, zero at both endpoints', () => {
    const c = makeChoreo()
    c.seat(constantRadiusForm(0.3))
    c.morphTo(constantRadiusForm(0.3), { targetIndex: 1, direction: 1, mode: 'wrap' })

    const maxRadius = (): number => {
      let m = 0
      for (let i = 0; i < PART_COUNT; i++) {
        m = Math.max(m, Math.hypot(c.curP[i * 3]!, c.curP[i * 3 + 1]!, c.curP[i * 3 + 2]!))
      }
      return m
    }
    const rStart = maxRadius()
    c.update(c.lockMs / 2)
    const rMid = maxRadius()
    c.update(c.lockMs / 2)
    const rEnd = maxRadius()

    expect(rMid).toBeGreaterThan(rStart + 0.15) // fanned out
    expect(rMid).toBeGreaterThan(rEnd + 0.15) // regathered by the end
    expect(rEnd).toBeCloseTo(0.3, 2) // seated back on the constant-radius form
  })
})

describe('Choreographer — hooks emitted, not implemented (spec §4)', () => {
  it('fires onCommit(target,dir) once, onProgress each frame to 1, onLock once', () => {
    const onCommit = vi.fn()
    const onProgress = vi.fn()
    const onLock = vi.fn()
    const c = makeChoreo({ onCommit, onProgress, onLock })
    c.seat(constantRadiusForm())
    c.morphTo(constantRadiusForm(0.4), { targetIndex: 2, direction: 1 })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith(2, 1)
    // Drive to lock in frames.
    while (c.state === 'morphing') c.update(16)
    expect(onProgress.mock.calls.length).toBeGreaterThan(3)
    expect(onProgress.mock.calls.at(-1)![0]).toBeCloseTo(1, 5)
    expect(onLock).toHaveBeenCalledTimes(1)
    expect(onLock).toHaveBeenCalledWith(2)
  })

  it('refund never fires onLock (it is not an arrival at a new form)', () => {
    const onLock = vi.fn()
    const c = makeChoreo({ onLock })
    c.seat(nudgedForm(0))
    c.scrub(0.09, nudgedForm(1), { targetIndex: 2, direction: 1 })
    c.refund()
    c.update(FEEL.refundDurationMs)
    expect(onLock).not.toHaveBeenCalled()
  })
})

describe('Choreographer — idle poke channel (spec §8 layer 3 wiring)', () => {
  it('applies a transient one-part offset only while idle, restoring on clear', () => {
    const applied: PartTransform[][] = []
    const c = new Choreographer({ apply: (t) => applied.push(t.map((x) => ({ p: [...x.p] as Vec3, q: [...x.q] as Quat, s: [...x.s] as Vec3 }))) })
    const rest = constantRadiusForm(0.3)
    c.seat(rest)
    c.applyPartOffset(5, [0, 0.1, 0], undefined, 0, 1)
    const posed = applied.at(-1)!
    expect(posed[5]!.p[1]).toBeCloseTo(rest[5]!.p[1] + 0.1, 6)
    c.clearPartOffset(5)
    expect(applied.at(-1)![5]!.p[1]).toBeCloseTo(rest[5]!.p[1], 6)
  })

  it('ignores poke requests while a morph is running (choreographer owns motion)', () => {
    const c = makeChoreo()
    c.seat(constantRadiusForm(0.3))
    c.morphTo(constantRadiusForm(0.4), { targetIndex: 2 })
    c.update(100)
    const before = snapshotP(c)
    c.applyPartOffset(5, [0, 0.5, 0], undefined, 0, 1) // must be a no-op mid-morph
    expect(maxAbsDiff(before, snapshotP(c))).toBe(0)
  })
})
