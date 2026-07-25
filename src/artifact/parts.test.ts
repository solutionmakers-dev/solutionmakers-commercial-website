import { Box3, BufferGeometry, InstancedMesh, MeshStandardMaterial, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { RENDER } from '../feel/constants'
import {
  ARTIFACT_MESH_KEYS,
  baseScaleFor,
  buildArtifact,
  buildGeometries,
  PART_COUNT,
  PARTS,
  type Family,
  type PartKind,
  type Tier,
} from './parts'

const countBy = <K extends string>(sel: (p: (typeof PARTS)[number]) => K): Record<K, number> => {
  const out = {} as Record<K, number>
  for (const p of PARTS) out[sel(p)] = (out[sel(p)] ?? 0) + 1
  return out
}

describe('part registry — spec §2 inventory (70 parts, 5 geometries)', () => {
  it('has exactly 70 parts with contiguous ids 0..69', () => {
    expect(PART_COUNT).toBe(70)
    expect(PARTS).toHaveLength(70)
    PARTS.forEach((p, i) => expect(p.id).toBe(i))
  })

  it('matches the per-geometry counts', () => {
    const byKind = countBy<PartKind>((p) => p.kind)
    expect(byKind).toEqual({ VANE: 18, SPAR: 12, ROD: 16, RING: 8, NODE: 16 })
  })

  it('splits vanes 6 large / 6 medium / 6 small in their chord ranges', () => {
    const vanes = PARTS.filter((p) => p.kind === 'VANE')
    const large = vanes.filter((v) => v.sizeClass === 'L')
    const medium = vanes.filter((v) => v.sizeClass === 'M')
    const small = vanes.filter((v) => v.sizeClass === 'S')
    expect([large.length, medium.length, small.length]).toEqual([6, 6, 6])
    large.forEach((v) => expect(v.size).toBeGreaterThanOrEqual(0.45))
    large.forEach((v) => expect(v.size).toBeLessThanOrEqual(0.55))
    medium.forEach((v) => expect(v.size).toBeGreaterThanOrEqual(0.28))
    medium.forEach((v) => expect(v.size).toBeLessThanOrEqual(0.38))
    small.forEach((v) => expect(v.size).toBeGreaterThanOrEqual(0.14))
    small.forEach((v) => expect(v.size).toBeLessThanOrEqual(0.22))
  })

  it('splits rings 2 large / 3 medium / 3 small in their diameter ranges', () => {
    const rings = PARTS.filter((p) => p.kind === 'RING')
    expect(rings.filter((r) => r.sizeClass === 'L')).toHaveLength(2)
    expect(rings.filter((r) => r.sizeClass === 'M')).toHaveLength(3)
    expect(rings.filter((r) => r.sizeClass === 'S')).toHaveLength(3)
    rings.filter((r) => r.sizeClass === 'L').forEach((r) => expect(r.size).toBeGreaterThanOrEqual(0.45))
    rings.filter((r) => r.sizeClass === 'M').forEach((r) => expect(r.size >= 0.22 && r.size <= 0.3).toBe(true))
    rings.filter((r) => r.sizeClass === 'S').forEach((r) => expect(r.size >= 0.08 && r.size <= 0.14).toBe(true))
  })

  it('keeps spar/rod/node dimensions inside their spec ranges', () => {
    PARTS.filter((p) => p.kind === 'SPAR').forEach((p) => expect(p.size >= 0.15 && p.size <= 0.4).toBe(true))
    PARTS.filter((p) => p.kind === 'ROD').forEach((p) => expect(p.size >= 0.08 && p.size <= 0.5).toBe(true))
    PARTS.filter((p) => p.kind === 'NODE').forEach((p) => expect(p.size >= 0.025 && p.size <= 0.06).toBe(true))
  })
})

describe('material families — spec §3 percentages ~70/25/5', () => {
  it('counts family A ~70%, B ~25%, C ~5%', () => {
    const byFamily = countBy<Family>((p) => p.family)
    expect(byFamily.A + byFamily.B + byFamily.C).toBe(70)
    // authored 49 / 17 / 4
    expect(byFamily.A).toBe(49)
    expect(byFamily.B).toBe(17)
    expect(byFamily.C).toBe(4)
    // ratio guards (approx targets)
    expect(byFamily.A / 70).toBeGreaterThan(0.66)
    expect(byFamily.A / 70).toBeLessThan(0.74)
    expect(byFamily.B / 70).toBeGreaterThan(0.2)
    expect(byFamily.B / 70).toBeLessThan(0.3)
    expect(byFamily.C / 70).toBeGreaterThan(0.03)
    expect(byFamily.C / 70).toBeLessThan(0.08)
  })

  it('makes every emissive-seam (family C) part a small node — the ink-drops/glow', () => {
    const c = PARTS.filter((p) => p.family === 'C')
    c.forEach((p) => expect(p.kind).toBe('NODE'))
  })
})

describe('structural tiers — spec §4 stagger tags complete', () => {
  it('tags every part T0/T1/T2', () => {
    const valid: Tier[] = ['T0', 'T1', 'T2']
    PARTS.forEach((p) => expect(valid).toContain(p.tier))
  })

  it('distributes ~10 chassis / ~25 mechanism / rest dress', () => {
    const byTier = countBy<Tier>((p) => p.tier)
    expect(byTier.T0 + byTier.T1 + byTier.T2).toBe(70)
    expect(byTier.T0).toBe(10)
    expect(byTier.T1).toBe(25)
    expect(byTier.T2).toBe(35)
  })
})

describe('base scale — canonical geometry → nominal size, cross-section fixed', () => {
  it('scales the primary dimension(s) and pins the fixed section', () => {
    const vane = PARTS.find((p) => p.kind === 'VANE')!
    expect(baseScaleFor(vane)).toEqual([vane.size, vane.size, 1]) // in-plane; 0.012u thickness fixed
    const ring = PARTS.find((p) => p.kind === 'RING')!
    expect(baseScaleFor(ring)).toEqual([ring.size, ring.size, 1]) // diameter; axial fixed
    const spar = PARTS.find((p) => p.kind === 'SPAR')!
    expect(baseScaleFor(spar)).toEqual([1, 1, spar.size]) // length along +Z; section fixed
    const rod = PARTS.find((p) => p.kind === 'ROD')!
    expect(baseScaleFor(rod)).toEqual([1, 1, rod.size])
    const node = PARTS.find((p) => p.kind === 'NODE')!
    expect(baseScaleFor(node)).toEqual([node.size, node.size, node.size]) // uniform
  })

  it('never emits a non-finite or non-positive scale', () => {
    for (const p of PARTS) {
      for (const c of baseScaleFor(p)) {
        expect(Number.isFinite(c)).toBe(true)
        expect(c).toBeGreaterThan(0)
      }
    }
  })
})

describe('geometries — 5 buffers, all bounded, authored at canonical 1.0u', () => {
  const geos = buildGeometries()

  const bbox = (g: BufferGeometry): Box3 => {
    g.computeBoundingBox()
    return g.boundingBox!.clone()
  }

  it('builds five finite BufferGeometries with normals', () => {
    for (const g of Object.values(geos)) {
      expect(g).toBeInstanceOf(BufferGeometry)
      expect(g.getAttribute('position')).toBeDefined()
      expect(g.getAttribute('normal')).toBeDefined()
      const pos = g.getAttribute('position')
      for (let i = 0; i < pos.count * pos.itemSize; i++) {
        expect(Number.isFinite(pos.array[i]!)).toBe(true)
      }
    }
  })

  it('vane is a thin crescent ~1.0u chord in X, ~0.012u thick in Z', () => {
    const b = bbox(geos.VANE)
    const size = b.getSize(new Vector3())
    expect(size.x).toBeGreaterThan(0.9)
    expect(size.x).toBeLessThan(1.15)
    expect(size.z).toBeLessThan(0.03) // thin
    expect(size.y).toBeLessThan(size.x) // crescent is wider than tall
  })

  it('spar & rod run ~1.0u along +Z with a thin section', () => {
    const s = bbox(geos.SPAR).getSize(new Vector3())
    expect(s.z).toBeGreaterThan(0.95)
    expect(s.x).toBeLessThan(0.06)
    expect(s.y).toBeLessThan(0.04)
    const r = bbox(geos.ROD).getSize(new Vector3())
    expect(r.z).toBeGreaterThan(0.95)
    expect(r.x).toBeLessThan(0.05)
    expect(r.y).toBeLessThan(0.05)
  })

  it('ring is a flat annulus ~1.0u ⌀ in XY, thin in Z', () => {
    const s = bbox(geos.RING).getSize(new Vector3())
    expect(s.x).toBeGreaterThan(0.95)
    expect(s.y).toBeGreaterThan(0.95)
    expect(s.z).toBeLessThan(0.03)
  })

  it('node is a ~1.0u sphere with a polar flat (top cut below the pole)', () => {
    const b = bbox(geos.NODE)
    expect(b.max.y).toBeLessThan(0.5) // flattened below the +0.5 pole
    expect(b.max.y).toBeGreaterThan(0.4)
    const s = b.getSize(new Vector3())
    expect(s.x).toBeGreaterThan(0.95)
    expect(s.z).toBeGreaterThan(0.95)
  })
})

describe('instanced artifact — draw-call budget & instance slots (spec §11)', () => {
  it('groups parts into the (geometry×family) meshes present, with the ink-drop split out', () => {
    // The ink-drop node gets its own NODE-Cink mesh so it can carry Seal Crimson
    // independently of the shared family-C accent (spec §2).
    expect(ARTIFACT_MESH_KEYS).toEqual([
      'VANE-A',
      'SPAR-B',
      'ROD-B',
      'ROD-A',
      'RING-B',
      'RING-A',
      'NODE-A',
      'NODE-Cink',
      'NODE-C',
    ])
  })

  it('builds ≤20 instanced meshes totalling all 70 parts', () => {
    const art = buildArtifact()
    expect(art.meshes.length).toBe(ARTIFACT_MESH_KEYS.length)
    expect(art.meshes.length).toBeLessThanOrEqual(20)
    art.meshes.forEach((m) => expect(m).toBeInstanceOf(InstancedMesh))
    const totalInstances = art.meshes.reduce((n, m) => n + m.count, 0)
    expect(totalInstances).toBe(70)
    art.dispose()
  })

  it('exposes exactly three PBR families with the spec §3 values', () => {
    const art = buildArtifact()
    // Family A is a LIST of the rendered per-kind clones (no dead handle) — every
    // one is full metal; the shared B/C carry their spec metalness/emissive.
    expect(art.materials.A.length).toBeGreaterThan(0)
    art.materials.A.forEach((m) => expect(m.metalness).toBe(1))
    expect(art.materials.B.metalness).toBe(0.9)
    expect(art.materials.C.emissiveIntensity).toBe(2.2)
    expect(art.materials.C.metalness).toBe(0)
    expect(art.materials.Cink.emissiveIntensity).toBe(2.2)
    art.dispose()
  })

  it('renders through the family-A clones it exposes (materials.A is not a dead handle)', () => {
    const art = buildArtifact()
    // Every family-A InstancedMesh material is one of the exposed A materials, so a
    // mutation through materials.A reaches a rendered part.
    const aMeshMaterials = art.meshes
      .filter((m) => m.name.endsWith('-A'))
      .map((m) => m.material as MeshStandardMaterial)
    expect(aMeshMaterials.length).toBeGreaterThan(0)
    aMeshMaterials.forEach((m) => expect(art.materials.A).toContain(m))
    // …and the exposed list carries the spec's subtle per-kind roughness variation.
    const roughnesses = new Set(art.materials.A.map((m) => m.roughness))
    expect(roughnesses.size).toBeGreaterThan(1)
    art.materials.A.forEach((m) => {
      expect(m.roughness).toBeGreaterThanOrEqual(0.28)
      expect(m.roughness).toBeLessThanOrEqual(0.45)
    })
    art.dispose()
  })

  it('setAccent mutates the shared family-C emissive (materials mutated, not recreated)', () => {
    const art = buildArtifact()
    const before = art.materials.C.emissive.getHex()
    art.setAccent(0x46e3ff)
    expect(art.materials.C.emissive.getHex()).toBe(0x46e3ff)
    expect(art.materials.C.emissive.getHex()).not.toBe(before)
    art.dispose()
  })

  it('setInkAccent mutates ONLY the ink-drop emissive (Seal Crimson path, independent of the shared C)', () => {
    const art = buildArtifact()
    art.setAccent(0x46e3ff) // form accent on the shared C nodes
    art.setInkAccent(0xe8455a) // Seal Crimson on the ink-drop
    expect(art.materials.Cink.emissive.getHex()).toBe(0xe8455a)
    expect(art.materials.C.emissive.getHex()).toBe(0x46e3ff) // shared C untouched
    art.dispose()
  })

  it('tags ONLY the emissive-seam (family C) meshes onto the bloom layer — metal never blooms', () => {
    const art = buildArtifact()
    expect(art.emissiveMeshes.map((m) => m.name).sort()).toEqual(['NODE-C', 'NODE-Cink'])
    for (const m of art.meshes) {
      const onBloomLayer = m.layers.isEnabled(RENDER.bloomLayer)
      const isEmissive = m.name === 'NODE-C' || m.name === 'NODE-Cink'
      expect(onBloomLayer, `${m.name} bloom-layer membership`).toBe(isEmissive)
    }
    art.dispose()
  })

  it('applyTransforms writes every instance matrix without allocating a new one', () => {
    const art = buildArtifact()
    const identity = art.meshes.map((m) => m.instanceMatrix)
    const transforms = PARTS.map((p) => ({
      p: [0.1, 0.2, 0.3] as [number, number, number],
      q: [0, 0, 0, 1] as [number, number, number, number],
      s: baseScaleFor(p) as [number, number, number],
    }))
    expect(() => art.applyTransforms(transforms)).not.toThrow()
    // same InstanceBufferAttribute objects — mutated in place, never recreated
    art.meshes.forEach((m, i) => expect(m.instanceMatrix).toBe(identity[i]))
    art.dispose()
  })
})
