/**
 * THE ARTIFACT — E2E helpers (spec §12.3). v2.
 *
 * The definitive verification drives the REAL gesture stack (Pointer Events on the
 * #scene canvas, wheel, keyboard) through the DEV `__smE2E` seam and asserts against
 * the orchestrator's own state + the DOM overlay. Every touch gesture is delivered as
 * INCREMENTAL CDP `Input.dispatchTouchEvent` moves (≥12 intermediate steps) — a
 * single-jump move is FORBIDDEN (the v1 postmortem: single jumps masked the
 * touch-action bug that shipped broken).
 *
 * Two hard realities of the mandated software-WebGL (SwiftShader) headless env shape
 * this harness (each empirically root-caused, see v2-T7-report.md):
 *
 *  1. `post.render()` monopolises the main thread, so DOM pointer/wheel handlers run
 *     hundreds of ms LATE — inflating the measured tap duration past the 250ms
 *     classifier and the jank lets the compositor steal the pointer (lostpointercapture)
 *     mid-drag. Fix: FREEZE the render loop while dispatching input (`setFrozen(true)`
 *     skips only `post.render()`, never the gesture DOM listeners or the synchronous
 *     nav-state mutations), so events are delivered promptly with accurate timing and
 *     `touch-action:none` is honoured. The gesture RECOGNITION under test is untouched
 *     by the freeze — only the morph ANIMATION advancement pauses. `resume()` then lets
 *     the loop advance a committed morph to its lock so lock-time effects (aria-live,
 *     title settle) can be observed.
 *
 *  2. The `dt`-clamped sim clock crawls at DPR2 (the app caps render DPR at 2), so the
 *     mobile E2E project renders at DPR1 — DPR is behaviourally INERT to the CSS-pixel
 *     gesture stack (thresholds, coordinates, touch-action are all CSS px), so this only
 *     buys tractable settle times; the DPR3 device profile is exercised by the
 *     screenshot gates (T2–T6) and the headed real-GPU recording.
 *
 * All waits are CONDITION-BASED (never fixed sleeps for state) because sim-time under
 * SwiftShader runs at a variable fraction of wall-clock.
 */
import { expect, type BrowserContext, type CDPSession, type Page } from '@playwright/test'

export const BASE_URL = 'http://localhost:5173'

// Generous timeouts: fresh-context shader warmup (~5–8s) + morph settle under a loaded
// software renderer. Condition-based, so they only ever cost what the machine needs.
export const SEAMS_TIMEOUT = 60_000
export const SETTLE_TIMEOUT = 60_000

/** The orchestrator/choreographer/ring/state snapshot the assertions read. */
export interface Snap {
  form: number
  mode: string
  choreo: string
  morphing: boolean
  progress: number
  sheetOpen: boolean
  overview: boolean
  focused: number | null
  yaw: number
  hasNavigatedAway: boolean
  ringForm: number
  ringOpacity: number
}

/** Read the live machine snapshot from the seam. */
export function snap(page: Page): Promise<Snap> {
  return page.evaluate(() => {
    const w = window as any
    const o = w.__smE2E.orchestrator
    return {
      form: o.current,
      mode: o.state.mode,
      choreo: o.choreo.state,
      morphing: o.choreo.isMorphing,
      progress: +o.choreo.progress.toFixed(3),
      sheetOpen: o.state.isSheetOpen,
      overview: o.state.isOverview,
      focused: o.getState().focused,
      yaw: +o.objectYaw.toFixed(4),
      hasNavigatedAway: o.hasNavigatedAway,
      ringForm: o.ring.activeForm,
      ringOpacity: +o.ring.opacityValue.toFixed(3),
    }
  })
}

/** Wait until the seam + orchestrator exist (the boot completed). */
export function waitSeams(page: Page): Promise<unknown> {
  return page.waitForFunction(
    () => {
      const w = window as any
      return !!(w.__smE2E && w.__smE2E.orchestrator && typeof w.__smForm === 'function')
    },
    undefined,
    { timeout: SEAMS_TIMEOUT },
  )
}

/** Wait until the choreographer is idle (no morph/refund/scrub in flight). */
export function waitSettled(page: Page, timeout = SETTLE_TIMEOUT): Promise<unknown> {
  return page.waitForFunction(
    () => {
      const o = (window as any).__smE2E?.orchestrator
      return !!o && o.choreo.state === 'idle' && !o.choreo.isMorphing
    },
    undefined,
    { timeout },
  )
}

/** Wait until the object has settled idle on a specific form. */
export function waitSettledOn(page: Page, form: number, timeout = SETTLE_TIMEOUT): Promise<unknown> {
  return page.waitForFunction(
    (f) => {
      const o = (window as any).__smE2E?.orchestrator
      return !!o && o.current === f && o.choreo.state === 'idle' && !o.choreo.isMorphing
    },
    form,
    { timeout },
  )
}

// ------------------------------------------------------------------ //
// Freeze lifecycle (render loop off = prompt, accurately-timed input) //
// ------------------------------------------------------------------ //

export const freeze = (page: Page): Promise<unknown> =>
  page.evaluate(() => (window as any).__smE2E.orchestrator.setFrozen(true))

/** Resume the render loop (also rebases the frame `dt` baseline). */
export const resume = (page: Page): Promise<unknown> => page.evaluate(() => (window as any).__smResume())

/** Force a world-matrix refresh without rendering — raycast picking needs fresh
 * matrices while the loop is frozen (no render has updated them since the last seam). */
export const refreshMatrices = (page: Page): Promise<unknown> =>
  page.evaluate(() => (window as any).__smE2E.scene.updateMatrixWorld(true))

/**
 * Instantly seat a form and LEAVE the loop frozen — the ready-for-input starting
 * state for most gesture tests (skips the slow arrival choreography). Idempotent.
 */
export async function seatFrozen(page: Page, form: number): Promise<void> {
  await page.evaluate((f) => (window as any).__smForm(f), form)
  await page.waitForFunction((f) => (window as any).__smE2E.orchestrator.current === f, form, {
    timeout: SETTLE_TIMEOUT,
  })
  await refreshMatrices(page)
}

// ------------------------------------------------------------------ //
// Boot                                                                //
// ------------------------------------------------------------------ //

export interface BootOpts {
  hash?: string
  /** Pretend this is a return visit (compressed 0.9s arrival, no teach nudge). */
  returning?: boolean
  reducedMotion?: boolean
}

/**
 * Navigate + wait for the seam. Does NOT wait for the arrival to lock (callers that
 * need the settled state call waitSettled). Seeds localStorage BEFORE navigation.
 */
export async function boot(page: Page, opts: BootOpts = {}): Promise<void> {
  if (opts.returning) {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('sm_v2_visited', '1')
      } catch {
        /* storage blocked */
      }
    })
  }
  await page.goto(BASE_URL + (opts.hash ?? ''), { waitUntil: 'load' })
  await waitSeams(page)
}

// ------------------------------------------------------------------ //
// CDP touch — incremental, burst-dispatched                           //
// ------------------------------------------------------------------ //

export const cdpFor = (context: BrowserContext, page: Page): Promise<CDPSession> =>
  context.newCDPSession(page)

interface Pt {
  x: number
  y: number
  id?: number
}
const touchEvent = (cdp: CDPSession, type: string, pts: Pt[]): Promise<unknown> =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id ?? 0 })),
  })

export interface DragOpts {
  x: number
  y: number
  dx: number
  dy: number
  /** Intermediate move count — ≥12 (spec §12.3: never a single jump). */
  steps?: number
  /** Hold (ms) between the last move and release — a low-velocity ("slow") release
   * so a sub-threshold drag refunds instead of committing on the fling. */
  holdMs?: number
}

/**
 * One incremental single-finger drag: touchStart → `steps` intermediate touchMoves →
 * touchEnd. Moves are burst-dispatched (queued in order, awaited together) so the
 * whole gesture lands before the compositor can steal the pointer under render jank —
 * still genuinely incremental (every step is a distinct intermediate coordinate, so
 * touch-action:none is exercised at each), never a single jump. Freeze the loop first.
 */
export async function touchDrag(cdp: CDPSession, o: DragOpts): Promise<void> {
  const steps = o.steps ?? 16
  await touchEvent(cdp, 'touchStart', [{ x: o.x, y: o.y }])
  const moves: Promise<unknown>[] = []
  for (let k = 1; k <= steps; k++) {
    const t = k / steps
    moves.push(touchEvent(cdp, 'touchMove', [{ x: o.x + o.dx * t, y: o.y + o.dy * t }]))
  }
  await Promise.all(moves)
  if (o.holdMs) await new Promise((r) => setTimeout(r, o.holdMs))
  await touchEvent(cdp, 'touchEnd', [])
}

/** A clean tap: touchStart + touchEnd dispatched CONCURRENTLY (queued in order over the
 * one CDP session, so the down still precedes the up) — this lands both on the same
 * input flush so the measured press duration is ≈0, keeping the tap under the 250ms
 * classifier even under the software renderer's ~400ms per-event delivery latency
 * (sequential awaits can straddle two vsyncs and inflate the duration → misclassified). */
export async function tap(cdp: CDPSession, x: number, y: number): Promise<void> {
  await Promise.all([
    touchEvent(cdp, 'touchStart', [{ x, y }]),
    touchEvent(cdp, 'touchEnd', []),
  ])
}

/**
 * Tap toward a hit until a condition holds (or `tries` exhausted). Re-locates the hit
 * point each attempt (a focus swing moves the collider) and re-checks the seam
 * condition — absorbs the occasional latency-inflated tap that misclassifies under the
 * software renderer. Each retry only fires while the condition is still false, so it
 * never double-toggles a gesture. Returns whether the condition was met.
 */
export async function tapHitUntil(
  cdp: CDPSession,
  page: Page,
  match: HitMatch,
  condition: () => Promise<boolean>,
  tries = 4,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (await condition()) return true
    const pt = await findHit(page, match)
    if (!pt) return await condition()
    await tap(cdp, pt.x, pt.y)
    // Give the (frozen) event loop a beat to deliver the pointerup + run routeTap.
    await page.waitForTimeout(120)
  }
  return await condition()
}

export interface PinchOpts {
  cx: number
  cy: number
  fromGap: number
  toGap: number
  steps?: number
  /** 'y' = fingers separated vertically (default), 'x' = horizontally. */
  axis?: 'x' | 'y'
}

/** Two-finger incremental pinch: both fingers down, gap eased from `fromGap`→`toGap`
 * over ≥12 steps, then released. Pinch-out (toGap>fromGap×1.3) commits the overview. */
export async function pinch(cdp: CDPSession, o: PinchOpts): Promise<void> {
  const steps = o.steps ?? 14
  const pts = (gap: number): Pt[] =>
    o.axis === 'x'
      ? [
          { x: o.cx - gap / 2, y: o.cy, id: 0 },
          { x: o.cx + gap / 2, y: o.cy, id: 1 },
        ]
      : [
          { x: o.cx, y: o.cy - gap / 2, id: 0 },
          { x: o.cx, y: o.cy + gap / 2, id: 1 },
        ]
  await touchEvent(cdp, 'touchStart', pts(o.fromGap))
  const moves: Promise<unknown>[] = []
  for (let k = 1; k <= steps; k++) {
    const gap = o.fromGap + (o.toGap - o.fromGap) * (k / steps)
    moves.push(touchEvent(cdp, 'touchMove', pts(gap)))
  }
  await Promise.all(moves)
  await touchEvent(cdp, 'touchEnd', [])
}

// ------------------------------------------------------------------ //
// Hit-point discovery — grid-scan the real pickTap (raycast, no render)//
// ------------------------------------------------------------------ //

export type HitMatch =
  | { kind: 'ring'; form?: number; notForm?: number }
  | { kind: 'ghost'; form?: number; notForm?: number }
  | { kind: 'satellite'; index: number }
  | { kind: 'core' }
  | { kind: 'inkdrop' }
  | { kind: 'object' }

/**
 * Scan a fine screen grid and return a viewport coordinate whose real `pickTap`
 * classifies as `match` (ring tick / ORRERY satellite / bench ghost / ink-drop /
 * object). Robust vs projecting matrices by hand; runs entirely in-page against the
 * live raycaster (cheap — no render). Refreshes world matrices first. Returns null if
 * nothing matches (the target is occluded / off-screen).
 */
export async function findHit(
  page: Page,
  match: HitMatch,
): Promise<{ x: number; y: number } | null> {
  await refreshMatrices(page)
  return page.evaluate((m: any) => {
    const o = (window as any).__smE2E.orchestrator
    const w = innerWidth
    const h = innerHeight
    const ok = (hit: any): boolean => {
      if (hit.kind !== m.kind) return false
      if (m.form !== undefined && hit.form !== m.form) return false
      if (m.notForm !== undefined && hit.form === m.notForm) return false
      if (m.index !== undefined && hit.index !== m.index) return false
      return true
    }
    // Coarse-to-fine spiral from centre outward so the returned point is central.
    for (let step = 2; step <= 6; step += 2) {
      for (let gy = 6; gy <= 94; gy += step) {
        for (let gx = 6; gx <= 94; gx += step) {
          const x = (w * gx) / 100
          const y = (h * gy) / 100
          if (ok(o.pickTap(x, y, w, h))) return { x: Math.round(x), y: Math.round(y) }
        }
      }
    }
    return null
  }, match as any)
}

/** findHit but fails the test with a clear message if nothing matches. */
export async function requireHit(page: Page, match: HitMatch): Promise<{ x: number; y: number }> {
  const p = await findHit(page, match)
  expect(p, `no screen point classifies as ${JSON.stringify(match)}`).not.toBeNull()
  return p!
}

// ------------------------------------------------------------------ //
// DOM overlay readers                                                 //
// ------------------------------------------------------------------ //

/** The lower-third title's visible text (wordmark+manifesto in home, else division). */
export const titleText = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector('.sm-title')?.textContent?.trim() ?? '')

export const numeralText = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector('.sm-numeral')?.textContent?.trim() ?? '')

/** The polite aria-live announcement text. */
export const liveText = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector('.sm-mirror__live')?.textContent?.trim() ?? '')

export const sheetOpen = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.querySelector('.sm-sheet-root')?.classList.contains('is-open'))

/** The sheet's rendered title (h2). */
export const sheetTitle = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector('.sm-sheet__title')?.textContent?.trim() ?? '')

export const sheetDesignation = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector('.sm-sheet__designation')?.textContent?.trim() ?? '')
