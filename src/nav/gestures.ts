/**
 * Pointer-Events gesture controller (spec §5).
 *
 * Recognises the site's gesture grammar from raw Pointer + Wheel events and emits
 * high-level semantic callbacks; the orchestrator (nav/orchestrator.ts) maps those
 * onto the choreographer / ring / state machine. This module owns ONLY recognition
 * — thresholds are read from FEEL/NAV, never hard-coded.
 *
 * Binding conventions (v1 postmortem, reviewers reject violations):
 *   • `setPointerCapture` is taken ONLY at axis-lock (10px), NEVER on pointerdown —
 *     capture-on-down swallows the click that would have been a tap.
 *   • axis-lock is irrevocable per pointer session: once vertical/horizontal wins at
 *     the 10px slop it never flips.
 *   • a second pointer going down cancels any in-flight single-pointer gesture
 *     instantly (→ zero-velocity release) and starts pinch tracking.
 *   • 3rd+ concurrent pointers are ignored.
 *   • pointercancel = a zero-velocity release (refund, no inertia).
 *   • the wheel accumulator has a post-commit lockout so inertial-scroll
 *     "machine-gunning" cannot fire a burst of steps.
 *
 * WebGL/DOM-free core: every raw event is normalised to a plain sample and fed to a
 * pure input method (`pointerDown/Move/Up/Cancel`, `wheel`, `tick`) that carries an
 * explicit timestamp — so the whole recogniser is driven and asserted directly under
 * the node test environment. `attach(el)` wires the real DOM listeners to those
 * methods and is the only browser-touching code (never runs at import).
 */
import { FEEL, NAV } from '../feel/constants'

export type GestureAxis = 'vertical' | 'horizontal'
export type WheelDir = 1 | -1

/** A normalised pointer sample. `t` is an absolute clock in ms (performance.now()). */
export interface PointerSample {
  id: number
  x: number
  y: number
  t: number
}

/** Per-move payload during a locked drag. Deltas are from the DOWN point (`d*`) and
 * from the previous move (`dd*`) so the orchestrator can drive both an absolute
 * scrub (dy) and an incremental rotation (ddx) without recomputing. */
export interface DragSample {
  x: number
  y: number
  dx: number
  dy: number
  ddx: number
  ddy: number
}

/** Release payload: fling velocity (px/ms) from the last NAV.velocityWindowMs of
 * history, plus the total travel from the down point. */
export interface ReleaseSample {
  vx: number
  vy: number
  dx: number
  dy: number
}

export interface GestureHandlers {
  /** A primary pointer went down — a new touch (kills rotation inertia, spec §5). */
  onGrab?(): void
  /** A clean tap (< tapMaxMovementPx over < tapMaxDurationMs, never axis-locked). */
  onTap?(x: number, y: number): void
  /** The pointer session committed to an axis at the 10px slop (capture just taken). */
  onAxisLock?(axis: GestureAxis, x: number, y: number): void
  /** A move during a locked drag. */
  onDrag?(axis: GestureAxis, s: DragSample): void
  /** The locked drag released (or was cancelled → zero velocity). */
  onRelease?(axis: GestureAxis, s: ReleaseSample): void
  /** Two pointers went down — pinch tracking begins (scale 1.0). */
  onPinchStart?(): void
  /** Pinch scale relative to the initial two-finger distance. */
  onPinch?(scale: number): void
  /** A pinch pointer lifted — final scale. */
  onPinchEnd?(scale: number): void
  /** The wheel accumulator building toward a step: progress 0..1, direction ±1. */
  onWheelScrub?(progress: number, dir: WheelDir): void
  /** The accumulator crossed the threshold — one step commits (then a lockout). */
  onWheelCommit?(dir: WheelDir): void
  /** The accumulator decayed after an idle gap without committing — refund. */
  onWheelRefund?(): void
  /** Ctrl+wheel or wheel-click — toggle the overview bench. */
  onOverviewToggle?(): void
}

const HISTORY = 16 // ring-buffer depth for velocity sampling

interface ActivePointer {
  id: number
  downX: number
  downY: number
  downT: number
  lastX: number
  lastY: number
  locked: GestureAxis | null
  moved: boolean // travelled past the tap movement threshold at any point
}

export class GestureController {
  private readonly h: GestureHandlers

  // — Single-pointer session —
  private primary: ActivePointer | null = null
  // — Second pointer for pinch —
  private secondId: number | null = null
  private pinchStartDist = 0
  private pinching = false
  // Last live pinch scale (from onPinch). endPinch reports THIS, not a value recomputed
  // from ptPos — pointerUp deletes the lifting pointer's ptPos entry before endPinch
  // runs, so recomputing there always collapsed to the fallback 1 and pinch-out/-in
  // never committed the overview on a real finger lift (only the long-press did). Bug
  // found at the T7 E2E/recording pass; the incremental-touch E2E had masked it by
  // accidentally tripping the long-press during the software renderer's input latency.
  private lastPinchScale = 1
  private readonly ptPos = new Map<number, { x: number; y: number }>()
  // — Long two-finger press → overview (spec §7): a held pinch with no scale change —
  private pinchStartT = 0
  private pinchMoved = false
  private longPressFired = false

  // — Velocity history (preallocated ring buffer, zero per-move allocation) —
  private readonly histT = new Float64Array(HISTORY)
  private readonly histX = new Float64Array(HISTORY)
  private readonly histY = new Float64Array(HISTORY)
  private histCount = 0
  private histHead = 0

  // — Wheel accumulator —
  private wheelAccum = 0
  private wheelLastT = 0
  private wheelCommitT = -Infinity

  // — DOM wiring —
  private el: HTMLElement | null = null
  private capture: (id: number) => void = () => {}
  private release: (id: number) => void = () => {}
  private readonly bound: Array<[string, EventListener]> = []

  constructor(handlers: GestureHandlers) {
    this.h = handlers
  }

  // ------------------------------------------------------------------ //
  // Pure input core — called by tests AND by the DOM handlers           //
  // ------------------------------------------------------------------ //

  pointerDown(s: PointerSample): void {
    this.ptPos.set(s.id, { x: s.x, y: s.y })

    // Already two pointers tracked → this is a 3rd+ pointer: ignore entirely.
    if (this.primary && this.secondId !== null) return

    if (this.primary && this.secondId === null && s.id !== this.primary.id) {
      // Second pointer → cancel the single-pointer gesture, begin pinch.
      this.cancelPrimaryToPinch()
      this.secondId = s.id
      this.beginPinch()
      // Arm the long-press timer (two fingers held still → overview, spec §7).
      this.pinchStartT = s.t
      this.pinchMoved = false
      this.longPressFired = false
      return
    }

    if (!this.primary) {
      this.primary = {
        id: s.id,
        downX: s.x,
        downY: s.y,
        downT: s.t,
        lastX: s.x,
        lastY: s.y,
        locked: null,
        moved: false,
      }
      this.resetHistory(s)
      this.h.onGrab?.() // a new touch kills rotation inertia (spec §5)
    }
  }

  pointerMove(s: PointerSample): void {
    const pos = this.ptPos.get(s.id)
    if (pos) {
      pos.x = s.x
      pos.y = s.y
    }

    if (this.pinching) {
      // Only the two tracked pinch pointers drive the scale; 3rd+ moves are ignored.
      if (s.id === this.primary?.id || s.id === this.secondId) this.updatePinch()
      return
    }

    const p = this.primary
    if (!p || p.id !== s.id) return

    const ddx = s.x - p.lastX
    const ddy = s.y - p.lastY
    p.lastX = s.x
    p.lastY = s.y
    this.pushHistory(s)

    const dx = s.x - p.downX
    const dy = s.y - p.downY
    if (Math.hypot(dx, dy) > FEEL.tapMaxMovementPx) p.moved = true

    if (p.locked === null) {
      // Axis-lock at the slop distance (spec §5). Vertical wins if |dy| > 1.25|dx|.
      if (Math.hypot(dx, dy) >= FEEL.axisLockSlopPx) {
        const axis: GestureAxis =
          Math.abs(dy) > FEEL.axisLockVerticalBias * Math.abs(dx) ? 'vertical' : 'horizontal'
        p.locked = axis
        this.capture(p.id) // capture ONLY here (spec §5, binding)
        this.h.onAxisLock?.(axis, s.x, s.y)
      } else {
        return // still inside the slop — no drag yet
      }
    }

    this.h.onDrag?.(p.locked, { x: s.x, y: s.y, dx, dy, ddx, ddy })
  }

  pointerUp(s: PointerSample): void {
    this.ptPos.delete(s.id)

    if (this.pinching && (s.id === this.primary?.id || s.id === this.secondId)) {
      this.endPinch()
      return
    }

    const p = this.primary
    if (!p || p.id !== s.id) return
    this.release(p.id)

    if (p.locked === null) {
      // Never locked → a tap iff within the movement + duration bounds.
      const moved = Math.hypot(s.x - p.downX, s.y - p.downY)
      const dur = s.t - p.downT
      if (!p.moved && moved <= FEEL.tapMaxMovementPx && dur <= FEEL.tapMaxDurationMs) {
        this.h.onTap?.(s.x, s.y)
      }
    } else {
      const v = this.velocityAt(s.t)
      this.h.onRelease?.(p.locked, { vx: v.vx, vy: v.vy, dx: s.x - p.downX, dy: s.y - p.downY })
    }
    this.primary = null
  }

  /** pointercancel = a zero-velocity release (refund, no inertia — spec §5). */
  pointerCancel(id: number, _t: number): void {
    this.ptPos.delete(id)
    if (this.pinching && (id === this.primary?.id || id === this.secondId)) {
      this.endPinch()
      return
    }
    const p = this.primary
    if (!p || p.id !== id) return
    this.release(p.id)
    if (p.locked !== null) {
      this.h.onRelease?.(p.locked, { vx: 0, vy: 0, dx: p.lastX - p.downX, dy: p.lastY - p.downY })
    }
    this.primary = null
  }

  /**
   * Wheel step (spec §5): accumulate deltaY; 120 = one step drives the same
   * pre-tension scrub; a post-commit lockout defeats inertial-scroll machine-gunning;
   * the accumulator decays after an idle gap. Ctrl+wheel toggles overview.
   */
  wheel(deltaY: number, t: number, opts?: { ctrl?: boolean }): void {
    if (opts?.ctrl) {
      this.h.onOverviewToggle?.()
      return
    }
    // Post-commit lockout — ignore everything (spec §5, defeats machine-gunning).
    if (t - this.wheelCommitT < FEEL.wheelLockoutMs) {
      this.wheelLastT = t
      return
    }
    // Idle gap since the last wheel event → the accumulator has decayed; start fresh.
    if (this.wheelAccum !== 0 && t - this.wheelLastT > NAV.wheelDecayMs) {
      this.wheelAccum = 0
      this.h.onWheelRefund?.()
    }
    this.wheelAccum += deltaY
    this.wheelLastT = t
    const dir: WheelDir = this.wheelAccum >= 0 ? 1 : -1
    if (Math.abs(this.wheelAccum) >= FEEL.wheelThresholdDeltaY) {
      this.wheelAccum = 0
      this.wheelCommitT = t
      this.h.onWheelCommit?.(dir)
    } else {
      this.h.onWheelScrub?.(Math.min(1, Math.abs(this.wheelAccum) / FEEL.wheelThresholdDeltaY), dir)
    }
  }

  /** Wheel-click (middle button) — overview toggle (spec §5). */
  wheelClick(): void {
    this.h.onOverviewToggle?.()
  }

  /** Frame tick — decays a stalled wheel accumulator after the idle gap (spec §5),
   * and fires the long two-finger press → overview once (spec §7). */
  tick(t: number): void {
    if (this.wheelAccum !== 0 && t - this.wheelLastT > NAV.wheelDecayMs) {
      this.wheelAccum = 0
      this.h.onWheelRefund?.()
    }
    // Two fingers held still (no pinch) past the long-press window → overview.
    if (this.pinching && !this.longPressFired && !this.pinchMoved && t - this.pinchStartT >= NAV.longPressMs) {
      this.longPressFired = true
      this.h.onOverviewToggle?.()
    }
  }

  /** Cancel any active gesture session with NO callbacks — used on resize/orientation
   * (spec §5: the reframe cancels the active gesture, and the refund is issued by the
   * orchestrator). Without this the pointer session stays locked and the next move
   * restarts a scrub the reframe already refunded (T4 review R1). */
  cancel(): void {
    if (this.primary) this.release(this.primary.id)
    if (this.secondId !== null) this.release(this.secondId)
    this.primary = null
    this.secondId = null
    this.pinching = false
    this.ptPos.clear()
    this.pinchStartT = 0
    this.pinchMoved = false
    this.longPressFired = false
  }

  // ------------------------------------------------------------------ //
  // Pinch                                                              //
  // ------------------------------------------------------------------ //

  private beginPinch(): void {
    const a = this.primary && this.ptPos.get(this.primary.id)
    const b = this.secondId !== null && this.ptPos.get(this.secondId)
    if (!a || !b) return
    this.pinchStartDist = Math.hypot(a.x - b.x, a.y - b.y) || 1
    this.pinching = true
    this.lastPinchScale = 1
    this.h.onPinchStart?.()
  }

  private updatePinch(): void {
    const a = this.primary && this.ptPos.get(this.primary.id)
    const b = this.secondId !== null && this.ptPos.get(this.secondId)
    if (!a || !b) return
    const scale = Math.hypot(a.x - b.x, a.y - b.y) / this.pinchStartDist
    this.lastPinchScale = scale // the commit value endPinch reports (ptPos is gone by then)
    // Any real pinch (scale leaves the slop band) disarms the long-press.
    if (Math.abs(scale - 1) > NAV.longPressScaleSlop) this.pinchMoved = true
    this.h.onPinch?.(scale)
  }

  private endPinch(): void {
    // Report the LAST LIVE scale: endPinch fires from pointerUp, which has already
    // deleted the lifting pointer's ptPos entry, so recomputing from ptPos here always
    // collapsed to 1 and pinch-out/-in never committed the overview (T7 bug). If both
    // pointers are somehow still tracked, prefer the fresh geometry.
    const a = this.primary && this.ptPos.get(this.primary.id)
    const b = this.secondId !== null && this.ptPos.get(this.secondId)
    const scale = a && b ? Math.hypot(a.x - b.x, a.y - b.y) / this.pinchStartDist : this.lastPinchScale
    // A long-press already toggled the overview — don't also fire the pinch-end.
    if (!this.longPressFired) this.h.onPinchEnd?.(scale)
    if (this.primary) this.release(this.primary.id)
    this.pinching = false
    this.primary = null
    this.secondId = null
    this.pinchStartT = 0
    this.pinchMoved = false
    this.longPressFired = false
  }

  /** The single-pointer gesture is pre-empted by a second finger — refund it. */
  private cancelPrimaryToPinch(): void {
    const p = this.primary
    if (p && p.locked !== null) {
      this.h.onRelease?.(p.locked, { vx: 0, vy: 0, dx: p.lastX - p.downX, dy: p.lastY - p.downY })
      this.release(p.id)
    }
  }

  // ------------------------------------------------------------------ //
  // Velocity history                                                   //
  // ------------------------------------------------------------------ //

  private resetHistory(s: PointerSample): void {
    this.histCount = 0
    this.histHead = 0
    this.pushHistory(s)
  }

  private pushHistory(s: PointerSample): void {
    this.histT[this.histHead] = s.t
    this.histX[this.histHead] = s.x
    this.histY[this.histHead] = s.y
    this.histHead = (this.histHead + 1) % HISTORY
    if (this.histCount < HISTORY) this.histCount++
  }

  /** Fling velocity (px/ms) over the last NAV.velocityWindowMs of samples. */
  private velocityAt(tNow: number): { vx: number; vy: number } {
    if (this.histCount < 2) return { vx: 0, vy: 0 }
    const newestIdx = (this.histHead - 1 + HISTORY) % HISTORY
    // Walk backward to the oldest sample still inside the velocity window.
    let oldestIdx = newestIdx
    for (let k = 1; k < this.histCount; k++) {
      const idx = (this.histHead - 1 - k + HISTORY * 2) % HISTORY
      if (tNow - this.histT[idx]! > NAV.velocityWindowMs) break
      oldestIdx = idx
    }
    const dt = this.histT[newestIdx]! - this.histT[oldestIdx]!
    if (dt <= 0) return { vx: 0, vy: 0 }
    return {
      vx: (this.histX[newestIdx]! - this.histX[oldestIdx]!) / dt,
      vy: (this.histY[newestIdx]! - this.histY[oldestIdx]!) / dt,
    }
  }

  // ------------------------------------------------------------------ //
  // DOM wiring — the only browser-touching code (never runs at import)  //
  // ------------------------------------------------------------------ //

  attach(el: HTMLElement): void {
    this.el = el
    this.capture = (id) => {
      try {
        el.setPointerCapture?.(id)
      } catch {
        /* jsdom / detached element — capture is a no-op */
      }
    }
    this.release = (id) => {
      try {
        el.releasePointerCapture?.(id)
      } catch {
        /* already released */
      }
    }
    const now = (): number =>
      typeof performance !== 'undefined' ? performance.now() : Date.now()

    const down = (e: Event): void => {
      const p = e as PointerEvent
      this.pointerDown({ id: p.pointerId, x: p.clientX, y: p.clientY, t: now() })
    }
    const move = (e: Event): void => {
      const p = e as PointerEvent
      this.pointerMove({ id: p.pointerId, x: p.clientX, y: p.clientY, t: now() })
    }
    const up = (e: Event): void => {
      const p = e as PointerEvent
      this.pointerUp({ id: p.pointerId, x: p.clientX, y: p.clientY, t: now() })
    }
    const cancel = (e: Event): void => {
      const p = e as PointerEvent
      this.pointerCancel(p.pointerId, now())
    }
    const wheel = (e: Event): void => {
      const w = e as WheelEvent
      e.preventDefault()
      this.wheel(w.deltaY, now(), { ctrl: w.ctrlKey })
    }
    const auxclick = (e: Event): void => {
      if ((e as MouseEvent).button === 1) this.wheelClick()
    }

    this.bound.push(
      ['pointerdown', down],
      ['pointermove', move],
      ['pointerup', up],
      ['pointercancel', cancel],
      ['wheel', wheel],
      ['auxclick', auxclick],
    )
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', cancel)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('auxclick', auxclick)
  }

  detach(): void {
    if (!this.el) return
    for (const [type, fn] of this.bound) this.el.removeEventListener(type, fn)
    this.bound.length = 0
    this.el = null
    this.capture = () => {}
    this.release = () => {}
  }

  // — Test / verification hooks —
  get isPinching(): boolean {
    return this.pinching
  }
  get lockedAxis(): GestureAxis | null {
    return this.primary?.locked ?? null
  }
  get wheelAccumulator(): number {
    return this.wheelAccum
  }
}
