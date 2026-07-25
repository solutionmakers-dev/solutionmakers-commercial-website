/**
 * Navigation state machine (spec §5, §7).
 *
 * Five modes gate which gestures do what:
 *   • arrival    — the boot assembly is running (early input re-targets, never locks out)
 *   • idle       — seated on a form, the living machine idles (carries formIndex)
 *   • morphing   — the object is reconfiguring toward `target`
 *   • sheetOpen  — a division sheet is docked (the object still morphs underneath)
 *   • overview   — the exploded "Bench" map is open (history state pushed; Back exits)
 *
 * A single legal-transition table is the source of truth; every intent method routes
 * through it and an illegal call is a SILENT no-op returning `false` (the v1 pattern —
 * callers never crash on a stray gesture, they just get told it did nothing). State
 * never teleports: the orchestrator animates every accepted transition.
 *
 * Pure + WebGL/DOM-free: history is delivered through an injected `pushHistory`
 * callback (the orchestrator wires it to window.history and Back→exitOverview), so the
 * whole machine is driven and asserted directly under the node test environment.
 */

export type NavMode = 'arrival' | 'idle' | 'morphing' | 'sheetOpen' | 'overview'

/** Target modes reachable from each mode (binding transition table). */
export const LEGAL_TRANSITIONS: Record<NavMode, readonly NavMode[]> = {
  arrival: ['idle', 'morphing'], //          lock the assembly, or an early swipe re-targets
  idle: ['morphing', 'sheetOpen', 'overview'],
  morphing: ['morphing', 'idle', 'sheetOpen', 'overview'], // retarget · lock · tap≥80% · pinch
  sheetOpen: ['idle', 'sheetOpen'], //       close, or reform under the open sheet
  overview: ['idle', 'morphing'], //         exit, or select a ghost (streaming morph)
} as const

export interface NavStateDeps {
  /** Push a history entry when the overview opens (Back then exits). */
  pushHistory?(): void
}

export class NavState {
  private _mode: NavMode = 'arrival'
  /** The current / destination form index (1..6). Advances instantly on navigate —
   * indicator = target, object = journey (spec §4). */
  formIndex: number
  /** The form whose sheet is docked (sheetOpen only). */
  sheetForm: number | null = null
  /** True while a ghost-select streaming morph is exiting the overview (spec §7). */
  streamingFromOverview = false

  private readonly deps: NavStateDeps

  constructor(startForm = 6, deps: NavStateDeps = {}) {
    this.formIndex = startForm
    this.deps = deps
  }

  /** Hard-reset to a clean idle seat on `form` (boot / deep-link / a snap seatForm).
   * Bypasses the transition guards deliberately — this is a re-seat, not a gesture. */
  hardReset(form: number): void {
    this._mode = 'idle'
    this.formIndex = form
    this.sheetForm = null
    this.streamingFromOverview = false
  }

  get mode(): NavMode {
    return this._mode
  }
  get isOverview(): boolean {
    return this._mode === 'overview'
  }
  get isSheetOpen(): boolean {
    return this._mode === 'sheetOpen'
  }
  get isMorphing(): boolean {
    return this._mode === 'morphing'
  }

  /** Core guard — the ONLY place `_mode` changes. Illegal → false, no-op. */
  private go(next: NavMode): boolean {
    if (!LEGAL_TRANSITIONS[this._mode].includes(next)) return false
    this._mode = next
    return true
  }

  // ------------------------------------------------------------------ //
  // Intents (each returns success; an illegal call is a silent no-op)   //
  // ------------------------------------------------------------------ //

  /** Arrival assembly finished → idle on the home form. */
  lockArrival(): boolean {
    if (this._mode !== 'arrival') return false
    return this.go('idle')
  }

  /** Begin a morph toward `target` (swipe / jump / early-arrival re-target / overview
   * select). The indicator advances instantly; the object journeys. */
  navigate(target: number, opts: { streaming?: boolean } = {}): boolean {
    const fromOverview = this._mode === 'overview'
    if (!this.go('morphing')) return false
    this.formIndex = target
    this.streamingFromOverview = opts.streaming ?? fromOverview
    return true
  }

  /** Every part seated → idle. */
  lockMorph(): boolean {
    if (this._mode !== 'morphing') return false
    const ok = this.go('idle')
    if (ok) this.streamingFromOverview = false
    return ok
  }

  /** Open a division sheet (tap object idle, or tap ≥80% of a morph on its
   * destination). */
  openSheet(form: number): boolean {
    if (!this.go('sheetOpen')) return false
    this.sheetForm = form
    this.formIndex = form
    return true
  }

  /** Dismiss the sheet → idle. */
  closeSheet(): boolean {
    if (this._mode !== 'sheetOpen') return false
    if (!this.go('idle')) return false
    this.sheetForm = null
    return true
  }

  /** Swipe under an open sheet: the object morphs but the sheet stays docked and its
   * content cross-fades in place (spec §5) — mode stays sheetOpen. */
  reformInSheet(target: number): boolean {
    if (this._mode !== 'sheetOpen') return false
    this.go('sheetOpen') // self-transition (legal), keeps the sheet docked
    this.formIndex = target
    this.sheetForm = target
    return true
  }

  /** Open the exploded overview bench (pinch-out / M / Ctrl+wheel). Pushes history. */
  enterOverview(): boolean {
    if (!this.go('overview')) return false
    this.deps.pushHistory?.()
    return true
  }

  /** Exit the overview (pinch-in / tap current / Back). */
  exitOverview(): boolean {
    if (this._mode !== 'overview') return false
    return this.go('idle')
  }

  /** Select a ghost in the overview → the parts stream into that station (a morph),
   * then the camera recenters. */
  selectOverview(target: number): boolean {
    if (this._mode !== 'overview') return false
    return this.navigate(target, { streaming: true })
  }
}
