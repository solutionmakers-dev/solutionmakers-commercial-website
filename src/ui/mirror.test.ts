// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { MirrorLayer, announcementFor, mirrorModel } from './mirror'
import { FORMS, SITE } from '../content/content'

describe('mirrorModel — a11y mirror generated from the content deck (spec §10)', () => {
  it('carries the wordmark, manifesto and the contact essentials', () => {
    const m = mirrorModel()
    expect(m.wordmark).toBe(SITE.name)
    expect(m.manifesto).toBe(`${SITE.manifesto.line1} ${SITE.manifesto.line2}`)
    expect(m.contact.email).toBe(SITE.email)
    expect(m.contact.emailHref).toBe(`mailto:${SITE.email}`)
    expect(m.contact.linkedinHref).toBe(SITE.linkedin)
  })

  it('has one section per division carrying its full copy', () => {
    const m = mirrorModel()
    expect(m.forms).toHaveLength(FORMS.length)
    for (let i = 0; i < FORMS.length; i++) {
      const src = FORMS[i]!
      const sec = m.forms[i]!
      expect(sec.id).toBe(src.id)
      expect(sec.designation).toBe(src.designation)
      expect(sec.title).toBe(src.title)
      expect(sec.division).toBe(src.division)
      expect(sec.body).toBe(src.body)
      expect(sec.capabilities).toEqual(src.capabilities)
    }
  })

  it('surfaces the ORRERY ventures under FORM 05', () => {
    const rd = mirrorModel().forms.find((f) => f.id === 'rd')!
    expect(rd.ventures.map((v) => v.title)).toEqual(['Consumer Apps', 'Real Estate', 'Import / Export', 'Medical & Health'])
  })
})

describe('announcementFor — polite live-region copy (spec §5)', () => {
  it('reads "Form N of 6: <title>. <tagline>"', () => {
    expect(announcementFor(3)).toBe('Form 3 of 6: AI Systems. Intelligence, applied with judgment.')
    expect(announcementFor(6)).toBe(`Form 6 of 6: Make With Us. ${FORMS[5]!.tagline}`)
  })

  it('wraps out-of-range indices', () => {
    expect(announcementFor(7)).toBe(announcementFor(1))
  })
})

describe('MirrorLayer DOM (jsdom)', () => {
  it('renders the wordmark, six sections and a polite live region into the mirror element', () => {
    const mirrorEl = document.createElement('main')
    const mirror = new MirrorLayer(mirrorEl)
    expect(mirrorEl.querySelector('h1')?.textContent).toBe(SITE.name)
    expect(mirrorEl.querySelectorAll('.sm-mirror section').length).toBeGreaterThanOrEqual(FORMS.length)
    const live = mirrorEl.querySelector('.sm-mirror__live')!
    expect(live.getAttribute('aria-live')).toBe('polite')

    mirror.announceForm(3)
    expect(live.textContent).toBe('Form 3 of 6: AI Systems. Intelligence, applied with judgment.')
    // dedupe: re-announcing the same form does not re-write (no assistive-tech spam)
    live.textContent = 'sentinel'
    mirror.announceForm(3)
    expect(live.textContent).toBe('sentinel')
  })

  it('never uses display:none (stays in the a11y tree — spec §10)', () => {
    const mirrorEl = document.createElement('main')
    document.body.appendChild(mirrorEl)
    new MirrorLayer(mirrorEl)
    const root = mirrorEl.querySelector('.sm-mirror') as HTMLElement
    expect(root.style.display).not.toBe('none')
    expect(getComputedStyle(root).display).not.toBe('none') // computed, not just the inline prop
    mirrorEl.remove()
  })

  it('the contact section carries a heading, like the division sections (spec §10)', () => {
    const mirrorEl = document.createElement('main')
    new MirrorLayer(mirrorEl)
    const headings = [...mirrorEl.querySelectorAll('.sm-mirror section h2')].map((h) => h.textContent)
    expect(headings).toContain('Contact')
  })
})
