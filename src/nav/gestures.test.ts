import { describe, expect, it, vi } from 'vitest'
import { GestureController, type GestureHandlers } from './gestures'
import { FEEL, NAV } from '../feel/constants'

/** A controller wired to spy handlers; returns both for assertions. */
function make(overrides: Partial<GestureHandlers> = {}): {
  g: GestureController
  h: Record<keyof GestureHandlers, ReturnType<typeof vi.fn>>
} {
  const h = {
    onGrab: vi.fn(),
    onTap: vi.fn(),
    onAxisLock: vi.fn(),
    onDrag: vi.fn(),
    onRelease: vi.fn(),
    onPinchStart: vi.fn(),
    onPinch: vi.fn(),
    onPinchEnd: vi.fn(),
    onWheelScrub: vi.fn(),
    onWheelCommit: vi.fn(),
    onWheelRefund: vi.fn(),
    onOverviewToggle: vi.fn(),
  }
  const g = new GestureController({ ...h, ...overrides })
  return { g, h }
}

/** Drive a pointer along a straight path in incremental steps (never a single jump —
 * v1's blind spot). */
function drag(
  g: GestureController,
  id: number,
  from: [number, number],
  to: [number, number],
  t0: number,
  steps = 8,
  dtPerStep = 8,
): number {
  g.pointerDown({ id, x: from[0], y: from[1], t: t0 })
  let t = t0
  for (let k = 1; k <= steps; k++) {
    t = t0 + k * dtPerStep
    g.pointerMove({
      id,
      x: from[0] + ((to[0] - from[0]) * k) / steps,
      y: from[1] + ((to[1] - from[1]) * k) / steps,
      t,
    })
  }
  return t
}

// ------------------------------------------------------------------ //

describe('GestureController — axis-lock (spec §5)', () => {
  it('locks VERTICAL when |dy| > 1.25|dx| at the 10px slop', () => {
    const { g, h } = make()
    drag(g, 1, [100, 400], [104, 440], 0) // mostly vertical
    expect(h.onAxisLock).toHaveBeenCalledTimes(1)
    expect(h.onAxisLock.mock.calls[0]![0]).toBe('vertical')
    expect(g.lockedAxis).toBe('vertical')
  })

  it('locks HORIZONTAL when the vertical bias is not met', () => {
    const { g, h } = make()
    drag(g, 1, [100, 400], [140, 404], 0) // mostly horizontal
    expect(h.onAxisLock.mock.calls[0]![0]).toBe('horizontal')
  })

  it('does not lock before travelling the slop distance', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerMove({ id: 1, x: 104, y: 405, t: 8 }) // ~6.4px < 10px slop
    expect(h.onAxisLock).not.toHaveBeenCalled()
    expect(g.lockedAxis).toBeNull()
  })

  it('the lock is irrevocable — a vertical lock stays vertical even if the path turns horizontal', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerMove({ id: 1, x: 101, y: 415, t: 8 }) // locks vertical
    expect(g.lockedAxis).toBe('vertical')
    g.pointerMove({ id: 1, x: 200, y: 415, t: 16 }) // now yank sideways
    expect(g.lockedAxis).toBe('vertical') // unchanged
    expect(h.onAxisLock).toHaveBeenCalledTimes(1)
    // Every drag after lock reports the locked axis.
    for (const c of h.onDrag.mock.calls) expect(c[0]).toBe('vertical')
  })

  it('takes pointer capture at the lock, NOT on pointerdown (v1 lesson)', () => {
    const { g } = make()
    const el = fakeElement()
    g.attach(el)
    g.pointerDown({ id: 7, x: 100, y: 400, t: 0 })
    expect(el.setPointerCapture).not.toHaveBeenCalled() // no capture on down
    g.pointerMove({ id: 7, x: 101, y: 416, t: 8 }) // crosses the slop → lock
    expect(el.setPointerCapture).toHaveBeenCalledTimes(1)
    expect(el.setPointerCapture).toHaveBeenCalledWith(7)
  })
})

describe('GestureController — tap classification (spec §5)', () => {
  it('a still, quick press+release is a tap', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 200, y: 500, t: 0 })
    g.pointerMove({ id: 1, x: 202, y: 501, t: 40 }) // < 8px
    g.pointerUp({ id: 1, x: 203, y: 502, t: 120 }) // < 250ms
    expect(h.onTap).toHaveBeenCalledTimes(1)
    expect(h.onTap).toHaveBeenCalledWith(203, 502)
    expect(h.onRelease).not.toHaveBeenCalled()
  })

  it('too much movement is NOT a tap (it is a drag release)', () => {
    const { g, h } = make()
    const t = drag(g, 1, [100, 400], [100, 460], 0) // 60px vertical → locked drag
    g.pointerUp({ id: 1, x: 100, y: 460, t: t + 8 })
    expect(h.onTap).not.toHaveBeenCalled()
    expect(h.onRelease).toHaveBeenCalledTimes(1)
  })

  it('too slow a press is NOT a tap even if still', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 200, y: 500, t: 0 })
    g.pointerUp({ id: 1, x: 201, y: 500, t: FEEL.tapMaxDurationMs + 50 })
    expect(h.onTap).not.toHaveBeenCalled()
  })

  it('a press that moved past the tap threshold and returned is still NOT a tap', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 200, y: 500, t: 0 })
    g.pointerMove({ id: 1, x: 200, y: 512, t: 20 }) // 12px > 8px — marks "moved"
    g.pointerUp({ id: 1, x: 200, y: 500, t: 60 }) // back at origin, quick
    expect(h.onTap).not.toHaveBeenCalled()
  })
})

describe('GestureController — release fling velocity (spec §5, last 80ms)', () => {
  it('reports a fling velocity from the recent history on a fast swipe', () => {
    const { g, h } = make()
    // 80px down over the last 80ms → ~1.0 px/ms.
    g.pointerDown({ id: 1, x: 100, y: 200, t: 0 })
    for (let k = 1; k <= 8; k++) g.pointerMove({ id: 1, x: 100, y: 200 + k * 10, t: k * 10 })
    g.pointerUp({ id: 1, x: 100, y: 280, t: 80 })
    const rel = h.onRelease.mock.calls[0]!
    expect(rel[0]).toBe('vertical')
    expect(rel[1].vy).toBeGreaterThan(FEEL.swipeCommitVelocityPxPerMs) // clears the flick threshold
    expect(rel[1].vy).toBeCloseTo(1.0, 1)
  })

  it('a slow settle releases with near-zero velocity (only the last 80ms count)', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 200, t: 0 })
    g.pointerMove({ id: 1, x: 100, y: 260, t: 20 }) // quick early travel → locks
    // Then dwell in place for >80ms before releasing.
    g.pointerMove({ id: 1, x: 100, y: 262, t: 300 })
    g.pointerMove({ id: 1, x: 100, y: 262, t: 380 })
    g.pointerUp({ id: 1, x: 100, y: 262, t: 400 })
    expect(Math.abs(h.onRelease.mock.calls[0]![1].vy)).toBeLessThan(FEEL.swipeCommitVelocityPxPerMs)
  })
})

describe('GestureController — pinch (spec §5)', () => {
  it('two pointers down start pinch and report scale relative to the initial spread', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 180, y: 400, t: 0 })
    g.pointerDown({ id: 2, x: 220, y: 400, t: 10 }) // initial spread 40px
    expect(g.isPinching).toBe(true)
    expect(h.onPinchStart).toHaveBeenCalledTimes(1)
    g.pointerMove({ id: 2, x: 232, y: 400, t: 20 }) // spread 52px → scale 1.3
    expect(h.onPinch.mock.calls.at(-1)![0]).toBeCloseTo(1.3, 2)
    g.pointerUp({ id: 2, x: 232, y: 400, t: 30 })
    expect(h.onPinchEnd).toHaveBeenCalledTimes(1)
    expect(g.isPinching).toBe(false)
  })

  it('reports the FINAL live pinch scale on release, not a collapsed 1 (T7 regression)', () => {
    // endPinch fires from pointerUp, which deletes the lifting pointer's ptPos entry
    // first — so recomputing the scale from ptPos there collapsed to the fallback 1 and
    // pinch-out never committed the overview (>1.3). The last live onPinch scale must be
    // reported instead.
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 180, y: 400, t: 0 })
    g.pointerDown({ id: 2, x: 220, y: 400, t: 10 }) // initial spread 40px
    g.pointerMove({ id: 2, x: 300, y: 400, t: 20 }) // spread 120px → scale 3.0
    expect(h.onPinch.mock.calls.at(-1)![0]).toBeCloseTo(3.0, 2)
    g.pointerUp({ id: 2, x: 300, y: 400, t: 30 }) // one finger lifts (ptPos entry cleared)
    expect(h.onPinchEnd).toHaveBeenCalledTimes(1)
    expect(h.onPinchEnd.mock.calls.at(-1)![0]).toBeCloseTo(3.0, 2) // NOT 1
  })

  it('a second pointer down CANCELS an in-flight single-pointer drag (zero-velocity release)', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerMove({ id: 1, x: 100, y: 420, t: 8 }) // locks vertical
    expect(g.lockedAxis).toBe('vertical')
    g.pointerDown({ id: 2, x: 260, y: 400, t: 12 }) // second finger
    // The single gesture was refunded (zero velocity) and pinch began.
    const rel = h.onRelease.mock.calls.at(-1)!
    expect(rel[1].vx).toBe(0)
    expect(rel[1].vy).toBe(0)
    expect(g.isPinching).toBe(true)
  })

  it('ignores 3rd+ concurrent pointers', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 180, y: 400, t: 0 })
    g.pointerDown({ id: 2, x: 220, y: 400, t: 10 })
    h.onPinch.mockClear()
    g.pointerDown({ id: 3, x: 300, y: 400, t: 20 }) // ignored
    g.pointerMove({ id: 3, x: 400, y: 400, t: 30 }) // must not perturb pinch
    expect(h.onPinch).not.toHaveBeenCalled()
  })
})

describe('GestureController — long two-finger press → overview (spec §7)', () => {
  it('two fingers held still past longPressMs fire onOverviewToggle once, and NOT pinchEnd', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerDown({ id: 2, x: 200, y: 400, t: 0 }) // pinch tracking + long-press armed
    g.tick(200)
    expect(h.onOverviewToggle).not.toHaveBeenCalled()
    g.tick(NAV.longPressMs + 10) // held past the window, no scale change
    expect(h.onOverviewToggle).toHaveBeenCalledTimes(1)
    g.tick(NAV.longPressMs + 400) // fires only ONCE
    expect(h.onOverviewToggle).toHaveBeenCalledTimes(1)
    g.pointerUp({ id: 2, x: 200, y: 400, t: NAV.longPressMs + 500 })
    expect(h.onPinchEnd).not.toHaveBeenCalled() // long-press already handled it
  })

  it('a real pinch (scale leaves the slop band) DISARMS the long-press', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerDown({ id: 2, x: 200, y: 400, t: 0 }) // start spread 100
    g.pointerMove({ id: 2, x: 320, y: 400, t: 40 }) // spread 220 → scale 2.2, a real pinch
    g.tick(NAV.longPressMs + 10)
    expect(h.onOverviewToggle).not.toHaveBeenCalled()
    g.pointerUp({ id: 2, x: 320, y: 400, t: NAV.longPressMs + 20 })
    expect(h.onPinchEnd).toHaveBeenCalledTimes(1) // ends as a normal pinch
  })
})

describe('GestureController — cancel() (resize/orientation, spec §5)', () => {
  it('clears the active session so a later move does not resume the drag', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerMove({ id: 1, x: 100, y: 420, t: 20 }) // axis-lock vertical → onDrag
    expect(g.lockedAxis).toBe('vertical')
    const before = h.onDrag.mock.calls.length
    g.cancel()
    expect(g.lockedAxis).toBeNull()
    g.pointerMove({ id: 1, x: 100, y: 470, t: 40 }) // no active session → ignored
    expect(h.onDrag.mock.calls.length).toBe(before)
  })
})

describe('GestureController — pointercancel (spec §5)', () => {
  it('cancels a locked drag as a zero-velocity release (refund, no inertia)', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    for (let k = 1; k <= 6; k++) g.pointerMove({ id: 1, x: 100, y: 400 + k * 10, t: k * 8 })
    g.pointerCancel(1, 60)
    const rel = h.onRelease.mock.calls.at(-1)!
    expect(rel[1].vx).toBe(0)
    expect(rel[1].vy).toBe(0)
  })

  it('an un-locked pointercancel emits nothing (no tap, no release)', () => {
    const { g, h } = make()
    g.pointerDown({ id: 1, x: 100, y: 400, t: 0 })
    g.pointerCancel(1, 20)
    expect(h.onRelease).not.toHaveBeenCalled()
    expect(h.onTap).not.toHaveBeenCalled()
  })
})

describe('GestureController — wheel accumulator (spec §5)', () => {
  it('accumulates toward the 120 threshold, emitting scrub progress, then commits once', () => {
    const { g, h } = make()
    g.wheel(40, 0)
    g.wheel(40, 20)
    expect(h.onWheelScrub.mock.calls.at(-1)![0]).toBeCloseTo(80 / FEEL.wheelThresholdDeltaY, 5)
    expect(h.onWheelCommit).not.toHaveBeenCalled()
    g.wheel(50, 40) // 130 ≥ 120 → commit
    expect(h.onWheelCommit).toHaveBeenCalledTimes(1)
    expect(h.onWheelCommit).toHaveBeenCalledWith(1) // downward deltaY → forward
  })

  it('a post-commit lockout swallows inertial-scroll machine-gunning', () => {
    const { g, h } = make()
    g.wheel(130, 0) // commit at t=0
    expect(h.onWheelCommit).toHaveBeenCalledTimes(1)
    // Bursts inside the 400ms lockout do nothing.
    g.wheel(130, 100)
    g.wheel(130, 300)
    expect(h.onWheelCommit).toHaveBeenCalledTimes(1)
    // After the lockout a fresh accumulation can commit again.
    g.wheel(130, FEEL.wheelLockoutMs + 10)
    expect(h.onWheelCommit).toHaveBeenCalledTimes(2)
  })

  it('decays and refunds a stalled sub-threshold accumulator after the idle gap', () => {
    const { g, h } = make()
    g.wheel(60, 0) // half-way
    expect(h.onWheelRefund).not.toHaveBeenCalled()
    g.tick(NAV.wheelDecayMs + 20) // idle past the decay window
    expect(h.onWheelRefund).toHaveBeenCalledTimes(1)
    expect(g.wheelAccumulator).toBe(0)
  })

  it('ctrl+wheel toggles overview instead of scrubbing', () => {
    const { g, h } = make()
    g.wheel(120, 0, { ctrl: true })
    expect(h.onOverviewToggle).toHaveBeenCalledTimes(1)
    expect(h.onWheelScrub).not.toHaveBeenCalled()
    expect(h.onWheelCommit).not.toHaveBeenCalled()
  })

  it('backward (negative deltaY) commits in the reverse direction', () => {
    const { g, h } = make()
    g.wheel(-130, 0)
    expect(h.onWheelCommit).toHaveBeenCalledWith(-1)
  })
})

// A jsdom-free stand-in for an HTMLElement's capture surface.
function fakeElement(): HTMLElement & {
  setPointerCapture: ReturnType<typeof vi.fn>
  releasePointerCapture: ReturnType<typeof vi.fn>
} {
  const listeners = new Map<string, EventListener[]>()
  return {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    addEventListener: (type: string, fn: EventListener) => {
      const arr = listeners.get(type) ?? []
      arr.push(fn)
      listeners.set(type, arr)
    },
    removeEventListener: () => {},
  } as unknown as HTMLElement & {
    setPointerCapture: ReturnType<typeof vi.fn>
    releasePointerCapture: ReturnType<typeof vi.fn>
  }
}
