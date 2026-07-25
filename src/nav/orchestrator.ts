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
import { ACCENTS, ARRIVAL, BENCH, FEEL, IDLE, MATERIALS, NAV, RING, STORAGE, STUDIO } from '../feel/constants'
import { FORMS, FORM_IDS } from '../content/content'
import { layoutForForm, type FormLayout } from '../artifact/forms'
import { Choreographer, type Direction, type MorphMode } from '../artifact/choreographer'
import { Idle } from '../artifact/idle'
import { INK_DROP_PART_ID, PART_COUNT, type Artifact, type PartTransform } from '../artifact/parts'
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
    /** Fires when a form settles (lock) and on a post-boot re-seat (deep link / DEV) —
     * the title/mirror settle on the destination (spec §4). */
    onFormChange?(form: number): void
    /** Fires when a morph commits — the title begins its wipe-out and any open sheet
     * begins its cross-fade (spec §4, §5). `fromForm` is the pose being left; `lockMs`
     * is the committed envelope's total duration (the wipe timing scales to it). */
    onMorphCommit?(fromForm: number, toForm: number, lockMs: number): void
    /** Fires every morph frame — drives the title wipe-in + numeral roll (spec §4). */
    onMorphProgress?(progress: number, toForm: number): void
    /** Fires once on a first-visit home arrival — plays the teaching chevron (spec §9). */
    onTeach?(): void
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

/** Front-centre parking pose of a focused ORRERY satellite (artifact-local; a layout
 * position, kept inline with the forms.ts geometry-proportion precedent). Shared by
 * the focus swing AND the hit-collider seat so a tap on the swung satellite lands. */
const FOCUS_FRONT: [number, number, number] = [0, 0.06, 0.42]

/** A mutable transform view fed to applyTransforms (never reallocated). */
interface MutTransform {
  p: number[]
  q: number[]
  s: number[]
}

/** Preallocated 70-transform buffer for the satellite-focus swing — zero per-frame
 * allocation while the swing animates (binding convention). */
const _focusOut: MutTransform[] = Array.from({ length: PART_COUNT }, () => ({
  p: [0, 0, 0],
  q: [0, 0, 0, 1],
  s: [1, 1, 1],
}))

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
  private readonly storage: OrchestratorOptions['storage']

  /** The committed / destination form (advances instantly on nav — indicator = target). */
  current: number
  /** True once the visitor has navigated at all — flips FORM 06's title from the
   * wordmark+manifesto home reveal to "Make With Us" (spec §2). Runtime only. */
  private _hasNavigatedAway = false
  /** Set on a first-visit home arrival; the teaching chevron + pre-tension nudge fire at
   * the arrival LOCK (spec §9 ~t=2.3s), not the moment arrive() is called. Cleared if the
   * visitor engages (nav / swipe / ghost-select) before the assembly seats. */
  private _pendingTeach = false
  /** A return visitor (localStorage) gets the compressed 0.9s assembly, no teaching
   * (spec §9). Read once at construction; the visited flag is set on first arrival. */
  private readonly returning: boolean
  /** Guards the constructor's baseline seat from firing onFormChange (the pre-arrival
   * home title is set by the arrival wipe-in / main's reduced-motion path). */
  private booted = false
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
  private raiseAnimMs: number = NAV.sheetRaiseMs // the raise ease duration (reframe swaps in NAV.reframeMs)

  // — Overview bench horizontal-drag parallax (spec §5) —
  private benchDragParallax = 0

  // — Tap press-ack scale dip (spec §5) —
  private pressAckElapsed = Infinity // Infinity = inactive

  // — Overview history: our own pushed entry, popped on a non-Back exit (spec §7) —
  private suppressPop = false

  // — ORRERY satellite focus —
  private focusedSatellite: number | null = null
  // Focus swing animation (spec §2, NAV.satelliteFocusMs): phase 0 = seated bud, 1 =
  // satellite parked front-centre at 1.6×, core dimmed. Interpolated in updateFocus.
  private focusPhase = 0
  private focusTarget = 0
  private focusPartIds: number[] = [] // parts of the focused satellite (endpoints precomputed)
  private readonly focusFromP: number[] = [] // seated positions (flat xyz per focusPartIds entry)
  private readonly focusFromS: number[] = []
  private readonly focusToP: number[] = [] // front-centre positions
  private readonly focusToS: number[] = []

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
    this.storage = opts.storage ?? null
    this.current = opts.startForm ?? 6
    this.returning = this.storage?.getItem(STORAGE.visited) === '1'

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
          // The title begins its wipe-out + any open sheet its cross-fade (spec §4,§5).
          // `this.current` is still the pose being LEFT — nav sites set it after morphTo.
          this.hooks?.onMorphCommit?.(this.current, targetIndex, this.choreo.lockMs)
        },
        onProgress: (p, targetIndex) => {
          this.hooks?.onMorphProgress?.(p, targetIndex)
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
          // Teaching beat (spec §9): ONLY after the SIGNATURE assembly seats, and only if
          // the visitor has not already engaged — the chevron rises + a 10% pre-tension
          // nudge toward Form 01 settles back. Deferred from arrive() so it lands at the
          // post-lock ~t=2.3s beat, not ~0.4s into the fly-in before input arms (T5 R1).
          if (this._pendingTeach && targetIndex === 6 && !this._hasNavigatedAway) {
            this._pendingTeach = false
            // Arrival ring beat (spec §9): the ring fades in and performs one 600ms
            // calibration spin parking tick 6 in the reticle — hidden through the
            // assembly, revealed here (returning visitors skip it; reduced motion never
            // reaches here). Runs alongside the object teaching nudge + chevron.
            this.ring.calibrate()
            this.hooks?.onTeach?.()
            this.fireTeachNudge()
          }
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
    this.booted = true
  }

  /** Whether the visitor has navigated at all — drives FORM 06's home-vs-"Make With
   * Us" title framing (spec §2). Read by the title layer via the form-change hook. */
  get hasNavigatedAway(): boolean {
    return this._hasNavigatedAway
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
    // A hard re-seat (deep link) bypasses the closeSheet transition, so fire the
    // sheet-close hook here or T5's sheet DOM would stay docked over the new form
    // (T4 review R1). hardReset below clears the machine's sheet state.
    if (this.state.isSheetOpen) this.hooks?.onCloseSheet?.(this.current)
    // Clean-slate the view so a seat is never contaminated by a prior overview/focus.
    this.focusedSatellite = null
    this.focusPhase = 0
    this.focusTarget = 0
    this.benchDragParallax = 0
    this.pressAckElapsed = Infinity
    this.artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity
    this.streaming = false
    this.bench.hideImmediate()
    this.env.setDim(1)
    this.ring.root.visible = true
    this.recenterObject()
    this.raiseTargetY = 0
    this.raiseCurY = 0
    this.raiseAnimMs = NAV.sheetRaiseMs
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
    // A post-boot re-seat (runtime deep link / DEV screenshot seam) settles the title +
    // mirror immediately; the constructor's baseline seat leaves that to the arrival
    // wipe-in (or main's reduced-motion path), so it does not flash before the assembly.
    if (this.booted) this.hooks?.onFormChange?.(form.index)
  }

  /**
   * Play the arrival assembly (spec §9): the parts stream in from the frame edges and
   * machine-assemble FORM 06 / SIGNATURE. The object is interactive throughout — an
   * early swipe re-targets like spam (via navTo), never a lockout. Cosmetic over the
   * idle baseline the constructor already seated.
   */
  arrive(returning: boolean = this.returning): void {
    // Return visits (localStorage) get the compressed 0.9s assembly, no teaching (spec §9).
    this.markVisited()
    const sig = layoutForForm('contact')
    const arrivalDurationMs = returning ? ARRIVAL.returnAssemblyMs : FEEL.arrivalAssemblyMs
    this.choreo.morphTo(sig.transforms, { targetIndex: 6, direction: 1, mode: 'arrival', arrivalDurationMs })
    this.current = 6
    // The chevron + pre-tension nudge are DEFERRED to the arrival lock (onLock), not
    // fired here — otherwise they play ~0.4s into the fly-in, before input even arms
    // (spec §9 puts the teaching beat at the post-lock ~t=2.3s; T5 review R1).
    this._pendingTeach = !returning && !this.reducedMotion
    // Arrival ring beat (spec §9): hide the ring through the assembly so it can fade in
    // + calibration-spin at the lock. A return visit keeps the ring parked (no spin);
    // reduced motion never plays arrive() (main.ts seats + fades the scene instead).
    if (!returning && !this.reducedMotion) this.ring.hideForArrival()
  }

  /** Set the localStorage "visited" flag so the NEXT visit compresses (spec §9). */
  private markVisited(): void {
    this.storage?.setItem(STORAGE.visited, '1')
  }

  /**
   * Compressed arrival on a deep-linked form (spec §10): seat the target's baseline
   * then play the part-assembly so a shared link still gets an assembly intro (not an
   * instant snap). Reduced-motion seats immediately (spec §9 — information, no
   * choreography).
   */
  arriveOnForm(index: number): void {
    // A deep-link visit still counts as a visit — mark it so the NEXT home visit also
    // compresses (spec §9/§10). Without this a linked first visit left the full 1.4s
    // assembly armed for later (T5 review R1 minor).
    this.markVisited()
    this.seatForm(index)
    if (this.reducedMotion) return
    const layout = layoutForForm(FORMS[(((index - 1) % 6) + 6) % 6]!.id)
    // Deep links land on a COMPRESSED assembly (spec §10 "compressed arrival"), not the
    // full 1.4s first-visit envelope.
    this.choreo.morphTo(layout.transforms, {
      targetIndex: index,
      direction: 1,
      mode: 'arrival',
      arrivalDurationMs: ARRIVAL.returnAssemblyMs,
    })
    this.current = index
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
    // Only a move to a DIFFERENT form counts as navigating away. A same-form re-target
    // mid-assembly (e.g. tapping ring-tick 06 during the arrival) must NOT flip FORM 06's
    // home title to "Make With Us" without the visitor ever leaving 06 (spec §2; T5 R1).
    if (target !== this.current) {
      this._hasNavigatedAway = true // FORM 06 now titles "Make With Us" on return (spec §2)
      this._pendingTeach = false // the visitor engaged — cancel the pending teaching beat
    }
    // A nav away from a focused ORRERY satellite unfocuses it (restore the seated pose,
    // full core, orbit colliders) so the morph starts from the ORRERY baseline.
    if (this.focusedSatellite !== null) this.completeUnfocus()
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

  /** Next / previous form with wrap (swipe · wheel · arrows). Inert in the overview —
   * there the bench is the map; nav channels are gated (spec §5, T4 review R1). */
  stepForm(dir: Direction): void {
    if (this.state.isOverview) return
    const target = ((((this.current - 1 + dir) % 6) + 6) % 6) + 1
    this.idle.notifySwiped()
    this.killInertia()
    this.navTo(target)
  }

  /** Ring-tick / numeric-key jump — a direct standard-envelope tween (never chained).
   * Inert in the overview (ghost-select is the overview's jump — spec §5, §7). */
  jumpTo(target: number): void {
    if (this.state.isOverview) return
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
    // In the overview: horizontal drag = gentle bench parallax, vertical swipes inert
    // (spec §5). Never rotate the mini object or scrub a morph here (T4 review R1).
    if (this.state.isOverview) {
      if (axis === 'horizontal') {
        this.benchDragParallax = Math.max(-1, Math.min(1, this.benchDragParallax + s.ddx * BENCH.dragParallaxPerPx))
      }
      return
    }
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
    // Overview gates both channels: no object rotation/fling, no scrub commit (spec §5).
    if (this.state.isOverview) {
      this.scrubStarted = false
      return
    }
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
    // Commit only when the finger's DISPLACEMENT or its release FLICK agrees with the
    // scrub direction. Checking displacement sign alone let a back-flick (scrubbed
    // down, flicked up at release) commit on |vy| — the fling opposed the scrub
    // (T4 review R1). Each path now carries its own direction check.
    const dispDir: Direction = s.dy < 0 ? 1 : -1
    const velDir: Direction = s.vy < 0 ? 1 : -1
    const distCommit = Math.abs(s.dy) >= FEEL.swipeCommitDistancePx && dispDir === this.scrubDir
    const velCommit = Math.abs(s.vy) >= FEEL.swipeCommitVelocityPxPerMs && velDir === this.scrubDir
    if (distCommit || velCommit) this.commitScrub()
    else this.refundScrub()
    this.scrubStarted = false
  }

  private handleWheelScrub(progress: number, dir: Direction): void {
    if (this.state.isOverview) return // nav channels gated in the overview (spec §5)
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
    this._hasNavigatedAway = true
    this._pendingTeach = false // the visitor swiped — cancel the pending teaching beat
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
    // Legality FIRST (T4 review R1): a rejected pinch — e.g. from sheetOpen, where
    // 'overview' is not a legal target — must NOT snap the under-sheet morph.
    if (!this.state.enterOverview()) return
    // Never explode a half-configured object (spec §5): quick-finish a live morph over
    // pinchFastForwardMs so the mini finishes assembling at its station during the fade.
    if (this.choreo.state === 'morphing') this.choreo.fastForward(FEEL.pinchFastForwardMs)
    this.killInertia()
    this.idle.notifySwiped()
    this.benchDragParallax = 0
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

  /** Exit the overview. `fromPop` = the exit was driven by browser Back (the history
   * entry is already gone); any other caller consumes the pushed entry (spec §7). */
  exitOverview(fromPop = false): void {
    if (!this.state.isOverview) return
    this.state.exitOverview()
    this.bench.setOpen(false)
    this.env.setDim(1)
    this.ring.root.visible = true
    this.ring.setOpacityState('idle')
    this.benchDragParallax = 0
    this.recenterObject()
    this.popOverviewHistory(fromPop)
  }

  /** Consume the history entry enterOverview pushed, unless Back already popped it —
   * else stray entries accumulate and the first Back after a pinch/Esc/tap exit is
   * swallowed (spec §7, T4 review R1). */
  private popOverviewHistory(fromPop: boolean): void {
    if (fromPop || typeof history === 'undefined') return
    this.suppressPop = true // the resulting popstate is ours — don't re-run the exit
    history.back()
  }

  /** Ghost-select in the overview: stream the parts into that station reconfiguring,
   * then recenter out (spec §7). */
  selectGhost(target: number): void {
    if (!this.state.isOverview) return
    if (target === this.current) {
      this.exitOverview()
      return
    }
    this._hasNavigatedAway = true
    this._pendingTeach = false // the visitor engaged — cancel the pending teaching beat
    const from = this.bench.stationLocal(this.current)
    this.streamFromX = from.x
    this.streamFromY = from.y
    this.streamScaleFrom = this.bench.miniScale
    this.streaming = true
    this.streamElapsed = 0
    this.bench.setOpen(false)
    this.state.selectOverview(target)
    // The overview is now closing into a morph — consume its pushed history entry too.
    this.popOverviewHistory(false)
    const { direction, steps, layout } = this.routeTo(target)
    this.choreo.morphTo(layout.transforms, { targetIndex: target, direction, mode: 'standard' })
    this.ring.morphTo(target, direction, steps, this.choreo.lockMs)
    this.current = target
  }

  private finishStreaming(): void {
    this.recenterObject()
    this.state.lockMorph()
    this.env.setDim(1)
    // Restore the orbital ring hidden by enterOverview — the NORMAL ghost-select path
    // never did, leaving the only persistent nav UI gone after a stream-lock (T4
    // review R1 blocking 3).
    this.ring.root.visible = true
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
    this.raiseAnimMs = NAV.sheetRaiseMs
    this.raiseTargetY = NAV.sheetRaiseVh * this.viewportWorldHeight()
    this.idle.setSheetOpen(true)
    this.ring.setOpacityState('sheet')
    this.hooks?.onOpenSheet?.(form, satelliteId)
  }

  closeSheet(): void {
    if (!this.state.closeSheet()) return
    this.raiseAnimMs = NAV.sheetRaiseMs
    this.raiseTargetY = 0
    this.idle.setSheetOpen(false)
    this.ring.setOpacityState('idle')
    if (this.focusedSatellite !== null) this.unfocusSatellite()
    this.hooks?.onCloseSheet?.(this.current)
  }

  /** Focus one ORRERY satellite: SWING it front-centre / scale 1.6× / dim the core 40%
   * over NAV.satelliteFocusMs (spec §2). The hit-collider follows to the front so a
   * second tap on the swung satellite opens its venture (T4 review R1 blocking 4). */
  focusSatellite(index: number): void {
    const rd = layoutForForm('rd')
    const sat = rd.satellites?.[index]
    if (!sat) return
    this.prepareFocusEndpoints(rd, sat.partIds)
    this.focusedSatellite = index
    this.focusTarget = 1
    this.seatSpecialColliders(5) // reseat: the focused satellite's collider moves to FOCUS_FRONT
    if (this.reducedMotion) this.settleFocus()
  }

  /** Begin returning a focused satellite to its orbit (animated over satelliteFocusMs). */
  unfocusSatellite(): void {
    if (this.focusedSatellite === null) return
    this.focusTarget = 0
    if (this.reducedMotion) this.settleFocus()
  }

  /** Precompute the focused satellite's per-part from/to endpoints (front-centre park)
   * once per focus, so the per-frame swing allocates nothing (binding convention). */
  private prepareFocusEndpoints(rd: FormLayout, partIds: number[]): void {
    const c = this.centroid(rd, partIds)
    const k = NAV.satelliteFocusScale
    this.focusPartIds = partIds
    this.focusFromP.length = 0
    this.focusFromS.length = 0
    this.focusToP.length = 0
    this.focusToS.length = 0
    for (const id of partIds) {
      const t = rd.transforms[id]!
      this.focusFromP.push(t.p[0], t.p[1], t.p[2])
      this.focusFromS.push(t.s[0], t.s[1], t.s[2])
      this.focusToP.push(FOCUS_FRONT[0] + (t.p[0] - c[0]) * k, FOCUS_FRONT[1] + (t.p[1] - c[1]) * k, FOCUS_FRONT[2] + (t.p[2] - c[2]) * k)
      this.focusToS.push(t.s[0] * k, t.s[1] * k, t.s[2] * k)
    }
  }

  /** Advance the focus swing by dt and write the interpolated pose (spec §2). */
  private updateFocus(dtMs: number): void {
    if (this.focusPhase === this.focusTarget) return
    const dir = Math.sign(this.focusTarget - this.focusPhase)
    this.focusPhase = Math.max(0, Math.min(1, this.focusPhase + dir * (dtMs / NAV.satelliteFocusMs)))
    this.applyFocus(this.focusPhase)
    if (this.focusPhase === 0 && this.focusTarget === 0) this.completeUnfocus()
  }

  /** Snap the swing to its target (reduced motion + DEV screenshot seam). */
  settleFocus(): void {
    if (this.focusPhase !== this.focusTarget) {
      this.focusPhase = this.focusTarget
      this.applyFocus(this.focusPhase)
    }
    if (this.focusPhase === 0 && this.focusedSatellite !== null) this.completeUnfocus()
  }

  /** Write the ORRERY pose with the focused satellite lerped from→to by `phase`, and
   * the core emissive dimmed proportionally. Reuses the preallocated _focusOut buffer. */
  private applyFocus(phase: number): void {
    const base = layoutForForm('rd').transforms
    for (let id = 0; id < PART_COUNT; id++) {
      const t = base[id]!
      const o = _focusOut[id]!
      o.p[0] = t.p[0]; o.p[1] = t.p[1]; o.p[2] = t.p[2]
      o.q[0] = t.q[0]; o.q[1] = t.q[1]; o.q[2] = t.q[2]; o.q[3] = t.q[3]
      o.s[0] = t.s[0]; o.s[1] = t.s[1]; o.s[2] = t.s[2]
    }
    for (let i = 0; i < this.focusPartIds.length; i++) {
      const o = _focusOut[this.focusPartIds[i]!]!
      const j = i * 3
      o.p[0] = this.focusFromP[j]! + (this.focusToP[j]! - this.focusFromP[j]!) * phase
      o.p[1] = this.focusFromP[j + 1]! + (this.focusToP[j + 1]! - this.focusFromP[j + 1]!) * phase
      o.p[2] = this.focusFromP[j + 2]! + (this.focusToP[j + 2]! - this.focusFromP[j + 2]!) * phase
      o.s[0] = this.focusFromS[j]! + (this.focusToS[j]! - this.focusFromS[j]!) * phase
      o.s[1] = this.focusFromS[j + 1]! + (this.focusToS[j + 1]! - this.focusFromS[j + 1]!) * phase
      o.s[2] = this.focusFromS[j + 2]! + (this.focusToS[j + 2]! - this.focusFromS[j + 2]!) * phase
    }
    this.artifact.applyTransforms(_focusOut as unknown as readonly PartTransform[])
    const dim = 1 - (1 - NAV.satelliteCoreDim) * phase
    this.artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity * dim
  }

  /** Restore the seated ORRERY + full core glow + orbit colliders (swing done at 0). */
  private completeUnfocus(): void {
    this.artifact.applyTransforms(layoutForForm('rd').transforms)
    this.artifact.materials.C.emissiveIntensity = MATERIALS.familyC.emissiveIntensity
    this.focusedSatellite = null
    this.focusPhase = 0
    this.focusTarget = 0
    this.focusPartIds = []
    this.seatSpecialColliders(5)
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
    // A tap on the object raised ABOVE an open sheet dismisses it — "tap above dismisses"
    // (spec §5 sheet row) covers the object floating over the sheet, not only the bare
    // background (T5 review R1 minor).
    if (this.state.isSheetOpen) {
      this.closeSheet()
      return
    }
    // Any assembly/morph in flight — nav 'morphing' OR the vestigial-idle ARRIVAL
    // assembly (nav stays 'idle' through it) — gates the tap by morph progress
    // (spec §5, §9). A raw nav-mode check let a tap at t≈0.3s open the sheet over a
    // half-assembled scatter (T4 review R1).
    if (this.choreo.state === 'morphing') {
      if (this.choreo.progress < FEEL.tapIgnoreUntilMorphProgress) return
      this.triggerPressAck()
      this.openSheet(this.current)
      return
    }
    if (this.state.mode === 'idle') {
      this.triggerPressAck()
      this.openSheet(this.current)
    }
  }

  /** Momentary tap press-ack: dip the object to pressAckScale and spring back over
   * pressAckMs (spec §5). Only fires on an object tap that lands in the normal view. */
  private triggerPressAck(): void {
    if (!this.state.isOverview && !this.streaming) this.pressAckElapsed = 0
  }

  private updatePressAck(dtMs: number): void {
    if (this.pressAckElapsed === Infinity) return
    if (this.state.isOverview || this.streaming) {
      this.pressAckElapsed = Infinity // overview/streaming own the object scale — abort the ack
      return
    }
    this.pressAckElapsed += dtMs
    const t = Math.min(1, this.pressAckElapsed / NAV.pressAckMs)
    const dip = Math.sin(Math.PI * t) // 0 → 1 → 0 over pressAckMs
    this.artifact.root.scale.setScalar(1 - (1 - NAV.pressAckScale) * dip)
    if (t >= 1) {
      this.artifact.root.scale.setScalar(1)
      this.pressAckElapsed = Infinity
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
          const n = Number(key)
          // In the overview a digit selects that station's ghost (the overview's jump);
          // the raw jumpTo path is gated off there (spec §5, §7, T4 review R1).
          if (this.state.isOverview) {
            if (n === this.current) this.exitOverview()
            else this.selectGhost(n)
          } else {
            this.jumpTo(n)
          }
          return true
        }
        return false
    }
  }

  // ------------------------------------------------------------------ //
  // Deep links (spec §10)                                              //
  // ------------------------------------------------------------------ //

  /**
   * Apply a location hash (spec §10). `initial` = the boot-time / first application:
   *   • no hash        → the normal home arrival (reduced motion is already seated)
   *   • #/<form>       → a COMPRESSED ARRIVAL on that form (assembly, not a snap)
   *   • #/overview     → open the bench
   * A later runtime hashchange (initial = false) morphs to the linked form / toggles
   * the overview, never replaying an arrival.
   */
  applyHash(hash: string, initial = false): void {
    const link = parseDeepLink(hash)
    if (!link) {
      if (initial && !this.reducedMotion) this.arrive()
      return
    }
    if (link.kind === 'overview') {
      this.enterOverview()
      return
    }
    if (initial) {
      this.arriveOnForm(link.index)
      return
    }
    if (link.index !== this.current) {
      if (this.state.isOverview) this.exitOverview()
      this.navTo(link.index)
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
    // Satellite-focus swing (spec §2) — advances the front-centre park + core dim.
    this.updateFocus(dtMs)
    // Idle pauses while a satellite is focused (its static override must survive), while
    // a ghost-select streams, and in the overview (else its light-breathing would undo
    // the setDim and its drift would spin the mini object on the bench).
    if (this.focusedSatellite === null && !this.streaming && !this.state.isOverview) {
      this.idle.update(dtMs)
    }

    // Overview horizontal-drag parallax eases back toward centre when not being dragged.
    if (this.benchDragParallax !== 0) {
      this.benchDragParallax += (0 - this.benchDragParallax) * FEEL.tiltSmoothingLerp
      if (Math.abs(this.benchDragParallax) < 1e-3) this.benchDragParallax = 0
    }

    this.updateTilt(dtMs)
    this.updateSheetRaise(dtMs)
    this.updateStreaming(dtMs)
    this.updatePressAck(dtMs)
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
    // Overview: compose the tilt parallax with the horizontal-drag parallax (spec §5).
    if (this.state.isOverview) {
      this.bench.setParallax(this.curTiltX * scale + this.benchDragParallax, this.curTiltY * scale)
    }
  }

  private updateSheetRaise(dtMs: number): void {
    if (this.raiseCurY === this.raiseTargetY) return
    this.raiseCurY += (dtMs / this.raiseAnimMs) * (this.raiseTargetY - this.raiseCurY)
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

  /**
   * The arrival TEACHING beat (spec §9): a 10% pre-tension nudge toward Form 01 that
   * settles back "while a slim chevron rises" — zero tutorial copy. Reuses the same
   * scrub cap-override + refund machinery as the idle invitation, at the pre-tension cap
   * (10%) rather than the invitation's 15%. Fired once, at the first-visit arrival lock.
   */
  private fireTeachNudge(): void {
    const nextIdx = (this.current % 6) + 1 // from SIGNATURE (06) → Form 01
    const next = layoutForForm(FORMS[nextIdx - 1]!.id)
    this.choreo.scrub(
      FEEL.preTensionMaxProgress,
      next.transforms,
      { targetIndex: nextIdx, direction: 1 },
      FEEL.preTensionMaxProgress,
    )
    this.choreo.refund(IDLE.invitationSettleMs)
    // The ring does NOT scrub here: §9's teaching beat is the OBJECT pre-tension + the
    // chevron; the ring is busy with its own arrival calibration spin (fired alongside
    // this at the lock). Moving the ring too would fight the calibration.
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
        // A focused satellite's collider parks at FOCUS_FRONT so a second tap on the
        // SWUNG satellite opens its venture, not the core (T4 review R1 blocking 4).
        const pos = i === this.focusedSatellite ? FOCUS_FRONT : this.centroid(rd, sat.partIds)
        seat(pos, { kind: 'satellite', index: i })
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
      // A popstate we triggered ourselves (history.back() in popOverviewHistory) must
      // not re-run the exit — just consume the flag (spec §7, T4 review R1).
      if (this.suppressPop) {
        this.suppressPop = false
        return
      }
      if (this.state.isOverview) this.exitOverview(true) // Back already popped the entry
    }
    window.addEventListener('popstate', onPop)
    this.detachers.push(() => window.removeEventListener('popstate', onPop))

    const onOrient = (e: DeviceOrientationEvent): void => this.applyDeviceTilt(e.beta, e.gamma)
    if (this.requestTilt) {
      const grant = (): void => {
        void this.requestTilt!().then((ok) => {
          if (ok) {
            window.addEventListener('deviceorientation', onOrient)
            this.detachers.push(() => window.removeEventListener('deviceorientation', onOrient))
          }
        })
        el.removeEventListener('pointerdown', grant)
      }
      el.addEventListener('pointerdown', grant, { once: true })
      // Register the grant listener for detach too, or it leaks if detach() runs
      // before the first tap (T4 review R1).
      this.detachers.push(() => el.removeEventListener('pointerdown', grant))
    } else if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      window.addEventListener('deviceorientation', onOrient)
      this.detachers.push(() => window.removeEventListener('deviceorientation', onOrient))
    }

    // Boot-time hash: home arrival, a compressed arrival on the linked form, or the
    // overview (spec §9, §10). Handles the deep-link assembly that main.ts no longer does.
    if (typeof location !== 'undefined') this.applyHash(location.hash, true)
  }

  detach(): void {
    for (const d of this.detachers) d()
    this.detachers.length = 0
    this.gestures.detach()
  }

  /** Reframe on resize / orientation (spec §5): cancel the active gesture with a refund,
   * then re-fit the framing over NAV.reframeMs (the sheet-raise re-fit animates, never
   * teleports). Also cancels the pointer session so the next move does not restart the
   * scrub the refund just cancelled (T4 review R1). */
  reframe(): void {
    this.refundScrub()
    this.gestures.cancel()
    this.raiseAnimMs = NAV.reframeMs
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
