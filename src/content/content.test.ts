import { describe, expect, it } from 'vitest'
import { ACCENTS } from '../feel/constants'
import { FORM_BY_ID, FORM_IDS, FORMS, SITE } from './content'
// Read our own source so the EDIT-ME markers (source comments) can be verified.
import SOURCE from './content.ts?raw'

describe('SITE (v1 copy carried verbatim, spec §2 §10)', () => {
  it('keeps the wordmark, contact address and manifesto', () => {
    expect(SITE.name).toBe('SOLUTION MAKERS')
    expect(SITE.email).toBe('contact@solutionmakers.io')
    expect(SITE.linkedin).toBe('https://www.linkedin.com/company/solutionmakers')
    expect(SITE.manifesto.line1).toBe('We make solutions.')
    expect(SITE.manifesto.line2).toContain('Software, intelligence and hardware')
  })

  it('preserves the EDIT-ME markers for the pending real values', () => {
    // Markers are source comments — they must survive so the values get filled in.
    const emailLine = SOURCE.split('\n').find((l) => l.includes("email:"))
    const linkedinLine = SOURCE.split('\n').find((l) => l.includes('linkedin:'))
    expect(emailLine).toMatch(/EDIT-ME/)
    expect(linkedinLine).toMatch(/EDIT-ME/)
  })
})

describe('FORMS deck (six forms, deep-link stable, spec §2)', () => {
  it('has exactly six forms in the canonical id order', () => {
    expect(FORM_IDS).toEqual(['consulting', 'software', 'ai', 'hardware', 'rd', 'contact'])
    expect(FORMS).toHaveLength(6)
  })

  it('numbers forms 1–6 matching swipe/ring order', () => {
    FORMS.forEach((f, i) => expect(f.index).toBe(i + 1))
  })

  it('carries the codename designations "FORM 0X / CODENAME"', () => {
    const expected: Record<string, string> = {
      consulting: 'FORM 01 / COMPASS',
      software: 'FORM 02 / STACK',
      ai: 'FORM 03 / CORTEX',
      hardware: 'FORM 04 / TURBINE',
      rd: 'FORM 05 / ORRERY',
      contact: 'FORM 06 / SIGNATURE',
    }
    for (const f of FORMS) {
      expect(f.designation).toBe(expected[f.id])
      expect(f.designation).toBe(`FORM ${String(f.index).padStart(2, '0')} / ${f.codename}`)
    }
  })

  it('binds each form to its spec §2 accent hue (from feel constants, no redeclared hex)', () => {
    const map: Record<string, number> = {
      consulting: ACCENTS.compass,
      software: ACCENTS.stack,
      ai: ACCENTS.cortex,
      hardware: ACCENTS.turbine,
      rd: ACCENTS.orrery,
      contact: ACCENTS.signature,
    }
    for (const f of FORMS) expect(f.accent).toBe(map[f.id])
    // The source references the constants, it does not hard-code the hexes.
    expect(SOURCE).toMatch(/accent: ACCENTS\./)
    expect(SOURCE).not.toMatch(/accent: 0x/)
  })

  it('carries the v1 division copy verbatim', () => {
    const consulting = FORM_BY_ID.consulting!
    expect(consulting.title).toBe('Consulting')
    expect(consulting.tagline).toBe('Senior minds on hard problems.')
    expect(consulting.capabilities).toEqual([
      'Architecture & audits',
      'Delivery rescue & leadership',
      'Cloud & platform engineering',
      'Security by design',
    ])
    // Form 06 is Home + Contact; its persistent title is the v1 contact title.
    const contact = FORM_BY_ID.contact!
    expect(contact.division).toBe('Home + Contact')
    expect(contact.title).toBe('Make With Us')
    expect(contact.tagline).toBe('Have a problem worth solving?')
  })

  it('gives every form a non-empty tagline, body and capabilities', () => {
    for (const f of FORMS) {
      expect(f.tagline.length).toBeGreaterThan(0)
      expect(f.body.length).toBeGreaterThan(0)
      expect(f.capabilities.length).toBeGreaterThanOrEqual(3)
      expect(f.benchT).toBeGreaterThanOrEqual(0)
      expect(f.benchT).toBeLessThanOrEqual(1)
    }
  })
})

describe('ORRERY satellites (spec §2, R&D ventures, v1 verbatim)', () => {
  it('lives only on the rd form and holds the four ventures', () => {
    for (const f of FORMS) {
      if (f.id === 'rd') expect(f.satellites).toBeDefined()
      else expect(f.satellites).toBeUndefined()
    }
    const rd = FORM_BY_ID.rd!
    expect(rd.satellites!.map((s) => s.id)).toEqual(['consumer', 'real-estate', 'trade', 'health'])
  })

  it('carries each venture title + blurb verbatim from v1', () => {
    const rd = FORM_BY_ID.rd!
    const consumer = rd.satellites!.find((s) => s.id === 'consumer')!
    expect(consumer.title).toBe('Consumer Apps')
    expect(consumer.blurb).toContain('retention, not addiction')
    const trade = rd.satellites!.find((s) => s.id === 'trade')!
    expect(trade.title).toBe('Import / Export')
    for (const s of rd.satellites!) expect(s.blurb.length).toBeGreaterThan(20)
  })
})

describe('lookup indices', () => {
  it('FORM_BY_ID and FORM_IDS agree with FORMS', () => {
    expect(FORM_IDS).toEqual(FORMS.map((f) => f.id))
    for (const f of FORMS) expect(FORM_BY_ID[f.id]).toBe(f)
  })
})
