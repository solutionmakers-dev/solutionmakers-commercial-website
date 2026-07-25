/**
 * Lower-third title system (spec §2, §3, §4, §9).
 *
 * Three things live in the 3D view's DOM overlay, and no more (spec §3 "≤2 text
 * sizes visible at once; title lower-third, microlabels upper-third"):
 *   • an upper-third IBM Plex Mono numeral flip-counter — "03 / 06";
 *   • a lower-third Space Grotesk division title, wiped out left→right / wiped in
 *     right→left in sync with the choreographer's morph progress (spec §4);
 *   • the SIGNATURE home state — the wordmark + manifesto as title copy on arrival,
 *     re-titled "Make With Us" once the visitor has navigated away and returned
 *     (spec §2);
 *   • a teaching chevron that rises + fades twice on the first-visit arrival, then
 *     never again (spec §9).
 *
 * The pure state logic (which copy to show, the numeral string, the teach-glyph
 * lifecycle) is exported as functions and unit-tested directly; the DOM class is a
 * thin shell over it, instantiated only in the browser (or a jsdom test).
 */
import { FORMS, SITE } from '../content/content'
import { FEEL, STORAGE, TYPE } from '../feel/constants'

const TOTAL = FORMS.length // 6

/** Which title the lower-third shows. `signature-home` is the arrival/home reveal;
 * every other case (all divisions, and FORM 06 after the first navigation) is a
 * one-line division title with its designation microlabel + numeral. */
export type TitleModel =
  | { kind: 'signature-home'; wordmark: string; manifestoLines: string[]; numeral: string; accentHex: number }
  | { kind: 'division'; designation: string; codename: string; name: string; numeral: string; accentHex: number }

/** Format the diegetic numeral flip-counter, e.g. `formatNumeral(3)` → "03 / 06". */
export function formatNumeral(index: number): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(index)} / ${pad(TOTAL)}`
}

/**
 * The title copy for a form (spec §2). FORM 06 is the SIGNATURE monogram that
 * doubles as home + contact: on arrival (before any navigation) it titles with the
 * wordmark + manifesto; after the first navigation away, returning to 06 titles it
 * "Make With Us" (the content deck's form-06 title). Every other form is a plain
 * division title.
 */
export function titleModelFor(formIndex: number, ctx: { hasNavigatedAway: boolean }): TitleModel {
  const form = FORMS[(((formIndex - 1) % TOTAL) + TOTAL) % TOTAL]!
  if (form.index === 6 && !ctx.hasNavigatedAway) {
    return {
      kind: 'signature-home',
      wordmark: SITE.name,
      manifestoLines: [SITE.manifesto.line1, SITE.manifesto.line2],
      numeral: formatNumeral(form.index),
      accentHex: form.accent,
    }
  }
  return {
    kind: 'division',
    designation: form.designation,
    codename: form.codename,
    name: form.title,
    numeral: formatNumeral(form.index),
    accentHex: form.accent,
  }
}

// ------------------------------------------------------------------ //
// Teaching-chevron lifecycle (spec §2, §9): arrival, twice, then never //
// ------------------------------------------------------------------ //

/** The chevron still teaches while it has been shown fewer than the cap times. */
export function shouldTeach(count: number): boolean {
  return count < TYPE.teachMaxCount
}

/** The next stored shows-count after a teach (saturates at the cap). */
export function nextTeachCount(count: number): number {
  return Math.min(TYPE.teachMaxCount, count + 1)
}

// ------------------------------------------------------------------ //
// Wipe geometry (spec §4) — pure, so the sync can be unit-tested       //
// ------------------------------------------------------------------ //
//
// The outgoing title wipes out left→right starting at commit; the incoming title
// wipes in from t=wipeInStartProgress, finishing exactly at part-lock. Both return
// a clip-path inset fraction 0→1 (0 = fully clipped/hidden, 1 = fully shown), so a
// screenshot at any progress is deterministic and the transition is testable.

/** Outgoing title visibility 1→0 over the first `wipeMs` of the morph (left→right). */
export function wipeOutFraction(progress: number, lockMs: number): number {
  const wipeProgress = lockMs > 0 ? TYPE.wipeMs / lockMs : 1
  if (wipeProgress <= 0) return progress <= 0 ? 1 : 0
  return Math.max(0, Math.min(1, 1 - progress / wipeProgress))
}

/** Incoming title visibility 0→1 from `wipeInStartProgress`→1 (right→left). */
export function wipeInFraction(progress: number): number {
  const start = TYPE.wipeInStartProgress
  if (progress <= start) return 0
  return Math.max(0, Math.min(1, (progress - start) / (1 - start)))
}

// ------------------------------------------------------------------ //
// DOM layer — the only browser-touching code                          //
// ------------------------------------------------------------------ //

export interface TitleLayerOptions {
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null
  reducedMotion?: boolean
}

/**
 * The DOM title layer. Owns the upper-third numeral + lower-third title elements
 * and the teaching chevron; drives the wipe via inline clip-path so the whole
 * animation is CSS-transition-cheap and per-frame allocation-free.
 */
export class TitleLayer {
  readonly root: HTMLElement
  private readonly scrimEl: HTMLElement // floor-safe legibility wash under the home manifesto
  private readonly numeralEl: HTMLElement
  private readonly titleEl: HTMLElement // the wipe-clipped lower-third
  private readonly chevronEl: HTMLElement
  private readonly reducedMotion: boolean

  private pending: TitleModel | null = null
  private swapped = false // the pending model's text is already in the DOM (wipe-in phase)
  private current: TitleModel | null = null
  private lockMs: number = FEEL.morphDurationMs // the committed morph's duration (set at beginMorph)

  constructor(container: HTMLElement, private readonly opts: TitleLayerOptions = {}) {
    this.reducedMotion = opts.reducedMotion ?? false
    const doc = container.ownerDocument
    this.root = doc.createElement('div')
    this.root.className = 'sm-title-layer'
    if (this.reducedMotion) this.root.classList.add('is-reduced')
    // CSS animation durations sourced from the single constants file.
    this.root.style.setProperty('--sm-roll-ms', `${TYPE.numeralFlipMs}ms`)
    this.root.style.setProperty('--sm-chevron-ms', `${TYPE.chevronCycleMs}ms`)

    // A gentle bottom wash behind the home wordmark/manifesto so the long copy stays
    // legible over the bright monogram. Its colour is ≥ the luminance floor, so the
    // composited pixels remain ≥ floor by convex combination (never a below-floor halo,
    // the T4 dark-shadow lesson). Shown only in the SIGNATURE home state.
    this.scrimEl = doc.createElement('div')
    this.scrimEl.className = 'sm-title-scrim'
    this.scrimEl.setAttribute('aria-hidden', 'true')

    this.numeralEl = doc.createElement('div')
    this.numeralEl.className = 'sm-numeral'
    this.numeralEl.setAttribute('aria-hidden', 'true')
    this.numeralEl.textContent = formatNumeral(0) // "00 / 06" — rolls to 06 on arrival (spec §9)

    this.titleEl = doc.createElement('div')
    this.titleEl.className = 'sm-title'
    this.titleEl.setAttribute('aria-hidden', 'true') // the a11y mirror carries the real copy

    this.chevronEl = doc.createElement('div')
    this.chevronEl.className = 'sm-chevron'
    this.chevronEl.setAttribute('aria-hidden', 'true')
    this.chevronEl.textContent = '⌄'

    this.root.append(this.scrimEl, this.numeralEl, this.titleEl, this.chevronEl)
    container.appendChild(this.root)
  }

  /** Hide/show the whole title layer — the title is behind the sheet, so it fades out
   * while a sheet is open (spec §3 keeps the 3D view uncluttered). */
  setHidden(hidden: boolean): void {
    this.root.classList.toggle('is-hidden', hidden)
  }

  /** Seat a title with no wipe (boot seat, deep-link, DEV screenshot, reduced motion). */
  set(model: TitleModel): void {
    this.current = model
    this.pending = null
    this.swapped = false
    this.render(model)
    this.titleEl.style.clipPath = 'inset(0 0 0 0)'
    this.numeralEl.textContent = model.numeral
  }

  /** Commit: stash the destination model + the committed envelope duration and begin
   * the left→right wipe-out, driven per-frame by `progress` (spec §4). */
  beginMorph(model: TitleModel, lockMs: number): void {
    this.pending = model
    this.swapped = false
    this.lockMs = lockMs
    if (this.reducedMotion) this.set(model)
    // else the OLD title stays put; progress() drives the wipe deterministically.
  }

  /**
   * Drive the wipe from choreographer progress (spec §4): the outgoing title wipes out
   * left→right over the first TYPE.wipeMs; the pending title swaps in at
   * wipeInStartProgress and wipes in from the right, finishing exactly at lock. The
   * clip fractions come from the pure wipeOut/wipeInFraction helpers.
   */
  progress(p: number): void {
    if (!this.pending || this.reducedMotion) return
    // Roll the numeral at the midpoint (a quick flip via a class the CSS animates).
    if (!this.swapped && p >= 0.5) this.rollNumeral(this.pending.numeral)
    if (!this.swapped && p >= TYPE.wipeInStartProgress) {
      this.render(this.pending)
      this.swapped = true
    }
    if (!this.swapped) {
      const wo = wipeOutFraction(p, this.lockMs) // 1 (shown) → 0 (clipped)
      this.titleEl.style.clipPath = `inset(0 0 0 ${(1 - wo) * 100}%)`
    } else {
      const wi = wipeInFraction(p) // 0 (clipped) → 1 (shown)
      this.titleEl.style.clipPath = `inset(0 ${(1 - wi) * 100}% 0 0)`
    }
  }

  /** Lock: the title settles fully shown on the destination model (spec §4). */
  settle(model: TitleModel): void {
    this.current = model
    this.pending = null
    this.swapped = false
    this.render(model)
    this.titleEl.style.clipPath = 'inset(0 0 0 0)'
    this.rollNumeral(model.numeral)
  }

  private rollNumeral(text: string): void {
    if (this.numeralEl.textContent === text) return
    this.numeralEl.textContent = text
    if (this.reducedMotion) return
    this.numeralEl.classList.remove('is-rolling')
    void this.numeralEl.offsetWidth
    this.numeralEl.classList.add('is-rolling')
  }

  private render(model: TitleModel): void {
    const accent = '#' + model.accentHex.toString(16).padStart(6, '0')
    this.root.classList.toggle('is-home', model.kind === 'signature-home')
    if (model.kind === 'signature-home') {
      this.titleEl.classList.add('is-home')
      this.titleEl.innerHTML = ''
      const wordmark = this.el('div', 'sm-title__wordmark', model.wordmark)
      const manifesto = this.el('div', 'sm-title__manifesto')
      for (const line of model.manifestoLines) manifesto.appendChild(this.el('span', 'sm-title__manifesto-line', line))
      this.titleEl.append(wordmark, manifesto)
      return
    }
    this.titleEl.classList.remove('is-home')
    this.titleEl.innerHTML = ''
    const desig = this.el('div', 'sm-title__designation', model.designation)
    desig.style.color = accent
    const name = this.el('div', 'sm-title__name', model.name)
    this.titleEl.append(desig, name)
  }

  private el(tag: string, cls: string, text?: string): HTMLElement {
    const e = this.root.ownerDocument.createElement(tag)
    e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }

  // — Teaching chevron (spec §9): rise+fade twice, then never (localStorage-gated) — //

  /** Play the teaching chevron if it still has shows left. Returns whether it played. */
  teach(): boolean {
    if (this.reducedMotion) return false
    const count = this.readTeachCount()
    if (!shouldTeach(count)) return false
    this.writeTeachCount(nextTeachCount(count))
    window.setTimeout(() => {
      this.chevronEl.classList.remove('is-teaching')
      void this.chevronEl.offsetWidth
      this.chevronEl.classList.add('is-teaching')
      // Two pulses (the CSS animation runs 2 iterations), then drop the class so it
      // never lingers.
      window.setTimeout(() => this.chevronEl.classList.remove('is-teaching'), TYPE.chevronCycleMs * 2)
    }, TYPE.chevronDelayMs)
    return true
  }

  private readTeachCount(): number {
    const raw = this.opts.storage?.getItem(STORAGE.teachCount)
    const n = raw === null || raw === undefined ? 0 : Number(raw)
    return Number.isFinite(n) ? n : 0
  }

  private writeTeachCount(n: number): void {
    this.opts.storage?.setItem(STORAGE.teachCount, String(n))
  }
}
