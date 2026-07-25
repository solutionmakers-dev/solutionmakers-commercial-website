/**
 * The Artifact's part inventory (spec §1, §2, §3).
 *
 * One precision-machined kinetic object = ~70 rigid parts built from exactly
 * FIVE instanced geometries, all derived from the S-mark "feather" (never a
 * stock torus-knot/blob — the genericness gate, spec §1):
 *
 *   VANE ×18 — crescent blade traced from the logo feather (the hero geometry)
 *   SPAR ×12 — chamfered straight bar
 *   ROD  ×16 — turned pin
 *   RING ×8  — machined flat annulus
 *   NODE ×16 — turned spherical hub with a polar flat
 *
 * Every geometry is authored at a CANONICAL primary dimension of 1.0u with its
 * cross-section baked absolute (thickness / section / radius). Per-part size is
 * realised by the instance SCALE (spec §2: "instance-scale tweens"), computed by
 * `baseScaleFor` so the cross-section stays fixed as the primary dimension grows.
 * 1u = artifact nominal height ≈ 60% of portrait viewport height.
 *
 * Materials are EXACTLY three PBR families (spec §3):
 *   A Machined Satin Alloy (~70%) · B Anodized Graphite (~25%) · C Emissive Seam (~5%)
 * Family C is the only material allowed past the bloom threshold; its emissive is
 * the active-form accent and is switched per form via `setAccent` (materials
 * mutated, never recreated).
 *
 * Draw-call budget (spec §11, ≤20): parts are instanced grouped by
 * (geometry × family), with the ink-drop split into its own NODE-Cink mesh — 9
 * InstancedMeshes here — plus the 7 studio-env layers (16 scene meshes total) and
 * the 2 emissive bloom re-renders (still ≤20). `ARTIFACT_MESH_KEYS.length` pins it.
 *
 * WebGL-boot note (v1 lesson): geometry/material/InstancedMesh construction is
 * pure Three data — no GL context — so it is importable and tested directly under
 * jsdom. Only renderer.render() needs a context, and that lives in main.ts.
 */
import {
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Path,
  Quaternion,
  Shape,
  SphereGeometry,
  Vector3,
} from 'three'
import { ACCENTS, MATERIALS, RENDER } from '../feel/constants'

// ------------------------------------------------------------------ //
// Registry types                                                     //
// ------------------------------------------------------------------ //

export type PartKind = 'VANE' | 'SPAR' | 'ROD' | 'RING' | 'NODE'
/** PBR family: A satin alloy · B anodized graphite · C emissive seam. */
export type Family = 'A' | 'B' | 'C'
/** Structural tier for the morph stagger (spec §4): chassis / mechanism / dress. */
export type Tier = 'T0' | 'T1' | 'T2'
/** Size class within a kind (L/M/S) or U for the continuous-length kinds. */
export type SizeClass = 'L' | 'M' | 'S' | 'U'

export interface PartDef {
  /** Stable part id, 0–69 (also the index into every FormLayout.transforms). */
  id: number
  kind: PartKind
  family: Family
  tier: Tier
  sizeClass: SizeClass
  /** Nominal primary dimension in u (chord / length / diameter). */
  size: number
}

// ------------------------------------------------------------------ //
// The 70-part registry — deterministic, authored, spec §2 counts     //
// ------------------------------------------------------------------ //
//
// Counts:  VANE 18 (6 L / 6 M / 6 S) · SPAR 12 · ROD 16 · RING 8 (2 L / 3 M / 3 S) · NODE 16
// Family:  A 49 (~70%) · B 17 (~24%) · C 4 (~6%)   → all instanced, 9 meshes (≤20)
// Tier:    T0 10 (chassis) · T1 25 (mechanism) · T2 35 (dress)
//
// Ids are assigned in registry order; the generator below is fully deterministic
// (no RNG). Sizes are spread across each spec range for silhouette variety.

interface KindPlan {
  kind: PartKind
  /** [size, sizeClass, family, tier] per part, in id order. */
  rows: Array<[number, SizeClass, Family, Tier]>
}

const PLAN: KindPlan[] = [
  {
    kind: 'VANE', // 18 — the hero satin blades; all family A
    rows: [
      // 6 large (chord 0.45–0.55u) — T1 mechanism
      [0.55, 'L', 'A', 'T1'],
      [0.52, 'L', 'A', 'T1'],
      [0.50, 'L', 'A', 'T1'],
      [0.48, 'L', 'A', 'T1'],
      [0.46, 'L', 'A', 'T1'],
      [0.45, 'L', 'A', 'T1'],
      // 6 medium (0.28–0.38u) — T2 dress
      [0.38, 'M', 'A', 'T2'],
      [0.35, 'M', 'A', 'T2'],
      [0.33, 'M', 'A', 'T2'],
      [0.31, 'M', 'A', 'T2'],
      [0.29, 'M', 'A', 'T2'],
      [0.28, 'M', 'A', 'T2'],
      // 6 small (0.14–0.22u) — T2 dress
      [0.22, 'S', 'A', 'T2'],
      [0.20, 'S', 'A', 'T2'],
      [0.19, 'S', 'A', 'T2'],
      [0.17, 'S', 'A', 'T2'],
      [0.16, 'S', 'A', 'T2'],
      [0.14, 'S', 'A', 'T2'],
    ],
  },
  {
    kind: 'SPAR', // 12 — chassis/deck bars; all family B graphite
    rows: [
      [0.40, 'U', 'B', 'T0'],
      [0.36, 'U', 'B', 'T0'],
      [0.33, 'U', 'B', 'T0'],
      [0.30, 'U', 'B', 'T0'],
      [0.28, 'U', 'B', 'T1'],
      [0.26, 'U', 'B', 'T1'],
      [0.24, 'U', 'B', 'T1'],
      [0.22, 'U', 'B', 'T1'],
      [0.20, 'U', 'B', 'T2'],
      [0.18, 'U', 'B', 'T2'],
      [0.16, 'U', 'B', 'T2'],
      [0.15, 'U', 'B', 'T2'],
    ],
  },
  {
    kind: 'ROD', // 16 — pins/synapses/risers; 3 B (axles) + 13 A
    rows: [
      [0.50, 'U', 'B', 'T0'],
      [0.46, 'U', 'B', 'T0'],
      [0.42, 'U', 'B', 'T1'],
      [0.38, 'U', 'A', 'T1'],
      [0.34, 'U', 'A', 'T1'],
      [0.30, 'U', 'A', 'T1'],
      [0.27, 'U', 'A', 'T1'],
      [0.24, 'U', 'A', 'T1'],
      [0.21, 'U', 'A', 'T2'],
      [0.18, 'U', 'A', 'T2'],
      [0.16, 'U', 'A', 'T2'],
      [0.14, 'U', 'A', 'T2'],
      [0.12, 'U', 'A', 'T2'],
      [0.11, 'U', 'A', 'T2'],
      [0.09, 'U', 'A', 'T2'],
      [0.08, 'U', 'A', 'T2'],
    ],
  },
  {
    kind: 'RING', // 8 — annulus; 2 large B (chassis) + 3 M + 3 S (A)
    rows: [
      [0.55, 'L', 'B', 'T0'],
      [0.47, 'L', 'B', 'T0'],
      [0.30, 'M', 'A', 'T1'],
      [0.26, 'M', 'A', 'T1'],
      [0.22, 'M', 'A', 'T1'],
      [0.14, 'S', 'A', 'T2'],
      [0.11, 'S', 'A', 'T2'],
      [0.08, 'S', 'A', 'T2'],
    ],
  },
  {
    kind: 'NODE', // 16 — hubs; 12 A + 4 C (emissive ink-drops / core glow)
    rows: [
      [0.060, 'U', 'A', 'T0'],
      [0.056, 'U', 'A', 'T0'],
      [0.050, 'U', 'A', 'T1'],
      [0.046, 'U', 'A', 'T1'],
      [0.042, 'U', 'A', 'T1'],
      [0.038, 'U', 'A', 'T1'],
      [0.035, 'U', 'A', 'T1'],
      [0.032, 'U', 'A', 'T1'],
      [0.030, 'U', 'A', 'T2'],
      [0.028, 'U', 'A', 'T2'],
      [0.026, 'U', 'A', 'T2'],
      [0.025, 'U', 'A', 'T2'],
      // 4 emissive-seam nodes (family C) — ink-drops / reactor glow
      [0.052, 'U', 'C', 'T2'],
      [0.046, 'U', 'C', 'T2'],
      [0.040, 'U', 'C', 'T2'],
      [0.034, 'U', 'C', 'T2'],
    ],
  },
]

function buildRegistry(): PartDef[] {
  const parts: PartDef[] = []
  let id = 0
  for (const plan of PLAN) {
    for (const [size, sizeClass, family, tier] of plan.rows) {
      parts.push({ id: id++, kind: plan.kind, family, tier, sizeClass, size })
    }
  }
  return parts
}

/** The 70-part registry. Frozen: identities are structural, not runtime state. */
export const PARTS: readonly PartDef[] = Object.freeze(buildRegistry())

/** Total part count — the invariant every form layout must satisfy. */
export const PART_COUNT = PARTS.length // 70

// ------------------------------------------------------------------ //
// Per-part base scale (canonical geometry → nominal size)            //
// ------------------------------------------------------------------ //
//
// Canonical primary axes: VANE chord = +X (blade in XY, thickness +Z);
// RING diameter in XY (axial +Z); SPAR & ROD length = +Z; NODE uniform.
// The scale grows the primary dimension(s) to `size` and leaves the fixed
// cross-section at 1.0. Forms may override the scale freely (e.g. rod synapses
// stretched to a gap length, CORTEX core vanes folded small).

export function baseScaleFor(part: PartDef): [number, number, number] {
  switch (part.kind) {
    case 'VANE':
      return [part.size, part.size, 1] // in-plane chord+span; keep 0.012u thickness
    case 'RING':
      return [part.size, part.size, 1] // in-plane diameter; keep 0.012u axial
    case 'SPAR':
    case 'ROD':
      return [1, 1, part.size] // length along +Z; keep section/radius
    case 'NODE':
      return [part.size, part.size, part.size] // uniform diameter
  }
}

// ------------------------------------------------------------------ //
// The five geometries — all authored from the logo feather           //
// ------------------------------------------------------------------ //

/**
 * VANE — crescent blade traced from the logo feather (`src/assets/logo-mark.svg`).
 * A 2D lune (asymmetric convex back / concave belly, tapering to two sharp tips),
 * canonical chord 1.0 along X, extruded 0.012u thick with a small bevel for the
 * chamfer glints that sell the machined read (spec §3). Centred on the origin.
 */
export function buildVaneGeometry(): BufferGeometry {
  const s = new Shape()
  // Left tip → outer (convex) edge bulging up → right tip → inner (concave)
  // belly back to the left tip. Asymmetry echoes the feather's taper.
  s.moveTo(-0.5, 0.0)
  s.bezierCurveTo(-0.22, 0.30, 0.30, 0.235, 0.5, 0.0)
  s.bezierCurveTo(0.26, 0.082, -0.24, 0.118, -0.5, 0.0)
  const geo = new ExtrudeGeometry(s, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.0025,
    bevelSegments: 1,
    steps: 1,
    curveSegments: 20,
  })
  geo.center() // origin-centred; chord stays ≈1.0
  geo.computeVertexNormals()
  return geo
}

/**
 * SPAR — chamfered straight bar, 0.03×0.015u section, canonical length 1.0 along
 * +Z. The octagonal (corner-chamfered) cross-section gives the four long edges
 * their chamfer glints; a small extrude bevel chamfers the end caps.
 */
export function buildSparGeometry(): BufferGeometry {
  const hw = 0.03 / 2
  const hh = 0.015 / 2
  const c = 0.004 // corner chamfer
  const s = new Shape()
  s.moveTo(-hw + c, -hh)
  s.lineTo(hw - c, -hh)
  s.lineTo(hw, -hh + c)
  s.lineTo(hw, hh - c)
  s.lineTo(hw - c, hh)
  s.lineTo(-hw + c, hh)
  s.lineTo(-hw, hh - c)
  s.lineTo(-hw, -hh + c)
  s.closePath()
  const geo = new ExtrudeGeometry(s, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 1,
    steps: 1,
  })
  geo.translate(0, 0, -0.5) // centre the length on the origin
  geo.computeVertexNormals()
  return geo
}

/** ROD — turned pin, radius 0.010u, canonical length 1.0 along +Z (axis rotated from Y). */
export function buildRodGeometry(): BufferGeometry {
  const geo = new CylinderGeometry(0.01, 0.01, 1.0, 14, 1, false)
  geo.rotateX(Math.PI / 2) // cylinder axis Y → +Z, matching the SPAR convention
  return geo
}

/**
 * RING — machined flat annulus, radial width 0.02u, axial 0.012u, canonical outer
 * ⌀ 1.0 in the XY plane (normal +Z). Built as a disc with a concentric hole and
 * extruded, bevelled for chamfer glints on the rims.
 */
export function buildRingGeometry(): BufferGeometry {
  const outer = 0.5
  const inner = outer - 0.02
  const shape = new Shape()
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false)
  const hole = new Path()
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true)
  shape.holes.push(hole)
  const geo = new ExtrudeGeometry(shape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.0015,
    bevelSegments: 1,
    steps: 1,
    curveSegments: 48,
  })
  geo.translate(0, 0, -0.006) // centre the axial thickness
  geo.computeVertexNormals()
  return geo
}

/**
 * NODE — turned spherical hub, canonical ⌀ 1.0, with a polar FLAT (a turned face
 * at the +Y pole) — the "turned hub" cue. Uniform-scaled per part.
 */
export function buildNodeGeometry(): BufferGeometry {
  const geo = new SphereGeometry(0.5, 22, 16)
  const pos = geo.attributes.position!
  const flatY = 0.42 // any vertex above this collapses to a flat disc face
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > flatY) pos.setY(i, flatY)
  }
  pos.needsUpdate = true
  geo.computeVertexNormals()
  return geo
}

export interface ArtifactGeometries {
  VANE: BufferGeometry
  SPAR: BufferGeometry
  ROD: BufferGeometry
  RING: BufferGeometry
  NODE: BufferGeometry
}

export function buildGeometries(): ArtifactGeometries {
  return {
    VANE: buildVaneGeometry(),
    SPAR: buildSparGeometry(),
    ROD: buildRodGeometry(),
    RING: buildRingGeometry(),
    NODE: buildNodeGeometry(),
  }
}

// ------------------------------------------------------------------ //
// The three PBR material families (spec §3, exactly three)           //
// ------------------------------------------------------------------ //
//
// ALL art/tuning numbers come from `MATERIALS` in feel/constants.ts (binding
// single-source-of-truth) — nothing is authored here. Family A is cloned per
// kind so the roughness variation (spec §3 "subtle 0.28–0.45 variation") differs
// across vane/spar/ring/rod/node; the clones are the materials actually rendered,
// so they are exposed as `materials.A` (a list) — mutating them reaches every
// rendered part (no dead handle). Family C splits into the shared accent seam and
// a dedicated INK-DROP seam so SIGNATURE can carry Seal Crimson on the ink-drop
// while the rest of C follows the form accent (spec §2). All family-C meshes are
// tagged RENDER.bloomLayer — the only family the bloom composer ever sees.

/** The ink-drop part — the SIGNATURE pulsing seam that carries Seal Crimson (spec §2). */
export const INK_DROP_PART_ID: number = PARTS.find((p) => p.family === 'C')!.id

export interface ArtifactMaterials {
  /**
   * Every rendered family-A material (one per A mesh). A LIST, not a single
   * handle: each A mesh clones the base for its per-kind roughness, so the base
   * is rendered by nothing — future mutations (touch-glow onBeforeCompile, key
   * breathing) must iterate this list to reach the rendered parts.
   */
  A: MeshStandardMaterial[]
  /** Family B — one shared graphite material. */
  B: MeshStandardMaterial
  /** Family C — the shared accent emissive seam (core-glow / non-ink nodes). */
  C: MeshStandardMaterial
  /** Family C — the ink-drop emissive seam (Seal Crimson on SIGNATURE). */
  Cink: MeshStandardMaterial
  /** Set the active accent — mutates the shared family-C emissive (never recreated). */
  setAccent(hex: number): void
  /** Set the ink-drop accent — mutates the ink-drop emissive (Seal Crimson on SIGNATURE). */
  setInkAccent(hex: number): void
  dispose(): void
}

function makeFamilyABase(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: MATERIALS.familyA.baseHex,
    metalness: MATERIALS.familyA.metalness,
    roughness: MATERIALS.familyA.roughness,
    envMapIntensity: MATERIALS.familyA.envMapIntensity,
  })
}

function makeFamilyB(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: MATERIALS.familyB.baseHex,
    metalness: MATERIALS.familyB.metalness,
    roughness: MATERIALS.familyB.roughness,
    envMapIntensity: MATERIALS.familyB.envMapIntensity,
  })
}

function makeFamilyC(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: MATERIALS.familyC.baseHex,
    metalness: MATERIALS.familyC.metalness,
    roughness: MATERIALS.familyC.roughness,
    emissive: ACCENTS.signature, // boot accent; setAccent/setInkAccent swap it per form
    emissiveIntensity: MATERIALS.familyC.emissiveIntensity, // the only material past the bloom threshold
  })
}

// ------------------------------------------------------------------ //
// Instanced artifact — grouped by (geometry × family)                //
// ------------------------------------------------------------------ //

/**
 * Instanced-mesh key for a part: `${kind}-${family}`, except the ink-drop node
 * gets its own `NODE-Cink` mesh so it can carry a distinct emissive (Seal Crimson
 * on SIGNATURE) independent of the shared family-C accent (spec §2).
 */
export function meshKeyFor(part: PartDef): string {
  if (part.id === INK_DROP_PART_ID) return 'NODE-Cink'
  return `${part.kind}-${part.family}`
}

/** The instanced-mesh keys actually present in the registry, in first-seen order. */
export const ARTIFACT_MESH_KEYS: string[] = (() => {
  const seen = new Set<string>()
  const keys: string[] = []
  for (const p of PARTS) {
    const k = meshKeyFor(p)
    if (!seen.has(k)) {
      seen.add(k)
      keys.push(k)
    }
  }
  return keys
})()

interface PartSlot {
  meshKey: string
  instanceIndex: number
}

/** A part transform: position (u), rotation quaternion, local scale. */
export interface PartTransform {
  p: readonly [number, number, number]
  q: readonly [number, number, number, number]
  s: readonly [number, number, number]
}

export interface Artifact {
  /** Parent group — add to the scene; rotation lives here (spec §5 rotate on parent). */
  root: Group
  /** The instanced meshes, one per mesh key — pins the draw-call budget. */
  meshes: InstancedMesh[]
  /** The emissive-seam (family C) meshes — the ONLY meshes on RENDER.bloomLayer. */
  emissiveMeshes: InstancedMesh[]
  materials: ArtifactMaterials
  geometries: ArtifactGeometries
  /** Write one form's 70 transforms into the instance matrices. */
  applyTransforms(transforms: readonly PartTransform[]): void
  /** Swap the active accent (shared family-C emissive + practical-light colour upstream). */
  setAccent(hex: number): void
  /** Swap the ink-drop accent (Seal Crimson on SIGNATURE, form accent otherwise). */
  setInkAccent(hex: number): void
  dispose(): void
}

// Module-scope scratch — zero per-frame / per-apply allocation (binding convention).
const _m = new Matrix4()
const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()

/**
 * Build the instanced artifact: 5 geometries × the families present = 9 meshes
 * (the ink-drop NODE-Cink is split from the shared NODE-C accent seam).
 * Each part occupies one instance slot in its (kind,family) mesh. Needs no GL
 * context to construct (pure Three data) — only rendering does.
 */
export function buildArtifact(): Artifact {
  const geometries = buildGeometries()

  const baseAtemplate = makeFamilyABase() // template only — cloned per A mesh, never rendered directly
  const baseB = makeFamilyB()
  const baseC = makeFamilyC() // shared accent seam (non-ink C nodes)
  const baseCInk = makeFamilyC() // the ink-drop seam (Seal Crimson on SIGNATURE)

  const aMaterials: MeshStandardMaterial[] = [] // the family-A clones actually rendered

  // Resolve the material for a mesh key. Family A clones the template with a
  // per-kind roughness (spec §3 subtle variation) and records the clone so it can
  // be mutated later. B is shared; C splits into shared-accent + ink-drop seams.
  const materialForKey = (key: string, kind: PartKind): MeshStandardMaterial => {
    if (key === 'NODE-Cink') return baseCInk
    const family = key.split('-')[1] as Family
    if (family === 'B') return baseB
    if (family === 'C') return baseC
    const mat = baseAtemplate.clone()
    mat.roughness = MATERIALS.familyA.roughnessByKind[kind]
    aMaterials.push(mat)
    return mat
  }

  // Group parts by mesh key, preserving registry order for stable slots.
  const groups = new Map<string, PartDef[]>()
  for (const key of ARTIFACT_MESH_KEYS) groups.set(key, [])
  for (const p of PARTS) groups.get(meshKeyFor(p))!.push(p)

  const root = new Group()
  root.name = 'artifact'
  const meshes: InstancedMesh[] = []
  const emissiveMeshes: InstancedMesh[] = []
  const slots: PartSlot[] = new Array(PART_COUNT)

  for (const key of ARTIFACT_MESH_KEYS) {
    const members = groups.get(key)!
    const kindStr = key.split('-')[0] as PartKind
    const mesh = new InstancedMesh(geometries[kindStr], materialForKey(key, kindStr), members.length)
    mesh.name = key
    mesh.frustumCulled = false // the object always fills the frame (spec §1)
    // Family C is the ONLY family allowed past the bloom threshold (spec §3): tag
    // its meshes onto the bloom layer so the bloom composer renders only them —
    // metal (A/B) can never bloom, by construction.
    if (key === 'NODE-C' || key === 'NODE-Cink') {
      mesh.layers.enable(RENDER.bloomLayer)
      emissiveMeshes.push(mesh)
    }
    members.forEach((part, i) => {
      slots[part.id] = { meshKey: key, instanceIndex: i }
      // Seat every instance at its base transform so an un-applied mesh is valid.
      const [sx, sy, sz] = baseScaleFor(part)
      _p.set(0, 0, 0)
      _q.set(0, 0, 0, 1)
      _s.set(sx, sy, sz)
      _m.compose(_p, _q, _s)
      mesh.setMatrixAt(i, _m)
    })
    mesh.instanceMatrix.needsUpdate = true
    meshes.push(mesh)
    root.add(mesh)
  }

  const meshByKey = new Map(meshes.map((m) => [m.name, m]))

  const materials: ArtifactMaterials = {
    A: aMaterials,
    B: baseB,
    C: baseC,
    Cink: baseCInk,
    setAccent(hex: number): void {
      baseC.emissive.set(hex)
    },
    setInkAccent(hex: number): void {
      baseCInk.emissive.set(hex)
    },
    dispose(): void {
      baseAtemplate.dispose()
      baseB.dispose()
      baseC.dispose()
      baseCInk.dispose()
      for (const m of meshes) (m.material as MeshStandardMaterial).dispose?.()
    },
  }

  function applyTransforms(transforms: readonly PartTransform[]): void {
    for (let id = 0; id < PART_COUNT; id++) {
      const t = transforms[id]
      if (!t) continue
      const slot = slots[id]!
      const mesh = meshByKey.get(slot.meshKey)!
      _p.set(t.p[0], t.p[1], t.p[2])
      _q.set(t.q[0], t.q[1], t.q[2], t.q[3])
      _s.set(t.s[0], t.s[1], t.s[2])
      _m.compose(_p, _q, _s)
      mesh.setMatrixAt(slot.instanceIndex, _m)
    }
    for (const m of meshes) m.instanceMatrix.needsUpdate = true
  }

  return {
    root,
    meshes,
    emissiveMeshes,
    materials,
    geometries,
    applyTransforms,
    setAccent: materials.setAccent,
    setInkAccent: materials.setInkAccent,
    dispose(): void {
      materials.dispose()
      for (const g of Object.values(geometries)) g.dispose()
    },
  }
}
