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
 * Behaviours (spec §6):
 *   • bezel rotation coupled to the choreographer envelope (arrives at lock)
 *   • pre-tension scrub rotates ≤12° proportionally and refunds with the parts
 *   • opacity states 0.65 idle / 1.0 gesture / 0.35 sheet, 150ms ramps
 *   • the active tick is 1.4× length with accent emissive; the rest hold the 0.15
 *     emissive floor (daylight-legible without bloom — the ring never blooms)
 *   • invisible ≥44px tick colliders on a dedicated raycast layer
 *   • a 400ms accent glow after each morph ("you came from there")
 *   • ORRERY grows 4 mint sub-ticks inside tick 05
 *   • the ring never displays text
 *
 * Draw-call budget: torus (1) + one InstancedMesh carrying the 6 ticks + 4 sub-ticks
 * (1) + the moving active-tick highlight (1) + the reticle (1) = 4 visible meshes;
 * the collider InstancedMesh is `visible=false` (0 draw calls, still raycastable).
 *
 * WebGL-free construction (pure Three data) — the angle math + state are driven and
 * asserted directly under jsdom; only rendering needs a GL context.
 */
import {
  BoxGeometry,
  Color,
  Group,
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
  private readonly ticks: InstancedMesh // 6 studs + 4 ORRERY sub-ticks
  private readonly activeTick: Mesh
  private readonly reticle: InstancedMesh
  private readonly colliders: InstancedMesh

  private readonly torusMat: MeshStandardMaterial
  private readonly tickMat: MeshStandardMaterial
  private readonly activeMat: MeshStandardMaterial
  private readonly reticleMat: MeshStandardMaterial

  // — Bezel rotation state (degrees; a free accumulator so jumps/wrap stay continuous) —
  bezelCurrentDeg: number
  bezelTargetDeg: number
  activeForm: number
  private bezelStartDeg: number
  private morphDurationMs: number = FEEL.morphDurationMs
  private morphElapsedMs = 0
  private morphing = false
  private seatedBezelDeg: number // the seated angle a scrub departs from / refunds to

  // — Opacity ramp —
  private opacity: number
  private opacityTarget: number

  // — Traversed-arc glow (accent pulse, 400ms decay) —
  private glow = 0
  private glowColor = new Color(STUDIO.textPrimaryHex)

  private accent = new Color(STUDIO.textPrimaryHex)
  private readonly neutralEmissive = new Color(STUDIO.textPrimaryHex)

  subTicksVisible = false

  constructor(startForm = 6) {
    this.root.name = 'orbitalRing'
    this.bezel.name = 'ringBezel'
    this.root.rotation.x = RING.tiltDeg * DEG // tilt: behind at top, in front at bottom

    this.bezelCurrentDeg = seatAngleFor(startForm)
    this.bezelTargetDeg = this.bezelCurrentDeg
    this.bezelStartDeg = this.bezelCurrentDeg
    this.seatedBezelDeg = this.bezelCurrentDeg
    this.activeForm = startForm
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

    // — Tick studs (division-hinted) + ORRERY sub-ticks, one InstancedMesh on the bezel —
    this.tickMat = new MeshStandardMaterial({
      color: STUDIO.metalSatinAlloyHex,
      metalness: 1.0,
      roughness: RING.roughness,
      emissive: this.neutralEmissive.clone(),
      emissiveIntensity: RING.emissiveFloor,
      transparent: true,
      opacity: this.opacity,
    })
    const tickGeo = new BoxGeometry(RING.tickWidthU, RING.tickBaseLengthU, RING.tubeU * 3)
    this.ticks = new InstancedMesh(tickGeo, this.tickMat, RING.tickCount + RING.subTickCount)
    this.ticks.name = 'ringTicks'
    this.ticks.frustumCulled = false
    this.seatTickInstances()
    this.bezel.add(this.ticks)

    // — The moving active-tick highlight (1.4× length, accent emissive) —
    this.activeMat = new MeshStandardMaterial({
      color: STUDIO.metalSatinAlloyHex,
      metalness: 1.0,
      roughness: RING.roughness,
      emissive: this.accent.clone(),
      emissiveIntensity: RING.activeTickEmissiveIntensity,
      transparent: true,
      opacity: this.opacity,
    })
    this.activeTick = new Mesh(
      new BoxGeometry(RING.tickWidthU * 1.1, RING.tickBaseLengthU * RING.activeTickLengthScale, RING.tubeU * 3.4),
      this.activeMat,
    )
    this.activeTick.name = 'ringActiveTick'
    this.activeTick.frustumCulled = false
    this.bezel.add(this.activeTick)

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

  private seatTickInstances(): void {
    // 6 main studs radial at 60°; 4 sub-ticks clustered inside tick 05 (index 4),
    // scaled to 0 until ORRERY activates them.
    _quat.identity()
    for (let i = 0; i < RING.tickCount; i++) {
      const a = this.tickAngleDeg(i) * DEG
      _pos.set(Math.cos(a) * RING.radiusU, Math.sin(a) * RING.radiusU, 0)
      // Division-hinted stud: subtle per-tick length variation (never text).
      const hint = 1 + ((i % 3) - 1) * RING.tickHintAmount
      _scl.set(1, hint, 1)
      _m.compose(_pos, this.radialQuat(a, _quat), _scl)
      this.ticks.setMatrixAt(i, _m)
    }
    for (let s = 0; s < RING.subTickCount; s++) {
      const base = (RING.subTickFormIndex - 1) * RING.tickSpacingDeg
      const spread = (s - (RING.subTickCount - 1) / 2) * RING.subTickSpreadDeg // ±6° fan inside tick 05
      const a = (base + spread) * DEG
      _pos.set(Math.cos(a) * (RING.radiusU - RING.tickBaseLengthU * 0.6), Math.sin(a) * (RING.radiusU - RING.tickBaseLengthU * 0.6), 0)
      _scl.set(0.5, 0, 0.5) // hidden until ORRERY (length 0)
      _m.compose(_pos, this.radialQuat(a, _quat), _scl)
      this.ticks.setMatrixAt(RING.tickCount + s, _m)
    }
    this.ticks.instanceMatrix.needsUpdate = true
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

  /** Snap the bezel to seat form `f` (no animation). */
  seat(f: number): void {
    this.activeForm = f
    this.bezelCurrentDeg = seatAngleFor(f)
    this.bezelTargetDeg = this.bezelCurrentDeg
    this.seatedBezelDeg = this.bezelCurrentDeg
    this.morphing = false
    this.subTicksVisible = f === RING.subTickFormIndex
    this.applySubTicks()
    this.applyActiveTick()
    this.applyBezel()
  }

  /**
   * Begin seating form `toForm` over `durationMs`. `direction` (+1 forward /
   * −1 backward) + `steps` (form-distance, ≥1 for jumps) drive the accumulator, so
   * a jump sweeps through the intermediate ticks. Fires the 400ms traversed glow at
   * the end via update().
   */
  morphTo(toForm: number, direction: RingDirection, steps: number, durationMs: number): void {
    this.bezelStartDeg = this.bezelCurrentDeg
    // Forward (index increasing) rotates the bezel −60°/step so the next tick seats.
    this.bezelTargetDeg = this.seatedBezelDeg + direction * -RING.tickSpacingDeg * steps
    this.activeForm = toForm
    this.morphDurationMs = durationMs
    this.morphElapsedMs = 0
    this.morphing = true
    this.setOpacityState('gesture')
  }

  /** Pre-tension scrub: rotate ≤12° proportionally toward the next tick. */
  scrub(progress01: number, direction: RingDirection): void {
    const frac = Math.min(1, Math.max(0, progress01 / FEEL.preTensionMaxProgress))
    this.bezelCurrentDeg = this.seatedBezelDeg + direction * -RING.scrubMaxDeg * frac
    this.morphing = false
    this.applyBezel()
  }

  /** Sub-threshold release: the scrub rotation refunds back to the seated angle. */
  refund(): void {
    this.bezelTargetDeg = this.seatedBezelDeg
    this.bezelStartDeg = this.bezelCurrentDeg
    this.morphDurationMs = FEEL.refundDurationMs
    this.morphElapsedMs = 0
    this.morphing = true
  }

  setOpacityState(s: RingOpacityState): void {
    this.opacityTarget = opacityForState(s)
  }

  /** Update the accent (active-tick + traversed-glow hue). */
  setAccent(hex: number): void {
    this.accent.set(hex)
    this.glowColor.set(hex)
    this.activeMat.emissive.copy(this.accent)
  }

  // ------------------------------------------------------------------ //
  // Per-frame update                                                   //
  // ------------------------------------------------------------------ //

  update(dtMs: number): void {
    // — Bezel easing with a 1° detent (same easing family) —
    if (this.morphing) {
      this.morphElapsedMs += dtMs
      const settle = FEEL.settleDurationMs
      const tween = Math.max(1, this.morphDurationMs - settle)
      const span = this.bezelTargetDeg - this.bezelStartDeg
      if (this.morphElapsedMs <= tween) {
        const e = ease(this.morphElapsedMs / tween)
        this.bezelCurrentDeg = this.bezelStartDeg + span * e
      } else if (this.morphElapsedMs < this.morphDurationMs) {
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
        this.applySubTicks()
        this.applyActiveTick()
        this.glow = 1 // fire the traversed-arc glow
      }
      this.applyBezel()
    }

    // — Opacity ramp (150ms) —
    if (this.opacity !== this.opacityTarget) {
      const step = (dtMs / RING.opacityRampMs) * Math.sign(this.opacityTarget - this.opacity)
      this.opacity += step
      if ((step > 0 && this.opacity > this.opacityTarget) || (step < 0 && this.opacity < this.opacityTarget)) {
        this.opacity = this.opacityTarget
      }
      this.applyOpacity()
    }

    // — Traversed-arc glow decay (400ms) — a brief accent re-sign of the ring —
    if (this.glow > 0) {
      this.glow = Math.max(0, this.glow - dtMs / RING.glowMs)
      this.torusMat.emissive.copy(this.neutralEmissive).lerp(this.glowColor, this.glow * RING.glowColorMix)
      this.torusMat.emissiveIntensity = RING.emissiveFloor + this.glow * RING.glowPeakBoost
    }
  }

  // ------------------------------------------------------------------ //
  // Apply helpers                                                      //
  // ------------------------------------------------------------------ //

  private applyBezel(): void {
    this.bezel.rotation.z = this.bezelCurrentDeg * DEG
  }

  private applyActiveTick(): void {
    // Park the highlight over the currently active tick (index = activeForm − 1).
    const a = this.tickAngleDeg(this.activeForm - 1) * DEG
    this.activeTick.position.set(Math.cos(a) * RING.radiusU, Math.sin(a) * RING.radiusU, 0)
    this.radialQuat(a, this.activeTick.quaternion)
  }

  private applySubTicks(): void {
    const len = this.subTicksVisible ? 1 : 0
    _quat.identity()
    for (let s = 0; s < RING.subTickCount; s++) {
      const base = (RING.subTickFormIndex - 1) * RING.tickSpacingDeg
      const spread = (s - (RING.subTickCount - 1) / 2) * 4
      const a = (base + spread) * DEG
      _pos.set(
        Math.cos(a) * (RING.radiusU - RING.tickBaseLengthU * 0.6),
        Math.sin(a) * (RING.radiusU - RING.tickBaseLengthU * 0.6),
        0,
      )
      _scl.set(0.5, len * 0.5, 0.5)
      _m.compose(_pos, this.radialQuat(a, _quat), _scl)
      this.ticks.setMatrixAt(RING.tickCount + s, _m)
    }
    this.ticks.instanceMatrix.needsUpdate = true
  }

  private applyOpacity(): void {
    this.torusMat.opacity = this.opacity
    this.tickMat.opacity = this.opacity
    this.activeMat.opacity = this.opacity
    this.reticleMat.opacity = this.opacity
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

  dispose(): void {
    this.torus.geometry.dispose()
    this.ticks.geometry.dispose()
    this.activeTick.geometry.dispose()
    this.reticle.geometry.dispose()
    this.colliders.geometry.dispose()
    this.torusMat.dispose()
    this.tickMat.dispose()
    this.activeMat.dispose()
    this.reticleMat.dispose()
    ;(this.colliders.material as MeshStandardMaterial).dispose()
  }
}
