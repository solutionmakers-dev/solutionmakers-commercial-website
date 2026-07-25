import { describe, expect, it } from 'vitest'
import { InstancedMesh, Matrix4, Raycaster, Scene, Vector3 } from 'three'
import { Bench } from './bench'
import { FORMS } from '../content/content'
import { PART_COUNT } from '../artifact/parts'
import { BENCH } from '../feel/constants'

// ------------------------------------------------------------------ //

describe('Bench — stations along the portrait S-curve (spec §7)', () => {
  it('lays out exactly six stations, ordered top→bottom by benchT', () => {
    const b = new Bench(null)
    const ys = FORMS.map((f) => b.stationLocal(f.index).y)
    // The S-path descends as benchT grows (top-left → bottom-right).
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeLessThan(ys[i - 1]!)
    b.dispose()
  })

  it('spreads the stations across the bench plane (distinct, non-degenerate)', () => {
    const b = new Bench(null)
    const pts = FORMS.map((f) => b.stationLocal(f.index))
    const uniq = new Set(pts.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`))
    expect(uniq.size).toBe(6)
    // The S spans a real vertical extent (quotes the tall logo mark).
    const span = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))
    expect(span).toBeGreaterThan(0.5)
    b.dispose()
  })
})

describe('Bench — ghost instancing budget (spec §7, 420 instances, mobile-safe)', () => {
  it('carries 6 forms × 70 parts = 420 ghost instances across the five kind meshes', () => {
    const b = new Bench(null)
    let total = 0
    for (const mesh of b.root.children) {
      if (mesh instanceof InstancedMesh && mesh.name.startsWith('benchGhost-')) total += mesh.count
    }
    expect(total).toBe(PART_COUNT * FORMS.length)
    expect(total).toBe(420)
    b.dispose()
  })

  it('hides the CURRENT form among the ghosts (the real solid renders there)', () => {
    const b = new Bench(null)
    b.setCurrentForm(3) // CORTEX solid → its ghost instances collapse to scale 0
    const scaleAt = (mesh: InstancedMesh, i: number): number => {
      const m = new Matrix4()
      mesh.getMatrixAt(i, m)
      return new Vector3().setFromMatrixScale(m).length()
    }
    for (const mesh of b.root.children) {
      if (!(mesh instanceof InstancedMesh) || !mesh.name.startsWith('benchGhost-')) continue
      const perForm = mesh.count / FORMS.length
      // Form 3 (index 2) instances are zero-scaled; a neighbouring form's are not.
      for (let j = 0; j < perForm; j++) {
        expect(scaleAt(mesh, 2 * perForm + j)).toBeCloseTo(0, 6)
      }
      expect(scaleAt(mesh, 0 * perForm + 0)).toBeGreaterThan(0) // form 1 ghost present
    }
    b.dispose()
  })
})

describe('Bench — ghost pick-testing on the dedicated layer (spec §7)', () => {
  it('picks the ghost under a ray aimed at the bench raycast layer, and nothing on the default layer', () => {
    const b = new Bench(null)
    const scene = new Scene()
    scene.add(b.root)
    scene.updateMatrixWorld(true)

    const colliders = b.root.getObjectByName('benchColliders') as InstancedMesh
    expect(colliders.layers.isEnabled(BENCH.raycastLayer)).toBe(true)
    expect(colliders.layers.isEnabled(0)).toBe(false)

    // World position of station-4's collider.
    const local = new Matrix4()
    colliders.getMatrixAt(3, local)
    const world = new Vector3().setFromMatrixPosition(colliders.matrixWorld.clone().multiply(local))
    const ray = new Raycaster(new Vector3(world.x, world.y, world.z + 3), new Vector3(0, 0, -1))

    // Default layer misses the layer-N collider.
    expect(b.pickGhost(ray)).toBeNull()
    ray.layers.set(BENCH.raycastLayer)
    expect(b.pickGhost(ray)).toBe(4) // 0-based instance 3 → 1-based form 4
    b.dispose()
  })
})

describe('Bench — open / close fade (spec §7)', () => {
  it('is hidden at rest, fades in on open and back out on close', () => {
    const b = new Bench(null)
    expect(b.root.visible).toBe(false)
    b.setOpen(true)
    expect(b.root.visible).toBe(true)
    for (let i = 0; i < 40; i++) b.update(16)
    expect(b.isOpen).toBe(true)
    b.setOpen(false)
    for (let i = 0; i < 40; i++) b.update(16)
    expect(b.root.visible).toBe(false) // fully faded → hidden (0 draw calls)
    b.dispose()
  })
})
