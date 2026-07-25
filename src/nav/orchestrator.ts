/**
 * The composition brain (spec §4–§9).
 *
 * Owns the interaction graph: it wires the gesture controller to the nav state
 * machine and drives the choreographer, orbital ring, living-idle scheduler, studio
 * environment, camera framing and the overview bench. main.ts only assembles the
 * scene primitives (renderer / camera / artifact / ring / env / bench) and hands them
 * here; every mapping from a finger / wheel / key / tilt to a machine response lives
 * in this module.
 *
 * What it composes (all spec-cited):
 *   • swipe → pre-tension scrub, commit at 70px / 0.55px·ms⁻¹, else refund (§5)
 *   • horizontal drag → object-Y rotation on the PARENT group (composes with morphs on
 *     the part locals), fling inertia damped pow(0.94, dt·60), clamp 540°/s, a new
 *     touch kills inertia (§5)
 *   • raycast discipline — ring tick > ORRERY satellite / core / SIGNATURE ink-drop >
 *     object > background; taps below tapIgnoreUntilMorphProgress are ignored, ≥80%
 *     opens the destination sheet (§5, §2)
 *   • tilt parallax — device tilt (iOS lazy permission on first tap) or a virtual-tilt
 *     sine fallback; deadzone, lerp, ring ×1.3, halved in overview (§5)
 *   • keyboard map, deep links (#/<form>, #/overview), history Back exits overview (§5,§10)
 *   • camera framing — raise the object ~18vh under a sheet (openSheet/closeSheet hooks
 *     for T5's sheet DOM) (§5)
 *   • ORRERY nested grammar — satellite focus (swing/scale 1.6×/core dim), second tap
 *     emits a venture sheet, core tap emits the R&D sheet (§2)
 *
 * Testable core: the routing methods (navTo, jumpTo, stepForm, handleKey, routeTap,
 * onPinchEnd, parseDeepLink) operate on the WebGL-free choreographer/ring/state, so
 * they are driven and asserted directly under the node test environment. attach()
 * wires the real DOM/device listeners and is the only browser-touching entry point.
 */
import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Quaternion,
  Raycaster,
  type Scene,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three'
import { ACCENTS, BENCH, FEEL, IDLE, MATERIALS, NAV, RING, STUDIO } from '../feel/constants'
import { FORMS, FORM_IDS } from '../content/content'
import { layoutForForm, type FormLayout } from '../artifact/forms'
import { Choreographer, type Direction, type MorphMode } from '../artifact/choreographer'
import { Idle } from '../artifact/idle'
import { INK_DROP_PART_ID, type Artifact } from '../artifact/parts'
import type { OrbitalRing } from '../artifact/ring'
import type { StudioEnvironment } from '../studio/environment'
import type { Bench } from '../overview/bench'
import { NavState } from './state'
import { GestureController, type DragSample, type ReleaseSample } from './gestures'

const DEG = Math.PI / 180

/** A classified tap target (produced by pickTap, consumed by routeTap). */
export type TapHit =
  | { kind: 'ring'; form: number }
  | { kind: 'ghost'; form: number }
  | { kind: 'satellite'; index: number }
  | { kind: 'core' }
  | { kind: 'inkdrop' }
  | { kind: 'object' }
  | { kind: 'background' }

export type DeepLink = { kind: 'form'; index: number } | { kind: 'overview' } | null

/** Parse a location hash into a deep-link intent (spec §10). Pure — unit-tested. */
export function parseDeepLink(hash: string): DeepLink {
  const h = hash.replace(/^#\/?/, '').trim().toLowerCase()
  if (h === '') return null
  if (h === 'overview') return { kind: 'overview' }
  const idx = FORM_IDS.indexOf(h)
  return idx >= 0 ? { kind: 'form', index: idx + 1 } : null
}

export interface OrchestratorScene {
  scene: Scene
  artifact: Artifact
  ring: OrbitalRing
  camera: PerspectiveCamera
  env: StudioEnvironment
  bench: Bench
}

export interface OrchestratorOptions {
  startForm?: number
  reducedMotion?: boolean
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null
  hooks?: {
    onOpenSheet?(form: number, satelliteId?: string): void
    onCloseSheet?(form: number): void
    onFormChange?(form: number): void
  }
  vibrate?: (ms: number) => void
  /** iOS DeviceOrientation permission requester (returns granted). */
  requestTilt?: () => Promise<boolean>
}

// Module-scope scratch — zero per-frame allocation (binding convention).
const _ray = new Raycaster()
const _ndc = new Vector2()
const _m = new Matrix4()
const _q = new Quaternion()
const _v = new Vector3()
const _fromCol = new Color()
const _toCol = new Color()
const _lerpCol = new Color()
const ONE_SCALE = new Vector3(1, 1, 1)

export class Orchestrator {
  readonly choreo: Choreographer
  readonly idle: Idle
  readonly state: NavState
  readonly gestures: GestureController

  private readonly artifact: Artifact
  private readonly ring: OrbitalRing
  private readonly camera: PerspectiveCamera
  private readonly env: StudioEnvironment
  private readonly bench: Bench
  private readonly hooks: OrchestratorOptions['hooks']
  private readonly vibrate: (ms: number) => void
  private readonly requestTilt?: () => Promise<boolean>
  private readonly reducedMotion: boolean

  /** The committed / destination form (advances instantly on nav — indicator = target). */
  current: number
  private fromAccentHex: number = ACCENTS.signature
  private toAccentHex: number = ACCENTS.signature

  // — Rotation channel —
  private spinVelDegPerS = 0

  // — Tilt channel —
  private tiltActive = false
  private tiltRawX = 0
  private tiltRawY = 0
  private curTiltX = 0
  private curTiltY = 0
  private tiltClockMs = 0

  // — Swipe / wheel scrub session —
  private scrubStarted = false
  private scrubDir: Direction = 1
  private scrubTarget = 1

  // — Sheet camera raise —
  private raiseTargetY = 0
  private raiseCurY = 0

  // — ORRERY satellite focus —
  private focusedSatellite: number | null = null

  // — Overview streaming (ghost-select → recenter) —
  private streaming = false
  private streamElapsed = 0
  private streamFromX = 0
  private streamFromY = 0
  private streamScaleFrom = 1

  // — Special-tap colliders (satellites / core / ink-drop), reseated per form —
  private readonly hitColliders: InstancedMesh
  private hitMap: TapHit[] = []

  private frozen = false // DEV screenshot mode
  private readonly detachers: Array<() => void> = []

  constructor(sceneDeps: OrchestratorScene, opts: OrchestratorOptions = {}) {
    this.artifact = sceneDeps.artifact
    this.ring = sceneDeps.ring
    this.camera = sceneDeps.camera
    this.env = sceneDeps.env
    this.bench = sceneDeps.bench
    this.hooks = opts.hooks
    this.vibrate = opts.vibrate ?? (() => {})
    this.requestTilt = opts.requestTilt
    this.reducedMotion = opts.reducedMotion ?? false
    this.current = opts.startForm ?? 6

    this.state = new NavState(this.current, {
      pushHistory: () => {
        if (typeof history !== 'undefined') history.pushState({ sm: 'overview' }, '')
      },
    })

    this.choreo = new Choreographer({
      apply: (t) => this.artifact.applyTransforms(t),
      hooks: {
        onCommit: (targetIndex) => {
          const form = FORMS[targetIndex - 1]!
          this.fromAccentHex = this.toAccentHex
          this.toAccentHex = form.accent
          this.ring.setOpacityState('gesture')
          this.artifact.setInkAccent(form.id === 'contact' ? ACCENTS.sealCrimson : form.accent)
          this.vibrate(NAV.hapticCommitMs)
        },
        onProgress: (p) => {
          // Outgoing→incoming hue crossfade over the middle 40% (spec §3, §4).
          const k = Math.max(0, Math.min(1, (p - NAV.hueCrossfadeStart) / NAV.hueCrossfadeWindow))
          _fromCol.set(this.fromAccentHex)
          _toCol.set(this.toAccentHex)
          _lerpCol.copy(_fromCol).lerp(_toCol, k)
          const hex = _lerpCol.getHex()
          this.artifact.setAccent(hex)
          this.env.setAccent(hex)
          this.ring.setAccent(hex)
        },
        onLock: (targetIndex) => {
          const form = FORMS[targetIndex - 1]!
          this.applyAccent(form.accent, form.id === 'contact')
          const layout = layoutForForm(form.id)
          this.idle.setForm(layout.idleActions, layout.bestFaceYaw)
          this.seatSpecialColliders(targetIndex)
          if (this.state.streamingFromOverview) this.finishStreaming()
          else this.state.lockMorph()
          this.ring.setOpacityState(this.state.isSheetOpen ? 'sheet' : 'idle')
          this.vibrate(NAV.hapticLockMs)
          this.hooks?.onFormChange?.(targetIndex)
        },
      },
    })

    // Living-idle scheduler; tilt is owned by THIS module (unified device/virtual
    // channel), so idle's setTilt is a no-op superseded here.
    this.idle = new Idle(
      {
        getYaw: () => this.artifact.root.rotation.y,
        setYaw: (y) => (this.artifact.root.rotation.y = y),
        setKeyIntensity: (m) => (this.env.keyLight.intensity = STUDIO.keyIntensity * m),
        setSeamEmissive: (m) =>
          (this.artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity * m),
        applyPartOffset: (id, pos, axis, deg, scale) =>
          this.choreo.applyPartOffset(id, pos ?? undefined, axis ?? undefined, deg, scale),
        clearPartOffset: (id) => this.choreo.clearPartOffset(id),
        setTilt: () => {}, // superseded by the unified tilt channel
        onInvitation: () => this.fireInvitation(),
        isMorphing: () => this.choreo.isMorphing,
      },
      { reducedMotion: this.reducedMotion, storage: opts.storage ?? null },
    )

    this.gestures = new GestureController({
      onGrab: () => this.killInertia(),
      onTap: (x, y) => this.handleTap(x, y, this.vw(), this.vh()),
      onAxisLock: (axis) => this.handleAxisLock(axis),
      onDrag: (axis, s) => this.handleDrag(axis, s),
      onRelease: (axis, s) => this.handleRelease(axis, s),
      onPinchEnd: (scale) => this.onPinchEnd(scale),
      onWheelScrub: (progress, dir) => this.handleWheelScrub(progress, dir),
      onWheelCommit: (dir) => this.stepForm(dir),
      onWheelRefund: () => this.refundScrub(),
      onOverviewToggle: () => (this.state.isOverview ? this.exitOverview() : this.enterOverview()),
    })

    // Special-tap colliders — up to 6 invisible hit-spheres on a dedicated layer.
    const geo = new SphereGeometry(NAV.satelliteHitRadiusU, 6, 4)
    this.hitColliders = new InstancedMesh(geo, new MeshBasicMaterial(), 6)
    this.hitColliders.name = 'objectHitColliders'
    this.hitColliders.visible = false // 0 draw calls; still raycastable
    this.hitColliders.layers.set(NAV.objectHitLayer)
    this.artifact.root.add(this.hitColliders)

    this.seatForm(this.current)
  }

  // ------------------------------------------------------------------ //
  // Seating + routing                                                  //
  // ------------------------------------------------------------------ //

  private applyAccent(hex: number, isContact: boolean): void {
    this.artifact.setAccent(hex)
    this.artifact.setInkAccent(isContact ? ACCENTS.sealCrimson : hex)
    this.env.setAccent(hex)
    this.ring.setAccent(hex)
  }

  /** Snap the object + ring + idle to a form with no motion, from a CLEAN baseline
   * (any overview / focus / sheet / camera raise is undone first). Used by the boot
   * seat, deep links, and the DEV screenshot seams — never by a gesture morph. */
  seatForm(index1to6: number): void {
    // Clean-slate the view so a seat is never contaminated by a prior overview/focus.
    this.focusedSatellite = null
    this.artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity
    this.streaming = false
    this.bench.hideImmediate()
    this.env.setDim(1)
    this.ring.root.visible = true
    this.recenterObject()
    this.raiseTargetY = 0
    this.raiseCurY = 0
    this.camera.position.y = 0
    this.camera.updateProjectionMatrix()

    const form = FORMS[(((index1to6 - 1) % 6) + 6) % 6]!
    const layout = layoutForForm(form.id)
    this.choreo.seat(layout.transforms, form.index)
    this.applyAccent(form.accent, form.id === 'contact')
    this.artifact.root.rotation.y = layout.bestFaceYaw
    this.ring.seat(form.index)
    this.ring.setOpacityState('idle')
    this.idle.setForm(layout.idleActions, layout.bestFaceYaw)
    this.idle.setSheetOpen(false)
    this.fromAccentHex = form.accent
    this.toAccentHex = form.accent
    this.current = form.index
    this.state.hardReset(form.index)
    this.seatSpecialColliders(form.index)
    this.bench.setCurrentForm(form.index)
  }

  /**
   * Play the arrival assembly (spec §9): the parts stream in from the frame edges and
   * machine-assemble FORM 06 / SIGNATURE. The object is interactive throughout — an
   * early swipe re-targets like spam (via navTo), never a lockout. Cosmetic over the
   * idle baseline the constructor already seated.
   */
  arrive(): void {
    const sig = layoutForForm('contact')
    this.choreo.morphTo(sig.transforms, { targetIndex: 6, direction: 1, mode: 'arrival' })
    this.current = 6
  }

  /** Shortest forward / backward route + step count for from→to. */
  private routeTo(target: number): { direction: Direction; steps: number; layout: FormLayout } {
    const from = this.current
    const fwd = (((target - from) % 6) + 6) % 6
    const direction: Direction = fwd === 0 || fwd <= 3 ? 1 : -1
    const steps = fwd === 0 ? 1 : direction === 1 ? fwd : 6 - fwd
    return { direction, steps, layout: layoutForForm(FORMS[target - 1]!.id) }
  }

  /**
   * Morph the object to `target`. A mid-morph call re-targets (queue depth 1, fast
   * envelope); the choreographer snapshots the current pose so there is no teleport.
   */
  navTo(target: number, modeOverride?: MorphMode): void {
    if (target === this.current && !this.choreo.isMorphing) return
    const { direction, steps, layout } = this.routeTo(target)
    const wrap = direction === 1 && this.current === 6 && target === 1
    const retarget = this.choreo.isMorphing && !modeOverride
    const mode: MorphMode = modeOverride ?? (wrap ? 'wrap' : retarget ? 'fast' : 'standard')
    if (this.state.isSheetOpen) this.state.reformInSheet(target)
    else this.state.navigate(target)
    this.choreo.morphTo(layout.transforms, { targetIndex: target, direction, mode })
    this.ring.morphTo(target, direction, steps, this.choreo.lockMs)
    this.current = target
  }

  /** Next / previous form with wrap (swipe · wheel · arrows). */
  stepForm(dir: Direction): void {
    const target = ((((this.current - 1 + dir) % 6) + 6) % 6) + 1
    this.idle.notifySwiped()
    this.killInertia()
    this.navTo(target)
  }

  /** Ring-tick / numeric-key jump — a direct standard-envelope tween (never chained). */
  jumpTo(target: number): void {
    if (target === this.current && !this.choreo.isMorphing) return
    this.idle.notifySwiped()
    this.killInertia()
    this.navTo(target, 'standard')
  }

  // ------------------------------------------------------------------ //
  // Swipe scrub lifecycle                                              //
  // ------------------------------------------------------------------ //

  private handleAxisLock(axis: 'vertical' | 'horizontal'): void {
    this.killInertia()
    this.idle.notifySwiped()
    if (axis === 'vertical') this.scrubStarted = false
  }

  private handleDrag(axis: 'vertical' | 'horizontal', s: DragSample): void {
    if (axis === 'horizontal') {
      this.artifact.root.rotation.y += s.ddx * FEEL.rotateGainDegPerPx * DEG
      return
    }
    if (!this.scrubStarted) {
      this.scrubDir = s.dy < 0 ? 1 : -1
      this.scrubTarget = ((((this.current - 1 + this.scrubDir) % 6) + 6) % 6) + 1
      this.scrubStarted = true
    }
    const travel = this.scrubDir === 1 ? Math.max(0, -s.dy) : Math.max(0, s.dy)
    const prog =
      FEEL.preTensionMaxProgress * Math.min(1, Math.sqrt(travel / FEEL.preTensionDragRangePx))
    const layout = layoutForForm(FORMS[this.scrubTarget - 1]!.id)
    this.choreo.scrub(prog, layout.transforms, {
      targetIndex: this.scrubTarget,
      direction: this.scrubDir,
    })
    this.ring.scrub(prog, this.scrubDir)
  }

  private handleRelease(axis: 'vertical' | 'horizontal', s: ReleaseSample): void {
    if (axis === 'horizontal') {
      const degPerS = s.vx * FEEL.rotateGainDegPerPx * 1000
      this.spinVelDegPerS = Math.max(
        -FEEL.rotateFlingMaxDegPerS,
        Math.min(FEEL.rotateFlingMaxDegPerS, degPerS),
      )
      this.idle.setDriftDirection(this.spinVelDegPerS >= 0 ? 1 : -1)
      return
    }
    if (!this.scrubStarted) return
    const dirOfRelease: Direction = s.dy < 0 ? 1 : -1
    const committed =
      Math.abs(s.dy) >= FEEL.swipeCommitDistancePx ||
      Math.abs(s.vy) >= FEEL.swipeCommitVelocityPxPerMs
    if (committed && dirOfRelease === this.scrubDir) this.commitScrub()
    else this.refundScrub()
    this.scrubStarted = false
  }

  private handleWheelScrub(progress: number, dir: Direction): void {
    this.idle.notifySwiped()
    this.scrubDir = dir
    this.scrubTarget = ((((this.current - 1 + dir) % 6) + 6) % 6) + 1
    this.scrubStarted = true
    const layout = layoutForForm(FORMS[this.scrubTarget - 1]!.id)
    const prog = FEEL.preTensionMaxProgress * progress
    this.choreo.scrub(prog, layout.transforms, {
      targetIndex: this.scrubTarget,
      direction: dir,
    })
    this.ring.scrub(prog, dir)
  }

  private commitScrub(): void {
    this.choreo.commit()
    if (this.state.isSheetOpen) this.state.reformInSheet(this.scrubTarget)
    else this.state.navigate(this.scrubTarget)
    this.ring.morphTo(this.scrubTarget, this.scrubDir, 1, this.choreo.lockMs)
    this.current = this.scrubTarget
  }

  private refundScrub(): void {
    if (this.choreo.state === 'scrubbing') {
      this.choreo.refund()
      this.ring.refund()
    }
    this.scrubStarted = false
  }

  // ------------------------------------------------------------------ //
  // Pinch → overview enter / exit (spec §5, §7)                         //
  // ------------------------------------------------------------------ //

  onPinchEnd(scale: number): void {
    if (!this.state.isOverview && scale >= FEEL.pinchCommitScale) this.enterOverview()
    else if (this.state.isOverview && scale <= FEEL.pinchExitScale) this.exitOverview()
  }

  enterOverview(): void {
    if (this.state.isOverview) return
    // Never explode a half-configured object (spec §5): fast-forward a live morph.
    if (this.choreo.isMorphing) this.choreo.update(this.choreo.lockMs)
    if (!this.state.enterOverview()) return
    this.idle.notifySwiped()
    this.bench.setCurrentForm(this.current)
    this.bench.setAccent(FORMS[this.current - 1]!.accent)
    this.bench.setOpen(true)
    const st = this.bench.stationLocal(this.current)
    this.artifact.root.position.set(st.x, st.y, 0)
    this.artifact.root.scale.setScalar(this.bench.miniScale)
    this.env.setDim(BENCH.backdropDimFactor)
    // The orbital torus "unrolls into the S-path" as the bench's per-station studs
    // (spec §7); hide the ring itself so the two don't double up on screen.
    this.ring.root.visible = false
  }

  exitOverview(): void {
    if (!this.state.isOverview) return
    this.state.exitOverview()
    this.bench.setOpen(false)
    this.env.setDim(1)
    this.ring.root.visible = true
    this.ring.setOpacityState('idle')
    this.recenterObject()
  }

  /** Ghost-select in the overview: stream the parts into that station reconfiguring,
   * then recenter out (spec §7). */
  selectGhost(target: number): void {
    if (!this.state.isOverview) return
    if (target === this.current) {
      this.exitOverview()
      return
    }
    const from = this.bench.stationLocal(this.current)
    this.streamFromX = from.x
    this.streamFromY = from.y
    this.streamScaleFrom = this.bench.miniScale
    this.streaming = true
    this.streamElapsed = 0
    this.bench.setOpen(false)
    this.state.selectOverview(target)
    const { direction, steps, layout } = this.routeTo(target)
    this.choreo.morphTo(layout.transforms, { targetIndex: target, direction, mode: 'standard' })
    this.ring.morphTo(target, direction, steps, this.choreo.lockMs)
    this.current = target
  }

  private finishStreaming(): void {
    this.recenterObject()
    this.state.lockMorph()
    this.env.setDim(1)
    this.ring.setOpacityState('idle')
    this.streaming = false
  }

  private recenterObject(): void {
    this.artifact.root.position.set(0, 0, 0)
    this.artifact.root.scale.setScalar(1)
  }

  // ------------------------------------------------------------------ //
  // Sheets + ORRERY nested grammar (spec §5, §2)                        //
  // ------------------------------------------------------------------ //

  openSheet(form: number, satelliteId?: string): void {
    if (!this.state.openSheet(form)) return
    this.raiseTargetY = NAV.sheetRaiseVh * this.viewportWorldHeight()
    this.idle.setSheetOpen(true)
    this.ring.setOpacityState('sheet')
    this.hooks?.onOpenSheet?.(form, satelliteId)
  }

  closeSheet(): void {
    if (!this.state.closeSheet()) return
    this.raiseTargetY = 0
    this.idle.setSheetOpen(false)
    this.ring.setOpacityState('idle')
    if (this.focusedSatellite !== null) this.unfocusSatellite()
    this.hooks?.onCloseSheet?.(this.current)
  }

  /** Focus one ORRERY satellite: swing front-centre, scale 1.6×, dim the core 40%. */
  focusSatellite(index: number): void {
    const rd = layoutForForm('rd')
    const sat = rd.satellites?.[index]
    if (!sat) return
    const c = this.centroid(rd, sat.partIds)
    const front: [number, number, number] = [0, 0.06, 0.42]
    const k = NAV.satelliteFocusScale
    const override = rd.transforms.map((t) => ({
      p: [...t.p] as [number, number, number],
      q: t.q,
      s: t.s,
    }))
    for (const id of sat.partIds) {
      const t = rd.transforms[id]!
      override[id] = {
        p: [front[0] + (t.p[0] - c[0]) * k, front[1] + (t.p[1] - c[1]) * k, front[2] + (t.p[2] - c[2]) * k],
        q: t.q,
        s: [t.s[0] * k, t.s[1] * k, t.s[2] * k],
      }
    }
    this.artifact.applyTransforms(override)
    this.artifact.materials.C.emissiveIntensity =
      MATERIALS.familyC.emissiveIntensity * NAV.satelliteCoreDim
    this.focusedSatellite = index
  }

  unfocusSatellite(): void {
    if (this.focusedSatellite === null) return
    this.artifact.applyTransforms(layoutForForm('rd').transforms)
    this.artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity
    this.focusedSatellite = null
  }

  private centroid(layout: FormLayout, ids: number[]): [number, number, number] {
    let cx = 0
    let cy = 0
    let cz = 0
    for (const id of ids) {
      const t = layout.transforms[id]!
      cx += t.p[0]
      cy += t.p[1]
      cz += t.p[2]
    }
    const n = ids.length || 1
    return [cx / n, cy / n, cz / n]
  }

  // ------------------------------------------------------------------ //
  // Tap raycast + routing (spec §2, §5)                                 //
  // ------------------------------------------------------------------ //

  /** Classify a screen-space tap into a TapHit (ring > special > object > bg). */
  pickTap(clientX: number, clientY: number, w: number, h: number): TapHit {
    _ndc.set((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1)
    _ray.setFromCamera(_ndc, this.camera)

    if (this.state.isOverview) {
      _ray.layers.set(BENCH.raycastLayer)
      const f = this.bench.pickGhost(_ray)
      return f ? { kind: 'ghost', form: f } : { kind: 'background' }
    }

    _ray.layers.set(RING.raycastLayer)
    const tick = this.ring.pickTick(_ray)
    if (tick) return { kind: 'ring', form: tick }

    _ray.layers.set(NAV.objectHitLayer)
    const special = _ray.intersectObject(this.hitColliders, false)[0]?.instanceId
    if (special !== undefined && this.hitMap[special]) return this.hitMap[special]!

    _ray.layers.set(0)
    for (const mesh of this.artifact.meshes) {
      if (_ray.intersectObject(mesh, false).length) return { kind: 'object' }
    }
    return { kind: 'background' }
  }

  /** Apply the routing rules for a classified hit (spec §5). Pure — unit-tested. */
  routeTap(hit: TapHit): void {
    switch (hit.kind) {
      case 'ring':
        this.jumpTo(hit.form)
        return
      case 'ghost':
        if (hit.form === this.current) this.exitOverview()
        else this.selectGhost(hit.form)
        return
      case 'satellite':
        if (this.focusedSatellite === hit.index) {
          this.openSheet(5, FORMS[4]!.satellites?.[hit.index]?.id)
        } else this.focusSatellite(hit.index)
        return
      case 'core':
        if (this.focusedSatellite !== null) this.unfocusSatellite()
        this.openSheet(5)
        return
      case 'inkdrop':
        this.openSheet(6)
        return
      case 'object':
        this.routeObjectTap()
        return
      case 'background':
        if (this.state.isSheetOpen) this.closeSheet()
        else if (this.focusedSatellite !== null) this.unfocusSatellite()
        return
    }
  }

  private routeObjectTap(): void {
    if (this.state.isMorphing) {
      if (this.choreo.progress < FEEL.tapIgnoreUntilMorphProgress) return
      this.openSheet(this.current)
    } else if (this.state.mode === 'idle') {
      this.openSheet(this.current)
    }
  }

  handleTap(clientX: number, clientY: number, w: number, h: number): void {
    this.routeTap(this.pickTap(clientX, clientY, w, h))
  }

  // ------------------------------------------------------------------ //
  // Keyboard map (spec §5)                                             //
  // ------------------------------------------------------------------ //

  handleKey(key: string): boolean {
    switch (key) {
      case 'ArrowRight':
      case 'ArrowDown':
      case 'PageDown':
        this.stepForm(1)
        return true
      case 'ArrowLeft':
      case 'ArrowUp':
      case 'PageUp':
        this.stepForm(-1)
        return true
      case 'Enter':
      case ' ':
      case 'Spacebar':
        if (this.state.isSheetOpen) this.closeSheet()
        else if (!this.state.isOverview) this.openSheet(this.current)
        return true
      case 'Escape':
        if (this.state.isSheetOpen) this.closeSheet()
        else if (this.state.isOverview) this.exitOverview()
        return true
      case 'm':
      case 'M':
        if (this.state.isOverview) this.exitOverview()
        else this.enterOverview()
        return true
      default:
        if (/^[1-6]$/.test(key)) {
          this.jumpTo(Number(key))
          return true
        }
        return false
    }
  }

  // ------------------------------------------------------------------ //
  // Deep links (spec §10)                                              //
  // ------------------------------------------------------------------ //

  applyHash(hash: string): void {
    const link = parseDeepLink(hash)
    if (!link) return
    if (link.kind === 'overview') {
      this.enterOverview()
    } else if (link.index !== this.current) {
      if (this.state.isOverview) this.exitOverview()
      this.seatForm(link.index)
    }
  }

  // ------------------------------------------------------------------ //
  // Per-frame update                                                   //
  // ------------------------------------------------------------------ //

  update(dtMs: number, nowMs: number): void {
    this.gestures.tick(nowMs)
    if (this.frozen) return

    if (this.spinVelDegPerS !== 0) {
      this.artifact.root.rotation.y += this.spinVelDegPerS * DEG * (dtMs / 1000)
      this.spinVelDegPerS *= Math.pow(FEEL.rotateInertiaDamping, (dtMs / 1000) * 60)
      if (Math.abs(this.spinVelDegPerS) < 1) this.spinVelDegPerS = 0
    }

    this.choreo.update(dtMs)
    this.ring.update(dtMs)
    // Idle pauses while a satellite is focused (its static override must survive), while
    // a ghost-select streams, and in the overview (else its light-breathing would undo
    // the setDim and its drift would spin the mini object on the bench).
    if (this.focusedSatellite === null && !this.streaming && !this.state.isOverview) {
      this.idle.update(dtMs)
    }

    this.updateTilt(dtMs)
    this.updateSheetRaise(dtMs)
    this.updateStreaming(dtMs)
    // Always advance the bench fade so an exitOverview fade-out completes even after
    // the mode has already left 'overview' (no-op once opacity == target).
    this.bench.update(dtMs)
  }

  private updateTilt(dtMs: number): void {
    if (this.reducedMotion) return
    let tx = this.tiltRawX
    let ty = this.tiltRawY
    if (!this.tiltActive) {
      this.tiltClockMs += dtMs
      const tS = this.tiltClockMs / 1000
      const vt = IDLE.virtualTiltDeg / FEEL.tiltGainDeg
      tx = vt * Math.sin((2 * Math.PI * tS) / IDLE.virtualTiltPeriodS)
      ty = vt * 0.6 * Math.sin((2 * Math.PI * tS) / (IDLE.virtualTiltPeriodS * 1.37))
    }
    this.curTiltX += (tx - this.curTiltX) * FEEL.tiltSmoothingLerp
    this.curTiltY += (ty - this.curTiltY) * FEEL.tiltSmoothingLerp
    const scale = this.state.isOverview ? NAV.tiltOverviewScale : 1
    this.env.setTilt(this.curTiltX * scale, this.curTiltY * scale)
    this.ring.root.rotation.z = this.curTiltX * NAV.tiltRingMultiplier * scale * DEG
    if (this.state.isOverview) this.bench.setParallax(this.curTiltX * scale, this.curTiltY * scale)
  }

  private updateSheetRaise(dtMs: number): void {
    if (this.raiseCurY === this.raiseTargetY) return
    this.raiseCurY += (dtMs / NAV.sheetRaiseMs) * (this.raiseTargetY - this.raiseCurY)
    if (Math.abs(this.raiseTargetY - this.raiseCurY) < 1e-4) this.raiseCurY = this.raiseTargetY
    // Raise the object in frame by lowering the camera.
    this.camera.position.y = -this.raiseCurY
    this.camera.updateProjectionMatrix()
  }

  private updateStreaming(dtMs: number): void {
    if (!this.streaming) return
    this.streamElapsed += dtMs
    const t = Math.min(1, this.streamElapsed / this.choreo.lockMs)
    const e = t * t * (3 - 2 * t) // smoothstep — merged stream-in + recenter (spec §7, logged)
    this.artifact.root.position.set(this.streamFromX * (1 - e), this.streamFromY * (1 - e), 0)
    const s = this.streamScaleFrom + (1 - this.streamScaleFrom) * e
    this.artifact.root.scale.setScalar(s)
  }

  // ------------------------------------------------------------------ //
  // Tilt permission + device orientation                               //
  // ------------------------------------------------------------------ //

  private applyDeviceTilt(beta: number | null, gamma: number | null): void {
    const gx = this.deadzone(gamma ?? 0)
    const gy = this.deadzone((beta ?? 0) - 45) // ~45° neutral holding angle
    this.tiltRawX = Math.max(-1, Math.min(1, gx / FEEL.tiltGainDeg))
    this.tiltRawY = Math.max(-1, Math.min(1, gy / FEEL.tiltGainDeg))
    this.tiltActive = true
  }

  private deadzone(deg: number): number {
    const dz = FEEL.tiltDeadzoneDeg
    return Math.abs(deg) <= dz ? 0 : deg - Math.sign(deg) * dz
  }

  // ------------------------------------------------------------------ //
  // Idle invitation (spec §8 layer 5)                                  //
  // ------------------------------------------------------------------ //

  private fireInvitation(): void {
    const nextIdx = (this.current % 6) + 1
    const next = layoutForForm(FORMS[nextIdx - 1]!.id)
    this.choreo.scrub(
      IDLE.invitationPeakProgress,
      next.transforms,
      { targetIndex: nextIdx, direction: 1 },
      IDLE.invitationPeakProgress,
    )
    this.ring.nudge(IDLE.invitationRingDeg, 1)
    this.choreo.refund(IDLE.invitationSettleMs)
    this.ring.refund(IDLE.invitationSettleMs)
  }

  // ------------------------------------------------------------------ //
  // Special-tap collider seating                                       //
  // ------------------------------------------------------------------ //

  private seatSpecialColliders(formIndex: number): void {
    this.hitMap = []
    _q.identity()
    let slot = 0
    const seat = (pos: [number, number, number], hit: TapHit): void => {
      if (slot >= 6) return
      _v.set(pos[0], pos[1], pos[2])
      _m.compose(_v, _q, ONE_SCALE)
      this.hitColliders.setMatrixAt(slot, _m)
      this.hitMap[slot] = hit
      slot++
    }
    if (formIndex === 5) {
      const rd = layoutForForm('rd')
      rd.satellites?.forEach((sat, i) => {
        seat(this.centroid(rd, sat.partIds), { kind: 'satellite', index: i })
      })
      seat([0, 0, 0], { kind: 'core' })
    } else if (formIndex === 6) {
      const t = layoutForForm('contact').transforms[INK_DROP_PART_ID]!
      seat([t.p[0], t.p[1], t.p[2]], { kind: 'inkdrop' })
    }
    for (; slot < 6; slot++) {
      _v.set(999, 999, 999)
      _m.compose(_v, _q, ONE_SCALE)
      this.hitColliders.setMatrixAt(slot, _m)
    }
    this.hitColliders.instanceMatrix.needsUpdate = true
  }

  private viewportWorldHeight(): number {
    return 2 * Math.abs(this.camera.position.z) * Math.tan((this.camera.fov * DEG) / 2)
  }

  private killInertia(): void {
    this.spinVelDegPerS = 0
  }

  private vw(): number {
    return typeof window !== 'undefined' ? window.innerWidth : 393
  }
  private vh(): number {
    return typeof window !== 'undefined' ? window.innerHeight : 852
  }

  // ------------------------------------------------------------------ //
  // DOM wiring — the only browser-touching entry (never at import)      //
  // ------------------------------------------------------------------ //

  attach(el: HTMLElement): void {
    this.gestures.attach(el)

    const onKey = (e: KeyboardEvent): void => {
      if (this.handleKey(e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    this.detachers.push(() => window.removeEventListener('keydown', onKey))

    const onHash = (): void => this.applyHash(location.hash)
    window.addEventListener('hashchange', onHash)
    this.detachers.push(() => window.removeEventListener('hashchange', onHash))

    const onPop = (): void => {
      if (this.state.isOverview) this.exitOverview()
    }
    window.addEventListener('popstate', onPop)
    this.detachers.push(() => window.removeEventListener('popstate', onPop))

    const onOrient = (e: DeviceOrientationEvent): void => this.applyDeviceTilt(e.beta, e.gamma)
    if (this.requestTilt) {
      const grant = (): void => {
        void this.requestTilt!().then((ok) => {
          if (ok) window.addEventListener('deviceorientation', onOrient)
        })
        el.removeEventListener('pointerdown', grant)
      }
      el.addEventListener('pointerdown', grant, { once: true })
    } else if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      window.addEventListener('deviceorientation', onOrient)
      this.detachers.push(() => window.removeEventListener('deviceorientation', onOrient))
    }

    if (typeof location !== 'undefined' && location.hash) this.applyHash(location.hash)
  }

  detach(): void {
    for (const d of this.detachers) d()
    this.detachers.length = 0
    this.gestures.detach()
  }

  /** Reframe on resize / orientation: cancel a live scrub with a refund (spec §5). */
  reframe(): void {
    this.refundScrub()
    if (this.raiseTargetY !== 0) this.raiseTargetY = NAV.sheetRaiseVh * this.viewportWorldHeight()
  }

  // — DEV screenshot seams —
  setFrozen(f: boolean): void {
    this.frozen = f
  }
  get isFrozen(): boolean {
    return this.frozen
  }
  getState(): { mode: string; form: number; focused: number | null } {
    return { mode: this.state.mode, form: this.current, focused: this.focusedSatellite }
  }
  /** The object parent-group yaw (test / verification hook). */
  get objectYaw(): number {
    return this.artifact.root.rotation.y
  }
}
