/**
 * The living machine — idle behaviour (spec §8).
 *
 * Five incommensurate layers keep the artifact alive between morphs, so it reads as
 * a running mechanism, never a dead turntable:
 *
 *   1. DRIFT — 0.6°/s yaw, direction inherited from the last fling, with an
 *      imperceptible correction (≤2°/s) blending toward the nearest authored
 *      best-face over ~20s.
 *   2. LIGHT BREATHING — ±7% key intensity as the sum of two incommensurate sines
 *      (7.3s + 11.9s); the seam emissive pulses ±10% at 0.2Hz.
 *   3. MICRO-MECHANICS — every 8–20s exactly ONE part performs a 600ms maintenance
 *      action from the per-form authored safe set (never overlapping — the machine
 *      idles, it does not fidget).
 *   4. TILT PARALLAX — always live (or a virtual-tilt sine fallback: 2°, 13s).
 *   5. INVITATION — first visit only, pre-first-swipe: after 30s a partial-morph
 *      nudge + ring rotation, at most twice ever (localStorage), cancelled forever
 *      by the first real swipe.
 *
 * Pausing rules: a sheet open pauses layers 1+3; an in-flight morph pauses 1+3+5
 * (the choreographer owns motion then). prefers-reduced-motion runs ONLY layer 2.
 *
 * The scheduler is deterministic (a seeded LCG jitters the micro-action interval
 * inside [8s,20s]) and never overlaps actions — asserted directly in tests.
 *
 * WebGL-free: every effect is delivered through an injected `IdleDeps` callback set
 * (main.ts wires them to the artifact root / key light / seam material / choreographer
 * / ring / studio), so the whole scheduler is driven and asserted under jsdom.
 */
import { FEEL, IDLE } from '../feel/constants'
import type { IdleAction } from './forms'

export interface IdleDeps {
  /** Layer 1 — read/write the artifact parent-group yaw (radians). */
  getYaw(): number
  setYaw(yaw: number): void
  /** Layer 2 — key-light intensity multiplier (~1.0) and seam emissive multiplier. */
  setKeyIntensity(mult: number): void
  setSeamEmissive(mult: number): void
  /** Layer 3 — compose a transient offset on one part / restore it (choreographer). */
  applyPartOffset(
    id: number,
    posDelta: readonly [number, number, number] | null,
    rotAxis: readonly [number, number, number] | null,
    rotDeg: number,
    scaleFactor: number,
  ): void
  clearPartOffset(id: number): void
  /** Layer 4 — normalised parallax tilt (−1..1 per axis). */
  setTilt(x: number, y: number): void
  /** Layer 5 — fire the invitation nudge (main drives the preview morph + ring). */
  onInvitation(): void
  /** Gate — true while the choreographer is running a morph/refund. */
  isMorphing(): boolean
}

export interface IdleConfig {
  reducedMotion?: boolean
  /** localStorage-like store for the invitation cap (injected for tests). */
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null
  /** Initial fling direction for the drift (±1). */
  driftDirection?: 1 | -1
  /** LCG seed for the micro-action interval jitter. */
  seed?: number
}

const INVITE_KEY = 'sm_invite_count'
const TAU = Math.PI * 2

// Module-scope scratch — zero per-frame allocation (spec §11, binding). driveAction
// runs each frame while a micro-action is live; these are read+copied synchronously
// by the choreographer, so a shared buffer is safe.
const _defaultAxis: readonly [number, number, number] = [0, 1, 0]
const _shiftDelta: [number, number, number] = [0, 0, 0]

export class Idle {
  private readonly deps: IdleDeps
  private readonly reducedMotion: boolean
  private readonly storage: IdleConfig['storage']

  // Per-form data.
  private actions: IdleAction[] = []
  private bestFaceYaw = 0
  private actionCursor = 0

  // Layer 1.
  private driftDir: 1 | -1

  // Layer 2 — breathing clock.
  private clockMs = 0

  // Layer 3 — micro-action scheduler.
  private microTimerMs: number
  private active: IdleAction | null = null
  private activeElapsedMs = 0
  private rngState: number

  // Layer 5 — invitation.
  private firstSwipeHappened = false
  private inviteTimerMs = 0
  private inviteCount = 0
  private invitationDone = false

  // Gating.
  private sheetOpen = false

  constructor(deps: IdleDeps, config: IdleConfig = {}) {
    this.deps = deps
    this.reducedMotion = config.reducedMotion ?? false
    this.storage = config.storage ?? null
    this.driftDir = config.driftDirection ?? 1
    this.rngState = (config.seed ?? 0x9e3779b1) >>> 0
    this.microTimerMs = this.nextInterval()
    if (this.storage) {
      const stored = Number(this.storage.getItem(INVITE_KEY))
      this.inviteCount = Number.isFinite(stored) ? stored : 0
    }
  }

  /** Deterministic LCG in [0,1). */
  private rand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0
    return this.rngState / 0x100000000
  }

  private nextInterval(): number {
    const lo = FEEL.idleMicroActionIntervalMinS
    const hi = FEEL.idleMicroActionIntervalMaxS
    return (lo + this.rand() * (hi - lo)) * 1000
  }

  /** Set the active form's idle data (called on morph lock / seat). */
  setForm(actions: IdleAction[], bestFaceYaw: number): void {
    // End any running action cleanly before switching forms.
    if (this.active && this.active.kind !== 'blink') this.deps.clearPartOffset(this.active.partId)
    this.active = null
    this.activeElapsedMs = 0
    this.actions = actions
    this.bestFaceYaw = bestFaceYaw
    this.actionCursor = 0
    this.microTimerMs = this.nextInterval()
  }

  setSheetOpen(open: boolean): void {
    if (open && this.active && this.active.kind !== 'blink') this.deps.clearPartOffset(this.active.partId)
    if (open) {
      this.active = null
      this.activeElapsedMs = 0
    }
    this.sheetOpen = open
  }

  setDriftDirection(dir: 1 | -1): void {
    this.driftDir = dir
  }

  /** The first real swipe cancels the invitation forever (spec §8 layer 5). */
  notifySwiped(): void {
    this.firstSwipeHappened = true
    this.invitationDone = true
  }

  get activeActionPartId(): number | null {
    return this.active?.partId ?? null
  }
  get microActive(): boolean {
    return this.active !== null
  }

  // ------------------------------------------------------------------ //
  // Per-frame update                                                   //
  // ------------------------------------------------------------------ //

  update(dtMs: number): void {
    this.clockMs += dtMs
    const tS = this.clockMs / 1000

    // — Layer 2: light breathing — the ONLY layer under reduced motion. —
    const key = 1 + IDLE.breatheKeyAmplitude * 0.5 * (
      Math.sin(TAU * tS / FEEL.idleBreathePeriodS0) + Math.sin(TAU * tS / FEEL.idleBreathePeriodS1)
    )
    this.deps.setKeyIntensity(key)
    let seam = 1 + IDLE.breatheSeamAmplitude * Math.sin(TAU * tS * IDLE.breatheSeamHz)

    if (this.reducedMotion) {
      this.deps.setSeamEmissive(seam)
      return // layers 1, 3, 4, 5 are all off under reduced motion
    }

    // — Layer 4: tilt parallax (virtual-tilt fallback sine — always live) —
    const vt = IDLE.virtualTiltDeg / FEEL.tiltGainDeg // normalise to the tilt gain range
    this.deps.setTilt(
      vt * Math.sin(TAU * tS / IDLE.virtualTiltPeriodS),
      vt * 0.6 * Math.sin(TAU * tS / (IDLE.virtualTiltPeriodS * 1.37)),
    )

    const motionGate = !this.deps.isMorphing() && !this.sheetOpen

    // — Layer 1: drift + slow best-face correction (paused on sheet/morph) —
    if (motionGate) {
      let yaw = this.deps.getYaw()
      yaw += this.driftDir * FEEL.idleDriftDegPerS * (Math.PI / 180) * (dtMs / 1000)
      // Imperceptible correction toward the nearest best-face wrap.
      const target = this.nearestBestFace(yaw)
      const maxStep = IDLE.driftCorrectionMaxDegPerS * (Math.PI / 180) * (dtMs / 1000)
      const blend = (target - yaw) * (dtMs / (IDLE.driftCorrectionS * 1000))
      yaw += Math.max(-maxStep, Math.min(maxStep, blend))
      this.deps.setYaw(yaw)
    }

    // — Layer 3: micro-mechanics (exactly one at a time; paused on sheet/morph) —
    // Both the advance of an in-flight action AND the start of a new one are gated
    // on motionGate: a sheet open / in-flight morph FREEZES the running action (the
    // choreographer owns motion then) and resumes it when the gate reopens, so the
    // "layers 1+3 pause" rule (spec §8) is literal, and actions never overlap.
    if (motionGate) {
      if (this.active) {
        this.activeElapsedMs += dtMs
        const phase = this.activeElapsedMs / IDLE.microActionMs
        if (phase >= 1) {
          if (this.active.kind !== 'blink') this.deps.clearPartOffset(this.active.partId)
          this.active = null
          this.activeElapsedMs = 0
          this.microTimerMs = this.nextInterval()
        } else {
          const env = Math.sin(Math.PI * phase) // 0→1→0 smooth there-and-back
          this.driveAction(this.active, env)
          seam = this.applyBlink(this.active, env, seam)
        }
      } else if (this.actions.length > 0) {
        this.microTimerMs -= dtMs
        if (this.microTimerMs <= 0) {
          this.active = this.actions[this.actionCursor % this.actions.length]!
          this.actionCursor++
          this.activeElapsedMs = 0
        }
      }
    }

    this.deps.setSeamEmissive(seam)

    // — Layer 5: invitation (first visit, pre-first-swipe; paused on sheet/morph) —
    if (!this.invitationDone && !this.firstSwipeHappened && motionGate) {
      if (this.inviteCount >= IDLE.invitationMaxCount) {
        this.invitationDone = true
      } else {
        this.inviteTimerMs += dtMs
        if (this.inviteTimerMs >= FEEL.invitationDelayS * 1000) {
          this.inviteCount++
          this.storage?.setItem(INVITE_KEY, String(this.inviteCount))
          this.deps.onInvitation()
          this.inviteTimerMs = 0
          if (this.inviteCount >= IDLE.invitationMaxCount) this.invitationDone = true
        }
      }
    }
  }

  // ------------------------------------------------------------------ //

  private driveAction(a: IdleAction, env: number): void {
    const axis = a.axis ?? _defaultAxis
    switch (a.kind) {
      case 'rotate':
      case 'precess':
        this.deps.applyPartOffset(a.partId, null, axis, a.amount * env, 1)
        break
      case 'shift': {
        const d = a.amount * env
        _shiftDelta[0] = axis[0] * d
        _shiftDelta[1] = axis[1] * d
        _shiftDelta[2] = axis[2] * d
        this.deps.applyPartOffset(a.partId, _shiftDelta, null, 0, 1)
        break
      }
      case 'breathe':
        this.deps.applyPartOffset(a.partId, null, null, 0, 1 + a.amount * env)
        break
      case 'blink':
        break // emissive only — folded into the seam pulse
    }
  }

  private applyBlink(a: IdleAction, env: number, seam: number): number {
    return a.kind === 'blink' ? seam * (1 + a.amount * env) : seam
  }

  /** Nearest yaw equivalent to bestFaceYaw (choosing the closest 2π wrap). */
  private nearestBestFace(yaw: number): number {
    const k = Math.round((yaw - this.bestFaceYaw) / TAU)
    return this.bestFaceYaw + k * TAU
  }
}
