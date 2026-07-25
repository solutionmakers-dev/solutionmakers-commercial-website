/**
 * Morph choreographer (spec §4, §9).
 *
 * Drives the artifact's 70 rigid parts between forms as a preallocated per-part
 * tween pool. A morph is a pure function of one internal clock: every frame the
 * choreographer recomputes each part's transform from (source, destination, start
 * delay, tween/settle windows) and writes them through a single `apply` callback
 * (the artifact's instanced-matrix writer). Nothing is allocated per frame — all
 * per-part state lives in Float32Arrays sized once at construction and every
 * quaternion/vector op reuses module-scope scratch.
 *
 * Signature behaviours (all spec §4):
 *   • Core-out tier stagger forward / outside-in backward. Per-part start delay =
 *     tierBase(0/90/180ms) + normalizedRadialDistance×100ms; backward inverts both.
 *   • ONE easing curve everywhere — cubic-bezier(0.2,0.8,0.15,1), solved numerically.
 *   • The machined signature is the DETENT: rotation channels only overshoot ≤1.5°
 *     and return over 90ms; position/scale arrive dead-on. Nothing bounces.
 *   • Quaternion slerp is shortest-path (three's Quaternion.slerp handles the sign).
 *   • Standard 900ms / fast(re-target) 450ms envelopes.
 *   • RE-TARGET mid-flight: a new morphTo snapshots every part's CURRENT interpolated
 *     transform as the new source (queue depth 1, no snap-back) — positions stay
 *     continuous, so there is never a teleport.
 *   • Pre-tension scrub capped at preTensionMaxProgress (10%): scrub(p) poses the
 *     object exactly where the committed morph would be at global progress p, so a
 *     committed swipe continues seamlessly. refund() eases back to the exact source.
 *   • Arrival: deterministic scatter-in from the four frame edges by part index,
 *     stagger stretched across the 1.4s assembly (spec §9).
 *   • Wrap 6→1: a radial scatter-and-regather bulge, zero at both endpoints.
 *
 * Event hooks (progress / commit / lock) are EMITTED here, not implemented — the
 * light score, title type, ring and haptics subscribe downstream (spec §4).
 *
 * WebGL-free: this module is pure math + a callback, so it is imported and driven
 * directly under jsdom (drive `update(dt)` with a fixed dt for deterministic tests).
 */
import { Quaternion, Vector3 } from 'three'
import { CHOREO, FEEL } from '../feel/constants'
import { PART_COUNT, PARTS, type PartTransform, type Tier } from './parts'

// ------------------------------------------------------------------ //
// The single easing curve — cubic-bezier(0.2,0.8,0.15,1), solved once //
// ------------------------------------------------------------------ //
//
// Given the animation time fraction x∈[0,1], find the Bézier parameter t with
// X(t)=x (Newton-Raphson, bisection fallback), then return Y(t). P0=(0,0),
// P1,P2 from CHOREO.bezier, P3=(1,1). This IS the machined motion signature —
// hard attack, decisive deceleration, zero elastic — used by every channel.

const { p1x: BX1, p1y: BY1, p2x: BX2, p2y: BY2 } = CHOREO.bezier

function bezier(t: number, a: number, b: number): number {
  // Cubic Bernstein for control values (0, a, b, 1).
  const mt = 1 - t
  return 3 * mt * mt * t * a + 3 * mt * t * t * b + t * t * t
}

function bezierSlope(t: number, a: number, b: number): number {
  const mt = 1 - t
  return 3 * mt * mt * a + 6 * mt * t * (b - a) + 3 * t * t * (1 - b)
}

/** Eased progress for a linear time fraction x∈[0,1] under the single curve. */
export function ease(x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  // Newton-Raphson on X(t)=x.
  let t = x
  for (let i = 0; i < 8; i++) {
    const err = bezier(t, BX1, BX2) - x
    if (Math.abs(err) < 1e-6) break
    const d = bezierSlope(t, BX1, BX2)
    if (Math.abs(d) < 1e-6) break
    t -= err / d
  }
  // Bisection fallback keeps t bracketed if the slope stalled.
  if (t < 0 || t > 1 || Math.abs(bezier(t, BX1, BX2) - x) > 1e-4) {
    let lo = 0
    let hi = 1
    t = x
    for (let i = 0; i < 24; i++) {
      const xt = bezier(t, BX1, BX2)
      if (Math.abs(xt - x) < 1e-6) break
      if (xt < x) lo = t
      else hi = t
      t = (lo + hi) * 0.5
    }
  }
  return bezier(t, BY1, BY2)
}

// ------------------------------------------------------------------ //
// State + options                                                    //
// ------------------------------------------------------------------ //

export type ChoreoState = 'idle' | 'morphing' | 'scrubbing' | 'refunding'
export type MorphMode = 'standard' | 'fast' | 'arrival' | 'wrap'
export type Direction = 1 | -1 // +1 forward (core-out) · −1 backward (outside-in)

export interface ChoreoHooks {
  /** Every frame during a morph: overall progress 0→1 and the destination form index. */
  onProgress?(progress: number, targetIndex: number): void
  /** Once when a morph is committed (nav / jump / committed swipe). Drives the 10ms haptic. */
  onCommit?(targetIndex: number, direction: Direction): void
  /** Once when every part is seated. Type / light / ring / haptic lock on this frame. */
  onLock?(targetIndex: number): void
}

export interface MorphOptions {
  /** Destination form index (1..6) — carried to the hooks; not used by the math. */
  targetIndex: number
  direction?: Direction
  mode?: MorphMode
  /** Override the arrival assembly duration (spec §9 return-visit compression). Only
   * honoured for `mode:'arrival'`; the stagger window scales with it. Defaults to
   * FEEL.arrivalAssemblyMs (the standard 1.4s first-visit assembly). */
  arrivalDurationMs?: number
}

// Per-mode envelope. lock = staggerWindow + tween + settle (all overlapped inside
// the nominal FEEL envelope). Standard locks at 790ms ≤ morphDurationMs(900); fast
// at 420ms ≤ morphFastDurationMs(450); arrival fills arrivalAssemblyMs(1400).
interface Envelope {
  staggerWindowMs: number
  tweenMs: number
  settleMs: number
  lockMs: number
}

function envelopeFor(mode: MorphMode, arrivalDurationMs: number = FEEL.arrivalAssemblyMs): Envelope {
  const settleMs = FEEL.settleDurationMs
  if (mode === 'fast') {
    const tweenMs = FEEL.partTweenDurationMs * (FEEL.morphFastDurationMs / FEEL.morphDurationMs)
    const staggerWindowMs = CHOREO.fastStaggerWindowMs
    return { staggerWindowMs, tweenMs, settleMs, lockMs: staggerWindowMs + tweenMs + settleMs }
  }
  if (mode === 'arrival') {
    // A compressed (return-visit) assembly scales the stretched stagger window with
    // the total duration so the tier cascade stays proportional (spec §9).
    const ratio = arrivalDurationMs / FEEL.arrivalAssemblyMs
    const staggerWindowMs = CHOREO.arrivalStaggerWindowMs * ratio
    const tweenMs = arrivalDurationMs - staggerWindowMs - settleMs
    return { staggerWindowMs, tweenMs, settleMs, lockMs: arrivalDurationMs }
  }
  // standard + wrap
  const staggerWindowMs = FEEL.staggerWindowMs
  const tweenMs = FEEL.partTweenDurationMs
  return { staggerWindowMs, tweenMs, settleMs, lockMs: staggerWindowMs + tweenMs + settleMs }
}

// The raw (unscaled) delay spans 0..RAW_STAGGER_SPAN; each mode scales it into its
// own stagger window, preserving the tier+radial ordering.
const RAW_STAGGER_SPAN = CHOREO.tierBaseMs.T2 + CHOREO.radialStaggerMs // 180 + 100 = 280

// ------------------------------------------------------------------ //
// Module-scope scratch — zero per-frame / per-morph allocation        //
// ------------------------------------------------------------------ //

const _qSrc = new Quaternion()
const _qDst = new Quaternion()
const _qCur = new Quaternion()
const _qOver = new Quaternion()
const _qRel = new Quaternion()
const _axis = new Vector3()

const DEG = Math.PI / 180

// A mutable transform view fed to `apply` (never reallocated).
interface MutTransform {
  p: number[]
  q: number[]
  s: number[]
}

export class Choreographer {
  state: ChoreoState = 'idle'
  progress = 0
  targetIndex = 1
  private direction: Direction = 1

  // Per-part buffers (packed): position/scale ×3, quaternion ×4.
  private readonly srcP: Float32Array
  private readonly srcQ: Float32Array
  private readonly srcS: Float32Array
  private readonly dstP: Float32Array
  private readonly dstQ: Float32Array
  private readonly dstS: Float32Array
  /** The live interpolated pose — read for retarget snapshots + applied each frame. */
  readonly curP: Float32Array
  readonly curQ: Float32Array
  readonly curS: Float32Array
  /** The seated form (morph destination at lock / seat) — refund target + idle rest ref. */
  private readonly restP: Float32Array
  private readonly restQ: Float32Array
  private readonly restS: Float32Array

  /** Per-part start delay (ms) for the active morph — exposed for stagger tests. */
  readonly startDelays: Float32Array
  /** Per-part relative-rotation axis (unit) + angle magnitude, for the detent. */
  private readonly relAxis: Float32Array
  private readonly relAngle: Float32Array

  private readonly tiers: readonly Tier[]
  private readonly apply: (t: readonly PartTransform[]) => void
  private readonly hooks: ChoreoHooks
  private readonly out: MutTransform[]

  private env: Envelope = envelopeFor('standard')
  private clock = 0
  private wrapBulge = false

  constructor(opts: {
    apply: (t: readonly PartTransform[]) => void
    hooks?: ChoreoHooks
    /** Per-part structural tier (defaults to the registry). */
    tiers?: readonly Tier[]
  }) {
    this.apply = opts.apply
    this.hooks = opts.hooks ?? {}
    this.tiers = opts.tiers ?? PARTS.map((p) => p.tier)

    const n = PART_COUNT
    this.srcP = new Float32Array(n * 3)
    this.srcQ = new Float32Array(n * 4)
    this.srcS = new Float32Array(n * 3)
    this.dstP = new Float32Array(n * 3)
    this.dstQ = new Float32Array(n * 4)
    this.dstS = new Float32Array(n * 3)
    this.curP = new Float32Array(n * 3)
    this.curQ = new Float32Array(n * 4)
    this.curS = new Float32Array(n * 3)
    this.restP = new Float32Array(n * 3)
    this.restQ = new Float32Array(n * 4)
    this.restS = new Float32Array(n * 3)
    this.startDelays = new Float32Array(n)
    this.relAxis = new Float32Array(n * 3)
    this.relAngle = new Float32Array(n)
    this.out = Array.from({ length: n }, () => ({ p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1] }))
  }

  // ------------------------------------------------------------------ //
  // Buffer helpers                                                     //
  // ------------------------------------------------------------------ //

  private static writeTRS(
    P: Float32Array, Q: Float32Array, S: Float32Array, id: number, t: PartTransform,
  ): void {
    const i3 = id * 3
    const i4 = id * 4
    P[i3] = t.p[0]; P[i3 + 1] = t.p[1]; P[i3 + 2] = t.p[2]
    Q[i4] = t.q[0]; Q[i4 + 1] = t.q[1]; Q[i4 + 2] = t.q[2]; Q[i4 + 3] = t.q[3]
    S[i3] = t.s[0]; S[i3 + 1] = t.s[1]; S[i3 + 2] = t.s[2]
  }

  private static copy(
    fromP: Float32Array, fromQ: Float32Array, fromS: Float32Array,
    toP: Float32Array, toQ: Float32Array, toS: Float32Array,
  ): void {
    toP.set(fromP); toQ.set(fromQ); toS.set(fromS)
  }

  // ------------------------------------------------------------------ //
  // Seat — establish the object at a form with no motion                //
  // ------------------------------------------------------------------ //

  /** Snap the object to `form`, marking it the rest pose. Applies once. */
  seat(form: readonly PartTransform[], targetIndex = this.targetIndex): void {
    for (let id = 0; id < PART_COUNT; id++) {
      Choreographer.writeTRS(this.dstP, this.dstQ, this.dstS, id, form[id]!)
    }
    Choreographer.copy(this.dstP, this.dstQ, this.dstS, this.curP, this.curQ, this.curS)
    Choreographer.copy(this.dstP, this.dstQ, this.dstS, this.srcP, this.srcQ, this.srcS)
    Choreographer.copy(this.dstP, this.dstQ, this.dstS, this.restP, this.restQ, this.restS)
    this.state = 'idle'
    this.progress = 1
    this.targetIndex = targetIndex
    this.clock = 0
    this.wrapBulge = false
    this.flush()
  }

  // ------------------------------------------------------------------ //
  // Delay computation — core-out (fwd) / outside-in (bwd)               //
  // ------------------------------------------------------------------ //

  private computeDelays(direction: Direction, staggerWindowMs: number): void {
    // Radial distance of each DESTINATION position from the object centre.
    let rMin = Infinity
    let rMax = -Infinity
    const r = this.relAngle // reuse as a scratch radial buffer (overwritten below)
    for (let id = 0; id < PART_COUNT; id++) {
      const i3 = id * 3
      const d = Math.hypot(this.dstP[i3]!, this.dstP[i3 + 1]!, this.dstP[i3 + 2]!)
      r[id] = d
      // Track the extremes from the STORED (Float32) values, not the double `d`:
      // r[id] is rounded on write, so comparing against the double min/max could
      // let a rounded radius fall just below rMin → a NEGATIVE norm → a negative
      // start delay (a part that starts ahead of the clock). Read it back.
      if (r[id]! < rMin) rMin = r[id]!
      if (r[id]! > rMax) rMax = r[id]!
    }
    const span = rMax - rMin || 1
    const scale = staggerWindowMs / RAW_STAGGER_SPAN
    for (let id = 0; id < PART_COUNT; id++) {
      const tier = this.tiers[id]!
      // Clamp to [0,1] — belt-and-suspenders against float rounding on a
      // near-degenerate radial span, so a delay is never negative.
      const norm = Math.min(1, Math.max(0, (r[id]! - rMin) / span)) // 0 core → 1 rim
      let raw: number
      if (direction === 1) {
        // core-out: T0 first, small radius first.
        raw = CHOREO.tierBaseMs[tier] + norm * CHOREO.radialStaggerMs
      } else {
        // outside-in: invert the tier base (T0↔T2) and the radial term.
        const inv = CHOREO.tierBaseMs.T2 - CHOREO.tierBaseMs[tier]
        raw = inv + (1 - norm) * CHOREO.radialStaggerMs
      }
      this.startDelays[id] = raw * scale
    }
  }

  private computeDetentAxes(): void {
    for (let id = 0; id < PART_COUNT; id++) {
      const i4 = id * 4
      _qSrc.set(this.srcQ[i4]!, this.srcQ[i4 + 1]!, this.srcQ[i4 + 2]!, this.srcQ[i4 + 3]!)
      _qDst.set(this.dstQ[i4]!, this.dstQ[i4 + 1]!, this.dstQ[i4 + 2]!, this.dstQ[i4 + 3]!)
      // qRel = dst * inverse(src) — the rotation the part performs, in world space.
      _qRel.copy(_qSrc).invert().premultiply(_qDst)
      let angle = 2 * Math.acos(Math.min(1, Math.abs(_qRel.w)))
      const s = Math.sqrt(Math.max(0, 1 - _qRel.w * _qRel.w))
      const i3 = id * 3
      if (s < 1e-5 || !Number.isFinite(angle)) {
        this.relAxis[i3] = 0; this.relAxis[i3 + 1] = 0; this.relAxis[i3 + 2] = 0
        angle = 0
      } else {
        const sign = _qRel.w < 0 ? -1 : 1 // shortest-path axis
        this.relAxis[i3] = (sign * _qRel.x) / s
        this.relAxis[i3 + 1] = (sign * _qRel.y) / s
        this.relAxis[i3 + 2] = (sign * _qRel.z) / s
      }
      this.relAngle[id] = angle
    }
  }

  // ------------------------------------------------------------------ //
  // Morph entry points                                                 //
  // ------------------------------------------------------------------ //

  /**
   * Morph to `target`. Source = the CURRENT live pose (so a re-target mid-flight is
   * continuous — no teleport). `mode` selects the envelope; 'arrival' overrides the
   * source with the deterministic frame-edge scatter.
   */
  morphTo(target: readonly PartTransform[], opts: MorphOptions): void {
    const mode: MorphMode = opts.mode ?? 'standard'
    const direction: Direction = opts.direction ?? 1
    this.direction = direction
    this.targetIndex = opts.targetIndex
    this.wrapBulge = mode === 'wrap'

    // Source: current live pose (retarget-safe) unless arrival (scatter source).
    if (mode === 'arrival') {
      this.buildArrivalScatter(target)
    } else {
      Choreographer.copy(this.curP, this.curQ, this.curS, this.srcP, this.srcQ, this.srcS)
    }
    for (let id = 0; id < PART_COUNT; id++) {
      Choreographer.writeTRS(this.dstP, this.dstQ, this.dstS, id, target[id]!)
    }

    this.env = envelopeFor(mode, opts.arrivalDurationMs)
    this.computeDelays(direction, this.env.staggerWindowMs)
    this.computeDetentAxes()
    this.clock = 0
    this.progress = 0
    this.state = 'morphing'
    this.hooks.onCommit?.(this.targetIndex, direction)
    this.recompute()
    this.flush()
  }

  /** Arrival scatter (spec §9): each part starts just outside one of the four frame
   * edges (by index), keeping its final orientation + scale — parts slide in clean. */
  private buildArrivalScatter(target: readonly PartTransform[]): void {
    const M = CHOREO.arrivalScatterMarginU
    const frame = CHOREO.arrivalFrameHalfU // the in-frame bound the layouts respect
    for (let id = 0; id < PART_COUNT; id++) {
      const t = target[id]!
      // Deterministic along-edge position (golden-ratio walk — even, no RNG).
      const along = (((id * 0.6180339887) % 1) * 2 - 1) * CHOREO.arrivalScatterSpreadU
      const edge = id % 4
      let x = t.p[0]
      let y = t.p[1]
      if (edge === 0) { x = along; y = frame + M } // top
      else if (edge === 1) { x = frame + M; y = along } // right
      else if (edge === 2) { x = along; y = -(frame + M) } // bottom
      else { x = -(frame + M); y = along } // left
      const i3 = id * 3
      const i4 = id * 4
      this.srcP[i3] = x; this.srcP[i3 + 1] = y; this.srcP[i3 + 2] = t.p[2]
      this.srcQ[i4] = t.q[0]; this.srcQ[i4 + 1] = t.q[1]; this.srcQ[i4 + 2] = t.q[2]; this.srcQ[i4 + 3] = t.q[3]
      this.srcS[i3] = t.s[0]; this.srcS[i3 + 1] = t.s[1]; this.srcS[i3 + 2] = t.s[2]
      // The live pose starts AT the scatter so the first frame shows parts off-frame.
      this.curP[i3] = x; this.curP[i3 + 1] = y; this.curP[i3 + 2] = t.p[2]
      this.curQ[i4] = t.q[0]; this.curQ[i4 + 1] = t.q[1]; this.curQ[i4 + 2] = t.q[2]; this.curQ[i4 + 3] = t.q[3]
      this.curS[i3] = t.s[0]; this.curS[i3 + 1] = t.s[1]; this.curS[i3 + 2] = t.s[2]
    }
  }

  // ------------------------------------------------------------------ //
  // Pre-tension scrub + commit + refund                                //
  // ------------------------------------------------------------------ //

  /**
   * Pre-tension scrub toward `target`, capped at `maxProgress` (default
   * preTensionMaxProgress, 10%). Poses the object exactly where a committed
   * standard morph would be at global progress `progress01` — so commit()
   * continues seamlessly.
   *
   * Source: the seated REST pose when starting from idle; but if a morph/refund
   * is already in flight, the CURRENT live pose (spec §4 re-target rule — a
   * mid-morph finger-down re-aims from where the parts are, never a teleport back
   * to rest). `maxProgress` above the pre-tension cap is reserved for the idle
   * invitation nudge (spec §8 layer 5, a 15% partial morph).
   */
  scrub(
    progress01: number,
    target: readonly PartTransform[],
    opts: MorphOptions,
    maxProgress: number = FEEL.preTensionMaxProgress,
  ): void {
    const direction: Direction = opts.direction ?? 1
    if (this.state !== 'scrubbing') {
      // Source: current live pose if a morph/refund is in flight (re-target-safe,
      // no snap-back to rest); otherwise the seated rest pose.
      if (this.state === 'morphing' || this.state === 'refunding') {
        Choreographer.copy(this.curP, this.curQ, this.curS, this.srcP, this.srcQ, this.srcS)
      } else {
        Choreographer.copy(this.restP, this.restQ, this.restS, this.srcP, this.srcQ, this.srcS)
      }
      for (let id = 0; id < PART_COUNT; id++) {
        Choreographer.writeTRS(this.dstP, this.dstQ, this.dstS, id, target[id]!)
      }
      this.env = envelopeFor('standard')
      this.direction = direction
      this.targetIndex = opts.targetIndex
      this.wrapBulge = false
      this.computeDelays(direction, this.env.staggerWindowMs)
      this.computeDetentAxes()
      this.state = 'scrubbing'
    }
    const capped = Math.max(0, Math.min(maxProgress, progress01))
    this.progress = capped
    this.clock = capped * this.env.lockMs
    this.recompute()
    this.flush()
  }

  /**
   * Quick-finish an in-flight morph to its destination over `durationMs` — a flat
   * (no stagger, no detent) ease from the CURRENT interpolated pose to the seated
   * destination. Used by a pinch-to-overview so a half-configured object is completed
   * before the bench opens (spec §5 "never explode a half-configured object"). Stays
   * in 'morphing' so onProgress/onLock still fire at completion.
   */
  fastForward(durationMs: number): void {
    if (this.state !== 'morphing') return
    Choreographer.copy(this.curP, this.curQ, this.curS, this.srcP, this.srcQ, this.srcS)
    // dst unchanged — we are finishing toward the same destination.
    this.startDelays.fill(0)
    this.relAngle.fill(0)
    this.env = { staggerWindowMs: 0, tweenMs: Math.max(1, durationMs), settleMs: 0, lockMs: Math.max(1, durationMs) }
    this.clock = 0
    this.progress = 0
    this.wrapBulge = false
  }

  /** Commit a scrub into a full morph — continues from the scrub clock (seamless). */
  commit(): void {
    if (this.state !== 'scrubbing') return
    this.state = 'morphing'
    this.hooks.onCommit?.(this.targetIndex, this.direction)
  }

  /** Sub-threshold release: ease the live pose back to the exact source over
   * `durationMs` (default refundDurationMs 150ms; the idle invitation passes the
   * 800ms settle-back of spec §8 layer 5). Flat — no stagger, no detent. */
  refund(durationMs: number = FEEL.refundDurationMs): void {
    if (this.state !== 'scrubbing' && this.state !== 'morphing') return
    // Refund is a flat (no stagger, no detent) ease from the current live pose back
    // to the seated rest pose. Source ← current live; destination ← rest.
    Choreographer.copy(this.curP, this.curQ, this.curS, this.srcP, this.srcQ, this.srcS)
    Choreographer.copy(this.restP, this.restQ, this.restS, this.dstP, this.dstQ, this.dstS)
    this.startDelays.fill(0)
    this.relAngle.fill(0)
    this.env = { staggerWindowMs: 0, tweenMs: durationMs, settleMs: 0, lockMs: durationMs }
    this.clock = 0
    this.progress = 0
    this.wrapBulge = false
    this.state = 'refunding'
  }

  // ------------------------------------------------------------------ //
  // Per-frame update                                                   //
  // ------------------------------------------------------------------ //

  /** Advance the active morph/refund by `dtMs` and write the new pose. No-op while
   * idle or scrubbing (scrub is finger-driven). */
  update(dtMs: number): void {
    if (this.state !== 'morphing' && this.state !== 'refunding') return
    this.clock += dtMs
    const done = this.clock >= this.env.lockMs
    this.recompute()
    this.progress = Math.min(1, this.clock / this.env.lockMs)

    if (this.state === 'morphing') this.hooks.onProgress?.(this.progress, this.targetIndex)

    if (done) {
      // Seat exactly on the destination (belt-and-suspenders past the detent).
      Choreographer.copy(this.dstP, this.dstQ, this.dstS, this.curP, this.curQ, this.curS)
      const wasRefund = this.state === 'refunding'
      if (!wasRefund) {
        Choreographer.copy(this.dstP, this.dstQ, this.dstS, this.restP, this.restQ, this.restS)
      }
      this.state = 'idle'
      this.progress = 1
      this.clock = 0
      this.wrapBulge = false
      this.flush()
      if (!wasRefund) this.hooks.onLock?.(this.targetIndex)
    } else {
      this.flush()
    }
  }

  // ------------------------------------------------------------------ //
  // Pose recompute — the tween pool                                    //
  // ------------------------------------------------------------------ //

  private recompute(): void {
    const { tweenMs, settleMs } = this.env
    const settleOvershoot = FEEL.settleOvershootDeg * DEG
    const globalProgress = this.env.lockMs > 0 ? Math.min(1, this.clock / this.env.lockMs) : 1
    const bulge = this.wrapBulge ? Math.sin(Math.PI * globalProgress) * CHOREO.wrapScatterAmountU : 0

    for (let id = 0; id < PART_COUNT; id++) {
      const i3 = id * 3
      const i4 = id * 4
      const localT = this.clock - this.startDelays[id]!

      if (localT <= 0) {
        // Not started — sit at the source (continuous with a retarget snapshot).
        this.curP[i3] = this.srcP[i3]!; this.curP[i3 + 1] = this.srcP[i3 + 1]!; this.curP[i3 + 2] = this.srcP[i3 + 2]!
        this.curQ[i4] = this.srcQ[i4]!; this.curQ[i4 + 1] = this.srcQ[i4 + 1]!; this.curQ[i4 + 2] = this.srcQ[i4 + 2]!; this.curQ[i4 + 3] = this.srcQ[i4 + 3]!
        this.curS[i3] = this.srcS[i3]!; this.curS[i3 + 1] = this.srcS[i3 + 1]!; this.curS[i3 + 2] = this.srcS[i3 + 2]!
        continue
      }

      // Position + scale — eased, arrive DEAD-ON (no detent).
      const e = ease(Math.min(1, localT / tweenMs))
      let px = this.srcP[i3]! + (this.dstP[i3]! - this.srcP[i3]!) * e
      let py = this.srcP[i3 + 1]! + (this.dstP[i3 + 1]! - this.srcP[i3 + 1]!) * e
      let pz = this.srcP[i3 + 2]! + (this.dstP[i3 + 2]! - this.srcP[i3 + 2]!) * e
      if (bulge > 0) {
        const len = Math.hypot(px, py, pz)
        if (len > 1e-4) {
          const k = bulge / len
          px += px * k; py += py * k; pz += pz * k
        }
      }
      this.curP[i3] = px; this.curP[i3 + 1] = py; this.curP[i3 + 2] = pz
      this.curS[i3] = this.srcS[i3]! + (this.dstS[i3]! - this.srcS[i3]!) * e
      this.curS[i3 + 1] = this.srcS[i3 + 1]! + (this.dstS[i3 + 1]! - this.srcS[i3 + 1]!) * e
      this.curS[i3 + 2] = this.srcS[i3 + 2]! + (this.dstS[i3 + 2]! - this.srcS[i3 + 2]!) * e

      // Rotation — slerp shortest-path over the tween, then the detent overshoot.
      _qSrc.set(this.srcQ[i4]!, this.srcQ[i4 + 1]!, this.srcQ[i4 + 2]!, this.srcQ[i4 + 3]!)
      _qDst.set(this.dstQ[i4]!, this.dstQ[i4 + 1]!, this.dstQ[i4 + 2]!, this.dstQ[i4 + 3]!)
      if (localT <= tweenMs) {
        _qCur.slerpQuaternions(_qSrc, _qDst, e)
      } else if (settleMs > 0 && this.relAngle[id]! > 1e-4) {
        // Settle window — overshoot PAST dst along the travel axis, damp back to 0.
        const u = Math.min(1, (localT - tweenMs) / settleMs)
        const over = settleOvershoot * (1 - u) * Math.sin(Math.PI * u)
        _axis.set(this.relAxis[i3]!, this.relAxis[i3 + 1]!, this.relAxis[i3 + 2]!)
        _qOver.setFromAxisAngle(_axis, over)
        _qCur.copy(_qOver).multiply(_qDst)
      } else {
        _qCur.copy(_qDst)
      }
      this.curQ[i4] = _qCur.x; this.curQ[i4 + 1] = _qCur.y; this.curQ[i4 + 2] = _qCur.z; this.curQ[i4 + 3] = _qCur.w
    }
  }

  /** Push the live buffers into the mutable transform views and apply. */
  private flush(): void {
    for (let id = 0; id < PART_COUNT; id++) {
      const i3 = id * 3
      const i4 = id * 4
      const t = this.out[id]!
      t.p[0] = this.curP[i3]!; t.p[1] = this.curP[i3 + 1]!; t.p[2] = this.curP[i3 + 2]!
      t.q[0] = this.curQ[i4]!; t.q[1] = this.curQ[i4 + 1]!; t.q[2] = this.curQ[i4 + 2]!; t.q[3] = this.curQ[i4 + 3]!
      t.s[0] = this.curS[i3]!; t.s[1] = this.curS[i3 + 1]!; t.s[2] = this.curS[i3 + 2]!
    }
    this.apply(this.out as unknown as readonly PartTransform[])
  }

  // ------------------------------------------------------------------ //
  // Idle poke channel — one part offset composed on the seated rest     //
  // ------------------------------------------------------------------ //
  //
  // The living-idle micro-mechanics (spec §8) nudge exactly ONE part at a time
  // while the choreographer is at rest. These compose a small transient offset on
  // the seated rest transform and write just that instance — no morph is running,
  // so there is nothing to fight. `clearPartOffset` restores the rest transform.

  /** Compose a transient offset onto part `id`'s seated rest transform and write it. */
  applyPartOffset(
    id: number,
    posDelta?: readonly [number, number, number],
    rotAxis?: readonly [number, number, number],
    rotDeg?: number,
    scaleFactor = 1,
  ): void {
    if (this.state !== 'idle') return
    const i3 = id * 3
    const i4 = id * 4
    const t = this.out[id]!
    t.p[0] = this.restP[i3]! + (posDelta?.[0] ?? 0)
    t.p[1] = this.restP[i3 + 1]! + (posDelta?.[1] ?? 0)
    t.p[2] = this.restP[i3 + 2]! + (posDelta?.[2] ?? 0)
    t.s[0] = this.restS[i3]! * scaleFactor
    t.s[1] = this.restS[i3 + 1]! * scaleFactor
    t.s[2] = this.restS[i3 + 2]! * scaleFactor
    _qDst.set(this.restQ[i4]!, this.restQ[i4 + 1]!, this.restQ[i4 + 2]!, this.restQ[i4 + 3]!)
    if (rotAxis && rotDeg) {
      _axis.set(rotAxis[0], rotAxis[1], rotAxis[2])
      if (_axis.lengthSq() > 1e-9) _axis.normalize()
      _qOver.setFromAxisAngle(_axis, rotDeg * DEG)
      _qCur.copy(_qOver).multiply(_qDst)
    } else {
      _qCur.copy(_qDst)
    }
    t.q[0] = _qCur.x; t.q[1] = _qCur.y; t.q[2] = _qCur.z; t.q[3] = _qCur.w
    // Keep the live buffer coherent so a following morph snapshots the rest pose.
    this.curP[i3] = this.restP[i3]!; this.curP[i3 + 1] = this.restP[i3 + 1]!; this.curP[i3 + 2] = this.restP[i3 + 2]!
    this.curS[i3] = this.restS[i3]!; this.curS[i3 + 1] = this.restS[i3 + 1]!; this.curS[i3 + 2] = this.restS[i3 + 2]!
    this.curQ[i4] = this.restQ[i4]!; this.curQ[i4 + 1] = this.restQ[i4 + 1]!; this.curQ[i4 + 2] = this.restQ[i4 + 2]!; this.curQ[i4 + 3] = this.restQ[i4 + 3]!
    this.apply(this.out as unknown as readonly PartTransform[])
  }

  /** Restore part `id` to its seated rest transform (end of a micro-action). */
  clearPartOffset(id: number): void {
    if (this.state !== 'idle') return
    const i3 = id * 3
    const i4 = id * 4
    const t = this.out[id]!
    t.p[0] = this.restP[i3]!; t.p[1] = this.restP[i3 + 1]!; t.p[2] = this.restP[i3 + 2]!
    t.q[0] = this.restQ[i4]!; t.q[1] = this.restQ[i4 + 1]!; t.q[2] = this.restQ[i4 + 2]!; t.q[3] = this.restQ[i4 + 3]!
    t.s[0] = this.restS[i3]!; t.s[1] = this.restS[i3 + 1]!; t.s[2] = this.restS[i3 + 2]!
    this.apply(this.out as unknown as readonly PartTransform[])
  }

  get isMorphing(): boolean {
    return this.state === 'morphing' || this.state === 'refunding'
  }

  /** The active envelope's lock time (ms) — the frame every part is seated. */
  get lockMs(): number {
    return this.env.lockMs
  }
}
