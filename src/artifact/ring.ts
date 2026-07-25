/**
 * The orbital ring — the only persistent navigation UI (spec §6).
 *
 * A thin machined torus tilted ~68° so it passes BEHIND the object at the top and
 * IN FRONT at the bottom (occlusion is diegetic — the object writes depth, the ring
 * tests against it). Six division-hinted tick studs sit on a rotating "bezel"; a
 * fixed reticle bracket marks the near-bottom (thumb side). Watch-bezel logic seats
 * the active tick at the reticle: a morph rotates the bezel 60° per form-step (same
 * easing + a 1° detent, arriving on the lock frame); a multi-step jump sweeps through
 * the intermediate ticks because the bezel angle is a continuous accumulator.
 *
 * The tilt sign is load-bearing: `root.rotation.x = −tilt` maps the ring's local +Y
 * (its TOP arc) to world −z (AWAY from the +z camera → drawn BEHIND the object) and
 * local −Y (the BOTTOM arc, where the reticle sits) to world +z (toward the camera →
 * drawn IN FRONT). Getting the sign wrong flips the occlusion and parks the reticle
 * on the far side (spec §6, T3 review round 1 blocking finding).
 *
 * Behaviours (spec §6):
 *   • bezel rotation coupled to the choreographer envelope (arrives at lock)
 *   • pre-tension scrub rotates ≤12° proportionally and refunds with the parts
 *   • opacity states 0.65 idle / 1.0 gesture / 0.35 sheet — each ramp takes 150ms
 *     regardless of span (fixed DURATION, not fixed rate)
 *   • the active tick is 1.4× length with accent emissive; the rest hold the 0.15
 *     emissive floor (daylight-legible without bloom — the ring never blooms)
 *   • invisible ≥44px tick colliders on a dedicated raycast layer
 *   • a 400ms accent glow of the TRAVERSED ARC after a morph ("you came from
 *     there") — a real arc segment from the previous seat to the new seat, not a
 *     whole-torus pulse (spec §6, T3 review round 1 blocking finding)
 *   • ORRERY grows 4 mint sub-ticks inside tick 05
 *   • the ring never displays text
 *
 * Draw-call budget: torus (1) + one InstancedMesh carrying the 6 ticks + 4 sub-ticks
 * — the active tick is instance (activeForm−1) scaled 1.4× with a per-instance
 * emissive attribute, so it needs NO separate mesh (1) + the reticle (1) = 3 visible
 * meshes at rest. The traversed-arc glow mesh is `visible=false` except during the
 * 400ms post-morph window (0 draw calls at rest, +1 transient). The collider
 * InstancedMesh is `visible=false` (0 draw calls, still raycastable).
 *
 * WebGL-free construction (pure Three data) — the angle math + state are driven and
 * asserted directly under jsdom; only rendering needs a GL context.
 */
import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  type Raycaster,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { ease } from './choreographer'
import { FEEL, RING, STUDIO } from '../feel/constants'

const DEG = Math.PI / 180

export type RingOpacityState = 'idle' | 'gesture' | 'sheet'
export type RingDirection = 1 | -1

// Module-scope scratch — zero per-frame allocation.
const _m = new Matrix4()
const _pos = new Vector3()
const _quat = new Quaternion()
const _scl = new Vector3()
const _zAxis = new Vector3(0, 0, 1) // tick studs orient about the ring-plane normal
const _col = new Color() // scratch for per-instance emissive writes

function opacityForState(s: RingOpacityState): number {
  return s === 'gesture' ? FEEL.ringOpacityGesture : s === 'sheet' ? FEEL.ringOpacitySheet : FEEL.ringOpacityIdle
}

/** 1-based active form for a given bezel angle (inverse of the seat formula). */
export function activeFormForAngle(bezelDeg: number): number {
  const idx = Math.round((RING.reticleAngleDeg - bezelDeg) / RING.tickSpacingDeg)
  return (((idx % RING.tickCount) + RING.tickCount) % RING.tickCount) + 1
}

/** Canonical rest bezel angle that seats form `f` (1..6) at the reticle. */
export function seatAngleFor(f: number): number {
  return RING.reticleAngleDeg - (f - 1) * RING.tickSpacingDeg
}

export class OrbitalRing {
  readonly root = new Group()
  private readonly bezel = new Group()

  private readonly torus: Mesh
  private readonly ticks: InstancedMesh // 6 studs + 4 ORRERY sub-ticks (active tick folded in)
  private readonly reticle: InstancedMesh
  private readonly colliders: InstancedMesh
  private readonly arcGlow: Mesh // traversed-arc glow segment (visible only during the glow)

  private readonly torusMat: MeshStandardMaterial
  private readonly tickMat: MeshStandardMaterial
  private readonly reticleMat: MeshStandardMaterial
  private readonly arcMat: MeshStandardMaterial

  private readonly tickEmissive: InstancedBufferAttribute // per-instance emissive radiance (linear)
  /** Prebuilt arc geometries indexed by step count (1..tickCount−1). */
  private readonly arcGeos: TorusGeometry[] = []

  // — Bezel rotation state (degrees; a free accumulator so jumps/wrap stay continuous) —
  bezelCurrentDeg: number
  bezelTargetDeg: number
  activeForm: number
  private bezelStartDeg: number
  private morphDurationMs: number = FEEL.morphDurationMs
  private morphElapsedMs = 0
  private morphing = false
  private motionSettleMs: number = FEEL.settleDurationMs // detent settle window; 0 for refund/nudge (nothing bounces on a cancel)
  private fireGlowOnLock = false // only a real morph fires the traversed-arc glow, never a refund
  private seatedBezelDeg: number // the seated angle a scrub departs from / refunds to

  // — Pending traversed-arc parameters (computed at morphTo, applied at lock) —
  private pendingGlowSteps = 1
  private pendingGlowStartDeg = 0

  // — Opacity ramp (fixed DURATION: every transition takes opacityRampMs) —
  private opacity: number
  private opacityTarget: number
  private opacityRampSpan = 0

  // — Traversed-arc glow (accent pulse, 400ms decay) —
  private glow = 0

  private accent = new Color(STUDIO.textPrimaryHex)
  private readonly neutralEmissive = new Color(STUDIO.textPrimaryHex)

  subTicksVisible = false

  constructor(startForm = 6) {
    this.root.name = 'orbitalRing'
    this.bezel.name = 'ringBezel'
    // Tilt so the TOP arc goes behind (world −z) and the BOTTOM arc (+ reticle) in
    // front (world +z). NEGATIVE tilt — see the class doc for the sign derivation.
    this.root.rotation.x = -RING.tiltDeg * DEG

    this.bezelCurrentDeg = seatAngleFor(startForm)
    this.bezelTargetDeg = this.bezelCurrentDeg
    this.bezelStartDeg = this.bezelCurrentDeg
    this.seatedBezelDeg = this.bezelCurrentDeg
    this.activeForm = startForm
    this.subTicksVisible = startForm === RING.subTickFormIndex
    this.opacity = FEEL.ringOpacityIdle
    this.opacityTarget = FEEL.ringOpacityIdle

    // — Machined torus (static; symmetric, so it does not rotate) —
    this.torusMat = new MeshStandardMaterial({
      color: STUDIO.metalSatinAlloyHex,
      metalness: 1.0,
      roughness: RING.roughness,
      emissive: this.neutralEmissive.clone(),
      emissiveIntensity: RING.emissiveFloor,
      transparent: true,
      opacity: this.opacity,
    })
    this.torus = new Mesh(new TorusGeometry(RING.radiusU, RING.tubeU, 12, 96), this.torusMat)
    this.torus.name = 'ringTorus'
    this.torus.frustumCulled = false
    this.root.add(this.torus)

    // — Tick studs (division-hinted) + ORRERY sub-ticks + the folded active tick,
    //   one InstancedMesh on the bezel. Per-instance emissive is injected via an
    //   InstancedBufferAttribute + onBeforeCompile so the active tick glows the
    //   accent while every other stud holds the neutral 0.15 floor — no separate
    //   active-tick mesh, no extra draw call. —
    this.tickMat = new MeshStandardMaterial({
      color: STUDIO.metalSatinAlloyHex,
      metalness: 1.0,
      roughness: RING.roughness,
      emissive: this.neutralEmissive.clone(), // fallback if the shader patch ever fails to match
      emissiveIntensity: RING.emissiveFloor,
      transparent: true,
      opacity: this.opacity,
    })
    this.tickMat.onBeforeCompile = (shader: { vertexShader: string; fragmentShader: string }) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aEmissive;\nvarying vec3 vEmissiveInst;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvEmissiveInst = aEmissive;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vEmissiveInst;')
        .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = vEmissiveInst;')
    }
    const tickCount = RING.tickCount + RING.subTickCount
    const tickGeo = new BoxGeometry(RING.tickWidthU, RING.tickBaseLengthU, RING.tubeU * 3)
    this.tickEmissive = new InstancedBufferAttribute(new Float32Array(tickCount * 3), 3)
    this.tickEmissive.setUsage(DynamicDrawUsage)
    tickGeo.setAttribute('aEmissive', this.tickEmissive)
    this.ticks = new InstancedMesh(tickGeo, this.tickMat, tickCount)
    this.ticks.name = 'ringTicks'
    this.ticks.frustumCulled = false
    this.seatTickInstances()
    this.refreshTickEmissive()
    this.bezel.add(this.ticks)

    // — Fixed reticle bracket at the near-bottom (two studs flanking the reticle) —
    this.reticleMat = new MeshStandardMaterial({
      color: STUDIO.metalGunmetalHex,
      metalness: 1.0,
      roughness: RING.roughness,
      emissive: this.neutralEmissive.clone(),
      emissiveIntensity: RING.emissiveFloor,
      transparent: true,
      opacity: this.opacity,
    })
    const bracketGeo = new BoxGeometry(RING.tickWidthU * 0.6, RING.tickBaseLengthU * 1.7, RING.tubeU * 4)
    this.reticle = new InstancedMesh(bracketGeo, this.reticleMat, 2)
    this.reticle.name = 'ringReticle'
    this.reticle.frustumCulled = false
    this.seatReticle()
    this.root.add(this.reticle) // on the tilted ring, NOT the rotating bezel

    // — Traversed-arc glow segment. Prebuild one arc geometry per possible step
    //   count so a glow never allocates a geometry at runtime; it rides the bezel
    //   and is invisible except during the 400ms post-morph window. —
    this.arcMat = new MeshStandardMaterial({
      color: STUDIO.metalSatinAlloyHex,
      metalness: 1.0,
      roughness: RING.roughness,
      emissive: this.accent.clone(),
      emissiveIntensity: 0,
      transparent: true,
      opacity: this.opacity,
    })
    for (let step = 1; step < RING.tickCount; step++) {
      const spanRad = step * RING.tickSpacingDeg * DEG
      const tubular = Math.max(6, Math.round((step * RING.tickSpacingDeg) / 6))
      this.arcGeos[step] = new TorusGeometry(RING.radiusU, RING.tubeU * RING.glowTubeScale, 6, tubular, spanRad)
    }
    this.arcGlow = new Mesh(this.arcGeos[1], this.arcMat)
    this.arcGlow.name = 'ringArcGlow'
    this.arcGlow.frustumCulled = false
    this.arcGlow.visible = false
    this.bezel.add(this.arcGlow)

    // — Invisible ≥44px tick colliders on the dedicated raycast layer —
    const colliderGeo = new SphereGeometry(RING.colliderRadiusU, 6, 4)
    this.colliders = new InstancedMesh(colliderGeo, new MeshStandardMaterial(), RING.tickCount)
    this.colliders.name = 'ringColliders'
    this.colliders.visible = false // 0 draw calls; still raycastable
    this.colliders.layers.set(RING.raycastLayer)
    this.seatColliders()
    this.bezel.add(this.colliders)

    this.root.add(this.bezel)
    this.applyBezel()
  }

  // ------------------------------------------------------------------ //
  // Instance seating                                                   //
  // ------------------------------------------------------------------ //

  private tickAngleDeg(i: number): number {
    return i * RING.tickSpacingDeg
  }

  /** Seat every tick + sub-tick instance MATRIX (active tick scaled 1.4×; sub-ticks
   * length-0 unless ORRERY is active). Cheap (10 instances) — called on any
   * activeForm / sub-tick change, never per frame. */
  private seatTickInstances(): void {
    _quat.identity()
    for (let i = 0; i < RING.tickCount; i++) {
      const a = this.tickAngleDeg(i) * DEG
      _pos.set(Math.cos(a) * RING.radiusU, Math.sin(a) * RING.radiusU, 0)
      // Division-hinted stud: subtle per-tick length variation (never text).
      const hint = 1 + ((i % 3) - 1) * RING.tickHintAmount
      // The active tick is 1.4× length (spec §6) — folded here, no separate mesh.
      const len = i === this.activeForm - 1 ? hint * RING.activeTickLengthScale : hint
      _scl.set(1, len, 1)
      _m.compose(_pos, this.radialQuat(a, _quat), _scl)
      this.ticks.setMatrixAt(i, _m)
    }
    const subLen = this.subTicksVisible ? 0.5 : 0
    for (let s = 0; s < RING.subTickCount; s++) {
      const base = (RING.subTickFormIndex - 1) * RING.tickSpacingDeg
      const spread = (s - (RING.subTickCount - 1) / 2) * RING.subTickSpreadDeg // ±fan inside tick 05
      const a = (base + spread) * DEG
      const r = RING.radiusU - RING.tickBaseLengthU * 0.6
      _pos.set(Math.cos(a) * r, Math.sin(a) * r, 0)
      // subLen scales ALL axes: a Y-only collapse leaves degenerate boxes that
      // still rasterize as dark debris chips at tick 05 on non-ORRERY forms.
      _scl.set(subLen, subLen, subLen)
      _m.compose(_pos, this.radialQuat(a, _quat), _scl)
      this.ticks.setMatrixAt(RING.tickCount + s, _m)
    }
    this.ticks.instanceMatrix.needsUpdate = true
  }

  /** Write per-instance emissive radiance: neutral floor for inactive studs, accent
   * for the active tick + the (mint, when ORRERY) sub-ticks. Linear working-space
   * values (Color internals are already linear under ColorManagement). No alloc —
   * safe to call every frame from setAccent during the hue crossfade. */
  private refreshTickEmissive(): void {
    const arr = this.tickEmissive.array as Float32Array
    for (let i = 0; i < RING.tickCount; i++) {
      _col.copy(i === this.activeForm - 1 ? this.accent : this.neutralEmissive)
      const k = i === this.activeForm - 1 ? RING.activeTickEmissiveIntensity : RING.emissiveFloor
      arr[i * 3] = _col.r * k
      arr[i * 3 + 1] = _col.g * k
      arr[i * 3 + 2] = _col.b * k
    }
    for (let s = 0; s < RING.subTickCount; s++) {
      const i = RING.tickCount + s
      arr[i * 3] = this.accent.r * RING.activeTickEmissiveIntensity
      arr[i * 3 + 1] = this.accent.g * RING.activeTickEmissiveIntensity
      arr[i * 3 + 2] = this.accent.b * RING.activeTickEmissiveIntensity
    }
    this.tickEmissive.needsUpdate = true
  }

  /** Orient a stud so its length axis (+Y of the box) points radially outward. */
  private radialQuat(angleRad: number, out: Quaternion): Quaternion {
    return out.setFromAxisAngle(_zAxis, angleRad - Math.PI / 2)
  }

  private seatReticle(): void {
    _quat.identity()
    const a = RING.reticleAngleDeg * DEG
    for (let b = 0; b < 2; b++) {
      const off = (b === 0 ? -1 : 1) * RING.tickSpacingDeg * 0.16 * DEG
      const aa = a + off
      _pos.set(Math.cos(aa) * RING.radiusU, Math.sin(aa) * RING.radiusU, RING.tubeU * 1.5)
      _m.compose(_pos, this.radialQuat(aa, _quat), _scl.set(1, 1.2, 1))
      this.reticle.setMatrixAt(b, _m)
    }
    this.reticle.instanceMatrix.needsUpdate = true
  }

  private seatColliders(): void {
    _quat.identity()
    _scl.set(1, 1, 1)
    for (let i = 0; i < RING.tickCount; i++) {
      const a = this.tickAngleDeg(i) * DEG
      _pos.set(Math.cos(a) * RING.radiusU, Math.sin(a) * RING.radiusU, 0)
      _m.compose(_pos, _quat, _scl)
      this.colliders.setMatrixAt(i, _m)
    }
    this.colliders.instanceMatrix.needsUpdate = true
  }

  // ------------------------------------------------------------------ //
  // Navigation                                                         //
  // ------------------------------------------------------------------ //

  /** Snap the bezel to seat form `f` (no animation). Also snaps opacity to the idle
   * state and APPLIES it immediately: a snap-seat (boot / deep-link / DEV screenshot)
   * is frozen with no update() to run the ramp, so the material opacity must be
   * written here or a stale value (or a corrupted one) survives into the frame. */
  seat(f: number): void {
    this.activeForm = f
    this.bezelCurrentDeg = seatAngleFor(f)
    this.bezelTargetDeg = this.bezelCurrentDeg
    this.seatedBezelDeg = this.bezelCurrentDeg
    this.morphing = false
    this.subTicksVisible = f === RING.subTickFormIndex
    this.opacity = FEEL.ringOpacityIdle
    this.opacityTarget = FEEL.ringOpacityIdle
    this.opacityRampSpan = 0
    this.seatTickInstances()
    this.refreshTickEmissive()
    this.applyBezel()
    this.applyOpacity()
  }

  /**
   * Begin seating form `toForm` over `durationMs`. `direction` (+1 forward /
   * −1 backward) + `steps` (form-distance, ≥1 for jumps) drive the accumulator, so
   * a jump sweeps through the intermediate ticks. Fires the 400ms traversed-arc glow
   * at the end via update() — the arc spans the sector swept, from the previous seat
   * to the new seat (one endpoint lands at the reticle → "you came from there").
   */
  morphTo(toForm: number, direction: RingDirection, steps: number, durationMs: number): void {
    const prevForm = this.activeForm
    this.bezelStartDeg = this.bezelCurrentDeg
    // Forward (index increasing) rotates the bezel −60°/step so the next tick seats.
    this.bezelTargetDeg = this.seatedBezelDeg + direction * -RING.tickSpacingDeg * steps
    this.activeForm = toForm
    this.morphDurationMs = durationMs
    this.morphElapsedMs = 0
    this.morphing = true
    this.motionSettleMs = FEEL.settleDurationMs
    this.fireGlowOnLock = true

    // Traversed arc (bezel-local): from the previous tick angle, spanning steps×60°
    // in the travel direction. Applied when the glow fires (at lock).
    const span = Math.max(1, Math.min(RING.tickCount - 1, steps))
    const prevA = this.tickAngleDeg(prevForm - 1)
    this.pendingGlowSteps = span
    this.pendingGlowStartDeg = direction === 1 ? prevA : prevA - span * RING.tickSpacingDeg

    // Indicator = target: the destination tick becomes active (accent + 1.4×) at once.
    this.seatTickInstances()
    this.refreshTickEmissive()
    this.setOpacityState('gesture')
  }

  /** Pre-tension scrub: rotate ≤12° proportionally toward the next tick. */
  scrub(progress01: number, direction: RingDirection): void {
    const frac = Math.min(1, Math.max(0, progress01 / FEEL.preTensionMaxProgress))
    this.bezelCurrentDeg = this.seatedBezelDeg + direction * -RING.scrubMaxDeg * frac
    this.morphing = false
    this.applyBezel()
  }

  /** Idle invitation nudge (spec §8 layer 5): rotate the bezel by `deg` (≤ ring
   * detent budget) off the seated angle, instantly; the caller then refunds it back
   * over the settle window. */
  nudge(deg: number, direction: RingDirection): void {
    this.bezelCurrentDeg = this.seatedBezelDeg + direction * -deg
    this.morphing = false
    this.applyBezel()
  }

  /** Sub-threshold release / invitation settle: the rotation eases back to the
   * seated angle over `durationMs` (default 150ms). Detent-free — a cancel never
   * bounces (spec §4, T3 review round 1). */
  refund(durationMs: number = FEEL.refundDurationMs): void {
    this.bezelTargetDeg = this.seatedBezelDeg
    this.bezelStartDeg = this.bezelCurrentDeg
    this.morphDurationMs = durationMs
    this.morphElapsedMs = 0
    this.morphing = true
    this.motionSettleMs = 0 // no detent overshoot on a refund
    this.fireGlowOnLock = false
  }

  setOpacityState(s: RingOpacityState): void {
    this.opacityTarget = opacityForState(s)
    this.opacityRampSpan = this.opacityTarget - this.opacity // fixed-duration ramp
  }

  /** Arrival beat, part 1 (spec §9): hide the ring through the assembly so it can fade
   * in AFTER the parts lock. Snaps opacity to 0 with no ramp (the frame loop may be
   * frozen for a screenshot, so it is applied immediately). */
  hideForArrival(): void {
    this.opacity = 0
    this.opacityTarget = 0
    this.opacityRampSpan = 0
    this.applyOpacity()
  }

  /** Arrival beat, part 2 (spec §9): fade the ring in and perform ONE calibration spin
   * that parks the active tick at the reticle. A full-turn sweep (RING.calibrateSpinDeg)
   * starts and ends on the seated angle, so no re-seat is needed; the same easing +
   * detent as a morph makes it read as a machined calibration, not a slew. */
  calibrate(): void {
    this.bezelStartDeg = this.seatedBezelDeg + RING.calibrateSpinDeg
    this.bezelCurrentDeg = this.bezelStartDeg
    this.bezelTargetDeg = this.seatedBezelDeg
    this.morphDurationMs = RING.calibrateMs
    this.morphElapsedMs = 0
    this.morphing = true
    this.motionSettleMs = FEEL.settleDurationMs
    this.fireGlowOnLock = false
    this.opacity = 0
    this.opacityTarget = FEEL.ringOpacityIdle
    this.opacityRampSpan = this.opacityTarget - this.opacity
    this.applyBezel()
    this.applyOpacity()
  }

  /** Update the accent (active-tick + sub-tick + traversed-glow hue). */
  setAccent(hex: number): void {
    this.accent.set(hex)
    this.arcMat.emissive.copy(this.accent)
    this.refreshTickEmissive()
  }

  // ------------------------------------------------------------------ //
  // Per-frame update                                                   //
  // ------------------------------------------------------------------ //

  update(dtMs: number): void {
    // — Bezel easing with an optional 1° detent (same easing family) —
    if (this.morphing) {
      this.morphElapsedMs += dtMs
      const settle = this.motionSettleMs
      const tween = Math.max(1, this.morphDurationMs - settle)
      const span = this.bezelTargetDeg - this.bezelStartDeg
      if (this.morphElapsedMs <= tween) {
        const e = ease(this.morphElapsedMs / tween)
        this.bezelCurrentDeg = this.bezelStartDeg + span * e
      } else if (settle > 0 && this.morphElapsedMs < this.morphDurationMs) {
        // Detent: overshoot ≤1° past the target along the travel direction, damp back.
        const u = (this.morphElapsedMs - tween) / settle
        const dir = Math.sign(span) || 1
        const over = FEEL.ringDetentDeg * dir * (1 - u) * Math.sin(Math.PI * u)
        this.bezelCurrentDeg = this.bezelTargetDeg + over
      } else {
        // Locked.
        this.bezelCurrentDeg = this.bezelTargetDeg
        this.seatedBezelDeg = this.bezelTargetDeg
        this.morphing = false
        this.subTicksVisible = this.activeForm === RING.subTickFormIndex
        this.seatTickInstances()
        this.refreshTickEmissive()
        if (this.fireGlowOnLock) this.fireTraversedGlow()
        this.fireGlowOnLock = false
      }
      this.applyBezel()
    }

    // — Opacity ramp (fixed DURATION: opacityRampMs regardless of span) —
    if (this.opacity !== this.opacityTarget) {
      this.opacity += (dtMs / RING.opacityRampMs) * this.opacityRampSpan
      // Snap on reaching / overshooting the target; otherwise HARD-CLAMP into the
      // valid [0,1] band. A bad frame timestamp can hand this a large negative dt
      // (the first RAF under emulated GL runs ~1.7s behind performance.now); without
      // the clamp the span-signed integration ran the opacity to −3.2, and material
      // opacity < 0 makes the alpha factor (1−a) blow the ring to a flat white band
      // (T4 review R1 blocking). Clamp toward target regardless of span sign.
      if (
        (this.opacityRampSpan >= 0 && this.opacity >= this.opacityTarget) ||
        (this.opacityRampSpan < 0 && this.opacity <= this.opacityTarget)
      ) {
        this.opacity = this.opacityTarget
      } else {
        this.opacity = Math.min(1, Math.max(0, this.opacity))
      }
      this.applyOpacity()
    }

    // — Traversed-arc glow decay (400ms) — a brief accent re-sign of the arc you
    //   came from ("you came from there") —
    if (this.glow > 0) {
      this.glow = Math.max(0, this.glow - dtMs / RING.glowMs)
      this.arcMat.emissiveIntensity = this.glow * RING.glowPeakBoost
      if (this.glow <= 0) this.arcGlow.visible = false
    }
  }

  // ------------------------------------------------------------------ //
  // Apply helpers                                                      //
  // ------------------------------------------------------------------ //

  private applyBezel(): void {
    this.bezel.rotation.z = this.bezelCurrentDeg * DEG
  }

  /** Position the prebuilt arc segment over the traversed sector and light it. */
  private fireTraversedGlow(): void {
    this.arcGlow.geometry = this.arcGeos[this.pendingGlowSteps] ?? this.arcGeos[1]!
    this.arcGlow.rotation.z = this.pendingGlowStartDeg * DEG
    this.arcMat.emissive.copy(this.accent)
    this.arcMat.emissiveIntensity = RING.glowPeakBoost
    this.arcMat.opacity = this.opacity
    this.arcGlow.visible = true
    this.glow = 1
  }

  private applyOpacity(): void {
    this.torusMat.opacity = this.opacity
    this.tickMat.opacity = this.opacity
    this.reticleMat.opacity = this.opacity
    this.arcMat.opacity = this.opacity
  }

  // ------------------------------------------------------------------ //
  // Raycast picking                                                    //
  // ------------------------------------------------------------------ //

  /** Return the 1-based form of the tick under the ray, or null. Caller aims the
   * raycaster at RING.raycastLayer. */
  pickTick(raycaster: Raycaster): number | null {
    const hits = raycaster.intersectObject(this.colliders, false)
    const id = hits[0]?.instanceId
    return id === undefined ? null : id + 1
  }

  get glowAmount(): number {
    return this.glow
  }
  get opacityValue(): number {
    return this.opacity
  }
  /** True while the traversed-arc segment is lit (test/verification hook). */
  get arcGlowVisible(): boolean {
    return this.arcGlow.visible
  }
  /** The angular span (degrees) of the currently seated traversed-arc segment. */
  get arcGlowSpanDeg(): number {
    return this.pendingGlowSteps * RING.tickSpacingDeg
  }

  dispose(): void {
    this.torus.geometry.dispose()
    this.ticks.geometry.dispose()
    this.reticle.geometry.dispose()
    this.colliders.geometry.dispose()
    for (const g of this.arcGeos) g?.dispose()
    this.torusMat.dispose()
    this.tickMat.dispose()
    this.reticleMat.dispose()
    this.arcMat.dispose()
    ;(this.colliders.material as MeshStandardMaterial).dispose()
  }
}
