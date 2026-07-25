/**
 * Adaptive quality — fps-sampled tiers 0/1/2 with hysteresis (spec §11).
 *
 * Tier 2 is full quality; as sustained fps falls the tier drops and the render
 * pipeline sheds cost in this order (encoded in FEEL QUALITY.tiers):
 *   DPR → grain → floor mirror hint → bloom.
 *
 * Hysteresis is two-fold and prevents tier flapping:
 *   1. a gap between downshiftFps and upshiftFps (a value between the two does
 *      nothing);
 *   2. a cooldown + full-window refill after every change, so a decision is only
 *      ever made on a settled, freshly-sampled window.
 *
 * Zero per-frame allocation: the frame-delta window is a preallocated ring with
 * a running sum; `settings` returns the shared frozen tier record, never a new
 * object.
 */
import { QUALITY, type QualityTier, type QualityTierSettings } from '../feel/constants'

export interface QualityManagerOptions {
  /** Tier to boot at (default QUALITY.startTier). */
  startTier?: QualityTier
  /** Fired once per tier change with the new tier + its settings. */
  onChange?: (tier: QualityTier, settings: QualityTierSettings) => void
}

export class QualityManager {
  private _tier: QualityTier
  private readonly onChange?: (tier: QualityTier, settings: QualityTierSettings) => void

  // Ring buffer of frame deltas (ms) with a running sum — no per-frame alloc.
  private readonly buf: Float64Array
  private readonly window: number
  private idx = 0
  private count = 0
  private sum = 0
  private cooldownMs = 0

  constructor(opts: QualityManagerOptions = {}) {
    this._tier = opts.startTier ?? (QUALITY.startTier as QualityTier)
    this.onChange = opts.onChange
    this.window = QUALITY.sampleWindowFrames
    this.buf = new Float64Array(this.window)
  }

  get tier(): QualityTier {
    return this._tier
  }

  /** The active tier's render settings (shared frozen record — do not mutate). */
  get settings(): QualityTierSettings {
    return QUALITY.tiers[this._tier]
  }

  /** DPR to actually use: device ratio bounded by the global cap and the tier cap. */
  effectiveDpr(deviceDpr: number, maxPixelRatio: number): number {
    return Math.min(deviceDpr, maxPixelRatio, this.settings.dprCap)
  }

  /**
   * Feed one frame delta (ms). Returns true iff the tier changed this frame.
   * Call exactly once per rendered frame.
   */
  sample(dtMs: number): boolean {
    if (this.cooldownMs > 0) this.cooldownMs = Math.max(0, this.cooldownMs - dtMs)

    // Running-sum ring update.
    this.sum += dtMs - this.buf[this.idx]!
    this.buf[this.idx] = dtMs
    this.idx = (this.idx + 1) % this.window
    if (this.count < this.window) this.count++

    // Only decide on a full, settled window.
    if (this.count < this.window || this.cooldownMs > 0) return false

    const avgDt = this.sum / this.window
    const fps = avgDt > 0 ? 1000 / avgDt : Infinity

    let next: QualityTier = this._tier
    if (fps < QUALITY.downshiftFps && this._tier > 0) next = (this._tier - 1) as QualityTier
    else if (fps > QUALITY.upshiftFps && this._tier < 2) next = (this._tier + 1) as QualityTier

    if (next === this._tier) return false

    this._tier = next
    this.cooldownMs = QUALITY.changeCooldownMs
    this.resetWindow()
    this.onChange?.(next, this.settings)
    return true
  }

  private resetWindow(): void {
    this.buf.fill(0)
    this.idx = 0
    this.count = 0
    this.sum = 0
  }
}
