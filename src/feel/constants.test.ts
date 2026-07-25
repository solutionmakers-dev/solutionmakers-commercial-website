import { describe, expect, it } from 'vitest'
import { ACCENTS, BENCH, CHOREO, FEEL, IDLE, MATERIALS, QUALITY, RENDER, RING, STUDIO } from './constants'

describe('FEEL constants (spec §5 table — binding values)', () => {
  // The exact design-panel values; drift here changes the machine's feel and
  // must be a deliberate edit, so they are pinned.
  const expected: Record<keyof typeof FEEL, number> = {
    tapMaxMovementPx: 8,
    tapMaxDurationMs: 250,
    tapIgnoreUntilMorphProgress: 0.8,
    axisLockSlopPx: 10,
    axisLockVerticalBias: 1.25,
    swipeCommitDistancePx: 70,
    swipeCommitVelocityPxPerMs: 0.55,
    preTensionMaxProgress: 0.1,
    preTensionDragRangePx: 160,
    refundDurationMs: 150,
    rotateGainDegPerPx: 0.35,
    rotateInertiaDamping: 0.94,
    rotateFlingMaxDegPerS: 540,
    morphDurationMs: 900,
    morphFastDurationMs: 450,
    partTweenDurationMs: 420,
    staggerWindowMs: 280,
    settleOvershootDeg: 1.5,
    settleDurationMs: 90,
    pinchCommitScale: 1.3,
    pinchExitScale: 0.75,
    pinchFastForwardMs: 120,
    tiltGainDeg: 6,
    tiltDeadzoneDeg: 2,
    tiltSmoothingLerp: 0.08,
    wheelThresholdDeltaY: 120,
    wheelLockoutMs: 400,
    idleDriftDegPerS: 0.6,
    idleBreathePeriodS0: 7.3,
    idleBreathePeriodS1: 11.9,
    idleMicroActionIntervalMinS: 8,
    idleMicroActionIntervalMaxS: 20,
    invitationDelayS: 30,
    ringDetentDeg: 1.0,
    ringOpacityIdle: 0.65,
    ringOpacityGesture: 1.0,
    ringOpacitySheet: 0.35,
    sheetHeightVh: 55,
    sheetAnimMs: 320,
    arrivalAssemblyMs: 1400,
  }

  it('exports every section-5 constant with its authored value', () => {
    for (const [key, value] of Object.entries(expected)) {
      expect(FEEL[key as keyof typeof FEEL], key).toBe(value)
    }
  })

  it('exposes no keys beyond the section-5 table (no stray magic numbers hide here)', () => {
    expect(Object.keys(FEEL).sort()).toEqual(Object.keys(expected).sort())
  })

  it('encodes internally-consistent thresholds', () => {
    expect(FEEL.morphFastDurationMs).toBeLessThan(FEEL.morphDurationMs)
    expect(FEEL.idleMicroActionIntervalMinS).toBeLessThan(FEEL.idleMicroActionIntervalMaxS)
    expect(FEEL.pinchExitScale).toBeLessThan(1)
    expect(FEEL.pinchCommitScale).toBeGreaterThan(1)
    expect(FEEL.preTensionMaxProgress).toBeLessThan(FEEL.tapIgnoreUntilMorphProgress)
    // detent is a rotation-only overshoot; ring detent is even tighter
    expect(FEEL.ringDetentDeg).toBeLessThanOrEqual(FEEL.settleOvershootDeg)
  })
})

describe('RENDER constants (spec §3 post chain)', () => {
  it('pins the coupled ACES + bloom system', () => {
    expect(RENDER.toneMappingExposure).toBe(0.75)
    expect(RENDER.maxPixelRatio).toBe(2)
    expect(RENDER.bloomThreshold).toBe(0.95)
    expect(RENDER.bloomStrength).toBe(0.35)
    expect(RENDER.bloomRadius).toBe(0.4)
    expect(RENDER.grainIntensity).toBe(0.02)
    expect(RENDER.grainHoldFrames).toBe(3)
    expect(RENDER.vignetteStrength).toBe(0.35)
    expect(RENDER.vignetteInner).toBe(0.7)
    expect(RENDER.vignetteSoftness).toBe(0.5)
  })

  it('holds the hard luminance floor at #0A0C0E', () => {
    expect(RENDER.luminanceFloorHex).toBe(0x0a0c0e)
  })

  it('reserves a bloom render layer so metal is excluded by construction (spec §3)', () => {
    expect(RENDER.bloomLayer).toBeGreaterThanOrEqual(1) // layer 0 is the default scene layer
  })

  it('scales the additive bloom combine below 1 so the emissive core does not double-count (T6 review lever)', () => {
    // The core carries its own emission in the full-scene render; a factor of 1 would add
    // the bloom on top and the core reads hot. Must stay in (0,1] and non-trivially < 1.
    expect(RENDER.bloomCombineFactor).toBeGreaterThan(0)
    expect(RENDER.bloomCombineFactor).toBeLessThan(1)
  })

  it('holds the product camera framing (spec §11 — moved out of main.ts at T6)', () => {
    expect(RENDER.cameraFovDeg).toBeGreaterThan(0)
    expect(RENDER.cameraFovDeg).toBeLessThan(90)
    expect(RENDER.cameraDistanceZ).toBeGreaterThan(0)
    expect(RENDER.cameraNear).toBeGreaterThan(0)
    expect(RENDER.cameraFar).toBeGreaterThan(RENDER.cameraDistanceZ)
  })
})

describe('MATERIALS constants (spec §3 — the 3 PBR families, single source of truth)', () => {
  it('pins family A: full-metal satin at the spec base roughness + nominal envMap', () => {
    expect(MATERIALS.familyA.baseHex).toBe(STUDIO.metalSatinAlloyHex)
    expect(MATERIALS.familyA.metalness).toBe(1.0)
    expect(MATERIALS.familyA.roughness).toBe(0.35)
    expect(MATERIALS.familyA.envMapIntensity).toBe(1.0)
  })

  it('keeps every per-kind roughness inside the spec 0.28–0.45 window, with real variation', () => {
    const vals = Object.values(MATERIALS.familyA.roughnessByKind)
    for (const r of vals) {
      expect(r).toBeGreaterThanOrEqual(0.28)
      expect(r).toBeLessThanOrEqual(0.45)
    }
    expect(new Set(vals).size).toBeGreaterThan(1) // not all identical
  })

  it('pins family B (anodized graphite) and family C (emissive seam past the bloom threshold)', () => {
    expect(MATERIALS.familyB.baseHex).toBe(STUDIO.metalGraphiteHex)
    expect(MATERIALS.familyB.metalness).toBe(0.9)
    expect(MATERIALS.familyB.roughness).toBe(0.55)
    expect(MATERIALS.familyB.envMapIntensity).toBe(0.65)
    expect(MATERIALS.familyC.baseHex).toBe(0x05070a)
    expect(MATERIALS.familyC.metalness).toBe(0)
    expect(MATERIALS.familyC.roughness).toBe(0.2)
    expect(MATERIALS.familyC.emissiveIntensity).toBe(2.2)
  })
})

describe('STUDIO + ACCENTS constants (spec §2, §3)', () => {
  it('carries the light rig with the spec ratio rim:key ≈ 1.4:2.2', () => {
    expect(STUDIO.keyIntensity).toBe(2.2)
    expect(STUDIO.rimIntensity).toBe(1.4)
    expect(STUDIO.fillIntensity).toBe(0.5)
    expect(STUDIO.practicalIntensity).toBe(0.6)
    expect(STUDIO.keyColorHex).toBe(0xfff4e8)
    expect(STUDIO.rimColorHex).toBe(0xbfd6ff)
  })

  it('names the six division accents + the seal crimson', () => {
    expect(ACCENTS.compass).toBe(0x5b8def)
    expect(ACCENTS.stack).toBe(0x8b7bff)
    expect(ACCENTS.cortex).toBe(0x46e3ff)
    expect(ACCENTS.turbine).toBe(0xffb454)
    expect(ACCENTS.orrery).toBe(0x5be49b)
    expect(ACCENTS.signature).toBe(0xeaf2f7)
    expect(ACCENTS.sealCrimson).toBe(0xe8455a)
  })
})

describe('CHOREO constants (spec §4/§9 — choreography numbers outside the §5 table)', () => {
  it('derives the standard stagger window from the tier base + radial term', () => {
    // The max forward raw delay must equal FEEL.staggerWindowMs so the standard
    // envelope's stagger window is exactly the panel's 280ms.
    expect(CHOREO.tierBaseMs.T2 + CHOREO.radialStaggerMs).toBe(FEEL.staggerWindowMs)
  })

  it('orders the tier bases core-out (T0 < T1 < T2) with an even 90ms step', () => {
    expect(CHOREO.tierBaseMs.T0).toBe(0)
    expect(CHOREO.tierBaseMs.T1).toBe(90)
    expect(CHOREO.tierBaseMs.T2).toBe(180)
    expect(CHOREO.tierBaseMs.T1 - CHOREO.tierBaseMs.T0).toBe(CHOREO.tierBaseMs.T2 - CHOREO.tierBaseMs.T1)
  })

  it('pins the single easing curve control points cubic-bezier(0.2,0.8,0.15,1)', () => {
    expect(CHOREO.bezier).toEqual({ p1x: 0.2, p1y: 0.8, p2x: 0.15, p2y: 1.0 })
  })

  it('holds the fast + arrival stagger windows and the scatter magnitudes', () => {
    expect(CHOREO.fastStaggerWindowMs).toBeLessThan(FEEL.staggerWindowMs)
    expect(CHOREO.arrivalStaggerWindowMs).toBeGreaterThan(FEEL.staggerWindowMs) // stretched across 1.4s
    expect(CHOREO.arrivalFrameHalfU).toBeGreaterThan(0)
    expect(CHOREO.arrivalScatterMarginU).toBeGreaterThan(0)
    expect(CHOREO.wrapScatterAmountU).toBeGreaterThan(0)
  })
})

describe('RING constants (spec §6 — the orbital ring geometry + behaviour)', () => {
  it('lays out six ticks 60° apart on a torus tilted so it passes behind then in front', () => {
    expect(RING.tickCount).toBe(6)
    expect(RING.tickSpacingDeg).toBe(360 / RING.tickCount)
    expect(RING.tiltDeg).toBeGreaterThan(45)
    expect(RING.tiltDeg).toBeLessThan(90)
  })

  it('keeps a daylight-legible emissive floor (0.15) and an active tick that does NOT bloom', () => {
    expect(RING.emissiveFloor).toBe(0.15)
    // Active tick emissive must stay below the family-C emissive intensity (which is
    // the only thing allowed past the bloom threshold) — the ring never blooms.
    expect(RING.activeTickEmissiveIntensity).toBeLessThan(MATERIALS.familyC.emissiveIntensity)
    expect(RING.activeTickLengthScale).toBe(1.4)
  })

  it('caps the scrub rotation, ORRERY sub-ticks and the collider layer', () => {
    expect(RING.scrubMaxDeg).toBeLessThanOrEqual(12)
    expect(RING.subTickCount).toBe(4)
    expect(RING.subTickFormIndex).toBe(5) // ORRERY
    expect(RING.raycastLayer).toBeGreaterThanOrEqual(1)
    expect(RING.raycastLayer).not.toBe(RENDER.bloomLayer) // dedicated, distinct from bloom
  })

  it('carries the arrival calibration beat: one full-turn spin (spec §9)', () => {
    expect(RING.calibrateMs).toBeGreaterThan(0)
    // A full turn lands the active tick back at the reticle — a clean calibration sweep.
    expect(RING.calibrateSpinDeg % 360).toBe(0)
    expect(RING.calibrateSpinDeg).toBeGreaterThan(0)
  })
})

describe('BENCH constants (spec §7 — the overview reads schematic, T6 punch list §4)', () => {
  it('makes the station studs dark + matte so they never read as bright solid satin balls', () => {
    expect(BENCH.studMetalness).toBeLessThan(1) // not the old full-metal satin ball
    expect(BENCH.studRoughness).toBeGreaterThan(0.4) // matte enough to kill the specular pinpoint
    expect(BENCH.studRadiusU).toBeGreaterThan(0)
    expect(BENCH.studEmissiveFloor).toBeGreaterThan(0) // a subtle per-station accent, still not blooming
  })

  it('drops each nameplate clear of its own ghost body', () => {
    // A ghost is ~miniScale·1u tall (±~0.15u); the label must drop past that half-height.
    expect(BENCH.labelOffsetU).toBeGreaterThan(BENCH.miniScale * 0.5)
  })
})

describe('IDLE constants (spec §8 — the living machine numbers outside the §5 table)', () => {
  it('runs each micro-action ~600ms and breathes the light within ±7% / ±10%', () => {
    expect(IDLE.microActionMs).toBe(600)
    expect(IDLE.breatheKeyAmplitude).toBeCloseTo(0.07, 6)
    expect(IDLE.breatheSeamAmplitude).toBeCloseTo(0.1, 6)
  })

  it('caps the invitation at two and only-form-05 flourishes', () => {
    expect(IDLE.invitationMaxCount).toBe(2)
    expect(IDLE.invitationPeakProgress).toBeGreaterThan(FEEL.preTensionMaxProgress) // a fuller preview than a scrub
    expect(IDLE.driftCorrectionMaxDegPerS).toBeLessThanOrEqual(2) // imperceptible best-face pull
  })
})

describe('QUALITY tiers (spec §11)', () => {
  it('boots at the top tier and keeps a hysteresis band between shifts', () => {
    expect(QUALITY.startTier).toBe(2)
    expect(QUALITY.downshiftFps).toBeLessThan(QUALITY.upshiftFps)
  })

  it('degrades in the spec order: DPR, grain, floor mirror, bloom', () => {
    const t2 = QUALITY.tiers[2]
    const t1 = QUALITY.tiers[1]
    const t0 = QUALITY.tiers[0]
    // DPR is monotonic non-increasing as the tier falls
    expect(t2.dprCap).toBeGreaterThanOrEqual(t1.dprCap)
    expect(t1.dprCap).toBeGreaterThanOrEqual(t0.dprCap)
    // full quality at the top, everything shed at the bottom
    expect(t2).toMatchObject({ grain: true, floorMirror: true, bloom: true })
    expect(t0).toMatchObject({ grain: false, floorMirror: false, bloom: false })
    // the middle tier has already dropped the floor mirror hint but keeps grain+bloom
    expect(t1.floorMirror).toBe(false)
    expect(t1.grain).toBe(true)
    expect(t1.bloom).toBe(true)
  })
})
