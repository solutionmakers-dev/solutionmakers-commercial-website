// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  TitleLayer,
  formatNumeral,
  nextTeachCount,
  shouldTeach,
  titleModelFor,
  wipeInFraction,
  wipeOutFraction,
} from './type'
import { FORMS, SITE } from '../content/content'
import { STORAGE, TYPE } from '../feel/constants'

/** In-memory storage stand-in for the teach-glyph counter. */
function fakeStorage(seed: Record<string, string> = {}): {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  map: Record<string, string>
} {
  const map: Record<string, string> = { ...seed }
  return {
    map,
    getItem: (k) => (k in map ? map[k]! : null),
    setItem: (k, v) => {
      map[k] = v
    },
  }
}

describe('titleModelFor — SIGNATURE home vs "Make With Us" framing (spec §2)', () => {
  it('FORM 06 before any navigation is the wordmark + manifesto home reveal', () => {
    const m = titleModelFor(6, { hasNavigatedAway: false })
    expect(m.kind).toBe('signature-home')
    if (m.kind !== 'signature-home') throw new Error('narrow')
    expect(m.wordmark).toBe(SITE.name)
    expect(m.manifestoLines).toEqual([SITE.manifesto.line1, SITE.manifesto.line2])
    expect(m.numeral).toBe('06 / 06')
  })

  it('FORM 06 after navigating away titles "Make With Us" (the deck form-06 title)', () => {
    const m = titleModelFor(6, { hasNavigatedAway: true })
    expect(m.kind).toBe('division')
    if (m.kind !== 'division') throw new Error('narrow')
    expect(m.name).toBe(FORMS[5]!.title) // "Make With Us"
    expect(m.name).toBe('Make With Us')
    expect(m.numeral).toBe('06 / 06')
  })

  it('divisions 1–5 always title with their designation + division name', () => {
    const m = titleModelFor(3, { hasNavigatedAway: false })
    expect(m.kind).toBe('division')
    if (m.kind !== 'division') throw new Error('narrow')
    expect(m.designation).toBe('FORM 03 / CORTEX')
    expect(m.codename).toBe('CORTEX')
    expect(m.name).toBe('AI Systems')
    expect(m.numeral).toBe('03 / 06')
    expect(m.accentHex).toBe(FORMS[2]!.accent)
  })

  it('wraps out-of-range indices onto the six forms', () => {
    expect(titleModelFor(7, { hasNavigatedAway: true }).numeral).toBe('01 / 06')
    expect(titleModelFor(0, { hasNavigatedAway: true }).numeral).toBe('06 / 06')
  })
})

describe('formatNumeral — the diegetic flip counter', () => {
  it('zero-pads to two digits over the total form count', () => {
    expect(formatNumeral(1)).toBe('01 / 06')
    expect(formatNumeral(6)).toBe('06 / 06')
    expect(formatNumeral(0)).toBe('00 / 06') // the arrival start numeral
  })
})

describe('teach-glyph lifecycle — arrival, twice, then never (spec §2, §9)', () => {
  it('shouldTeach is true below the cap and false at/after it', () => {
    expect(shouldTeach(0)).toBe(true)
    expect(shouldTeach(1)).toBe(true)
    expect(shouldTeach(TYPE.teachMaxCount)).toBe(false)
    expect(shouldTeach(TYPE.teachMaxCount + 5)).toBe(false)
  })

  it('nextTeachCount increments then saturates at the cap', () => {
    expect(nextTeachCount(0)).toBe(1)
    expect(nextTeachCount(1)).toBe(2)
    expect(nextTeachCount(2)).toBe(2)
  })

  it('TitleLayer.teach plays exactly teachMaxCount times across the lifetime, persisting the count', () => {
    const storage = fakeStorage()
    const container = document.createElement('div')
    const t = new TitleLayer(container, { storage })
    expect(t.teach()).toBe(true)
    expect(storage.map[STORAGE.teachCount]).toBe('1')
    expect(t.teach()).toBe(true)
    expect(storage.map[STORAGE.teachCount]).toBe('2')
    expect(t.teach()).toBe(false) // exhausted
    expect(storage.map[STORAGE.teachCount]).toBe('2')
  })

  it('a return visitor whose count is already at the cap never teaches', () => {
    const storage = fakeStorage({ [STORAGE.teachCount]: String(TYPE.teachMaxCount) })
    const t = new TitleLayer(document.createElement('div'), { storage })
    expect(t.teach()).toBe(false)
  })

  it('reduced motion never teaches (spec §9 — no choreography)', () => {
    const storage = fakeStorage()
    const t = new TitleLayer(document.createElement('div'), { storage, reducedMotion: true })
    expect(t.teach()).toBe(false)
    expect(storage.map[STORAGE.teachCount]).toBeUndefined()
  })
})

describe('wipe geometry — synced to morph progress (spec §4)', () => {
  it('the outgoing title is fully shown at commit and clipped by the end of the wipe', () => {
    expect(wipeOutFraction(0, 900)).toBe(1)
    expect(wipeOutFraction(TYPE.wipeMs / 900, 900)).toBeCloseTo(0, 5)
    expect(wipeOutFraction(1, 900)).toBe(0)
    // monotonic non-increasing across the wipe
    let prev = 2
    for (let p = 0; p <= 1; p += 0.05) {
      const v = wipeOutFraction(p, 900)
      expect(v).toBeLessThanOrEqual(prev + 1e-9)
      prev = v
    }
  })

  it('the incoming title is clipped until wipeInStartProgress then wipes fully in by lock', () => {
    expect(wipeInFraction(0)).toBe(0)
    expect(wipeInFraction(TYPE.wipeInStartProgress)).toBe(0)
    expect(wipeInFraction(1)).toBe(1)
    expect(wipeInFraction((TYPE.wipeInStartProgress + 1) / 2)).toBeCloseTo(0.5, 5)
  })
})

describe('TitleLayer DOM — the lower-third + numeral render (jsdom)', () => {
  it('renders the home wordmark + manifesto and the division title from a model', () => {
    const container = document.createElement('div')
    const t = new TitleLayer(container, {})
    t.set(titleModelFor(6, { hasNavigatedAway: false }))
    expect(container.querySelector('.sm-title__wordmark')?.textContent).toBe(SITE.name)
    expect(container.querySelectorAll('.sm-title__manifesto-line').length).toBe(2)

    t.set(titleModelFor(3, { hasNavigatedAway: false }))
    expect(container.querySelector('.sm-title__name')?.textContent).toBe('AI Systems')
    expect(container.querySelector('.sm-numeral')?.textContent).toBe('03 / 06')
    expect(container.querySelector('.sm-title__wordmark')).toBeNull()
  })

  it('drives the wipe from progress: clips the outgoing title, swaps + wipes in the new one', () => {
    const container = document.createElement('div')
    const t = new TitleLayer(container, {})
    const titleEl = (): HTMLElement => container.querySelector('.sm-title') as HTMLElement
    t.set(titleModelFor(1, { hasNavigatedAway: true })) // seated on "Consulting"
    t.beginMorph(titleModelFor(3, { hasNavigatedAway: true }), 900) // heading to "AI Systems"
    // Early: the OLD title is still shown, being clipped from the left (wipe-out).
    t.progress(0.05)
    expect(container.querySelector('.sm-title__name')?.textContent).toBe('Consulting')
    expect(titleEl().style.clipPath).toMatch(/inset\(0 0 0 /)
    // Past wipeInStartProgress: the NEW title has swapped in and is wiping from the right.
    t.progress(0.85)
    expect(container.querySelector('.sm-title__name')?.textContent).toBe('AI Systems')
    expect(titleEl().style.clipPath).toMatch(/inset\(0 .* 0 0\)/)
    // Lock: fully shown.
    t.settle(titleModelFor(3, { hasNavigatedAway: true }))
    expect(titleEl().style.clipPath).toBe('inset(0 0 0 0)')
  })

  it('setHidden toggles the layer visibility class', () => {
    const container = document.createElement('div')
    const t = new TitleLayer(container, {})
    t.setHidden(true)
    expect(t.root.classList.contains('is-hidden')).toBe(true)
    t.setHidden(false)
    expect(t.root.classList.contains('is-hidden')).toBe(false)
  })
})
