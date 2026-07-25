import { describe, expect, it, vi } from 'vitest'
import { QualityManager } from './quality'
import { QUALITY, type QualityTier } from '../feel/constants'

const W = QUALITY.sampleWindowFrames
const fpsToDt = (fps: number) => 1000 / fps

/** Feed `frames` deltas of a constant fps; return how many times the tier changed. */
function feed(qm: QualityManager, fps: number, frames: number): number {
  const dt = fpsToDt(fps)
  let changes = 0
  for (let i = 0; i < frames; i++) if (qm.sample(dt)) changes++
  return changes
}

describe('QualityManager — fps-sampled tiers with hysteresis (spec §11)', () => {
  it('makes no decision before a full sample window has filled', () => {
    const qm = new QualityManager({ startTier: 2 })
    expect(feed(qm, 20 /* 20fps, far below downshift */, W - 1)).toBe(0)
    expect(qm.tier).toBe(2)
    // the window-completing frame triggers the drop
    expect(qm.sample(fpsToDt(20))).toBe(true)
    expect(qm.tier).toBe(1)
  })

  it('downshifts one tier when sustained fps is below the downshift threshold', () => {
    const qm = new QualityManager({ startTier: 2 })
    const changes = feed(qm, 30, W) // 33fps < 45
    expect(changes).toBe(1)
    expect(qm.tier).toBe(1)
  })

  it('upshifts one tier when sustained fps clears the upshift threshold', () => {
    const qm = new QualityManager({ startTier: 0 })
    const changes = feed(qm, 60, W) // 60fps > 57
    expect(changes).toBe(1)
    expect(qm.tier).toBe(1)
  })

  it('does NOT flap for fps inside the hysteresis band', () => {
    const qm = new QualityManager({ startTier: 1 })
    const bandFps = (QUALITY.downshiftFps + QUALITY.upshiftFps) / 2 // 51fps → between 45 and 57
    const changes = feed(qm, bandFps, W * 4)
    expect(changes).toBe(0)
    expect(qm.tier).toBe(1)
  })

  it('holds the new tier through the cooldown, then may shift again', () => {
    const qm = new QualityManager({ startTier: 2 })
    // First drop 2→1 after one window at 40fps (25ms · 60 = 1500ms elapsed).
    expect(feed(qm, 40, W)).toBe(1)
    expect(qm.tier).toBe(1)
    // A second full window (1500ms) still leaves ~500ms of the 2000ms cooldown,
    // so the count refills but the decision is suppressed — no second drop.
    expect(feed(qm, 40, W)).toBe(0)
    expect(qm.tier).toBe(1)
    // A third window burns the remaining cooldown; the next settled read drops 1→0.
    expect(feed(qm, 40, W)).toBe(1)
    expect(qm.tier).toBe(0)
  })

  it('never shifts past the tier bounds', () => {
    const top = new QualityManager({ startTier: 2 })
    feed(top, 120, W * 3)
    expect(top.tier).toBe(2)
    const bottom = new QualityManager({ startTier: 0 })
    feed(bottom, 5, W * 3)
    expect(bottom.tier).toBe(0)
  })

  it('fires onChange with the new tier and its render settings', () => {
    const onChange = vi.fn<(t: QualityTier, s: (typeof QUALITY.tiers)[QualityTier]) => void>()
    const qm = new QualityManager({ startTier: 2, onChange })
    feed(qm, 30, W)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(1, QUALITY.tiers[1])
  })

  it('maps the effective DPR through both the global cap and the tier cap', () => {
    const qm = new QualityManager({ startTier: 2 })
    expect(qm.effectiveDpr(3, 2)).toBe(2) // device 3, global cap 2, tier cap 2
    feed(qm, 30, W) // → tier 1 (dprCap 1.5)
    expect(qm.effectiveDpr(3, 2)).toBe(1.5)
    feed(qm, 30, W * 3) // → tier 0 (dprCap 1)
    expect(qm.tier).toBe(0)
    expect(qm.effectiveDpr(3, 2)).toBe(1)
  })
})
