/**
 * The six form layouts (spec §1, §2, §4).
 *
 * Each FormLayout maps ALL 70 parts to a target transform (position / rotation /
 * scale) for one division. Morphs between forms tween these entries; parts never
 * appear or disappear (spec §2). Layouts are DETERMINISTIC authored math — arcs,
 * stacks, geodesics, log-spirals and a sampler of the logo's S-path — never RNG.
 *
 * Distinctness is the stage's real deliverable (spec §2 binding test): the six
 * silhouettes must be blind-matchable —
 *   COMPASS   needle balanced inside two tilted gimbal rings, rose crown
 *   STACK     stepped tower of yawed decks on rod risers
 *   CORTEX    loose geodesic node-lattice sphere with a glowing folded core
 *   TURBINE   face-on radial rotor, log-spiral blades in a ring shroud
 *   ORRERY    central reactor bud + four micro-icon satellites on tilted tracks
 *   SIGNATURE the monogram: 18 vanes shingled along the logo S-path + plinth
 *
 * The S-path sampler (`sampleSPath`) is exported for reuse by the overview bench
 * (spec §7 — the ring unrolls into this same S).
 */
import { Euler, Quaternion, Vector3 } from 'three'
import { ACCENTS } from '../feel/constants'
import { FORMS } from '../content/content'
import { baseScaleFor, PARTS, PART_COUNT, type PartDef, type PartTransform } from './parts'

type Vec3 = [number, number, number]
type Quat = [number, number, number, number]

// ------------------------------------------------------------------ //
// Public types                                                       //
// ------------------------------------------------------------------ //

/** A single-part idle maintenance action (spec §8, 4–6 per form, never overlapping). */
export interface IdleAction {
  partId: number
  /** rotate = spin channel; shift = small translate; breathe = scale ±; blink = emissive pulse; precess = slow orbit. */
  kind: 'rotate' | 'shift' | 'breathe' | 'blink' | 'precess'
  /** Unit axis for rotate/precess (object space). */
  axis?: Vec3
  /** Degrees (rotate/precess), u (shift) or fraction (breathe). */
  amount: number
  /** Action period; the micro-action itself runs ~600ms (spec §8). */
  periodMs: number
}

/** One ORRERY satellite = a silhouette-legible micro-icon riding a tilted ring-track (spec §2). */
export interface SatelliteGroup {
  /** Matches content.ts satellite id (consumer | real-estate | trade | health). */
  id: string
  /** Part ids composing the micro-icon. */
  partIds: number[]
  /** The ring part id used as this satellite's orbit track. */
  trackRingId: number
  /** Orbit tilt of the track plane, radians. */
  tilt: number
  /** Starting phase along the track, 0→1. */
  phase: number
  /** Incommensurate orbit period, seconds (spec §8). */
  periodS: number
}

export interface FormLayout {
  id: string
  index: number
  /** 70 target transforms, indexed by part id. */
  transforms: PartTransform[]
  /** Parts that define the form's identity (tap focus / camera framing). */
  focal: number[]
  /** 4–6 authored idle-safe single-part actions (spec §8). */
  idleActions: IdleAction[]
  /** Authored best-face yaw, radians (idle drift settles toward this — spec §8). */
  bestFaceYaw: number
  /** Active accent hue. */
  accent: number
  /** ORRERY only. */
  satellites?: SatelliteGroup[]
}

// ------------------------------------------------------------------ //
// Math helpers — scratch reused; layouts build once at import        //
// ------------------------------------------------------------------ //

const _v = new Vector3()
const _v2 = new Vector3()
const _q = new Quaternion()
const _qa = new Quaternion()
const _qb = new Quaternion()
const _e = new Euler()
const _zAxis = new Vector3(0, 0, 1)
const DEG = Math.PI / 180

function qId(): Quat {
  return [0, 0, 0, 1]
}

function qAxis(x: number, y: number, z: number, angle: number): Quat {
  _v.set(x, y, z)
  if (_v.lengthSq() > 1e-12) _v.normalize()
  _q.setFromAxisAngle(_v, angle)
  return [_q.x, _q.y, _q.z, _q.w]
}

function qEuler(x: number, y: number, z: number): Quat {
  _e.set(x, y, z, 'XYZ')
  _q.setFromEuler(_e)
  return [_q.x, _q.y, _q.z, _q.w]
}

/** Orient the canonical +Z axis (SPAR/ROD length; VANE/RING normal) toward a direction. */
function qToDir(x: number, y: number, z: number): Quat {
  _v.set(x, y, z)
  const L = _v.length()
  if (L < 1e-9) return qId()
  _v.divideScalar(L)
  _q.setFromUnitVectors(_zAxis, _v)
  return [_q.x, _q.y, _q.z, _q.w]
}

/** a ∘ b (apply b then a). */
function qMul(a: Quat, b: Quat): Quat {
  _qa.set(a[0], a[1], a[2], a[3])
  _qb.set(b[0], b[1], b[2], b[3])
  _qa.multiply(_qb)
  return [_qa.x, _qa.y, _qa.z, _qa.w]
}

function smul(s: readonly [number, number, number], k: number): Vec3 {
  return [s[0] * k, s[1] * k, s[2] * k]
}

// ------------------------------------------------------------------ //
// The S-path sampler — the SIGNATURE spine (spec §2, §7)             //
// ------------------------------------------------------------------ //
//
// Two cubic-bézier segments in artifact XY (centred, height ≈ 1.05u) tracing the
// logo's S monogram: upper bowl sweeps right→left→down, lower bowl sweeps
// left→right→down. Echoes `src/assets/logo-mark.svg` proportions (tall S feather).

const S_SEGMENTS: Array<{ p0: [number, number]; c1: [number, number]; c2: [number, number]; p1: [number, number] }> = [
  { p0: [0.18, 0.52], c1: [-0.30, 0.44], c2: [-0.30, 0.06], p1: [0.04, -0.02] },
  { p0: [0.04, -0.02], c1: [0.34, -0.09], c2: [0.28, -0.44], p1: [-0.20, -0.52] },
]

export interface SPathSample {
  x: number
  y: number
  /** Unit tangent in XY. */
  tx: number
  ty: number
}

/** Sample the SIGNATURE S-path at t∈[0,1]; returns point + unit tangent (spec §2, §7). */
export function sampleSPath(t: number): SPathSample {
  const tc = t <= 0 ? 0 : t >= 1 ? 1 : t
  const seg = tc < 0.5 ? S_SEGMENTS[0]! : S_SEGMENTS[1]!
  const u = tc < 0.5 ? tc * 2 : (tc - 0.5) * 2
  const mu = 1 - u
  const { p0, c1, c2, p1 } = seg
  // Position — cubic Bernstein.
  const b0 = mu * mu * mu
  const b1 = 3 * mu * mu * u
  const b2 = 3 * mu * u * u
  const b3 = u * u * u
  const x = b0 * p0[0] + b1 * c1[0] + b2 * c2[0] + b3 * p1[0]
  const y = b0 * p0[1] + b1 * c1[1] + b2 * c2[1] + b3 * p1[1]
  // Tangent — derivative.
  const d0 = 3 * mu * mu
  const d1 = 6 * mu * u
  const d2 = 3 * u * u
  let tx = d0 * (c1[0] - p0[0]) + d1 * (c2[0] - c1[0]) + d2 * (p1[0] - c2[0])
  let ty = d0 * (c1[1] - p0[1]) + d1 * (c2[1] - c1[1]) + d2 * (p1[1] - c2[1])
  const L = Math.hypot(tx, ty) || 1
  tx /= L
  ty /= L
  return { x, y, tx, ty }
}

// ------------------------------------------------------------------ //
// Part selection (ordered lists by kind / size class)                //
// ------------------------------------------------------------------ //

const VANES = PARTS.filter((p) => p.kind === 'VANE')
const SPARS = PARTS.filter((p) => p.kind === 'SPAR')
const RODS = PARTS.filter((p) => p.kind === 'ROD')
const RINGS = PARTS.filter((p) => p.kind === 'RING')
const NODES = PARTS.filter((p) => p.kind === 'NODE')

const VANES_L = VANES.slice(0, 6)
const VANES_M = VANES.slice(6, 12)
const VANES_S = VANES.slice(12, 18)
const RINGS_L = RINGS.slice(0, 2)
const RINGS_M = RINGS.slice(2, 5)
const RINGS_S = RINGS.slice(5, 8)
const NODES_A = NODES.slice(0, 12)
const NODES_C = NODES.slice(12, 16)

// ------------------------------------------------------------------ //
// Placement helpers                                                  //
// ------------------------------------------------------------------ //

/**
 * Sentinel position for an UNPLACED part. Every form must author all 70 parts
 * explicitly (spec §2, binding); a part left here is a bug, not "at the origin".
 * The value is far out of frame so an unauthored part trips the bounded-coords
 * test AND the explicit-placement test (both in forms.test.ts) — the 70-part
 * count can no longer pass vacuously via an origin pre-fill.
 */
export const UNPLACED_SENTINEL = 9.99

function makeDefaults(): PartTransform[] {
  return PARTS.map((p) => ({ p: [UNPLACED_SENTINEL, UNPLACED_SENTINEL, UNPLACED_SENTINEL] as Vec3, q: qId(), s: baseScaleFor(p) }))
}

/** True if a transform was never authored (still at the unplaced sentinel). */
export function isUnplaced(t: PartTransform): boolean {
  return t.p[0] === UNPLACED_SENTINEL && t.p[1] === UNPLACED_SENTINEL && t.p[2] === UNPLACED_SENTINEL
}

function place(T: PartTransform[], part: PartDef, p: Vec3, q: Quat, s?: Vec3): void {
  T[part.id] = { p, q, s: s ?? (baseScaleFor(part) as Vec3) }
}

/** Place a SPAR/ROD spanning a→b: oriented along +Z, length scaled to the gap. */
function strut(T: PartTransform[], part: PartDef, a: Vec3, b: Vec3): void {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  const L = Math.hypot(dx, dy, dz) || 1e-3
  place(T, part, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], qToDir(dx, dy, dz), [1, 1, L])
}

/** Deterministic golden-angle point on a sphere of radius R (Fibonacci lattice). */
function fibSphere(i: number, n: number, R: number): Vec3 {
  const y = n <= 1 ? 0 : 1 - (i / (n - 1)) * 2
  const r = Math.sqrt(Math.max(0, 1 - y * y))
  const th = i * 2.399963229728653 // golden angle
  return [Math.cos(th) * r * R, y * R, Math.sin(th) * r * R]
}

/** Rotate a point by a quaternion tuple (build-time). */
function applyQ(p: Vec3, q: Quat): Vec3 {
  _v2.set(p[0], p[1], p[2])
  _qa.set(q[0], q[1], q[2], q[3])
  _v2.applyQuaternion(_qa)
  return [_v2.x, _v2.y, _v2.z]
}

/** Fold a leftover part into a small deterministic cluster (no RNG). */
function tuck(T: PartTransform[], part: PartDef, c: Vec3, i: number, count: number, spread: number, scale = 0.5): void {
  const p = fibSphere(i, Math.max(count, 2), spread)
  place(T, part, [c[0] + p[0], c[1] + p[1], c[2] + p[2]], qEuler(i * 0.7, i * 1.3, i * 0.9), smul(baseScaleFor(part), scale))
}

// ================================================================== //
// FORM 01 — COMPASS (needle in two tilted gimbal rings, rose crown)  //
// ================================================================== //

function layoutCompass(): FormLayout {
  const T = makeDefaults()

  // Needle spine — two long rods stacked into one tall vertical needle.
  strut(T, RODS[0]!, [0, -0.16, 0], [0, 0.42, 0]) // main shaft
  strut(T, RODS[1]!, [0, -0.5, 0], [0, -0.02, 0]) // lower pivot spike (balances on a point)
  place(T, NODES_A[11]!, [0, -0.52, 0], qId()) // the balance point at the tip
  place(T, NODES_A[0]!, [0, 0.0, 0], qId()) // central pivot bearing (largest hub)
  place(T, NODES_A[1]!, [0, 0.44, 0], qId()) // rose hub at the crown

  // Two tilted gimbal rings around the needle mid. Tilted well off face-on (T6 carried
  // review finding: the large gimbal read near-face-on at bestFaceYaw) so the two rings
  // clearly cross in 3D — a gimbal, not a flat hoop.
  place(T, RINGS_L[0]!, [0, 0.0, 0], qEuler(56 * DEG, 22 * DEG, 0))
  place(T, RINGS_L[1]!, [0, 0.0, 0], qEuler(-46 * DEG, -20 * DEG, 40 * DEG))
  // Inner bearing rings (medium) — the gimbal detent races, slightly tilted.
  place(T, RINGS_M[0]!, [0, 0.0, 0], qEuler(58 * DEG, 0, -20 * DEG))
  place(T, RINGS_M[1]!, [0, 0.16, 0], qAxis(1, 0, 0, 90 * DEG)) // horizontal card ring
  place(T, RINGS_M[2]!, [0, 0.0, 0], qEuler(-40 * DEG, 30 * DEG, 15 * DEG)) // third gimbal race (was unplaced)

  // Compass rose — 6 small vanes radiating flat at the crown.
  VANES_S.forEach((vane, k) => {
    const a = k * 60 * DEG
    place(
      T,
      vane,
      [Math.cos(a) * 0.1, 0.44, Math.sin(a) * 0.1],
      qMul(qAxis(0, 1, 0, a), qAxis(1, 0, 0, -90 * DEG)),
    )
    // spoke rod from hub to each rose point
    const rod = RODS[10 + k]
    if (rod) strut(T, rod, [0, 0.44, 0], [Math.cos(a) * 0.09, 0.44, Math.sin(a) * 0.09])
  })

  // Keel fletching — 6 large vanes as vertical fins around the lower shaft.
  VANES_L.forEach((vane, k) => {
    const a = k * 60 * DEG
    const y = -0.06 - (k % 3) * 0.11
    place(
      T,
      vane,
      [Math.cos(a) * 0.05, y, Math.sin(a) * 0.05],
      qMul(qAxis(0, 1, 0, a), qAxis(0, 0, 1, 90 * DEG)),
    )
  })

  // Secondary compass card — 6 medium vanes flat mid-height.
  VANES_M.forEach((vane, k) => {
    const a = k * 60 * DEG + 30 * DEG
    place(
      T,
      vane,
      [Math.cos(a) * 0.15, 0.06, Math.sin(a) * 0.15],
      qMul(qAxis(0, 1, 0, a), qAxis(1, 0, 0, -90 * DEG)),
      smul(baseScaleFor(vane), 0.8),
    )
  })

  // Gimbal axles through the pivot (the two tilted-ring pivot axes — spec-legible)
  // + an A-frame stand rising from a spread base. The old vertical flanks + top/
  // bottom rails closed into a flat rectangle that read as a picture frame (minor
  // review finding); the angled legs read as an instrument stand instead.
  strut(T, SPARS[2]!, [-0.24, 0.0, 0], [0.24, 0.0, 0]) // gimbal axle X
  strut(T, SPARS[3]!, [0, 0.0, -0.22], [0, 0.0, 0.22]) // gimbal axle Z
  strut(T, SPARS[0]!, [-0.18, -0.34, 0.12], [-0.05, 0.04, 0]) // stand leg (front-left)
  strut(T, SPARS[1]!, [0.18, -0.34, 0.12], [0.05, 0.04, 0]) // stand leg (front-right)
  // Small collar rings on the shaft.
  place(T, RINGS_S[0]!, [0, 0.22, 0], qAxis(1, 0, 0, 90 * DEG))
  place(T, RINGS_S[1]!, [0, -0.22, 0], qAxis(1, 0, 0, 90 * DEG))
  place(T, RINGS_S[2]!, [0, -0.4, 0], qAxis(1, 0, 0, 90 * DEG))

  // Gimbal pivot joints where the rings meet the axles.
  place(T, NODES_A[2]!, [0.24, 0, 0], qId())
  place(T, NODES_A[3]!, [-0.24, 0, 0], qId())
  place(T, NODES_A[4]!, [0, 0, 0.22], qId())
  place(T, NODES_A[5]!, [0, 0, -0.22], qId())

  // Spread base feet of the stand (an open tripod base, not a closed rail).
  strut(T, SPARS[4]!, [-0.18, -0.34, 0.12], [0.18, -0.34, 0.12]) // front foot rail
  strut(T, SPARS[5]!, [-0.1, -0.34, -0.14], [0.1, -0.34, -0.14]) // rear foot rail
  const restSpars = SPARS.slice(6)
  restSpars.forEach((s, i) => strut(T, s, [0, 0.1 - i * 0.05, 0.14], [0.1, 0.1 - i * 0.05, -0.14]))
  const restRods = RODS.slice(2, 10)
  restRods.forEach((r, i) => tuck(T, r, [0, 0.06, 0], i, restRods.length, 0.1, 0.9))
  // Emissive nodes as the lit compass jewels around the pivot.
  NODES_C.forEach((n, i) => {
    const a = i * 90 * DEG
    place(T, n, [Math.cos(a) * 0.06, 0.0, Math.sin(a) * 0.06], qId())
  })
  NODES_A.slice(6, 11).forEach((n, i) => tuck(T, n, [0, -0.02, 0], i, 5, 0.09, 1))

  return {
    id: 'consulting',
    index: 1,
    transforms: T,
    focal: [NODES_A[1]!.id, RODS[0]!.id, RINGS_L[0]!.id],
    idleActions: [
      { partId: RODS[0]!.id, kind: 'rotate', axis: [0, 1, 0], amount: 2, periodMs: 6000 }, // needle micro-correct (2° overshoot)
      { partId: RINGS_L[0]!.id, kind: 'precess', axis: [1, 0, 0], amount: 8, periodMs: 12000 },
      { partId: RINGS_L[1]!.id, kind: 'precess', axis: [0, 0, 1], amount: -8, periodMs: 15000 },
      { partId: NODES_C[0]!.id, kind: 'blink', amount: 0.15, periodMs: 5000 },
      { partId: VANES_S[0]!.id, kind: 'rotate', axis: [0, 1, 0], amount: 3, periodMs: 9000 },
    ],
    // A slight 3/4 yaw so the gimbal rings + A-frame stand present at an angle rather than
    // dead face-on (T6 carried review finding); rotations do not affect the position-based
    // distinctness signature.
    bestFaceYaw: 0.28,
    accent: ACCENTS.compass,
  }
}

// ================================================================== //
// FORM 02 — STACK (stepped tower of yawed decks on rod risers)       //
// ================================================================== //

function layoutStack(): FormLayout {
  const T = makeDefaults()
  const DECKS = 6
  const y0 = -0.4
  const dy = 0.16
  const yawStep = 8 * DEG // 6–10° per spec

  // 4 rod risers threading the whole tower at the corners.
  const riserXY: Array<[number, number]> = [
    [0.12, 0.12],
    [-0.12, 0.12],
    [-0.12, -0.12],
    [0.12, -0.12],
  ]
  riserXY.forEach(([x, z], i) => strut(T, RODS[i]!, [x, y0 - 0.02, z], [x, y0 + DECKS * dy, z]))

  // Vane lens decks (odd) and spar bar-decks (even), each yawed off the last.
  const lensVanes = [VANES_L, VANES_M, VANES_S] // 3 lens decks × 6 vanes
  const barSpars = [SPARS.slice(0, 4), SPARS.slice(4, 8), SPARS.slice(8, 12)] // 3 bar-decks × 4 spars
  let lensDeck = 0
  let barDeck = 0
  for (let d = 0; d < DECKS; d++) {
    const y = y0 + d * dy
    const yaw = d * yawStep
    if (d % 2 === 1) {
      // lens deck — 6 vanes fanned flat, in facing pairs
      const set = lensVanes[lensDeck++]!
      set.forEach((vane, k) => {
        const a = k * 60 * DEG + yaw
        const face = k % 2 === 0 ? 1 : -1
        place(
          T,
          vane,
          [Math.cos(a) * 0.11, y, Math.sin(a) * 0.11],
          qMul(qAxis(0, 1, 0, a + (face < 0 ? Math.PI : 0)), qAxis(1, 0, 0, -90 * DEG)),
          smul(baseScaleFor(vane), 0.85),
        )
      })
    } else {
      // spar bar-deck — 4 bars in a yawed asterisk platform
      const set = barSpars[barDeck++]!
      set.forEach((spar, k) => {
        const a = k * 45 * DEG + yaw
        strut(T, spar, [Math.cos(a) * 0.16, y, Math.sin(a) * 0.16], [Math.cos(a + Math.PI) * 0.16, y, Math.sin(a + Math.PI) * 0.16])
      })
    }
  }

  // Deck rim rings (medium) at three levels.
  RINGS_M.forEach((ring, i) => place(T, ring, [0, y0 + (i * 2 + 1) * dy, 0], qMul(qAxis(0, 1, 0, i * yawStep), qAxis(1, 0, 0, 90 * DEG))))
  RINGS_S.forEach((ring, i) => place(T, ring, [0, y0 + i * dy * 2, 0], qAxis(1, 0, 0, 90 * DEG)))
  // Large rings as base + crown platters.
  place(T, RINGS_L[0]!, [0, y0, 0], qAxis(1, 0, 0, 90 * DEG))
  place(T, RINGS_L[1]!, [0, y0 + DECKS * dy, 0], qMul(qAxis(0, 1, 0, DECKS * yawStep), qAxis(1, 0, 0, 90 * DEG)))

  // Crown node (blinks on the caret rhythm) — an emissive node at the very top.
  place(T, NODES_C[0]!, [0, y0 + DECKS * dy + 0.03, 0], qId(), smul(baseScaleFor(NODES_C[0]!), 1.2))
  // Riser joint hubs between decks.
  const jointNodes = NODES_A.slice(0, 8)
  jointNodes.forEach((n, i) => {
    const [x, z] = riserXY[i % 4]!
    place(T, n, [x, y0 + Math.floor(i / 4 + 1) * dy * 2, z], qId())
  })
  // Remaining rods + emissive nodes as caret ticks up the central spine (kept
  // inside the tower height so nothing pokes above the crown).
  const tickRods = RODS.slice(4)
  tickRods.forEach((r, i) => {
    const y = y0 + 0.05 + (i / (tickRods.length - 1)) * (DECKS * dy - 0.12)
    strut(T, r, [0, y, 0], [0, y + 0.04, 0])
  })
  NODES_C.slice(1).forEach((n, i) => place(T, n, [0, y0 + (i + 1) * dy * 1.5, 0], qId()))
  NODES_A.slice(8).forEach((n, i) => tuck(T, n, [0, 0, 0], i, 4, 0.14, 1))

  return {
    id: 'software',
    index: 2,
    transforms: T,
    focal: [NODES_C[0]!.id, RINGS_L[1]!.id, VANES_M[0]!.id],
    idleActions: [
      { partId: NODES_C[0]!.id, kind: 'blink', amount: 0.2, periodMs: 700 }, // crown caret
      { partId: VANES_L[0]!.id, kind: 'shift', axis: [0, 1, 0], amount: 0.01, periodMs: 4000 }, // shear wave
      { partId: VANES_M[0]!.id, kind: 'rotate', axis: [0, 1, 0], amount: 4, periodMs: 6000 },
      { partId: RINGS_M[1]!.id, kind: 'rotate', axis: [0, 1, 0], amount: 6, periodMs: 8000 },
      { partId: SPARS[4]!.id, kind: 'shift', axis: [0, 1, 0], amount: 0.008, periodMs: 5000 },
    ],
    bestFaceYaw: 0.3,
    accent: ACCENTS.stack,
  }
}

// ================================================================== //
// FORM 03 — CORTEX (geodesic node-lattice sphere + glowing core)     //
// ================================================================== //

function layoutCortex(): FormLayout {
  const T = makeDefaults()
  const R = 0.42

  // 16 node hubs on a Fibonacci geodesic sphere.
  const nodePos: Vec3[] = NODES.map((_, i) => fibSphere(i, NODES.length, R))
  NODES.forEach((n, i) => place(T, n, nodePos[i]!, qId()))

  // DEDUPED lattice edges (T2 review R2). Linking each node to its nearest for
  // rods and 2nd-nearest for spars produced ~10 coincident duplicate struts:
  // mutually-nearest node pairs get authored twice, and a spar can land exactly on
  // a rod. A shared used-edge set fixes it — each strut takes the node's nearest
  // UNUSED neighbour, so all 28 (16 rods + 12 spars) are geometrically distinct.
  const usedEdges = new Set<string>()
  const edgeKey = (x: number, y: number): string => (x < y ? `${x}-${y}` : `${y}-${x}`)
  const linkNearestUnused = (ai: number): number => {
    const a = nodePos[ai]!
    const ranked = nodePos
      .map((nj, j) => ({ j, d: (a[0] - nj[0]) ** 2 + (a[1] - nj[1]) ** 2 + (a[2] - nj[2]) ** 2 }))
      .filter((o) => o.j !== ai)
      .sort((x, y) => x.d - y.d)
    for (const { j } of ranked) {
      const k = edgeKey(ai, j)
      if (!usedEdges.has(k)) {
        usedEdges.add(k)
        return j
      }
    }
    return ranked[0]!.j // unreachable for 16 nodes / 28 edges; keeps a defined result
  }

  // 16 rod synapses: each node → its nearest unused neighbour — short edges that
  // hug the geodesic shell so the lattice reads as a sphere, not a centre tangle.
  RODS.forEach((rod, i) => {
    const ai = i % NODES.length
    strut(T, rod, nodePos[ai]!, nodePos[linkNearestUnused(ai)]!)
  })

  // 12 spars as a SECOND-ORDER lattice — each node → its next nearest unused
  // neighbour (its nearest is already carrying a rod), adding shell-hugging cross-
  // struts so the sphere reads as a built geodesic lattice. (Previously these 12
  // spars were unauthored and piled coincident at the origin as the central white
  // tangle; the dedup also removes the residual rod/spar coincidences.)
  SPARS.forEach((spar, i) => {
    const ai = i % NODES.length
    strut(T, spar, nodePos[ai]!, nodePos[linkNearestUnused(ai)]!)
  })

  // 3 large vanes as outer skull-plates, tangent to the sphere.
  const plateDirs: Vec3[] = [
    [0, 0.9, 0.4],
    [0.85, -0.2, 0.4],
    [-0.85, -0.2, 0.4],
  ]
  ;[VANES_L[0]!, VANES_L[1]!, VANES_L[2]!].forEach((vane, i) => {
    const d = plateDirs[i]!
    place(T, vane, [d[0] * R * 1.05, d[1] * R * 1.05, d[2] * R * 1.05], qToDir(d[0], d[1], d[2]), smul(baseScaleFor(vane), 1.05))
  })

  // 15 vanes folded small + tight as the glowing core (lit by the practical accent).
  const coreVanes = [VANES_L[3]!, VANES_L[4]!, VANES_L[5]!, ...VANES_M, ...VANES_S]
  coreVanes.forEach((vane, i) => {
    const p = fibSphere(i, coreVanes.length, 0.085)
    place(T, vane, p, qEuler(i * 0.6, i * 1.1, i * 0.9), smul(baseScaleFor(vane), 0.34))
  })
  // Emissive nodes at the core centre = the glow source.
  NODES_C.forEach((n, i) => {
    const p = fibSphere(i, 4, 0.04)
    place(T, n, p, qId(), smul(baseScaleFor(n), 1.0))
  })

  // 2 ring halos, tilted incommensurately.
  place(T, RINGS_L[0]!, [0, 0, 0], qEuler(20 * DEG, 10 * DEG, 0))
  place(T, RINGS_L[1]!, [0, 0, 0], qEuler(-32 * DEG, 40 * DEG, 15 * DEG))
  // Smaller rings as lattice receptors near outer nodes.
  const smallRings = [...RINGS_M, ...RINGS_S]
  smallRings.forEach((ring, i) => {
    const d = nodePos[(i * 3 + 1) % NODES.length]!
    place(T, ring, [d[0] * 0.95, d[1] * 0.95, d[2] * 0.95], qToDir(d[0], d[1], d[2]))
  })

  return {
    id: 'ai',
    index: 3,
    transforms: T,
    focal: [NODES_C[0]!.id, NODES_C[1]!.id, RINGS_L[0]!.id],
    idleActions: [
      { partId: RODS[3]!.id, kind: 'blink', amount: 0.25, periodMs: 3000 }, // firing chain hop
      { partId: RODS[7]!.id, kind: 'blink', amount: 0.25, periodMs: 4700 },
      { partId: RINGS_L[0]!.id, kind: 'precess', axis: [0, 1, 0], amount: 10, periodMs: 11000 },
      { partId: RINGS_L[1]!.id, kind: 'precess', axis: [1, 0, 0], amount: -10, periodMs: 13700 },
      { partId: NODES_C[0]!.id, kind: 'breathe', amount: 0.02, periodMs: 6000 }, // only form allowed scale-breath
    ],
    bestFaceYaw: 0,
    accent: ACCENTS.cortex,
  }
}

// ================================================================== //
// FORM 04 — TURBINE (face-on radial rotor, log-spiral blades)        //
// ================================================================== //

function layoutTurbine(): FormLayout {
  const T = makeDefaults()

  // Ring shroud (largest) + hub ring, in the XY plane facing the camera.
  place(T, RINGS_L[0]!, [0, 0, 0], qId()) // outer shroud
  place(T, RINGS_M[0]!, [0, 0, 0.01], qId()) // hub ring
  place(T, NODES_A[0]!, [0, 0, 0.02], qId()) // hub centre

  // 12 main blades (6 large + 6 medium) on a log-spiral, radiating from the hub.
  const mains = [...VANES_L, ...VANES_M]
  mains.forEach((vane, k) => {
    const a = (k / mains.length) * Math.PI * 2
    const r = 0.17 + 0.02 * (k % 2)
    const spiral = 22 * DEG // log-spiral pitch
    place(
      T,
      vane,
      [Math.cos(a) * r, Math.sin(a) * r, 0],
      qMul(qAxis(0, 0, 1, a + 90 * DEG + spiral), qAxis(1, 0, 0, 8 * DEG)),
      smul(baseScaleFor(vane), 0.95),
    )
  })

  // Blade-root bearings — the 11 non-hub A-nodes on a distinct inner detent ring.
  // Decoupled from the 12-blade loop so no node is written twice (the old
  // `1 + (k % 11)` mapping placed node 55 for both k=0 and k=11).
  NODES_A.slice(1).forEach((n, k) => {
    const a = (k / 11) * Math.PI * 2
    place(T, n, [Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0.01], qId())
  })

  // Inner impeller row — 6 small vanes, tighter spiral.
  VANES_S.forEach((vane, k) => {
    const a = (k / 6) * Math.PI * 2 + 30 * DEG
    place(
      T,
      vane,
      [Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0.02],
      qMul(qAxis(0, 0, 1, a + 90 * DEG + 30 * DEG), qAxis(1, 0, 0, 10 * DEG)),
      smul(baseScaleFor(vane), 0.9),
    )
  })

  // Spar X-brace stator behind the rotor.
  const braceA: Array<[number, number]> = [
    [0.42, 0.42],
    [-0.42, 0.42],
    [-0.42, -0.42],
    [0.42, -0.42],
  ]
  ;[SPARS[0]!, SPARS[1]!].forEach((spar, i) => {
    const s = braceA[i]!
    strut(T, spar, [s[0], s[1], -0.06], [-s[0], -s[1], -0.06])
  })
  // Radial stator struts.
  SPARS.slice(2, 8).forEach((spar, k) => {
    const a = (k / 6) * Math.PI * 2
    strut(T, spar, [0, 0, -0.05], [Math.cos(a) * 0.26, Math.sin(a) * 0.26, -0.05])
  })
  SPARS.slice(8).forEach((spar, k) => {
    const a = (k / 4) * Math.PI * 2 + 45 * DEG
    strut(T, spar, [Math.cos(a) * 0.1, Math.sin(a) * 0.1, -0.05], [Math.cos(a) * 0.3, Math.sin(a) * 0.3, -0.05])
  })

  // Rod axle through the centre (points at camera — short in silhouette) + rear rods as spokes.
  strut(T, RODS[0]!, [0, 0, -0.12], [0, 0, 0.12])
  RODS.slice(1, 8).forEach((rod, k) => {
    const a = (k / 7) * Math.PI * 2
    strut(T, rod, [Math.cos(a) * 0.06, Math.sin(a) * 0.06, -0.02], [Math.cos(a) * 0.3, Math.sin(a) * 0.3, -0.02])
  })
  RODS.slice(8).forEach((rod, k) => {
    const a = (k / 8) * Math.PI * 2 + 20 * DEG
    strut(T, rod, [Math.cos(a) * 0.18, Math.sin(a) * 0.18, 0.01], [Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0.01])
  })

  // Remaining rings as concentric shroud detail; emissive nodes as tip lights.
  place(T, RINGS_L[1]!, [0, 0, -0.06], qId()) // rear concentric shroud ring (was unplaced)
  place(T, RINGS_M[1]!, [0, 0, -0.04], qId())
  place(T, RINGS_M[2]!, [0, 0, 0.03], qId())
  RINGS_S.forEach((ring, i) => place(T, ring, [0, 0, 0.02 + i * 0.005], qId()))
  NODES_C.forEach((n, k) => {
    const a = (k / 4) * Math.PI * 2 + 15 * DEG
    place(T, n, [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.02], qId())
  })

  return {
    id: 'hardware',
    index: 4,
    transforms: T,
    focal: [NODES_A[0]!.id, RINGS_L[0]!.id, VANES_L[0]!.id],
    idleActions: [
      { partId: VANES_S[0]!.id, kind: 'rotate', axis: [0, 0, 1], amount: 12, periodMs: 4000 }, // impeller detents
      { partId: RINGS_L[0]!.id, kind: 'rotate', axis: [0, 0, 1], amount: -6, periodMs: 9000 }, // shroud counter-rotate
      { partId: VANES_L[2]!.id, kind: 'rotate', axis: [1, 0, 0], amount: 3, periodMs: 10000 }, // one blade feathers
      { partId: NODES_C[0]!.id, kind: 'blink', amount: 0.15, periodMs: 5500 },
      { partId: RINGS_M[0]!.id, kind: 'rotate', axis: [0, 0, 1], amount: 12, periodMs: 4000 },
    ],
    bestFaceYaw: 0,
    accent: ACCENTS.turbine,
  }
}

// ================================================================== //
// FORM 05 — ORRERY (reactor bud + 4 micro-icon satellites)           //
// ================================================================== //

function layoutOrrery(): FormLayout {
  const T = makeDefaults()

  // --- Central reactor bud: nodes + small vanes + small rings, compact. ---
  const budNodes = NODES_A.slice(0, 6)
  budNodes.forEach((n, i) => tuck(T, n, [0, 0, 0], i, budNodes.length, 0.06, 1.1))
  NODES_C.forEach((n, i) => {
    const p = fibSphere(i, 4, 0.035)
    place(T, n, p, qId(), smul(baseScaleFor(n), 1.15)) // glowing core
  })
  // Folded small in the bud: all large + all small vanes AND the 4 medium vanes
  // NOT used by the consumer satellite (VANES_M[0],[1]) — previously VANES_M[2..5]
  // were unauthored and jutted from the core as accidental wings.
  const budVanes = [...VANES_L, VANES_M[2]!, VANES_M[3]!, VANES_M[4]!, VANES_M[5]!, ...VANES_S]
  budVanes.forEach((vane, i) => {
    const p = fibSphere(i, budVanes.length, 0.08)
    place(T, vane, p, qEuler(i * 0.6, i * 1.2, i * 0.8), smul(baseScaleFor(vane), 0.32))
  })
  place(T, RINGS_M[2]!, [0, 0, 0], qEuler(30 * DEG, 20 * DEG, 0))
  place(T, RINGS_S[1]!, [0, 0.05, 0], qAxis(1, 0, 0, 70 * DEG))
  place(T, RINGS_S[2]!, [0, -0.05, 0], qAxis(1, 0, 0, 110 * DEG))
  // Bud struts — the 9 spars not used by the real-estate satellite (SPARS[9..11])
  // radiate short from the core (SPARS[5..8] were previously unauthored).
  SPARS.slice(0, 9).forEach((s, i) => {
    const a = (i / 9) * Math.PI * 2
    strut(T, s, [0, 0, 0], [Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0])
  })
  // Core axles — 3 short crossed pins through the bud (RODS[0..2] were unplaced).
  ;[RODS[0]!, RODS[1]!, RODS[2]!].forEach((r, i) => {
    const a = (i / 3) * Math.PI + 0.3
    strut(T, r, [-Math.cos(a) * 0.05, -Math.sin(a) * 0.05, i % 2 ? 0.03 : -0.03], [Math.cos(a) * 0.05, Math.sin(a) * 0.05, i % 2 ? -0.03 : 0.03])
  })
  RODS.slice(6).forEach((r, i) => {
    const a = (i / Math.max(RODS.slice(6).length, 1)) * Math.PI * 2
    strut(T, r, [0, 0, 0], [Math.cos(a) * 0.09, (i % 2 ? 0.05 : -0.05), Math.sin(a) * 0.09])
  })

  // --- 4 tilted ring-tracks (2 large + 2 medium rings). ---
  const tracks: Array<{ ring: PartDef; tilt: number; twist: number }> = [
    { ring: RINGS_L[0]!, tilt: 22 * DEG, twist: 0 },
    { ring: RINGS_L[1]!, tilt: -28 * DEG, twist: 50 * DEG },
    { ring: RINGS_M[0]!, tilt: 55 * DEG, twist: 25 * DEG },
    { ring: RINGS_M[1]!, tilt: 40 * DEG, twist: -60 * DEG },
  ]
  const trackQ: Quat[] = tracks.map((t) => qEuler(t.tilt, t.twist, 0))
  tracks.forEach((t, i) => place(T, t.ring, [0, 0, 0], trackQ[i]!))

  // Satellite center on a track at a phase angle (ring radius = size/2).
  const satCenter = (i: number, phase: number): Vec3 => {
    const radius = tracks[i]!.ring.size / 2
    const a = phase * Math.PI * 2
    return applyQ([Math.cos(a) * radius, Math.sin(a) * radius, 0], trackQ[i]!)
  }

  // --- Satellite micro-icons ---
  const satellites: SatelliteGroup[] = []

  // Consumer Apps: 2 medium vanes face-to-face (app-tile lozenge) + node home-button.
  {
    const c = satCenter(0, 0.15)
    const v1 = VANES_M[0]!
    const v2 = VANES_M[1]!
    const nb = NODES_A[6]!
    place(T, v1, [c[0], c[1] + 0.012, c[2]], qAxis(0, 0, 1, 90 * DEG), smul(baseScaleFor(v1), 0.28))
    place(T, v2, [c[0], c[1] - 0.012, c[2]], qAxis(0, 0, 1, -90 * DEG), smul(baseScaleFor(v2), 0.28))
    place(T, nb, [c[0], c[1] - 0.055, c[2]], qId())
    satellites.push({ id: 'consumer', partIds: [v1.id, v2.id, nb.id], trackRingId: tracks[0]!.ring.id, tilt: tracks[0]!.tilt, phase: 0.15, periodS: 17 })
  }
  // Real Estate: 3 spars gabled A-frame + apex node.
  {
    const c = satCenter(1, 0.4)
    const s1 = SPARS[9]!
    const s2 = SPARS[10]!
    const s3 = SPARS[11]!
    const apex: Vec3 = [c[0], c[1] + 0.05, c[2]]
    strut(T, s1, [c[0] - 0.045, c[1] - 0.03, c[2]], apex)
    strut(T, s2, [c[0] + 0.045, c[1] - 0.03, c[2]], apex)
    strut(T, s3, [c[0] - 0.045, c[1] - 0.03, c[2]], [c[0] + 0.045, c[1] - 0.03, c[2]])
    const an = NODES_A[7]!
    place(T, an, apex, qId())
    satellites.push({ id: 'real-estate', partIds: [s1.id, s2.id, s3.id, an.id], trackRingId: tracks[1]!.ring.id, tilt: tracks[1]!.tilt, phase: 0.4, periodS: 23 })
  }
  // Import / Export: small ring + rod through its diameter (cargo hook).
  {
    const c = satCenter(2, 0.65)
    const rg = RINGS_S[0]!
    const rd = RODS[3]!
    place(T, rg, c, qAxis(1, 0, 0, 80 * DEG), smul(baseScaleFor(rg), 0.9))
    const halfr = (rg.size * 0.9) / 2 + 0.02
    strut(T, rd, [c[0] - halfr, c[1], c[2]], [c[0] + halfr, c[1], c[2]])
    satellites.push({ id: 'trade', partIds: [rg.id, rd.id], trackRingId: tracks[2]!.ring.id, tilt: tracks[2]!.tilt, phase: 0.65, periodS: 29 })
  }
  // Medical & Health: 2 rods crossed at 90° + 4 tip nodes (medical cross).
  {
    const c = satCenter(3, 0.85)
    const r1 = RODS[4]!
    const r2 = RODS[5]!
    const arm = 0.045
    strut(T, r1, [c[0] - arm, c[1], c[2]], [c[0] + arm, c[1], c[2]])
    strut(T, r2, [c[0], c[1] - arm, c[2]], [c[0], c[1] + arm, c[2]])
    const tips = [NODES_A[8]!, NODES_A[9]!, NODES_A[10]!, NODES_A[11]!]
    const tipPos: Vec3[] = [
      [c[0] + arm, c[1], c[2]],
      [c[0] - arm, c[1], c[2]],
      [c[0], c[1] + arm, c[2]],
      [c[0], c[1] - arm, c[2]],
    ]
    tips.forEach((n, i) => place(T, n, tipPos[i]!, qId()))
    satellites.push({ id: 'health', partIds: [r1.id, r2.id, ...tips.map((n) => n.id)], trackRingId: tracks[3]!.ring.id, tilt: tracks[3]!.tilt, phase: 0.85, periodS: 31 })
  }

  return {
    id: 'rd',
    index: 5,
    transforms: T,
    focal: [NODES_C[0]!.id, VANES_M[0]!.id, SPARS[9]!.id, RINGS_S[0]!.id, RODS[4]!.id],
    idleActions: [
      { partId: NODES_C[0]!.id, kind: 'blink', amount: 0.2, periodMs: 4000 }, // core glimmer
      { partId: RINGS_L[0]!.id, kind: 'precess', axis: [0, 1, 0], amount: 6, periodMs: 17000 },
      { partId: RINGS_L[1]!.id, kind: 'precess', axis: [1, 0, 0], amount: -6, periodMs: 23000 },
      { partId: RINGS_M[0]!.id, kind: 'precess', axis: [0, 0, 1], amount: 6, periodMs: 29000 },
      { partId: VANES_L[0]!.id, kind: 'breathe', amount: 0.03, periodMs: 12000 }, // bud-vanes flare
    ],
    bestFaceYaw: 0.2,
    accent: ACCENTS.orrery,
    satellites,
  }
}

// ================================================================== //
// FORM 06 — SIGNATURE (the monogram: vanes shingled on the S-path)   //
// ================================================================== //

function layoutSignature(): FormLayout {
  const T = makeDefaults()

  // 18 vanes shingled tip-to-root along the S-path, ordered so large vanes land
  // near the S middle and small vanes at the terminals (the stroke thickens
  // through the belly and tapers at the tips — a calligraphic monogram).
  const shingleOrder = [
    VANES_S[0]!, VANES_S[1]!, VANES_M[0]!, VANES_M[1]!, VANES_L[0]!, VANES_L[1]!,
    VANES_L[2]!, VANES_L[3]!, VANES_M[2]!, VANES_M[3]!, VANES_L[4]!, VANES_L[5]!,
    VANES_M[4]!, VANES_M[5]!, VANES_S[2]!, VANES_S[3]!, VANES_S[4]!, VANES_S[5]!,
  ]
  const N = shingleOrder.length
  shingleOrder.forEach((vane, i) => {
    const t = (i + 0.5) / N
    const s = sampleSPath(t)
    const ang = Math.atan2(s.ty, s.tx)
    // Machined shingling (T6 controller punch list §3b): the chord (+X) lies along the
    // tangent, the normal stays +Z (facing camera), a small CONSISTENT roll about the
    // tangent overlaps each blade tip-to-root, and a MONOTONIC z-step seats every blade
    // slightly in front of the last — layered shingles, not the old alternating planes
    // that left thorny gaps. Scaled up (0.62→0.80) so even the terminal blades overlap
    // rather than protruding as barbs.
    const roll = qAxis(s.tx, s.ty, 0, 8 * DEG)
    place(
      T,
      vane,
      [s.x, s.y, 0.004 + i * 0.0015],
      qMul(roll, qAxis(0, 0, 1, ang)),
      smul(baseScaleFor(vane), 0.8),
    )
  })

  // Ring nib-collars at the two terminals. SEATED ON the stroke (T6 controller punch
  // list §3a): the old collars sat at the geometric endpoints — large and edge-on — so
  // the top one floated detached above the thin start of the stroke. Now they are
  // smaller, face the camera (flat, keeping the monogram a plate silhouette), and sit at
  // the OUTERMOST vane (t 0.03 / 0.97), hugging the stroke tip.
  const top = sampleSPath(0.0)
  const bot = sampleSPath(1.0)
  const topC = sampleSPath(0.03)
  const botC = sampleSPath(0.97)
  place(T, RINGS_L[0]!, [topC.x, topC.y, 0.003], qId(), smul(baseScaleFor(RINGS_L[0]!), 0.32))
  place(T, RINGS_L[1]!, [botC.x, botC.y, 0.003], qId(), smul(baseScaleFor(RINGS_L[1]!), 0.32))
  RINGS_M.forEach((ring, i) => {
    const s = sampleSPath(0.2 + i * 0.28)
    place(T, ring, [s.x, s.y, 0], qToDir(s.tx, s.ty, 0), smul(baseScaleFor(ring), 0.7))
  })
  // Small nib-collar beads threaded onto the lower stroke (RINGS_S were
  // previously unauthored → they piled at the origin as an accidental bullseye
  // on the monogram centre). Kept flat so SIGNATURE stays a plate silhouette.
  RINGS_S.forEach((ring, i) => {
    const s = sampleSPath(0.62 + i * 0.15)
    place(T, ring, [s.x, s.y, 0.004], qToDir(s.tx, s.ty, 0), smul(baseScaleFor(ring), 0.85))
  })

  // Spar plinth nameplate below — a stacked bar block.
  const plinthY = -0.6
  SPARS.slice(0, 6).forEach((spar, i) => {
    const row = Math.floor(i / 3)
    strut(T, spar, [-0.16, plinthY - row * 0.03, 0.01 * (i % 3)], [0.16, plinthY - row * 0.03, 0.01 * (i % 3)])
  })
  // Plinth legs + spine reinforcement.
  SPARS.slice(6, 10).forEach((spar, i) => {
    const x = i < 2 ? -0.15 : 0.15
    strut(T, spar, [x, plinthY - 0.06, 0], [x, plinthY + 0.02, 0])
  })
  SPARS.slice(10).forEach((spar, i) => {
    const s = sampleSPath(0.35 + i * 0.3)
    strut(T, spar, [s.x - s.tx * 0.05, s.y - s.ty * 0.05, -0.01], [s.x + s.tx * 0.05, s.y + s.ty * 0.05, -0.01])
  })

  // Node ink-drops trailing off the tail (bottom terminal), shrinking — the crimson
  // ink-drop (NODES_C[0]) leads the trail (the pulsing ink-drop, spec §2). The trail
  // DROPS DOWNWARD, curving slightly toward centre, instead of following the leftward
  // tail tangent off the narrow frame edge and into the lower-left home-manifesto margin
  // (T6 controller punch list §3c). NODES_C[3] is pulled onto the plinth as an engraved
  // glint (below), so the trail is 3 emissive leads + 4 satin followers.
  const trailDir: Vec3 = [0.22, -0.975, 0] // down + slightly toward centre (stays in the portrait frame)
  const trailNodes = [NODES_C[0]!, NODES_C[1]!, NODES_C[2]!, ...NODES_A.slice(0, 4)]
  trailNodes.forEach((n, i) => {
    const d = 0.035 + i * 0.03
    const shrink = 1.3 - i * 0.14
    place(T, n, [bot.x + trailDir[0] * d, bot.y + trailDir[1] * d, 0.004], qId(), smul(baseScaleFor(n), Math.max(shrink, 0.45)))
  })
  // Plinth engraving glint — one emissive-seam node embedded in the nameplate reads as a
  // subtle engraved mark (spec §2 "plinth glow on the off-beat"; neutral, never crimson,
  // making the plinth legible as a nameplate — T6 controller punch list §3d).
  place(T, NODES_C[3]!, [0, plinthY, 0.03], qId(), smul(baseScaleFor(NODES_C[3]!), 0.7))
  // Remaining hubs seat the vane roots along the spine.
  NODES_A.slice(4).forEach((n, i) => {
    const s = sampleSPath((i + 0.5) / 8)
    place(T, n, [s.x, s.y, -0.008], qId())
  })
  // Rods reinforce the spine as short tangential segments hidden behind the vanes
  // (kept tight to the S so they never clutter the monogram silhouette).
  RODS.forEach((rod, i) => {
    const s = sampleSPath((i + 0.5) / RODS.length)
    strut(T, rod, [s.x - s.tx * 0.03, s.y - s.ty * 0.03, -0.012], [s.x + s.tx * 0.03, s.y + s.ty * 0.03, -0.012])
  })

  return {
    id: 'contact',
    index: 6,
    transforms: T,
    focal: [NODES_C[0]!.id, RINGS_L[1]!.id, SPARS[0]!.id],
    idleActions: [
      { partId: NODES_C[0]!.id, kind: 'blink', amount: 0.3, periodMs: 4000 }, // ink-drop re-sign pulse
      { partId: NODES_C[0]!.id, kind: 'breathe', amount: 0.3, periodMs: 4000 }, // ink-drop swells 1.3×
      { partId: NODES_C[3]!.id, kind: 'blink', amount: 0.15, periodMs: 4000 }, // plinth engraving glint (off-beat)
      { partId: VANES_L[0]!.id, kind: 'shift', axis: [0, 0, 1], amount: 0.006, periodMs: 8000 },
      { partId: RINGS_L[1]!.id, kind: 'rotate', axis: [0, 1, 0], amount: 2, periodMs: 10000 },
    ],
    bestFaceYaw: 0,
    accent: ACCENTS.signature,
  }
}

// ------------------------------------------------------------------ //
// Assembly + lookup                                                  //
// ------------------------------------------------------------------ //

const BUILDERS: Record<string, () => FormLayout> = {
  consulting: layoutCompass,
  software: layoutStack,
  ai: layoutCortex,
  hardware: layoutTurbine,
  rd: layoutOrrery,
  contact: layoutSignature,
}

/** All six layouts, ordered 01→06 (matches FORMS / swipe order). */
export const FORM_LAYOUTS: FormLayout[] = FORMS.map((f) => {
  const layout = BUILDERS[f.id]!()
  if (layout.transforms.length !== PART_COUNT) {
    throw new Error(`form ${f.id} produced ${layout.transforms.length} transforms, expected ${PART_COUNT}`)
  }
  // Every part must be authored explicitly (spec §2, binding) — no part may fall
  // through to the unplaced sentinel. This makes the 70-part guarantee real, not
  // vacuous (a coincident origin pre-fill would have satisfied a naive count).
  const unplaced = layout.transforms.flatMap((t, id) => (isUnplaced(t) ? [id] : []))
  if (unplaced.length) {
    throw new Error(`form ${f.id} left parts unplaced (fell through to defaults): ${unplaced.join(', ')}`)
  }
  return layout
})

export const FORM_LAYOUT_BY_ID: Record<string, FormLayout> = Object.fromEntries(
  FORM_LAYOUTS.map((l) => [l.id, l]),
)

export function layoutForForm(id: string): FormLayout {
  const l = FORM_LAYOUT_BY_ID[id]
  if (!l) throw new Error(`no layout for form id "${id}"`)
  return l
}
