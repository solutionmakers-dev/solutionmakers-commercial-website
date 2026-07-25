// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { SheetLayer, dismissDecision, sheetModelFor } from './sheets'
import { FORMS, SITE } from '../content/content'
import { ACCENTS, SHEET } from '../feel/constants'

describe('sheetModelFor — content model per form (spec §2, §10)', () => {
  it('a division sheet (1–5) carries designation, body and an engraved capability list', () => {
    const m = sheetModelFor(3)
    expect(m.kind).toBe('division')
    expect(m.designation).toBe('FORM 03 / CORTEX')
    expect(m.title).toBe('AI Systems')
    expect(m.body).toBe(FORMS[2]!.body)
    expect(m.capabilities.map((c) => c.label)).toEqual(FORMS[2]!.capabilities)
    expect(m.capabilities.map((c) => c.numeral)).toEqual(['01', '02', '03', '04'])
    expect(m.contact).toBeNull()
    expect(m.dockInk).toBe(false)
  })

  it('the R&D division sheet (05) lists its four ventures as rows', () => {
    const m = sheetModelFor(5)
    expect(m.kind).toBe('division')
    expect(m.ventures.map((v) => v.id)).toEqual(['consumer', 'real-estate', 'trade', 'health'])
    expect(m.ventures[0]!.title).toBe('Consumer Apps')
    expect(m.ventures[0]!.blurb).toBe(FORMS[4]!.satellites![0]!.blurb)
  })

  it('a venture sheet (ORRERY satellite) carries that venture title + blurb, no capabilities', () => {
    const m = sheetModelFor(5, 'real-estate')
    expect(m.kind).toBe('venture')
    expect(m.title).toBe('Real Estate')
    expect(m.body).toBe(FORMS[4]!.satellites![1]!.blurb)
    expect(m.capabilities).toHaveLength(0)
    expect(m.designation).toContain('VENTURE')
  })

  it('the contact sheet (06) carries email, LinkedIn, a mailto CTA and docks the ink-drop', () => {
    const m = sheetModelFor(6)
    expect(m.kind).toBe('contact')
    expect(m.title).toBe('Make With Us')
    expect(m.dockInk).toBe(true)
    expect(m.accentHex).toBe(ACCENTS.sealCrimson) // contact accent is the seal crimson (spec §2)
    expect(m.contact).not.toBeNull()
    expect(m.contact!.email).toBe(SITE.email)
    expect(m.contact!.emailHref).toBe(`mailto:${SITE.email}`)
    expect(m.contact!.linkedinHref).toBe(SITE.linkedin)
    expect(m.contact!.ctaHref.startsWith(`mailto:${SITE.email}?subject=`)).toBe(true)
  })

  it('an unknown satelliteId falls through to the division sheet', () => {
    const m = sheetModelFor(5, 'nope')
    expect(m.kind).toBe('division')
  })
})

describe('dismissDecision — grab-strip / overscroll-past-top guard (spec §5)', () => {
  it('a content drag while scrolled DOWN is a native scroll — the sheet never moves', () => {
    const d = dismissDecision({ scrollTop: 120, dragDy: 80, fromGrabStrip: false })
    expect(d.follow).toBe(0)
    expect(d.dismiss).toBe(false)
  })

  it('a grab-strip drag follows the finger 1:1 regardless of scroll position', () => {
    const d = dismissDecision({ scrollTop: 300, dragDy: 46, fromGrabStrip: true })
    expect(d.follow).toBe(46)
    expect(d.dismiss).toBe(false)
  })

  it('a content drag at scrollTop 0 (overscroll-past-top) follows the finger', () => {
    const d = dismissDecision({ scrollTop: 0, dragDy: 30, fromGrabStrip: false })
    expect(d.follow).toBe(30)
  })

  it('an upward drag never dismisses', () => {
    const d = dismissDecision({ scrollTop: 0, dragDy: -50, fromGrabStrip: true })
    expect(d.follow).toBe(0)
    expect(d.dismiss).toBe(false)
  })

  it('commits past the distance threshold', () => {
    const below = dismissDecision({ scrollTop: 0, dragDy: SHEET.dismissDistancePx - 1, fromGrabStrip: true })
    const at = dismissDecision({ scrollTop: 0, dragDy: SHEET.dismissDistancePx, fromGrabStrip: true })
    expect(below.dismiss).toBe(false)
    expect(at.dismiss).toBe(true)
  })

  it('commits on a fast downward release flick even below the distance threshold', () => {
    const d = dismissDecision({
      scrollTop: 0,
      dragDy: 24,
      fromGrabStrip: true,
      releaseVelocity: SHEET.dismissVelocityPxPerMs + 0.1,
    })
    expect(d.dismiss).toBe(true)
  })
})

describe('SheetLayer DOM (jsdom)', () => {
  it('shows the division content and opens/closes idempotently', () => {
    const container = document.createElement('div')
    const onRequestClose = vi.fn()
    const sheet = new SheetLayer(container, { onRequestClose })
    sheet.show(3)
    expect(sheet.isOpen).toBe(true)
    expect(sheet.root.classList.contains('is-open')).toBe(true)
    expect(container.querySelector('.sm-sheet__title')?.textContent).toBe('AI Systems')
    expect(container.querySelectorAll('.sm-sheet__cap').length).toBe(4)
    sheet.hide()
    expect(sheet.isOpen).toBe(false)
    sheet.hide() // idempotent
    expect(sheet.isOpen).toBe(false)
  })

  it('the contact sheet renders the docked ink-drop, links and the CTA', () => {
    const container = document.createElement('div')
    const sheet = new SheetLayer(container, { onRequestClose: vi.fn() })
    sheet.show(6)
    expect(container.querySelector('.sm-sheet__ink')).not.toBeNull()
    const cta = container.querySelector('.sm-sheet__cta') as HTMLAnchorElement
    expect(cta.getAttribute('href')!.startsWith('mailto:')).toBe(true)
    const links = container.querySelectorAll('.sm-sheet__link')
    expect(links.length).toBe(2)
  })

  it('onFormChange while open swaps the content in place (cross-fade — spec §5)', () => {
    const container = document.createElement('div')
    const sheet = new SheetLayer(container, { onRequestClose: vi.fn(), reducedMotion: true })
    sheet.show(3)
    sheet.onFormChange(2) // reduced motion swaps immediately (no timer)
    expect(container.querySelector('.sm-sheet__title')?.textContent).toBe('Software Products')
  })

  it('onFormChange is a no-op when the sheet is closed', () => {
    const container = document.createElement('div')
    const sheet = new SheetLayer(container, { onRequestClose: vi.fn() })
    sheet.onFormChange(2)
    expect(container.querySelector('.sm-sheet__title')).toBeNull()
  })
})

describe('SheetLayer a11y (jsdom) — inert when closed, exposed when open (spec §5, §10)', () => {
  it('the panel is a named dialog (never aria-hidden); the root is inert only while closed', () => {
    const container = document.createElement('div')
    const sheet = new SheetLayer(container, { onRequestClose: vi.fn() })
    const root = container.querySelector('.sm-sheet-root') as HTMLElement
    const panel = container.querySelector('.sm-sheet') as HTMLElement
    expect(panel.getAttribute('aria-hidden')).toBeNull() // exposed to AT, never blanket-hidden
    expect(panel.getAttribute('role')).toBe('dialog')
    expect(root.hasAttribute('inert')).toBe(true) // closed → out of the tab order + a11y tree
    sheet.show(6)
    expect(root.hasAttribute('inert')).toBe(false) // open → the conversion CTA is reachable by AT
    expect(panel.getAttribute('aria-label')).toContain('Make With Us') // the dialog is named
    sheet.hide()
    expect(root.hasAttribute('inert')).toBe(true) // closed again → unfocusable
  })
})

describe('SheetLayer overscroll-past-top touch guard (jsdom) — spec §5 blocking', () => {
  function touch(type: string, clientY: number): Event {
    const e = new Event(type, { cancelable: true, bubbles: true })
    Object.defineProperty(e, 'touches', { value: [{ clientY }], configurable: true })
    return e
  }

  it('preventDefaults a downward content touchmove at scrollTop 0 (keeps the dismiss stream alive)', () => {
    const container = document.createElement('div')
    const sheet = new SheetLayer(container, { onRequestClose: vi.fn() })
    sheet.show(3)
    const content = container.querySelector('.sm-sheet__content') as HTMLElement
    // content.scrollTop is 0 by default in jsdom (no layout).
    content.dispatchEvent(touch('touchstart', 100))
    const move = touch('touchmove', 140) // dragging DOWN 40px at the top → overscroll-past-top
    content.dispatchEvent(move)
    expect(move.defaultPrevented).toBe(true)
  })

  it('does NOT preventDefault an upward content touchmove (native scroll is preserved)', () => {
    const container = document.createElement('div')
    const sheet = new SheetLayer(container, { onRequestClose: vi.fn() })
    sheet.show(3)
    const content = container.querySelector('.sm-sheet__content') as HTMLElement
    content.dispatchEvent(touch('touchstart', 140))
    const move = touch('touchmove', 100) // dragging UP → scroll down through content
    content.dispatchEvent(move)
    expect(move.defaultPrevented).toBe(false)
  })
})
