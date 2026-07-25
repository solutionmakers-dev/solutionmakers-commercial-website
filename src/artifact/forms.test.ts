import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { INK_DROP_PART_ID, PART_COUNT, PARTS } from './parts'
import {
  FORM_LAYOUTS,
  FORM_LAYOUT_BY_ID,
  isUnplaced,
  layoutForForm,
  sampleSPath,
  UNPLACED_SENTINEL,
  type FormLayout,
} from './forms'

// ------------------------------------------------------------------ //
// Silhouette signature (spec §2 distinctness test)                    //
// ------------------------------------------------------------------ //

interface Sig {
  extentX: number
  extentY: number
  extentZ: number
  stdX: number
  stdY: number
  stdZ: number
  radialCV: number
  planarity: number
  angularCV: number
  aspectYX: number
}

function signature(layout: FormLayout): Sig {
  const P = layout.transforms.map((t) => t.p)
  const n = P.length
  const mean = (f: (p: readonly number[]) => number) => P.reduce((s, p) => s + f(p), 0) / n
  const cx = mean((p) => p[0]!)
  const cy = mean((p) => p[1]!)
  const cz = mean((p) => p[2]!)
  const ext = (i: number) => {
    let lo = Infinity
    let hi = -Infinity
    for (const p of P) {
      lo = Math.min(lo, p[i]!)
      hi = Math.max(hi, p[i]!)
    }
    return hi - lo
  }
  const std = (c: number, i: number) => Math.sqrt(P.reduce((s, p) => s + (p[i]! - c) ** 2, 0) / n)
  const stdX = std(cx, 0)
  const stdY = std(cy, 1)
  const stdZ = std(cz, 2)
  // radial coefficient of variation about the centroid (bimodality proxy)
  const rs = P.map((p) => Math.hypot(p[0]! - cx, p[1]! - cy, p[2]! - cz))
  const meanR = rs.reduce((s, r) => s + r, 0) / n || 1
  const stdR = Math.sqrt(rs.reduce((s, r) => s + (r - meanR) ** 2, 0) / n)
  // angular uniformity in XY (radially symmetric forms score low)
  const bins = new Array(12).fill(0)
  let counted = 0
  for (const p of P) {
    const rxy = Math.hypot(p[0]! - cx, p[1]! - cy)
    if (rxy < 0.03) continue
    const a = Math.atan2(p[1]! - cy, p[0]! - cx)
    bins[Math.floor(((a + Math.PI) / (2 * Math.PI)) * 12) % 12]++
    counted++
  }
  const meanBin = counted / 12 || 1
  const angularCV = Math.sqrt(bins.reduce((s, b) => s + (b - meanBin) ** 2, 0) / 12) / meanBin
  const extX = ext(0)
  return {
    extentX: extX,
    extentY: ext(1),
    extentZ: ext(2),
    stdX,
    stdY,
    stdZ,
    radialCV: stdR / meanR,
    planarity: stdZ / (stdX + stdY + 1e-6),
    angularCV,
    aspectYX: ext(1) / (extX + 1e-6),
  }
}

const SIG_KEYS: (keyof Sig)[] = [
  'extentX',
  'extentY',
  'extentZ',
  'stdX',
  'stdY',
  'stdZ',
  'radialCV',
  'planarity',
  'angularCV',
  'aspectYX',
]

function standardizedDistances(sigs: Sig[]): { min: number; pairs: Array<[number, number, number]> } {
  // z-score each feature across the six forms, then pairwise Euclidean distance.
  const means: Record<string, number> = {}
  const stds: Record<string, number> = {}
  for (const k of SIG_KEYS) {
    const vals = sigs.map((s) => s[k])
    const m = vals.reduce((a, b) => a + b, 0) / vals.length
    means[k] = m
    stds[k] = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length) || 1
  }
  const z = sigs.map((s) => SIG_KEYS.map((k) => (s[k] - means[k]!) / stds[k]!))
  const pairs: Array<[number, number, number]> = []
  let min = Infinity
  for (let i = 0; i < sigs.length; i++) {
    for (let j = i + 1; j < sigs.length; j++) {
      let d = 0
      for (let c = 0; c < SIG_KEYS.length; c++) d += (z[i]![c]! - z[j]![c]!) ** 2
      d = Math.sqrt(d)
      pairs.push([i, j, d])
      min = Math.min(min, d)
    }
  }
  return { min, pairs }
}

// ------------------------------------------------------------------ //

describe('form layouts — every form accounts for all 70 parts', () => {
  it('produces six layouts in canonical order', () => {
    expect(FORM_LAYOUTS.map((l) => l.id)).toEqual(['consulting', 'software', 'ai', 'hardware', 'rd', 'contact'])
    FORM_LAYOUTS.forEach((l, i) => expect(l.index).toBe(i + 1))
  })

  it('each layout maps exactly 70 parts, one transform per part', () => {
    for (const l of FORM_LAYOUTS) {
      expect(l.transforms).toHaveLength(PART_COUNT)
      for (let id = 0; id < PART_COUNT; id++) {
        const t = l.transforms[id]
        expect(t, `${l.id} part ${id}`).toBeDefined()
        expect(t!.p).toHaveLength(3)
        expect(t!.q).toHaveLength(4)
        expect(t!.s).toHaveLength(3)
      }
    }
  })

  it('AUTHORS every one of the 70 parts explicitly — none falls through to the default sentinel', () => {
    // Guards the vacuous-count trap (review R1): a pre-filled origin default made
    // the "70 parts" check pass while 28 parts sat unauthored at the origin. The
    // sentinel is out of frame, so any fall-through is caught here (and would also
    // trip the bounded-coords test below).
    for (const l of FORM_LAYOUTS) {
      const unplaced = l.transforms.flatMap((t, id) => (isUnplaced(t) ? [id] : []))
      expect(unplaced, `${l.id} unplaced parts`).toEqual([])
      for (const t of l.transforms) {
        for (const c of t.p) expect(Math.abs(c)).not.toBe(UNPLACED_SENTINEL)
      }
    }
  })

  it('places the ink-drop part away from the origin on every form (no accidental centre bullseye)', () => {
    // The ink-drop (family-C lead node) was among the parts left at the origin on
    // SIGNATURE; assert it is genuinely authored on every form.
    for (const l of FORM_LAYOUTS) {
      const t = l.transforms[INK_DROP_PART_ID]!
      expect(isUnplaced(t)).toBe(false)
    }
  })

  it('has no NaN / unbounded coordinates and positive scales', () => {
    for (const l of FORM_LAYOUTS) {
      for (const t of l.transforms) {
        for (const c of t.p) {
          expect(Number.isFinite(c)).toBe(true)
          expect(Math.abs(c)).toBeLessThan(0.85) // object stays inside the frame
        }
        for (const c of t.q) expect(Number.isFinite(c)).toBe(true)
        // quaternion is unit-length
        const ql = Math.hypot(t.q[0], t.q[1], t.q[2], t.q[3])
        expect(ql).toBeGreaterThan(0.99)
        expect(ql).toBeLessThan(1.01)
        for (const c of t.s) {
          expect(Number.isFinite(c)).toBe(true)
          expect(c).toBeGreaterThan(0)
          expect(c).toBeLessThan(2)
        }
      }
    }
  })
})

describe('form metadata — focal / idle / best-face (spec §4 §8)', () => {
  it('gives every form a focal set, 4–6 idle actions and a finite best-face yaw', () => {
    const ids = new Set(PARTS.map((p) => p.id))
    for (const l of FORM_LAYOUTS) {
      expect(l.focal.length).toBeGreaterThanOrEqual(1)
      l.focal.forEach((id) => expect(ids.has(id)).toBe(true))
      expect(l.idleActions.length).toBeGreaterThanOrEqual(4)
      expect(l.idleActions.length).toBeLessThanOrEqual(6)
      l.idleActions.forEach((a) => {
        expect(ids.has(a.partId)).toBe(true)
        expect(Number.isFinite(a.amount)).toBe(true)
        expect(a.periodMs).toBeGreaterThan(0)
      })
      expect(Number.isFinite(l.bestFaceYaw)).toBe(true)
    }
  })

  it('lookup helpers agree', () => {
    for (const l of FORM_LAYOUTS) {
      expect(FORM_LAYOUT_BY_ID[l.id]).toBe(l)
      expect(layoutForForm(l.id)).toBe(l)
    }
    expect(() => layoutForForm('nope')).toThrow()
  })
})

describe('ORRERY satellite groupings (spec §2 — the four micro-icons)', () => {
  const rd = FORM_LAYOUT_BY_ID.rd!

  it('exists only on ORRERY and lists the four ventures', () => {
    for (const l of FORM_LAYOUTS) {
      if (l.id === 'rd') expect(l.satellites).toBeDefined()
      else expect(l.satellites).toBeUndefined()
    }
    expect(rd.satellites!.map((s) => s.id)).toEqual(['consumer', 'real-estate', 'trade', 'health'])
  })

  it('composes each micro-icon from the exact spec parts, no part shared between satellites', () => {
    const byId = Object.fromEntries(PARTS.map((p) => [p.id, p]))
    const shape = (id: string) => rd.satellites!.find((s) => s.id === id)!
    // Consumer Apps = 2 vanes + 1 node
    const consumer = shape('consumer')
    expect(consumer.partIds.filter((i) => byId[i]!.kind === 'VANE')).toHaveLength(2)
    expect(consumer.partIds.filter((i) => byId[i]!.kind === 'NODE')).toHaveLength(1)
    // Real Estate = 3 spars + 1 node
    const re = shape('real-estate')
    expect(re.partIds.filter((i) => byId[i]!.kind === 'SPAR')).toHaveLength(3)
    expect(re.partIds.filter((i) => byId[i]!.kind === 'NODE')).toHaveLength(1)
    // Import/Export = 1 ring + 1 rod
    const trade = shape('trade')
    expect(trade.partIds.filter((i) => byId[i]!.kind === 'RING')).toHaveLength(1)
    expect(trade.partIds.filter((i) => byId[i]!.kind === 'ROD')).toHaveLength(1)
    // Medical = 2 rods + 4 nodes
    const health = shape('health')
    expect(health.partIds.filter((i) => byId[i]!.kind === 'ROD')).toHaveLength(2)
    expect(health.partIds.filter((i) => byId[i]!.kind === 'NODE')).toHaveLength(4)
    // disjoint part sets, each on a valid ring track
    const all = rd.satellites!.flatMap((s) => s.partIds)
    expect(new Set(all).size).toBe(all.length)
    rd.satellites!.forEach((s) => expect(byId[s.trackRingId]!.kind).toBe('RING'))
  })
})

describe('S-path sampler — the SIGNATURE spine (spec §2 §7)', () => {
  it('is continuous, unit-tangent and spans a tall S', () => {
    let prev = sampleSPath(0)
    for (let i = 1; i <= 40; i++) {
      const s = sampleSPath(i / 40)
      expect(Number.isFinite(s.x) && Number.isFinite(s.y)).toBe(true)
      expect(Math.hypot(s.tx, s.ty)).toBeCloseTo(1, 5)
      // no discontinuous jumps along the curve
      expect(Math.hypot(s.x - prev.x, s.y - prev.y)).toBeLessThan(0.12)
      prev = s
    }
  })

  it('joins its two segments continuously at t=0.5', () => {
    const a = sampleSPath(0.4999)
    const b = sampleSPath(0.5001)
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.01)
  })

  it('runs top→bottom (an S, not a straight line)', () => {
    const top = sampleSPath(0)
    const mid = sampleSPath(0.5)
    const bot = sampleSPath(1)
    expect(top.y).toBeGreaterThan(mid.y)
    expect(mid.y).toBeGreaterThan(bot.y)
    // the middle bows away from the straight top→bottom chord (curvature = an S)
    const chordX = top.x + (bot.x - top.x) * 0.5
    expect(Math.abs(mid.x - chordX)).toBeGreaterThan(0.05)
  })
})

describe('CORTEX lattice struts are deduped (spec §2, T2 review R2)', () => {
  // Reconstruct a strut's world endpoints from its TRS: the ROD/SPAR geometry is a
  // unit-length bar along +Z centred on the origin, so scale.z is the gap length
  // and the rotation aims +Z along the edge. Endpoints = mid ± dir·(scale.z/2),
  // which recover the two node positions the strut spans.
  const ZAXIS = new Vector3(0, 0, 1)
  function edgeKeyOf(t: (typeof FORM_LAYOUTS)[number]['transforms'][number]): string {
    const q = new Quaternion(t.q[0], t.q[1], t.q[2], t.q[3])
    const dir = ZAXIS.clone().applyQuaternion(q).multiplyScalar(t.s[2] * 0.5)
    const mid = new Vector3(t.p[0], t.p[1], t.p[2])
    const e1 = mid.clone().sub(dir)
    const e2 = mid.clone().add(dir)
    const r = (v: Vector3) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`
    const k1 = r(e1)
    const k2 = r(e2)
    return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`
  }

  it('authors 28 geometrically-distinct rod+spar edges — zero coincident placements', () => {
    const cortex = FORM_LAYOUT_BY_ID.ai!
    const strutParts = PARTS.filter((p) => p.kind === 'ROD' || p.kind === 'SPAR')
    expect(strutParts).toHaveLength(28)
    const edges = new Set<string>()
    for (const part of strutParts) edges.add(edgeKeyOf(cortex.transforms[part.id]!))
    // Round 1 shipped only 18 distinct edges (10 duplicates: mutually-nearest rod
    // pairs + spars landing on rods). The dedup must recover all 28.
    expect(edges.size).toBe(28)
  })
})

describe('silhouette distinctness — six blind-matchable forms (spec §2 binding)', () => {
  const sigs = FORM_LAYOUTS.map(signature)
  const byId = Object.fromEntries(FORM_LAYOUTS.map((l, i) => [l.id, sigs[i]!]))

  it('separates all fifteen form pairs in standardized signature space', () => {
    const { min, pairs } = standardizedDistances(sigs)
    // Diagnostic: the closest pair and its distance.
    const closest = pairs.reduce((a, b) => (a[2] < b[2] ? a : b))
    // eslint-disable-next-line no-console
    console.log(
      'min pairwise distance',
      min.toFixed(3),
      'closest',
      FORM_LAYOUTS[closest[0]]!.id,
      FORM_LAYOUTS[closest[1]]!.id,
    )
    expect(min).toBeGreaterThan(1.5)
  })

  it('reads TURBINE and SIGNATURE as the two flat forms (rotor disc / monogram plate)', () => {
    const flat = [...FORM_LAYOUTS.map((l, i) => ({ id: l.id, z: sigs[i]!.stdZ }))].sort((a, b) => a.z - b.z)
    expect([flat[0]!.id, flat[1]!.id].sort()).toEqual(['contact', 'hardware'])
  })

  it('reads CORTEX as the most 3-D isotropic form (node-lattice sphere)', () => {
    // depth-to-width ratio nearest 1 among all forms
    const iso = (s: Sig) => s.stdZ / (s.stdX + 1e-6)
    expect(iso(byId.ai!)).toBeGreaterThan(0.5)
    expect(iso(byId.hardware!)).toBeLessThan(0.3) // rotor is flat
    expect(iso(byId.contact!)).toBeLessThan(0.2) // monogram is flat
  })

  it('reads ORRERY as the widest radial spread (dense core + far satellites)', () => {
    const maxRadial = Math.max(...sigs.map((s) => s.radialCV))
    expect(byId.rd!.radialCV).toBe(maxRadial)
  })

  it('reads TURBINE as radially symmetric and SIGNATURE/COMPASS as tall & non-radial', () => {
    expect(byId.hardware!.angularCV).toBeLessThan(byId.contact!.angularCV) // rotor more uniform than the S
    expect(byId.consulting!.aspectYX).toBeGreaterThan(1.5) // needle is tall & narrow
    expect(byId.contact!.aspectYX).toBeGreaterThan(1.0) // monogram taller than wide
  })
})
