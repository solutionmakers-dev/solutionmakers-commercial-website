/**
 * Bottom sheets (spec §5, §10).
 *
 * A 55vh bottom sheet (`#14161A`@94% + 20px backdrop-blur, 28px top radius, 24px
 * side padding). A full-width 24px grab strip (`touch-action:none`) with a centred
 * 40×4 bar drags to dismiss; the content region (`touch-action:pan-y`) scrolls
 * natively and only becomes a dismiss gesture at scrollTop 0, following the finger
 * 1:1 then a decisive ease-out. The header carries a per-division accent rule; the
 * body carries the division copy with capabilities as an engraved Plex-Mono-numeral
 * list. The contact sheet (FORM 06) carries email / LinkedIn / a "Start a project"
 * mailto CTA and the ink-drop docking treatment (the node docks into the header).
 * ORRERY produces venture sheets (one per satellite) and an R&D division sheet that
 * lists the ventures as rows.
 *
 * Sheet pointer events never reach the object controller: the sheet lives in a
 * separate DOM subtree above the canvas, and its interactive elements opt into
 * pointer-events; the canvas gesture controller is bound to the canvas alone, so a
 * pointer that lands on the sheet is never delivered to it (structural, not a
 * stopPropagation hack — but the grab strip stops propagation too, belt-and-braces).
 *
 * The pure pieces — the content model for a form/venture and the dismiss-guard
 * decision — are exported and unit-tested directly; the DOM class is a thin shell.
 */
import { FORMS, SITE } from '../content/content'
import { ACCENTS, FEEL, SHEET } from '../feel/constants'

// ------------------------------------------------------------------ //
// Content model (pure)                                                //
// ------------------------------------------------------------------ //

export interface CapabilityRow {
  numeral: string // "01" — engraved Plex Mono
  label: string
}
export interface VentureRow {
  id: string
  title: string
  blurb: string
}
export interface ContactLinks {
  email: string
  emailHref: string
  linkedin: string
  linkedinHref: string
  ctaHref: string // "Start a project" mailto
}

export interface SheetModel {
  /** 'division' (1–5, and 6 as contact), 'venture' (one ORRERY satellite), or the
   * R&D 'division' with a venture list. */
  kind: 'division' | 'contact' | 'venture'
  designation: string // header kicker, e.g. "FORM 03 / CORTEX" or "R&D VENTURE"
  title: string
  tagline: string
  body: string
  accentHex: number
  capabilities: CapabilityRow[]
  /** ORRERY R&D division sheet lists its four ventures as rows. */
  ventures: VentureRow[]
  /** Contact sheet only. */
  contact: ContactLinks | null
  /** Contact sheet docks the crimson ink-drop node into its header (spec §2). */
  dockInk: boolean
}

function capabilityRows(labels: readonly string[]): CapabilityRow[] {
  return labels.map((label, i) => ({ numeral: String(i + 1).padStart(2, '0'), label }))
}

function contactLinks(): ContactLinks {
  const subject = encodeURIComponent('Project enquiry — Solution Makers')
  return {
    email: SITE.email,
    emailHref: `mailto:${SITE.email}`,
    linkedin: SITE.linkedin,
    linkedinHref: SITE.linkedin,
    ctaHref: `mailto:${SITE.email}?subject=${subject}`,
  }
}

/**
 * Build the sheet content model (spec §2, §10). `satelliteId` selects an ORRERY
 * venture sheet; otherwise `formIndex` selects the division (or contact) sheet.
 */
export function sheetModelFor(formIndex: number, satelliteId?: string): SheetModel {
  const form = FORMS[(((formIndex - 1) % FORMS.length) + FORMS.length) % FORMS.length]!

  // ORRERY venture sheet — one satellite.
  if (satelliteId) {
    const sat = form.satellites?.find((s) => s.id === satelliteId)
    if (sat) {
      return {
        kind: 'venture',
        designation: `${form.designation} / VENTURE`,
        title: sat.title,
        tagline: form.tagline,
        body: sat.blurb,
        accentHex: form.accent,
        capabilities: [],
        ventures: [],
        contact: null, // a venture reaches out via the main contact sheet
        dockInk: false,
      }
    }
  }

  // Contact sheet — FORM 06.
  if (form.id === 'contact') {
    return {
      kind: 'contact',
      designation: form.designation,
      title: form.title, // "Make With Us"
      tagline: form.tagline,
      body: form.body,
      accentHex: ACCENTS.sealCrimson, // the contact accent is the seal crimson (spec §2)
      capabilities: capabilityRows(form.capabilities),
      ventures: [],
      contact: contactLinks(),
      dockInk: true,
    }
  }

  // Division sheet (1–5). R&D (05) also lists its ventures as rows.
  const ventures: VentureRow[] =
    form.satellites?.map((s) => ({ id: s.id, title: s.title, blurb: s.blurb })) ?? []
  return {
    kind: 'division',
    designation: form.designation,
    title: form.title,
    tagline: form.tagline,
    body: form.body,
    accentHex: form.accent,
    capabilities: capabilityRows(form.capabilities),
    ventures,
    contact: null,
    dockInk: false,
  }
}

// ------------------------------------------------------------------ //
// Dismiss guard (pure) — spec §5                                      //
// ------------------------------------------------------------------ //

export interface DismissInput {
  /** Current scroll position of the sheet content (0 = at the top). */
  scrollTop: number
  /** Downward finger travel since the drag began (px; positive = down). */
  dragDy: number
  /** The drag started on the grab strip (always dismissible regardless of scroll). */
  fromGrabStrip: boolean
  /** Release flick velocity (px/ms, positive = downward); optional. */
  releaseVelocity?: number
}

export interface DismissDecision {
  /** How far the sheet should follow the finger (px, ≥0). 0 when the gesture is a
   * native content scroll rather than a dismiss. */
  follow: number
  /** The dismissal is committed (distance or flick threshold met). */
  dismiss: boolean
}

/**
 * Decide how a downward drag on an open sheet resolves (spec §5). A drag is a
 * dismiss gesture only from the grab strip, or from the content when it is already
 * scrolled to the top (overscroll-past-top). Otherwise it is a native scroll and
 * the sheet does not move. When eligible it follows the finger 1:1 and commits once
 * the drag passes `dismissDistancePx` or the release flick passes the velocity gate.
 */
export function dismissDecision(input: DismissInput): DismissDecision {
  const eligible = input.fromGrabStrip || input.scrollTop <= 0
  if (!eligible || input.dragDy <= 0) return { follow: 0, dismiss: false }
  const follow = input.dragDy // 1:1
  const dist = follow >= SHEET.dismissDistancePx
  const vel = (input.releaseVelocity ?? 0) >= SHEET.dismissVelocityPxPerMs
  return { follow, dismiss: dist || vel }
}

// ------------------------------------------------------------------ //
// DOM layer — the only browser-touching code                          //
// ------------------------------------------------------------------ //

export interface SheetLayerOptions {
  /** Called when the sheet's own grab-strip / overscroll gesture dismisses it. The
   * orchestrator owns the nav state, so this routes through it (single source). */
  onRequestClose(): void
  reducedMotion?: boolean
}

export class SheetLayer {
  readonly root: HTMLElement
  private readonly panel: HTMLElement
  private readonly grab: HTMLElement
  private readonly content: HTMLElement
  private readonly reducedMotion: boolean

  private open = false
  private currentForm = 6
  private currentSatelliteId: string | undefined
  private followPx = 0

  // Grab-strip / overscroll dismiss session.
  private dragging = false
  private captured = false
  private dragStartY = 0
  private dragFromGrab = false
  private lastMoveY = 0
  private lastMoveT = 0
  private lastVel = 0
  private touchStartY = 0

  constructor(container: HTMLElement, private readonly opts: SheetLayerOptions) {
    this.reducedMotion = opts.reducedMotion ?? false
    const doc = container.ownerDocument
    this.root = doc.createElement('div')
    this.root.className = 'sm-sheet-root'
    // Closed → `inert`: the panel's real anchors (email / LinkedIn / "Start a project"
    // CTA) drop out of the tab order AND the a11y tree, so an off-screen closed sheet
    // never leaves the conversion CTA as a focusable, AT-invisible ghost (spec §5
    // keyboard map, §10; T5 review R1 blocking). Opening removes inert → the dialog and
    // its anchors ARE exposed to assistive tech (never a blanket aria-hidden).
    this.root.setAttribute('inert', '')
    // CSS reads the sheet geometry/timing from these vars so the single source of
    // truth stays feel/constants.ts (no duplicated 55vh / 320ms magic in the CSS).
    this.root.style.setProperty('--sm-sheet-h', `${FEEL.sheetHeightVh}vh`)
    this.root.style.setProperty('--sm-sheet-ms', `${FEEL.sheetAnimMs}ms`)
    this.root.style.setProperty('--sm-xfade-ms', `${SHEET.crossfadeMs}ms`)
    this.root.style.setProperty('--sm-ink-ms', `${SHEET.inkDockMs}ms`)

    this.panel = doc.createElement('div')
    this.panel.className = 'sm-sheet'
    this.panel.setAttribute('role', 'dialog')
    this.panel.setAttribute('aria-modal', 'true')
    this.panel.setAttribute('aria-label', 'Division details') // refined per-form in render()

    this.grab = doc.createElement('div')
    this.grab.className = 'sm-sheet__grab'
    const bar = doc.createElement('div')
    bar.className = 'sm-sheet__bar'
    this.grab.appendChild(bar)

    this.content = doc.createElement('div')
    this.content.className = 'sm-sheet__content'

    this.panel.append(this.grab, this.content)
    this.root.appendChild(this.panel)
    container.appendChild(this.root)

    this.wireDismiss()
  }

  get isOpen(): boolean {
    return this.open
  }

  /** Open the sheet on a form (or ORRERY venture). Fires the docking treatment for
   * the contact sheet. */
  show(formIndex: number, satelliteId?: string): void {
    this.currentForm = formIndex
    this.currentSatelliteId = satelliteId
    this.render(sheetModelFor(formIndex, satelliteId))
    this.open = true
    this.followPx = 0
    this.content.scrollTop = 0
    this.applyTransform()
    this.root.classList.add('is-open')
    this.root.removeAttribute('inert') // expose the dialog + its anchors to assistive tech
  }

  /** Close the sheet (driven by the orchestrator — grab-strip dismiss routes through
   * onRequestClose → orchestrator.closeSheet → this). Idempotent. */
  hide(): void {
    if (!this.open) return
    this.open = false
    this.followPx = 0
    this.applyTransform()
    this.root.classList.remove('is-open')
    this.root.setAttribute('inert', '') // closed → unfocusable + out of the a11y tree
  }

  /** A morph changed the underlying division while the sheet is open: cross-fade the
   * content in place (spec §5). No-op if closed or the form is unchanged. */
  onFormChange(formIndex: number): void {
    if (!this.open) return
    if (formIndex === this.currentForm && !this.currentSatelliteId) return
    this.currentForm = formIndex
    this.currentSatelliteId = undefined
    this.crossfade(sheetModelFor(formIndex))
  }

  private crossfade(model: SheetModel): void {
    if (this.reducedMotion) {
      this.render(model)
      return
    }
    this.content.classList.add('is-fading')
    window.setTimeout(() => {
      this.render(model)
      this.content.classList.remove('is-fading')
    }, SHEET.crossfadeMs / 2)
  }

  // — Rendering ---------------------------------------------------- //

  private render(model: SheetModel): void {
    const doc = this.root.ownerDocument
    const accent = '#' + model.accentHex.toString(16).padStart(6, '0')
    this.content.innerHTML = ''
    this.panel.style.setProperty('--sm-accent', accent)
    this.panel.classList.toggle('is-contact', model.kind === 'contact')
    this.panel.setAttribute('aria-label', `${model.designation} — ${model.title}`) // the dialog's accessible name

    // Header: docked ink-drop (contact) + accent designation rule + title + tagline.
    const header = this.el('div', 'sm-sheet__header')
    if (model.dockInk) {
      const ink = this.el('span', 'sm-sheet__ink')
      ink.setAttribute('aria-hidden', 'true')
      header.appendChild(ink)
    }
    const desig = this.el('div', 'sm-sheet__designation', model.designation)
    desig.style.color = accent
    const title = this.el('h2', 'sm-sheet__title', model.title)
    const tagline = this.el('p', 'sm-sheet__tagline', model.tagline)
    header.append(desig, title, tagline)
    this.content.appendChild(header)

    // Body copy (max 34ch — set in CSS).
    this.content.appendChild(this.el('p', 'sm-sheet__body', model.body))

    // Capabilities — engraved list with Plex Mono numerals.
    if (model.capabilities.length) {
      const list = this.el('ul', 'sm-sheet__caps')
      for (const cap of model.capabilities) {
        const li = this.el('li', 'sm-sheet__cap')
        li.append(this.el('span', 'sm-sheet__cap-num', cap.numeral), this.el('span', 'sm-sheet__cap-label', cap.label))
        list.appendChild(li)
      }
      this.content.appendChild(list)
    }

    // ORRERY R&D division sheet — ventures as rows.
    if (model.ventures.length) {
      const list = this.el('ul', 'sm-sheet__ventures')
      for (const v of model.ventures) {
        const li = this.el('li', 'sm-sheet__venture')
        li.append(this.el('span', 'sm-sheet__venture-title', v.title), this.el('span', 'sm-sheet__venture-blurb', v.blurb))
        list.appendChild(li)
      }
      this.content.appendChild(list)
    }

    // Contact links + CTA.
    if (model.contact) {
      const links = this.el('div', 'sm-sheet__links')
      const email = doc.createElement('a')
      email.className = 'sm-sheet__link'
      email.href = model.contact.emailHref
      email.textContent = model.contact.email
      const li = doc.createElement('a')
      li.className = 'sm-sheet__link'
      li.href = model.contact.linkedinHref
      li.textContent = 'LinkedIn'
      li.rel = 'noopener'
      li.target = '_blank'
      links.append(email, li)
      const cta = doc.createElement('a')
      cta.className = 'sm-sheet__cta'
      cta.href = model.contact.ctaHref
      cta.textContent = 'Start a project'
      this.content.append(links, cta)
    }
  }

  private el(tag: string, cls: string, text?: string): HTMLElement {
    const e = this.root.ownerDocument.createElement(tag)
    e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }

  // — Dismiss gesture (grab strip + overscroll-past-top) ----------- //

  private wireDismiss(): void {
    const onDown = (e: PointerEvent): void => {
      if (!this.open) return
      const onGrab = this.grab.contains(e.target as Node)
      // Content drags are only a dismiss when already scrolled to the top.
      if (!onGrab && this.content.scrollTop > 0) return
      // Track the session but DO NOT capture on pointerdown — capture-on-down swallows
      // taps on the sheet's links (v1 lesson, binding). Capture is taken at the drag's
      // axis-lock (the first frame the sheet actually follows the finger).
      this.dragging = true
      this.captured = false
      this.dragFromGrab = onGrab
      this.dragStartY = e.clientY
      this.lastMoveY = e.clientY
      this.lastMoveT = e.timeStamp
      this.lastVel = 0
    }
    const onMove = (e: PointerEvent): void => {
      if (!this.dragging) return
      const dy = e.clientY - this.dragStartY
      const dt = e.timeStamp - this.lastMoveT
      if (dt > 0) this.lastVel = (e.clientY - this.lastMoveY) / dt
      this.lastMoveY = e.clientY
      this.lastMoveT = e.timeStamp
      const { follow } = dismissDecision({
        scrollTop: this.content.scrollTop,
        dragDy: dy,
        fromGrabStrip: this.dragFromGrab,
      })
      if (follow > 0) {
        // Axis-lock for the sheet: now that a dismiss is really underway, capture the
        // pointer so the drag survives leaving the panel (spec §5 grab-strip 1:1).
        if (!this.captured) {
          this.panel.setPointerCapture?.(e.pointerId)
          // The dismiss is now underway: fully cede the content's vertical pan to us for
          // the rest of the gesture so the browser can't reclaim it mid-drag (belt to the
          // non-passive touchmove preventDefault below). Restored on release.
          this.content.style.touchAction = 'none'
          this.captured = true
        }
        e.stopPropagation()
        if (e.cancelable) e.preventDefault()
      }
      this.followPx = follow
      this.applyTransform()
    }
    const onUp = (e: PointerEvent): void => {
      if (!this.dragging) return
      this.dragging = false
      this.captured = false
      this.content.style.touchAction = '' // restore the CSS pan-y for native scrolling
      const dy = e.clientY - this.dragStartY
      const decision = dismissDecision({
        scrollTop: this.content.scrollTop,
        dragDy: dy,
        fromGrabStrip: this.dragFromGrab,
        releaseVelocity: this.lastVel,
      })
      if (decision.dismiss) {
        this.opts.onRequestClose() // → orchestrator.closeSheet → hide()
      } else {
        // Sub-threshold: ease back to seated (decisive ease-out).
        this.followPx = 0
        this.applyTransform()
      }
    }
    this.grab.addEventListener('pointerdown', onDown)
    this.content.addEventListener('pointerdown', onDown)
    this.panel.addEventListener('pointermove', onMove)
    this.panel.addEventListener('pointerup', onUp)
    this.panel.addEventListener('pointercancel', onUp)

    // Touch: `touch-action:pan-y` on the content otherwise lets the browser own the
    // vertical pan, which POINTERCANCELS our dismiss stream at the top (the content drag
    // stayed +0px and never dismissed — T5 review R1 blocking). A NON-PASSIVE touchmove
    // preventDefaults exactly when the pure guard says the content is eligible to dismiss
    // (scrollTop 0, downward), so the overscroll-past-top gesture follows the finger 1:1
    // instead of being ceded. Upward drags (native scroll) and mid-scroll drags are never
    // blocked — the pure `dismissDecision` stays the single decision core.
    const onTouchStart = (e: TouchEvent): void => {
      this.touchStartY = e.touches[0]?.clientY ?? 0
    }
    const onTouchMove = (e: TouchEvent): void => {
      if (!this.open) return
      const y = e.touches[0]?.clientY ?? this.touchStartY
      const dy = y - this.touchStartY
      const { follow } = dismissDecision({ scrollTop: this.content.scrollTop, dragDy: dy, fromGrabStrip: false })
      if (follow > 0 && e.cancelable) e.preventDefault()
    }
    this.content.addEventListener('touchstart', onTouchStart, { passive: true })
    this.content.addEventListener('touchmove', onTouchMove, { passive: false })
  }

  private applyTransform(): void {
    const base = this.open ? 0 : 100 // closed = fully off the bottom (100% of its own height)
    this.panel.style.transform = `translateY(calc(${base}% + ${this.followPx}px))`
    // Follow the finger instantly; ease only when settling / opening / closing.
    this.panel.style.transition = this.dragging ? 'none' : ''
  }
}
