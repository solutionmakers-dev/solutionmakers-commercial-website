/**
 * THE ARTIFACT — definitive E2E (spec §12.3). v2.
 *
 * Drives the REAL gesture stack (Pointer Events on #scene via incremental CDP touch,
 * wheel, keyboard) through the `__smE2E` seam and asserts against the orchestrator's own
 * state + the DOM overlay. Two projects: `mobile` (393×852 touch) + `desktop`
 * (1440×900 pointer/wheel/keyboard) — each test is gated to its project.
 *
 * All touch is delivered as ≥12 incremental CDP moves (single-jump moves are FORBIDDEN,
 * v1 postmortem). The render loop is FROZEN during input dispatch so DOM handlers run
 * promptly with accurate timing under the software renderer (see e2e/helpers.ts header +
 * v2-T7-report.md for the full root-cause), then RESUMED to advance the morph to its lock
 * so lock-time effects (aria-live, title settle) can be observed. Waits are
 * condition-based; the definitive run is serial (`pnpm e2e --workers=1`).
 */
import { test, expect } from '@playwright/test'
import {
  boot,
  cdpFor,
  findHit,
  freeze,
  liveText,
  numeralText,
  pinch,
  requireHit,
  resume,
  seatFrozen,
  snap,
  tap,
  tapHitUntil,
  titleText,
  touchDrag,
  waitSettled,
  waitSettledOn,
  SETTLE_TIMEOUT,
} from './helpers'

const CX = 196 // mobile viewport centre x (393/2)
const CY = 426 // mobile viewport centre y (852/2)

/** Disable the sheet/title CSS transitions so DOM geometry (grab-strip rect, open
 * position) is deterministic under the frozen render loop — the state logic under test
 * is untouched (crossfade still swaps content via its own setTimeout). */
const killTransitions = (page: import('@playwright/test').Page): Promise<unknown> =>
  page.addStyleTag({
    content:
      '.sm-sheet,.sm-sheet__content,.sm-sheet__panel,.sm-title,.sm-title-layer{transition:none !important;animation:none !important}',
  })

// ================================================================== //
// MOBILE                                                             //
// ================================================================== //

test.describe('mobile — touch', () => {
  test.beforeEach(() => test.skip(test.info().project.name !== 'mobile', 'mobile project only'))

  test('arrival completes, locks the home form, and arms input', async ({ page, context }) => {
    // First-visit natural arrival (no returning flag): the parts fly in and assemble
    // FORM 06 / SIGNATURE, then input arms at the lock (spec §9).
    await boot(page)
    await waitSettled(page, SETTLE_TIMEOUT) // the assembly + teach-nudge refund settle
    const arrived = await snap(page)
    expect(arrived.form).toBe(6) // SIGNATURE (home)
    expect(arrived.mode).toBe('idle')
    expect(arrived.morphing).toBe(false)
    expect(arrived.ringOpacity).toBeGreaterThan(0) // ring calibrated in, not hidden

    // Input is armed: a real incremental swipe commits a form change (6 → 1, wrap).
    await freeze(page)
    const cdp = await cdpFor(context, page)
    await touchDrag(cdp, { x: CX, y: 640, dx: 0, dy: -120, steps: 16 })
    const after = await snap(page)
    expect(after.form).toBe(1)
    expect(after.hasNavigatedAway).toBe(true)
  })

  test('incremental swipe-up commits a morph — form, ring, title, aria-live advance', async ({
    page,
    context,
  }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 1) // COMPASS
    const cdp = await cdpFor(context, page)

    const before = await snap(page)
    expect(before.form).toBe(1)
    expect(before.ringForm).toBe(1)

    await touchDrag(cdp, { x: CX, y: 640, dx: 0, dy: -120, steps: 16 })

    // Commit is synchronous — indicator (ring) + destination advance immediately.
    const committed = await snap(page)
    expect(committed.form).toBe(2)
    expect(committed.ringForm).toBe(2)
    expect(committed.morphing).toBe(true)

    // Let it lock, then the title + numeral + aria-live reflect the new form.
    await resume(page)
    await waitSettledOn(page, 2)
    expect(await titleText(page)).toContain('Software Products')
    expect(await numeralText(page)).toContain('02')
    expect(await liveText(page)).toContain('Form 2 of 6')
  })

  test('incremental swipe DOWN goes to the previous form (wrap 1 → 6)', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 1)
    const cdp = await cdpFor(context, page)
    await touchDrag(cdp, { x: CX, y: 220, dx: 0, dy: 120, steps: 16 })
    const s = await snap(page)
    expect(s.form).toBe(6) // wrap backward 1 → 6
    expect(s.ringForm).toBe(6)
  })

  test('sub-threshold swipe refunds — state unchanged', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 3)
    const cdp = await cdpFor(context, page)

    // Short (< 70px) travel + a low-velocity release (held before lift) → refund.
    await touchDrag(cdp, { x: CX, y: 500, dx: 0, dy: -44, steps: 12, holdMs: 320 })
    const committed = await snap(page)
    expect(committed.form).toBe(3) // never navigated

    await resume(page)
    await waitSettledOn(page, 3) // the refund eases the parts back to rest
    const settled = await snap(page)
    expect(settled.form).toBe(3)
    expect(settled.hasNavigatedAway).toBe(false)
  })

  test('swipe spam re-targets and settles on a legal form', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 1)
    const cdp = await cdpFor(context, page)

    // Three quick swipes with no settle between — each re-aims the in-flight morph
    // (queue depth 1). Frozen, the commits advance synchronously 1→2→3→4.
    await touchDrag(cdp, { x: CX, y: 640, dx: 0, dy: -120, steps: 14 })
    await touchDrag(cdp, { x: CX, y: 640, dx: 0, dy: -120, steps: 14 })
    await touchDrag(cdp, { x: CX, y: 640, dx: 0, dy: -120, steps: 14 })
    const spammed = await snap(page)
    expect(spammed.form).toBe(4)

    await resume(page)
    await waitSettled(page)
    const settled = await snap(page)
    expect(settled.form).toBeGreaterThanOrEqual(1)
    expect(settled.form).toBeLessThanOrEqual(6)
    expect(settled.form).toBe(4) // lands on the legal final target, no snap-back
    expect(settled.mode).toBe('idle')
  })

  test('horizontal drag rotates the object without changing form', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 3)
    const cdp = await cdpFor(context, page)
    const before = await snap(page)

    await touchDrag(cdp, { x: 90, y: CY, dx: 200, dy: 0, steps: 16 })
    const after = await snap(page)
    expect(after.form).toBe(3) // rotation never navigates
    expect(Math.abs(after.yaw - before.yaw)).toBeGreaterThan(0.3) // yaw moved (~0.35°/px)
    expect(after.morphing).toBe(false)
  })

  test('tap opens the division sheet, content scrolls, grab-strip drag dismisses', async ({
    page,
    context,
  }) => {
    await boot(page, { returning: true })
    await killTransitions(page)
    await seatFrozen(page, 5) // R&D — its sheet overflows 55vh (scrollable)
    const cdp = await cdpFor(context, page)

    // Tap a plain object point (not a satellite/core) → the R&D division sheet.
    const objPt = await requireHit(page, { kind: 'object' })
    await tapHitUntil(cdp, page, { kind: 'object' }, () =>
      page.evaluate(() => (window as any).__smE2E.orchestrator.state.isSheetOpen),
    )
    void objPt
    expect(await page.evaluate(() => (window as any).__smE2E.orchestrator.state.isSheetOpen)).toBe(
      true,
    )
    await expect(page.locator('.sm-sheet-root')).toHaveClass(/is-open/)
    expect(await page.locator('.sm-sheet__title').textContent()).toContain('R&D Lab')

    // Content scrolls natively (overflows its 55vh clip).
    const scroll = await page.evaluate(() => {
      const c = document.querySelector('.sm-sheet__content') as HTMLElement
      c.scrollTop = 120
      return { overflow: c.scrollHeight > c.clientHeight, scrollTop: c.scrollTop }
    })
    expect(scroll.overflow).toBe(true)
    expect(scroll.scrollTop).toBeGreaterThan(0)

    // Reset scroll to top, then an incremental grab-strip drag DOWN dismisses (spec §5).
    await page.evaluate(() => {
      ;(document.querySelector('.sm-sheet__content') as HTMLElement).scrollTop = 0
    })
    const grab = await page.evaluate(() => {
      const r = document.querySelector('.sm-sheet__grab')!.getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })
    await touchDrag(cdp, { x: grab.x, y: grab.y, dx: 0, dy: 200, steps: 16 })
    await expect(page.locator('.sm-sheet-root')).not.toHaveClass(/is-open/, { timeout: 10_000 })
    expect(await page.evaluate(() => (window as any).__smE2E.orchestrator.state.isSheetOpen)).toBe(
      false,
    )
  })

  test('swipe while the sheet is open changes division and cross-fades content', async ({
    page,
    context,
  }) => {
    await boot(page, { returning: true })
    await killTransitions(page)
    await seatFrozen(page, 3) // CORTEX
    const cdp = await cdpFor(context, page)

    await tapHitUntil(cdp, page, { kind: 'object' }, () =>
      page.evaluate(() => (window as any).__smE2E.orchestrator.state.isSheetOpen),
    )
    expect(await page.locator('.sm-sheet__title').textContent()).toContain('AI Systems')

    // Swipe up on the still-visible object ABOVE the sheet (the sheet occupies the
    // bottom 55vh; a touch there drives the sheet, not the object — spec §5 routes the
    // object swipe to the raised object in the upper third). The division reforms UNDER
    // the open sheet and the content cross-fades in place; the sheet stays docked.
    await touchDrag(cdp, { x: CX, y: 300, dx: 0, dy: -150, steps: 16 })
    const s = await snap(page)
    expect(s.form).toBe(4)
    expect(s.sheetOpen).toBe(true) // never closed

    // The cross-fade fires from the form-change hook at the morph LOCK — resume the loop
    // so the reform completes, then the new division copy renders in place (spec §5).
    await resume(page)
    await waitSettledOn(page, 4)
    await expect(page.locator('.sm-sheet__title')).toHaveText(/Hardware Innovation/, {
      timeout: 10_000,
    })
    expect(await page.evaluate(() => (window as any).__smE2E.orchestrator.state.isSheetOpen)).toBe(
      true,
    ) // still docked after the reform
  })

  test('ring-tick tap jump-morphs to that form', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 1)
    const cdp = await cdpFor(context, page)

    // Find a ring tick that is NOT the active (form 1) tick and read its form.
    const tickPt = await requireHit(page, { kind: 'ring', notForm: 1 })
    const target = await page.evaluate(
      (p) => (window as any).__smE2E.orchestrator.pickTap(p.x, p.y, innerWidth, innerHeight).form,
      tickPt,
    )
    expect(target).not.toBe(1)

    await tapHitUntil(
      cdp,
      page,
      { kind: 'ring', form: target },
      () => page.evaluate((t) => (window as any).__smE2E.orchestrator.current === t, target),
    )
    const jumped = await snap(page)
    expect(jumped.form).toBe(target) // indicator = target, instantly
    expect(jumped.ringForm).toBe(target)

    await resume(page)
    await waitSettledOn(page, target)
    expect((await snap(page)).form).toBe(target)
  })

  test('pinch-out enters overview; tap a ghost selects that form', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 3)
    const cdp = await cdpFor(context, page)

    // Incremental two-finger pinch-out (scale > 1.3) → overview bench (spec §5, §7).
    await pinch(cdp, { cx: CX, cy: CY, fromGap: 120, toGap: 280, steps: 14 })
    const over = await snap(page)
    expect(over.overview).toBe(true)
    // The orbital ring hides (it "unrolls" into the bench stations, spec §7).
    expect(await page.evaluate(() => (window as any).__smE2E.ring.root.visible)).toBe(false)

    // Tap a ghost that is NOT the current station → stream into that form (spec §7).
    const ghost = await requireHit(page, { kind: 'ghost', notForm: 3 })
    const target = await page.evaluate(
      (p) => (window as any).__smE2E.orchestrator.pickTap(p.x, p.y, innerWidth, innerHeight).form,
      ghost,
    )
    await tapHitUntil(
      cdp,
      page,
      { kind: 'ghost', form: target },
      () => page.evaluate(() => !(window as any).__smE2E.orchestrator.state.isOverview),
    )
    await resume(page)
    await waitSettledOn(page, target)
    const selected = await snap(page)
    expect(selected.overview).toBe(false)
    expect(selected.form).toBe(target)
    // The ring is restored after the stream-lock (spec §7, T4 review R1).
    expect(await page.evaluate(() => (window as any).__smE2E.ring.root.visible)).toBe(true)
  })

  test('browser Back exits the overview', async ({ page, context }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 2)
    const cdp = await cdpFor(context, page)

    await pinch(cdp, { cx: CX, cy: CY, fromGap: 120, toGap: 280, steps: 14 })
    expect((await snap(page)).overview).toBe(true)

    // History state was pushed on enter — browser Back pops it and exits (spec §7).
    await page.goBack()
    await page.waitForFunction(() => !(window as any).__smE2E.orchestrator.state.isOverview, undefined, {
      timeout: 10_000,
    })
    expect((await snap(page)).overview).toBe(false)
  })

  test('ORRERY satellite tap focuses; second tap opens the venture sheet', async ({
    page,
    context,
  }) => {
    await boot(page, { returning: true })
    await killTransitions(page)
    await seatFrozen(page, 5) // ORRERY
    const cdp = await cdpFor(context, page)

    // First tap on satellite 0 → focus it (swings front-centre; collider reseats).
    const focused = await tapHitUntil(
      cdp,
      page,
      { kind: 'satellite', index: 0 },
      () => page.evaluate(() => (window as any).__smE2E.orchestrator.getState().focused === 0),
    )
    expect(focused).toBe(true)

    // Second tap on the now-focused satellite → its venture sheet (spec §2).
    const opened = await tapHitUntil(
      cdp,
      page,
      { kind: 'satellite', index: 0 },
      () => page.evaluate(() => (window as any).__smE2E.orchestrator.state.isSheetOpen),
    )
    expect(opened).toBe(true)
    expect(await page.locator('.sm-sheet__title').textContent()).toContain('Consumer Apps')
  })

  test('deep link #/ai lands assembled on CORTEX', async ({ page }) => {
    await boot(page, { hash: '#/ai' })
    await waitSettledOn(page, 3)
    const s = await snap(page)
    expect(s.form).toBe(3)
    expect(s.mode).toBe('idle')
  })

  test('deep link #/overview opens the bench', async ({ page }) => {
    await boot(page, { hash: '#/overview' })
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.state.isOverview, undefined, {
      timeout: SETTLE_TIMEOUT,
    })
    expect((await snap(page)).overview).toBe(true)
  })

  test('prefers-reduced-motion boots seated with all information, no choreography', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await boot(page)
    // Reduced motion never plays arrive() — the scene is seated immediately (spec §9).
    await waitSettled(page)
    const s = await snap(page)
    expect(s.form).toBe(6)
    expect(s.mode).toBe('idle')
    expect(s.morphing).toBe(false)
    expect(await page.evaluate(() => document.documentElement.classList.contains('sm-reduced'))).toBe(
      true,
    )
    // The title carries the home copy (all information present).
    expect(await titleText(page)).toContain('SOLUTION MAKERS')
  })

  test('a11y mirror is present, populated, and never display:none', async ({ page }) => {
    await boot(page, { returning: true })
    await waitSettled(page)
    const a11y = await page.evaluate(() => {
      const mirror = document.getElementById('mirror')!
      const root = mirror.querySelector('.sm-mirror')
      const live = mirror.querySelector('.sm-mirror__live')
      return {
        display: getComputedStyle(mirror).display,
        wordmark: root?.querySelector('h1')?.textContent ?? '',
        sections: root ? root.querySelectorAll('section').length : 0,
        hasLive: !!live && live.getAttribute('aria-live') === 'polite',
        emailHref:
          (root?.querySelector('a[href^="mailto:"]') as HTMLAnchorElement | null)?.getAttribute(
            'href',
          ) ?? '',
      }
    })
    expect(a11y.display).not.toBe('none') // clip-path hidden, NEVER display:none (spec §10)
    expect(a11y.wordmark).toContain('SOLUTION MAKERS')
    expect(a11y.sections).toBeGreaterThanOrEqual(6) // one per division + contact
    expect(a11y.hasLive).toBe(true)
    expect(a11y.emailHref).toContain('mailto:')
  })
})

// ================================================================== //
// DESKTOP                                                            //
// ================================================================== //

test.describe('desktop — pointer / wheel / keyboard', () => {
  test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'desktop project only'))

  const DCX = 720 // 1440/2
  const DCY = 450 // 900/2

  test('boot seats the home form and keyboard nav is armed', async ({ page }) => {
    // The 1440×900 desktop framebuffer is ~4× the mobile pixel count, so a full
    // software-GL arrival is intractably slow to fully settle here (the mobile project
    // owns the exhaustive "arrival completes" gate). This proves the desktop-specific
    // claim: boot lands on the home form and keyboard input is LIVE — pressing a key
    // right after boot re-targets/advances (spec §9: early input re-targets, never a
    // lockout).
    await boot(page, { returning: true })
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.current === 6, undefined, {
      timeout: SETTLE_TIMEOUT,
    })
    await freeze(page)
    await page.keyboard.press('ArrowRight') // next form
    const s = await snap(page)
    expect(s.form).toBe(1) // 6 → 1 (wrap forward)
    expect(s.hasNavigatedAway).toBe(true)
  })

  test('wheel nav steps one form; a machine-gun burst is locked out to far fewer', async ({
    page,
  }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 1)
    await freeze(page)
    await page.mouse.move(DCX, DCY)

    // One accumulated step (>120 deltaY) commits exactly one form change.
    await page.mouse.wheel(0, 130)
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.current === 2, undefined, {
      timeout: 15_000,
    })

    // A rapid burst of 8 wheel events must NOT machine-gun 8 steps — the post-commit
    // lockout (spec §5) reduces it to far fewer.
    const start = 2
    await Promise.all(Array.from({ length: 8 }, () => page.mouse.wheel(0, 130)))
    await page.waitForTimeout(400)
    const after = (await snap(page)).form
    const delta = ((after - start) % 6 + 6) % 6
    expect(delta).toBeGreaterThanOrEqual(1) // at least one committed
    expect(delta).toBeLessThan(8) // machine-gunning defeated
    expect(delta).toBeLessThanOrEqual(4)
  })

  test('keyboard map: arrows step, 1-6 jump, Enter opens, Escape closes', async ({ page }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 3)
    await freeze(page)

    await page.keyboard.press('ArrowRight')
    expect((await snap(page)).form).toBe(4)

    await page.keyboard.press('ArrowLeft')
    expect((await snap(page)).form).toBe(3)

    await page.keyboard.press('1') // numeric jump
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.current === 1, undefined, {
      timeout: 15_000,
    })

    await page.keyboard.press('Enter') // open the division sheet
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.state.isSheetOpen, undefined, {
      timeout: 15_000,
    })
    expect((await snap(page)).sheetOpen).toBe(true)

    await page.keyboard.press('Escape') // close
    await page.waitForFunction(
      () => !(window as any).__smE2E.orchestrator.state.isSheetOpen,
      undefined,
      { timeout: 15_000 },
    )
    expect((await snap(page)).sheetOpen).toBe(false)
  })

  test('M key toggles the overview; Escape exits it', async ({ page }) => {
    await boot(page, { returning: true })
    await seatFrozen(page, 4)
    await freeze(page)

    await page.keyboard.press('m')
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.state.isOverview, undefined, {
      timeout: 15_000,
    })
    expect((await snap(page)).overview).toBe(true)

    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => !(window as any).__smE2E.orchestrator.state.isOverview,
      undefined,
      { timeout: 15_000 },
    )
    expect((await snap(page)).overview).toBe(false)
  })

  test('deep link #/ai lands on CORTEX; #/overview opens the bench', async ({ page }) => {
    await boot(page, { hash: '#/ai' })
    await waitSettledOn(page, 3)
    expect((await snap(page)).form).toBe(3)

    await page.goto('about:blank') // fresh document for the second deep link
    await boot(page, { hash: '#/overview' })
    await page.waitForFunction(() => (window as any).__smE2E.orchestrator.state.isOverview, undefined, {
      timeout: SETTLE_TIMEOUT,
    })
    expect((await snap(page)).overview).toBe(true)
  })
})
