/**
 * THE ARTIFACT — single source of truth for every tuning number.
 *
 * BINDING CONVENTION (reviewers reject violations): no logic module may contain
 * a magic feel/tuning/art number. Every gesture threshold, motion duration,
 * render parameter, studio colour and light value lives here with its authored
 * value, tuning range and a one-line meaning. Modules import from this file.
 *
 * Sections:
 *   FEEL     — gesture grammar + motion choreography (spec §4, §5, §8)
 *   RENDER   — renderer + post chain (spec §3 post, §11)
 *   STUDIO   — 4-layer environment + product light rig (spec §3)
 *   ACCENTS  — per-division accent hues (spec §2)
 *   QUALITY  — fps-sampled tier thresholds + per-tier settings (spec §11)
 *
 * Colours are stored as 0xRRGGBB integers (sRGB authored) unless noted.
 */

/* ------------------------------------------------------------------ *
 * FEEL — gesture grammar & motion choreography (spec §5 constant table)
 * Values are the design panel's; ranges are the safe tuning envelope.
 * ------------------------------------------------------------------ */
export const FEEL = {
  // — Tap classification (spec §5) —
  tapMaxMovementPx: 8, //         range 6–12 — pointer travel under which a release is a tap, not a drag
  tapMaxDurationMs: 250, //       range 200–320 — press duration under which a release is a tap
  tapIgnoreUntilMorphProgress: 0.8, // range 0.7–0.9 — below this morph progress a tap is ignored; at/above opens the destination sheet

  // — Axis lock (spec §5) —
  axisLockSlopPx: 10, //          range 8–14 — travel before the pointer session commits to an axis (also the setPointerCapture point — NEVER on pointerdown)
  axisLockVerticalBias: 1.25, //  range 1.15–1.4 — |dy| must exceed this × |dx| for vertical (navigation) to win; lock is irrevocable per pointer

  // — Swipe → next/prev form (spec §5) —
  swipeCommitDistancePx: 70, //   range 55–90 — vertical travel that commits a form change
  swipeCommitVelocityPxPerMs: 0.55, // range 0.45–0.7 — release flick speed that commits regardless of distance
  preTensionMaxProgress: 0.1, //  range 0.08–0.12 — max morph progress a sub-threshold scrub may reach (the tactile coupling cap; the committed morph continues from here)
  preTensionDragRangePx: 160, //  range 130–200 — finger travel mapped (sqrt-eased) across the pre-tension window
  refundDurationMs: 150, //       range 120–200 — sub-threshold release animates back to rest over this (state never teleports)

  // — Horizontal drag → object Y rotation (spec §5) —
  rotateGainDegPerPx: 0.35, //    range 0.25–0.45 — degrees of yaw per pixel of horizontal drag (1:1 feel)
  rotateInertiaDamping: 0.94, //  range 0.9–0.97 — per-frame fling damping, applied frame-rate-independently as pow(d, dt·60)
  rotateFlingMaxDegPerS: 540, //  range 360–720 — clamp on release fling angular velocity

  // — Morph choreography (spec §4) —
  morphDurationMs: 900, //        range 800–1000 — standard form-to-form morph wall-clock
  morphFastDurationMs: 450, //    range 380–520 — fast/re-target morph wall-clock
  partTweenDurationMs: 420, //    range 360–480 — per-part tween length inside the morph
  staggerWindowMs: 280, //        range 220–340 — spread of per-part start delays (core-out by tier)
  settleOvershootDeg: 1.5, //     range 1.0–2.0 — rotation-channel-only detent overshoot (position/scale arrive dead-on; nothing bounces)
  settleDurationMs: 90, //        range 70–120 — time for the overshoot to damp back to seated

  // — Pinch → overview "The Bench" (spec §5, §7) —
  pinchCommitScale: 1.3, //       range 1.25–1.4 — pinch-out factor that commits to overview
  pinchExitScale: 0.75, //        range 0.7–0.82 — pinch-in factor that exits overview
  pinchFastForwardMs: 120, //     range 90–160 — a mid-morph pinch fast-forwards the morph first (never explode a half-configured object)

  // — Device tilt parallax (spec §5, §8) —
  tiltGainDeg: 6, //              range 4–8 — max counter-tilt parallax; never drives navigation
  tiltDeadzoneDeg: 2, //          range 1–3 — tilt magnitude ignored before parallax responds
  tiltSmoothingLerp: 0.08, //     range 0.05–0.12 — per-frame lerp toward the target tilt

  // — Wheel / trackpad (spec §5) —
  wheelThresholdDeltaY: 120, //   range 90–160 — accumulated deltaY for one form step
  wheelLockoutMs: 400, //         range 300–500 — post-commit wheel lockout defeating inertial-scroll machine-gunning

  // — Idle: living machine (spec §8) —
  idleDriftDegPerS: 0.6, //       range 0.4–0.9 — idle yaw drift, direction inherited from last fling
  idleBreathePeriodS0: 7.3, //    range 6–9 — first incommensurate light-breathing sine period
  idleBreathePeriodS1: 11.9, //   range 10–14 — second incommensurate light-breathing sine period
  idleMicroActionIntervalMinS: 8, //  range 6–10 — min gap between single-part maintenance micro-actions
  idleMicroActionIntervalMaxS: 20, // range 16–26 — max gap between micro-actions (never overlapping)
  invitationDelayS: 30, //        range 25–40 — first-visit wait before the partial-morph invitation nudge

  // — Orbital ring (spec §6) —
  ringDetentDeg: 1.0, //          range 0.5–1.5 — ring seating detent overshoot
  ringOpacityIdle: 0.65, //       range 0.5–0.75 — ring opacity at idle
  ringOpacityGesture: 1.0, //     fixed 1.0 — ring opacity during active gesture
  ringOpacitySheet: 0.35, //      range 0.25–0.45 — ring opacity while a sheet is open

  // — Sheets & arrival (spec §9, §10) —
  sheetHeightVh: 55, //           range 50–62 — bottom-sheet height as viewport-height %
  sheetAnimMs: 320, //            range 260–380 — sheet open/close animation
  arrivalAssemblyMs: 1400, //     range 1200–1600 — first-visit part-assembly duration (the intro IS a morph)
} as const

/* ------------------------------------------------------------------ *
 * RENDER — renderer + post chain (spec §3 "Post chain", §11)
 * The coupled system: ACES 0.75 exposure, bloom that never touches metal,
 * one cheap grain+vignette final pass, hard luminance floor.
 * ------------------------------------------------------------------ */
export const RENDER = {
  toneMappingExposure: 0.75, //   range 0.68–0.82 — ACESFilmic exposure; debug "too dark" by raising fill+wall, NOT this
  maxPixelRatio: 2, //            fixed ≤2 — DPR cap (spec §11 budget)

  // — Camera (product rig) — moved out of main.ts (T6; carried "camera fov/z magic
  //   numbers into constants"). The fixed studio camera looks down the +Z axis at the
  //   object; the framing (fov × distance) sets 1u ≈ 60% of portrait viewport height.
  cameraFovDeg: 35, //            range 32–40 — vertical fov of the product camera
  cameraNear: 0.1, //             near plane
  cameraFar: 100, //              far plane (well past the wall at z=−10)
  cameraDistanceZ: 2.8, //        range 2.5–3.2 — camera distance on +Z from the object

  // — UnrealBloom (spec §3) — metal must NEVER bloom; only the emissive-seam family passes —
  // Enforced STRUCTURALLY by render layers (not by threshold alone): the bloom
  // composer renders ONLY objects tagged `bloomLayer`, so no matter how bright the
  // metal gets under the pinned KEY (int 2.2) on metalness-1.0 satin, it can never
  // reach the bloom pass. This is the spec §3 "selective emissive-only bloom via
  // layers" option — it keeps threshold/strength/radius/KEY at their binding
  // values while making "metal must never bloom" true by construction.
  bloomLayer: 1, //               render layer the emissive-seam meshes live on; the bloom composer renders only this layer
  bloomThreshold: 0.95, //        range 0.9–0.98 — luminance above which bloom applies (high = seams only)
  bloomStrength: 0.35, //         range 0.25–0.45 — bloom intensity; fix weak seams via emissiveIntensity, NOT this
  bloomRadius: 0.4, //            range 0.3–0.5 — bloom spread
  // The combine pass ADDS the bloom texture back over the full-scene HDR render, but
  // the emissive core already carries its own emission in that render — a factor of 1
  // double-counts it and CORTEX/ORRERY cores read hot (carried review finding). This
  // scales the additive bloom contribution so seams still glow without the core
  // blowing out; the emissive-only bloom discrimination stays structural.
  bloomCombineFactor: 0.6, //     range 0.5–0.75 — how much of the bloom texture is added back (defeats the additive double-count)

  // — Grain + vignette final pass (spec §3) —
  grainIntensity: 0.02, //        range 0.015–0.03 — film-grain amplitude (2%); killed on low tier
  grainHoldFrames: 3, //          range 2–4 — frames a grain pattern is held (per-frame grain shimmers on OLED)
  vignetteStrength: 0.35, //      range 0.25–0.45 — max corner darkening
  vignetteInner: 0.7, //          range 0.6–0.8 — normalised radius where vignette begins
  vignetteSoftness: 0.5, //       range 0.35–0.6 — vignette falloff width

  // — Hard luminance floor (spec §3 "no rendered pixel darker than #0A0C0E") —
  // Enforced as the last op of the final pass: out = max(out, floor). Guarantees
  // the darkest-pixel audit by construction; a +1 LSB epsilon guards renderer rounding.
  luminanceFloorHex: 0x0a0c0e, // fixed — audit asserts every rendered channel ≥ this
} as const

/* ------------------------------------------------------------------ *
 * STUDIO — 4-layer background + product light rig (spec §3)
 * Never a void: lit wall gradient, cyclorama floor, presence halo, grain.
 * ------------------------------------------------------------------ */
export const STUDIO = {
  // — Screen-space background rig —
  backdropDistance: 10, //        world units behind origin the background planes sit (well behind the object)
  // ACES @0.75 crushes the authored wall hexes near-black; this linear gain is
  // applied to background-layer colours so the wall survives tone mapping and
  // reads as a lit studio (spec debug rule: "too dark → raise wall, NOT exposure").
  backgroundLinearGain: 5.0, //   range 3–8 — tuned by screenshot; the floor clamp still guards the audit

  // — Layer 1: radial backdrop gradient wall (centred 50%x / 42%y) —
  backdropCoreHex: 0x1a1d22, //   core colour at gradient centre (reads as a lit studio wall)
  backdropMidHex: 0x111318, //    colour at 55% of the gradient radius
  backdropEdgeHex: 0x0b0d10, //   colour at the gradient edge (still ≥ luminance floor)
  backdropCenterX: 0.5, //        gradient centre X in screen fraction
  backdropCenterY: 0.42, //       gradient centre Y in screen fraction (biased above middle)
  backdropMidStop: 0.55, //       radius fraction at which the mid colour lands

  // — Layer 2: cyclorama floor band —
  floorHorizonY: 0.78, //         range 0.72–0.82 — screen-height fraction below which the floor band lives
  floorNearHex: 0x14171c, //      floor colour at the wall/floor seam
  floorFarHex: 0x0c0e11, //       floor colour at the bottom edge
  floorLightBoost: 1.6, //        range 1.2–2.0 — extra key-light pool on the cyclorama so the floor reads distinctly under ACES
  seamGlowHex: 0x1e2229, //       wall/floor seam glow-line colour
  seamGlowOpacity: 0.28, //       range 0.1–0.35 — seam glow opacity (spec baseline 0.12, boosted for the ×gain/ACES pipeline)
  contactShadowHex: 0x000000, //  baked contact-shadow blob colour
  // Strengthened (T6 carried review finding: "barely grounds the object"). The final
  // luminance-floor clamp (post.ts) guards the darkest-pixel audit, so a darker/wider
  // blob still cannot push a pixel below #0A0C0E — it just seats the object convincingly.
  contactShadowOpacity: 0.5, //   range 0.35–0.6 — contact-shadow darkness
  contactShadowWidth: 0.34, //    range 0.28–0.4 — contact-shadow blob width in screen fraction
  floorMirrorOpacity: 0.06, //    range 0.04–0.08 — mirrored floor hint (killed on low tier)

  // — Layer 3: presence halo (active accent wash behind the silhouette) —
  haloOpacity: 0.05, //           range 0.03–0.07 — accent wash opacity (one saturated hue, ≤5% of screen)
  haloWidth: 0.7, //              range 0.6–0.8 — halo width in screen fraction

  // — Engraved panel-line parallax detail (the "chamber" cue, adjudicated) —
  panelLineHex: 0x1c2027, //      engraved panel-line colour on the backdrop
  panelLineOpacity: 0.38, //      range 0.25–0.5 — panel-line contrast against the wall (kept faint; masked off the floor)
  panelLineParallaxPx: 14, //     range 8–20 — max panel-line shift under full tilt

  // — Palette (spec §3) — metals & text, referenced by materials/DOM —
  metalSatinAlloyHex: 0xc8ccd1, //  material A base
  metalGunmetalHex: 0x4a4f56, //    accent metal
  metalGraphiteHex: 0x23262b, //    material B base (anodized graphite)
  textPrimaryHex: 0xedf0f3, //      never pure white
  textSecondaryHex: 0xc6cbd2,
  textMutedHex: 0x8a9098,
  sheetSurfaceHex: 0x14161a, //     sheet surface (rendered at 94% opacity in the DOM)

  // — Product light rig (spec §3) — azimuth from +Z toward +X, elevation from horizon —
  lightDistance: 6, //            world units from origin the directional sources sit
  keyColorHex: 0xfff4e8, //       KEY — warm daylight
  keyIntensity: 2.2, //           KEY intensity (keep rim:key ≈ 1.4:2.2)
  keyAzimuthDeg: -45, //          KEY upper-left-front azimuth
  keyElevationDeg: 35, //         KEY elevation
  rimColorHex: 0xbfd6ff, //       RIM — cool; the daylight-legibility insurance (silhouette never merges with backdrop)
  rimIntensity: 1.4, //           RIM intensity
  rimAzimuthDeg: 135, //          RIM behind-right azimuth
  rimElevationDeg: -10, //        RIM below-equator elevation
  fillSkyHex: 0x2a3038, //        FILL hemisphere sky colour
  fillGroundHex: 0x14161a, //     FILL hemisphere ground colour
  fillIntensity: 0.5, //          FILL intensity
  practicalIntensity: 0.6, //     PRACTICAL point light inside the core (colour = active accent)
  practicalDistance: 3, //        PRACTICAL point light range
  practicalDecay: 2, //           PRACTICAL point light decay
} as const

/* ------------------------------------------------------------------ *
 * MATERIALS — the three PBR families (spec §3 "Materials — exactly 3").
 * BINDING single-source-of-truth: no art/tuning number may live in a logic
 * module. Every metalness / roughness / envMapIntensity / emissive value is
 * authored here; parts.ts imports and applies them (materials mutated, never
 * recreated). Base metal hexes reference the STUDIO palette above so a colour is
 * declared once; only family C carries its own near-black seam base.
 *
 * Family C is the ONLY family allowed past the bloom threshold (spec §3). Its
 * meshes are tagged RENDER.bloomLayer so the metal families A/B can never bloom.
 * ------------------------------------------------------------------ */
export const MATERIALS = {
  // A. Machined Satin Alloy (~70% of parts) — the hero metal.
  familyA: {
    baseHex: STUDIO.metalSatinAlloyHex, // #C8CCD1 (from the palette)
    metalness: 1.0, //            spec 1.0 — full metal
    roughness: 0.35, //           spec 0.35 base of the 0.28–0.45 window
    envMapIntensity: 1.0, //      spec nominal 1.0 (restored: selective bloom removed the reason to trim it)
    // Subtle per-kind roughness inside the spec window (0.28–0.45) so the
    // specular streak breaks differently across vane/spar/ring/rod/node without a
    // 4th family or per-instance shaders (spec §3 "subtle variation").
    roughnessByKind: {
      VANE: 0.3, //               hero blades — glossiest end of the 0.28–0.45 window so the long anisotropic streak reads (T6 specular story, §3)
      SPAR: 0.4,
      ROD: 0.38,
      RING: 0.36,
      NODE: 0.42,
    } as Record<'VANE' | 'SPAR' | 'ROD' | 'RING' | 'NODE', number>,
  },
  // B. Anodized Graphite (~25%) — chassis / joints.
  familyB: {
    baseHex: STUDIO.metalGraphiteHex, // #23262B (from the palette)
    metalness: 0.9, //            spec 0.9
    roughness: 0.55, //           spec 0.55
    envMapIntensity: 0.65, //     spec 0.65
  },
  // C. Emissive Seam (~5%) — seams / ring ticks / ink-drop. The ONLY family past
  // the bloom threshold; emissive = active accent, switched per form.
  familyC: {
    baseHex: 0x05070a, //         spec near-black seam base
    metalness: 0, //              spec 0
    roughness: 0.2, //            spec 0.2
    emissiveIntensity: 2.2, //    spec 2.2 — the only value allowed past the bloom threshold
  },
} as const

/* ------------------------------------------------------------------ *
 * ACCENTS — per-division accent hue (spec §2). Exactly one on screen at a time.
 * Emission + thin UI strokes only, never large albedo.
 * ------------------------------------------------------------------ */
export const ACCENTS = {
  compass: 0x5b8def, //   01 Consulting — Steel Blue
  stack: 0x8b7bff, //     02 Software Products — Violet
  cortex: 0x46e3ff, //    03 AI Systems — Ion Cyan (brand accent, flagship)
  turbine: 0xffb454, //   04 Hardware Innovation — Signal Amber
  orrery: 0x5be49b, //    05 R&D Lab — Lab Green
  signature: 0xeaf2f7, // 06 Home + Contact — Neutral
  sealCrimson: 0xe8455a, // 06 ink-drop + CTA strokes only — Seal Crimson
} as const

/* ------------------------------------------------------------------ *
 * CHOREO — morph choreography timing not in the §5 table (spec §4, §9).
 * The FEEL table pins the panel's feel numbers (stagger 280, partTween 420,
 * settle 90, morph 900/450, arrivalAssembly 1400, settleOvershoot 1.5°); this
 * section holds the derived/structural choreography constants the choreographer
 * needs that are NOT single scalars in that table — the per-tier stagger bases,
 * the radial term, the fast/arrival stagger windows, the single easing curve's
 * control points, and the scatter magnitudes. Kept out of FEEL so the §5-table
 * pin test stays exact; still the binding single source of truth (no magic
 * numbers in choreographer.ts).
 * ------------------------------------------------------------------ */
export const CHOREO = {
  // Core-out stagger base per structural tier, forward direction (spec §4).
  // delay = tierBase + normalizedRadialDistance × radialStaggerMs. Max forward
  // delay = 180 + 100 = 280 = FEEL.staggerWindowMs (the standard window). Backward
  // inverts the tier base (T0↔T2) and the radial term → outside-in.
  tierBaseMs: { T0: 0, T1: 90, T2: 180 } as Record<'T0' | 'T1' | 'T2', number>,
  radialStaggerMs: 100, //        normalizedRadialDistance × this, added to the tier base
  fastStaggerWindowMs: 120, //    spec §4 fast/re-target stagger window (delays compressed into this)
  arrivalStaggerWindowMs: 640, // spec §9 arrival: the standard tier stagger STRETCHED across the 1.4s assembly

  // The single easing curve everywhere (spec §4): cubic-bezier(0.2,0.8,0.15,1) —
  // hard attack, decisive deceleration, zero elastic. P0=(0,0), P3=(1,1) implied.
  bezier: { p1x: 0.2, p1y: 0.8, p2x: 0.15, p2y: 1.0 },

  // Deterministic scatter (spec §9 arrival / wrap): parts start just outside the
  // frame edges and fly in. arrivalScatterMarginU = how far past the frame.
  arrivalFrameHalfU: 0.85, //     half-frame bound the arrival scatter starts just outside (matches the in-frame extent the layouts respect)
  arrivalScatterMarginU: 0.6, //  distance outside the frame the arrival parts start from
  arrivalScatterSpreadU: 0.9, //  along-edge spread of the scattered start positions
  // Wrap 6→1 scatter-and-regather (spec §2): a radial bulge added mid-morph so all
  // parts fan out then re-gather; zero at progress 0 and 1 (seamless endpoints).
  wrapScatterAmountU: 0.35, //    peak radial bulge at mid-wrap
} as const

/* ------------------------------------------------------------------ *
 * RING — the orbital ring, the only persistent nav UI (spec §6).
 * In-scene machined torus + 6 division-hinted tick studs + a fixed reticle;
 * watch-bezel rotation seats the active tick at the reticle. Opacity states +
 * detent live in FEEL (ringOpacity*, ringDetentDeg); this section holds the
 * ring's geometry + behaviour constants. Binding single source of truth.
 * ------------------------------------------------------------------ */
export const RING = {
  tickCount: 6, //                six forms → six tick studs at 60°
  tickSpacingDeg: 60, //          360/6 — one form-step of bezel rotation
  // Tilt OPENS the ellipse so the ring reads as a watch bezel AROUND the object, not
  // two near-flat horizontal lines slicing the frame (T6 controller punch list §1). At
  // 52° the projected vertical extent is cos(52°)≈0.62 of the horizontal — an open
  // bezel — while sin(52°)≈0.79 of the radius still passes behind the object at top /
  // in front at bottom (occlusion diegetic). Kept in (45,90) per the constants pin.
  tiltDeg: 52, //                 range 48–60 — torus tilt: BEHIND at top / IN FRONT at bottom, open enough to read as a bezel (spec §6)
  reticleAngleDeg: 270, //        bezel-plane angle of the fixed reticle (near-bottom, thumb side)
  // ~76% viewport width projected (spec §6): the portrait frame is ≈0.81u wide at the
  // product framing, so a ⌀0.66u (r 0.33u) ring is ≈81% of it — a bezel around the
  // object, not a band 2.3× wider than the frame (the old r 0.92 = ⌀1.84u ran off both
  // edges as two stray lines; T6 controller punch list §1).
  radiusU: 0.33, //               range 0.30–0.40 — ring radius in object units (~76% viewport width projected)
  tubeU: 0.008, //                tube radius (~0.6% object height) — thin machined torus
  roughness: 0.25, //             brushed metal (spec §6)
  emissiveFloor: 0.15, //         neutral emissive floor — daylight-legible without bloom (spec §6)
  tickBaseLengthU: 0.03, //       radial length of an inactive tick stud (scaled to the smaller bezel)
  activeTickLengthScale: 1.4, //  active tick is 1.4× length + accent emissive (spec §6)
  activeTickEmissiveIntensity: 0.9, // active tick's accent emissive intensity (below the bloom threshold — the ring never blooms)
  tickWidthU: 0.014, //           tangential width of a tick stud
  tickHintAmount: 0.12, //        subtle per-tick length variation (division-hinted studs; never text — spec §6)
  scrubMaxDeg: 12, //             ≤12° proportional rotation during a pre-tension scrub (spec §6)
  // Arrival ring beat (spec §9): the ring is hidden through the assembly, then fades in
  // and performs ONE calibration spin that parks the active tick at the reticle. A full
  // turn (360°) starts and ends on the same seat — a clean "you are here" calibration.
  calibrateMs: 600, //            one 600ms calibration spin at arrival (spec §9)
  calibrateSpinDeg: 360, //       a full-turn calibration sweep, landing the tick at the reticle
  glowMs: 400, //                 traversed-arc glow after a morph ("you came from there", spec §6)
  glowPeakBoost: 0.9, //          accent emissive intensity of the traversed ARC segment at the glow peak (decays to 0 over glowMs; stays < family-C 2.2 so the ring never blooms)
  glowTubeScale: 1.8, //          traversed-arc tube fatness vs the torus tube, so the glowing segment reads as a band over the ring
  opacityRampMs: 150, //          idle/gesture/sheet opacity ramp — each transition takes this long regardless of span (spec §6)
  subTickCount: 4, //             ORRERY mint sub-ticks inside tick 05 (spec §2, §6)
  subTickSpreadDeg: 4, //         angular gap between adjacent ORRERY sub-ticks (±6° fan inside tick 05)
  subTickFormIndex: 5, //         sub-ticks appear only while ORRERY (form 05) is active
  colliderRadiusU: 0.11, //       invisible ≥44px tick hit-sphere radius on the raycast layer (spec §6)
  raycastLayer: 2, //             dedicated raycast layer for the tick colliders (0 default, 1 bloom)
} as const

/* ------------------------------------------------------------------ *
 * IDLE — the living machine's five layers (spec §8) — the tuning numbers
 * not already single scalars in the FEEL §5 table (drift rate, breathe periods,
 * micro-action interval, invitation delay all live in FEEL). Kept here so idle.ts
 * carries no magic numbers while the §5-table pin test stays exact.
 * ------------------------------------------------------------------ */
export const IDLE = {
  microActionMs: 600, //          each single-part maintenance action runs ~600ms (spec §8)
  driftCorrectionS: 20, //        slow blend toward the nearest best-face over ~20s (spec §8 layer 1)
  driftCorrectionMaxDegPerS: 2, // cap on the imperceptible best-face correction
  breatheKeyAmplitude: 0.07, //   ±7% key-light intensity breathing (spec §8 layer 2)
  breatheSeamAmplitude: 0.1, //   ±10% seam emissive pulse (spec §8 layer 2)
  breatheSeamHz: 0.2, //          seam pulse frequency (spec §8 layer 2)
  virtualTiltDeg: 2, //           virtual-tilt fallback amplitude (spec §5 — 2°, 13s)
  virtualTiltPeriodS: 13, //      virtual-tilt fallback period
  invitationPeakProgress: 0.15, // partial-morph peak of the first-visit invitation (spec §8 layer 5)
  invitationRingDeg: 10, //       ring rotation during the invitation nudge
  invitationSettleMs: 800, //     the invitation settles back over 800ms
  invitationMaxCount: 2, //       max invitations ever, per visitor (localStorage)
} as const

/* ------------------------------------------------------------------ *
 * NAV — orchestration numbers (spec §4, §5, §6, §7) not in the §5 table.
 * Gesture recognition thresholds themselves live in FEEL (§5 table); this
 * section holds the composition-brain tuning: how gestures compose onto the
 * choreographer/ring/camera. Kept out of FEEL so the §5-table pin stays exact;
 * still the binding single source of truth (no magic numbers in nav modules).
 * ------------------------------------------------------------------ */
export const NAV = {
  // — Tilt composition (spec §5, §6) —
  tiltRingMultiplier: 1.3, //     ring parallax is 1.3× the object tilt (spec §6)
  tiltOverviewScale: 0.5, //      tilt parallax halved inside the overview bench (spec §5)

  // — Accent hue crossfade (spec §3, §4) — outgoing→incoming over the MIDDLE 40% —
  hueCrossfadeStart: 0.3, //      morph progress at which the hue crossfade begins
  hueCrossfadeWindow: 0.4, //     crossfade spans this much progress (the middle 40%)

  // — Haptics (spec §4) — light at commit, medium at lock (navigator.vibrate) —
  hapticCommitMs: 10, //          light tick when a morph commits
  hapticLockMs: 20, //            medium tick when every part locks

  // — Sheet camera framing (spec §5) — raise the object ~18vh when a sheet opens —
  sheetRaiseVh: 0.18, //          fraction of viewport height the object rises under a sheet
  sheetRaiseMs: 320, //           camera raise/lower animation (matches FEEL.sheetAnimMs)

  // — ORRERY nested grammar (spec §2) —
  satelliteFocusScale: 1.6, //    a focused satellite scales 1.6× and swings front-centre
  satelliteCoreDim: 0.6, //       the reactor core dims to 60% (dims BY 40%) while a satellite is focused
  satelliteFocusMs: 320, //       satellite swing/scale animation (focus in / unfocus out)

  // — Tap press-ack (spec §5) — a momentary scale dip when the object is tapped —
  pressAckScale: 0.98, //         object dips to this scale on tap-down, springs back to 1
  pressAckMs: 120, //             press-ack scale dip → return duration

  // — Long two-finger press → overview (spec §7) — a held pinch with no scale change —
  longPressMs: 500, //            two fingers held still for this long open the bench
  longPressScaleSlop: 0.1, //     a pinch scale leaving 1±this disarms the long-press (it's a real pinch, not a hold)

  // — Resize / orientation (spec §5) — cancel the gesture, refund, reframe over —
  reframeMs: 300, //              the object framing re-settles over this after a resize

  // — Wheel accumulator (spec §5) — threshold + lockout live in FEEL; the decay does not —
  wheelDecayMs: 200, //           accumulator decays/refunds after this idle gap (spec §5)

  // — Release fling velocity sampling (spec §5) — the last 80ms of pointer history —
  velocityWindowMs: 80,

  // — Object special-tap colliders (spec §2 ORRERY satellites / SIGNATURE ink-drop) —
  objectHitLayer: 4, //           dedicated raycast layer for satellite / core / ink-drop hit-spheres
  satelliteHitRadiusU: 0.1, //    satellite / core / ink-drop hit-sphere radius (≥44pt at hero framing)
} as const

/* ------------------------------------------------------------------ *
 * BENCH — the exploded overview "The Bench" (spec §7). Ghost miniatures on a
 * portrait S-curve, dark-chrome fresnel shells, engraved measuring grid, the
 * ring unrolled into station studs. Feel/art tuning only (construction
 * proportions stay inline, per the T2/T3 precedent). Binding single source.
 * ------------------------------------------------------------------ */
export const BENCH = {
  miniScale: 0.3, //              each station form scaled to this fraction of the solid artifact (~26–30% viewport width)
  pathScaleX: 0.85, //            stretch the logo S-path X into the bench plane (keeps edge stations on-screen)
  pathScaleY: 1.2, //             stretch the logo S-path Y into the bench plane (portrait — the tall S, all six stations + labels on-screen)
  fresnelPower: 2.4, //           dark-chrome shell fresnel exponent (rim vs body)
  fresnelRimBoost: 1.5, //        accent-rim emissive strength on a ghost shell
  ghostBodyHex: 0x1a1e24, //      dark-chrome ghost body colour (reads dim next to the solid form)
  gridOpacity: 0.16, //           engraved measuring-grid opacity (fades in with the bench)
  gridDivisions: 9, //            measuring-grid line count across the backdrop
  backdropDimFactor: 0.5, //      background dims one stop when the bench opens (spec §7)
  fadeMs: 320, //                 bench fade-in / fade-out
  // Nameplate drop below its OWN station centre. Raised (T6 controller punch list §4:
  // nameplates overlapped their ghosts) so the label clears the ghost body — a ghost is
  // ~miniScale·1u ≈ 0.3u tall (±0.15u), so a 0.19u drop seats the label just under it,
  // still well above the next station (~0.25u further down).
  labelOffsetU: 0.19, //          nameplate drop below its OWN station centre — clears the ghost, reads as that form's
  studLengthU: 0.05, //           the unrolled ring's per-station tick studs
  // Station studs (the ring "unrolled into the path", spec §7). Dark, matte and small so
  // they read as subtle station ticks — NOT the bright solid satin balls that scattered
  // as white spheres between stations (T6 controller punch list §4). A per-station accent
  // emissive floor tints each to its division without a specular hotspot.
  studRadiusU: 0.012, //          station-tick stud radius (was ⌀0.05 satin — halved + matted)
  studColorHex: 0x2b3038, //      dark-chrome stud body (matches the ghost aesthetic)
  studMetalness: 0.4, //          low metalness → no bright specular pinpoint
  studRoughness: 0.62, //         matte enough to kill the white specular ball
  studEmissiveFloor: 0.5, //      subtle per-station accent emissive so the tick reads without blooming
  parallaxTiltDeg: 3.5, //        the bench gets 3–4° tilt parallax (spec §7)
  dragParallaxPerPx: 0.0016, //   overview horizontal drag → gentle bench parallax, tilt-units per px (spec §5)
  colliderRadiusU: 0.22, //       per-station ghost hit-sphere radius (≥44pt at bench framing)
  raycastLayer: 3, //             dedicated raycast layer for the ghost station colliders
} as const

/* ------------------------------------------------------------------ *
 * TYPE — lower-third title system + numeral flip counter + teaching glyph
 * (spec §2, §3, §4, §9). The title wipe/roll timing and the teach-glyph
 * lifecycle. Layout px (font sizes, offsets) live in style.css as construction
 * proportions; only behavioural timing/counts live here. Binding single source.
 * ------------------------------------------------------------------ */
export const TYPE = {
  wipeMs: 200, //                 old title wipes out left→right in 200ms, synced to the sweep (spec §4)
  wipeInStartProgress: 0.6, //    the new title wipes in from t=60% of the morph, finishing at part-lock (spec §4)
  numeralFlipMs: 220, //          index-numeral flip-counter roll duration ("03 / 06")
  chevronCycleMs: 900, //         teaching chevron rise+fade, one pulse (played twice — spec §9)
  chevronDelayMs: 400, //         beat after the arrival lock before the chevron teaches (~t=2.3s, spec §9)
  teachMaxCount: 2, //            teaching chevron shows at most twice ever, then never (spec §2, §9)
} as const

/* ------------------------------------------------------------------ *
 * SHEET — bottom-sheet behaviour (spec §5, §10). The 55vh height + open/close
 * timing live in FEEL (sheetHeightVh, sheetAnimMs); the sheet's surface/radius/
 * padding/grab-strip/blur are construction proportions in style.css. This holds
 * only the dismiss-guard thresholds + the cross-fade/dock timing. Binding source.
 * ------------------------------------------------------------------ */
export const SHEET = {
  dismissDistancePx: 120, //      grab-strip / overscroll-past-top drag past which the sheet dismisses (spec §5)
  dismissVelocityPxPerMs: 0.5, // release flick speed that dismisses regardless of distance (spec §5)
  crossfadeMs: 200, //            division cross-fade in place when a morph happens while the sheet is open (spec §5)
  inkDockMs: 420, //              the ink-drop node docking into the contact-sheet header (spec §2 diegetic dock)
} as const

/* ------------------------------------------------------------------ *
 * ARRIVAL — the intro-as-morph paths outside the standard envelope (spec §9).
 * The first-visit assembly duration is FEEL.arrivalAssemblyMs (1400); this holds
 * the return-visit compression + the reduced-motion fade. Binding single source.
 * ------------------------------------------------------------------ */
export const ARRIVAL = {
  returnAssemblyMs: 900, //       return-visit compressed assembly, localStorage-gated (spec §9)
  reducedFadeMs: 400, //          prefers-reduced-motion whole-scene fade-in, no choreography (spec §9)
} as const

/* ------------------------------------------------------------------ *
 * STORAGE — localStorage keys (spec §8, §9). Centralised so no module carries a
 * bare key string. The invitation-count key lives in idle.ts (its own concern).
 * ------------------------------------------------------------------ */
export const STORAGE = {
  visited: 'sm_v2_visited', //    set on first arrival → return visits compress the assembly (spec §9)
  teachCount: 'sm_v2_teach', //   teaching-chevron shows-count, capped at TYPE.teachMaxCount (spec §2, §9)
} as const

/* ------------------------------------------------------------------ *
 * QUALITY — fps-sampled tiers 0/1/2 with hysteresis (spec §11)
 * Tier 2 = full quality; degrade order as tiers drop: DPR → grain → floor
 * mirror hint → bloom. Hysteresis + cooldown prevent tier flapping.
 * ------------------------------------------------------------------ */
export interface QualityTierSettings {
  /** Device-pixel-ratio cap for this tier (still bounded by RENDER.maxPixelRatio). */
  dprCap: number
  /** Grain final-pass enabled. */
  grain: boolean
  /** 6% mirrored floor hint enabled. */
  floorMirror: boolean
  /** UnrealBloom enabled. */
  bloom: boolean
}

export const QUALITY = {
  startTier: 2, //                boot at full quality, degrade if fps can't hold
  sampleWindowFrames: 60, //      range 45–90 — frames averaged before a tier decision (~1s at 60fps)
  downshiftFps: 45, //            range 40–50 — sustained average below this drops a tier
  upshiftFps: 57, //              range 55–59 — sustained average above this raises a tier (gap = hysteresis band)
  changeCooldownMs: 2000, //      range 1500–3000 — settle time after any tier change before the next (anti-flap)

  // Per-tier render settings (degrade order: DPR, grain, floor mirror hint, bloom).
  tiers: {
    2: { dprCap: 2, grain: true, floorMirror: true, bloom: true },
    1: { dprCap: 1.5, grain: true, floorMirror: false, bloom: true },
    0: { dprCap: 1, grain: false, floorMirror: false, bloom: false },
  } as Record<0 | 1 | 2, QualityTierSettings>,
} as const

export type QualityTier = 0 | 1 | 2
