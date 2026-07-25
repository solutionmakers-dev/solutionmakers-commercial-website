import { describe, expect, it, vi } from 'vitest'
import { LEGAL_TRANSITIONS, NavMode, NavState } from './state'

/** Force the machine into a given mode via a legal path, so per-mode intents can be
 * tested from a real starting state (not by poking private fields). */
function seatMode(mode: NavMode): NavState {
  const s = new NavState(6)
  switch (mode) {
    case 'arrival':
      return s
    case 'idle':
      s.lockArrival()
      return s
    case 'morphing':
      s.lockArrival()
      s.navigate(2)
      return s
    case 'sheetOpen':
      s.lockArrival()
      s.openSheet(3)
      return s
    case 'overview':
      s.lockArrival()
      s.enterOverview()
      return s
  }
}

const ALL: NavMode[] = ['arrival', 'idle', 'morphing', 'sheetOpen', 'overview']

// ------------------------------------------------------------------ //

describe('NavState — the legal-transition matrix (spec §5, §7)', () => {
  it('boots in arrival on the home form', () => {
    const s = new NavState(6)
    expect(s.mode).toBe('arrival')
    expect(s.formIndex).toBe(6)
  })

  it('every intent honours the declared table — legal transitions succeed, illegal ones are silent no-ops', () => {
    // Map each intent to the target mode it drives, per LEGAL_TRANSITIONS.
    const intents: Array<{ name: string; to: NavMode; run: (s: NavState) => boolean }> = [
      { name: 'lockArrival', to: 'idle', run: (s) => s.lockArrival() },
      { name: 'navigate', to: 'morphing', run: (s) => s.navigate(3) },
      { name: 'lockMorph', to: 'idle', run: (s) => s.lockMorph() },
      { name: 'openSheet', to: 'sheetOpen', run: (s) => s.openSheet(3) },
      { name: 'closeSheet', to: 'idle', run: (s) => s.closeSheet() },
      { name: 'enterOverview', to: 'overview', run: (s) => s.enterOverview() },
      { name: 'exitOverview', to: 'idle', run: (s) => s.exitOverview() },
      { name: 'selectOverview', to: 'morphing', run: (s) => s.selectOverview(4) },
      { name: 'reformInSheet', to: 'sheetOpen', run: (s) => s.reformInSheet(4) },
    ]
    for (const from of ALL) {
      for (const intent of intents) {
        const s = seatMode(from)
        // Whether the machine's own table would allow this intent's target from `from`.
        // lockMorph/closeSheet/exitOverview/selectOverview/reformInSheet have extra
        // source-mode guards beyond the target, so derive expectation per-intent.
        const legalByTable = LEGAL_TRANSITIONS[from].includes(intent.to)
        const sourceGuardOk =
          (intent.name === 'lockMorph' ? from === 'morphing' : true) &&
          (intent.name === 'closeSheet' ? from === 'sheetOpen' : true) &&
          (intent.name === 'exitOverview' ? from === 'overview' : true) &&
          (intent.name === 'selectOverview' ? from === 'overview' : true) &&
          (intent.name === 'reformInSheet' ? from === 'sheetOpen' : true) &&
          (intent.name === 'lockArrival' ? from === 'arrival' : true)
        const expected = legalByTable && sourceGuardOk
        const got = intent.run(s)
        expect(got, `${intent.name} from ${from}`).toBe(expected)
        if (!got) expect(s.mode, `${intent.name} from ${from} must not change mode`).toBe(from)
      }
    }
  })
})

describe('NavState — navigation semantics', () => {
  it('navigate advances the indicator (formIndex) instantly and enters morphing', () => {
    const s = seatMode('idle')
    expect(s.navigate(4)).toBe(true)
    expect(s.mode).toBe('morphing')
    expect(s.formIndex).toBe(4) // indicator = target immediately (spec §4)
  })

  it('a mid-morph navigate re-targets (morphing → morphing) without leaving the mode', () => {
    const s = seatMode('morphing')
    expect(s.formIndex).toBe(2)
    expect(s.navigate(5)).toBe(true)
    expect(s.mode).toBe('morphing')
    expect(s.formIndex).toBe(5)
  })

  it('lockMorph returns to idle', () => {
    const s = seatMode('morphing')
    expect(s.lockMorph()).toBe(true)
    expect(s.mode).toBe('idle')
  })

  it('early input during ARRIVAL re-targets like a morph (never a lockout, spec §9)', () => {
    const s = seatMode('arrival')
    expect(s.navigate(2)).toBe(true)
    expect(s.mode).toBe('morphing')
  })
})

describe('NavState — sheets (spec §5)', () => {
  it('a tap opens the sheet and records its form', () => {
    const s = seatMode('idle')
    expect(s.openSheet(3)).toBe(true)
    expect(s.isSheetOpen).toBe(true)
    expect(s.sheetForm).toBe(3)
  })

  it('a swipe under an open sheet reforms in place — mode stays sheetOpen, form changes', () => {
    const s = seatMode('sheetOpen')
    expect(s.sheetForm).toBe(3)
    expect(s.reformInSheet(4)).toBe(true)
    expect(s.mode).toBe('sheetOpen')
    expect(s.sheetForm).toBe(4)
    expect(s.formIndex).toBe(4)
  })

  it('closing the sheet clears its form and returns to idle', () => {
    const s = seatMode('sheetOpen')
    expect(s.closeSheet()).toBe(true)
    expect(s.mode).toBe('idle')
    expect(s.sheetForm).toBeNull()
  })

  it('a morph at ≥80% can open the destination sheet (morphing → sheetOpen)', () => {
    const s = seatMode('morphing')
    expect(s.openSheet(s.formIndex)).toBe(true)
    expect(s.mode).toBe('sheetOpen')
  })
})

describe('NavState — overview + history (spec §7)', () => {
  it('entering the overview pushes a history entry (Back exits)', () => {
    const pushHistory = vi.fn()
    const s = new NavState(6, { pushHistory })
    s.lockArrival()
    expect(s.enterOverview()).toBe(true)
    expect(s.isOverview).toBe(true)
    expect(pushHistory).toHaveBeenCalledTimes(1)
  })

  it('selecting a ghost streams into a morph flagged as coming from the overview', () => {
    const s = seatMode('overview')
    expect(s.selectOverview(4)).toBe(true)
    expect(s.mode).toBe('morphing')
    expect(s.formIndex).toBe(4)
    expect(s.streamingFromOverview).toBe(true)
    // Locking clears the streaming flag.
    s.lockMorph()
    expect(s.streamingFromOverview).toBe(false)
  })

  it('exiting the overview returns to idle without pushing more history', () => {
    const pushHistory = vi.fn()
    const s = new NavState(6, { pushHistory })
    s.lockArrival()
    s.enterOverview()
    pushHistory.mockClear()
    expect(s.exitOverview()).toBe(true)
    expect(s.mode).toBe('idle')
    expect(pushHistory).not.toHaveBeenCalled()
  })
})
