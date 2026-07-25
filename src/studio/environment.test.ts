import { describe, expect, it } from 'vitest'
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  PointLight,
  type ShaderMaterial,
} from 'three'
import { StudioEnvironment } from './environment'
import { ACCENTS, STUDIO } from '../feel/constants'

const uniforms = (env: StudioEnvironment, layer: keyof StudioEnvironment) =>
  (env[layer] as unknown as { material: ShaderMaterial }).material.uniforms

describe('StudioEnvironment — 4-layer studio (spec §3)', () => {
  it('builds all seven named background layers, none in outer space', () => {
    const env = new StudioEnvironment()
    const names = env.root.children.map((c) => c.name).sort()
    expect(names).toEqual(
      ['backdrop', 'contactShadow', 'floor', 'floorMirror', 'panelLines', 'presenceHalo', 'seamGlow'].sort(),
    )
  })

  it('draws every background layer behind the object, backdrop first', () => {
    const env = new StudioEnvironment()
    for (const child of env.root.children) {
      expect(child.renderOrder, `${child.name} must sit behind the object`).toBeLessThan(0)
    }
    const orders = Object.fromEntries(env.root.children.map((c) => [c.name, c.renderOrder]))
    // The wall is the furthest-back layer of them all.
    const backdrop = orders.backdrop!
    for (const [name, order] of Object.entries(orders)) {
      if (name !== 'backdrop') expect(backdrop).toBeLessThan(order)
    }
    // The floor's grounding blob and seam glow paint over the floor band.
    expect(orders.floor!).toBeLessThan(orders.contactShadow!)
    expect(orders.floor!).toBeLessThan(orders.seamGlow!)
  })

  it('depth-tests the floor-band layers so the object is never painted over (T2 review R2)', () => {
    // Regression guard: the floor-band quads are transparent and render AFTER the
    // opaque artifact; without depthTest they erased the object's lower ~20%
    // (plinth / trail). Depth testing lets the nearer, depth-writing artifact
    // occlude them. The backdrop and additive wall detail stay depth-untested.
    const env = new StudioEnvironment()
    const mat = (layer: keyof StudioEnvironment) =>
      (env[layer] as unknown as { material: ShaderMaterial }).material
    for (const layer of ['floor', 'floorMirror', 'contactShadow', 'seamGlow'] as const) {
      expect(mat(layer).depthTest, `${layer} must be depth-tested`).toBe(true)
      expect(mat(layer).depthWrite, `${layer} must not write depth`).toBe(false)
    }
    for (const layer of ['backdrop', 'panelLines', 'presenceHalo'] as const) {
      expect(mat(layer).depthTest, `${layer} always paints`).toBe(false)
    }
  })

  it('encodes the exact spec product light rig (2 directional + hemi + point)', () => {
    const env = new StudioEnvironment()
    const lights = env.lights.children
    const directional = lights.filter((l): l is DirectionalLight => l instanceof DirectionalLight)
    const hemi = lights.filter((l): l is HemisphereLight => l instanceof HemisphereLight)
    const point = lights.filter((l): l is PointLight => l instanceof PointLight)
    expect(directional).toHaveLength(2)
    expect(hemi).toHaveLength(1)
    expect(point).toHaveLength(1)

    expect(env.keyLight.color.getHex()).toBe(new Color(STUDIO.keyColorHex).getHex())
    expect(env.keyLight.intensity).toBe(STUDIO.keyIntensity)
    expect(env.rimLight.color.getHex()).toBe(new Color(STUDIO.rimColorHex).getHex())
    expect(env.rimLight.intensity).toBe(STUDIO.rimIntensity)

    expect(env.fillLight.color.getHex()).toBe(new Color(STUDIO.fillSkyHex).getHex())
    expect(env.fillLight.groundColor.getHex()).toBe(new Color(STUDIO.fillGroundHex).getHex())
    expect(env.fillLight.intensity).toBe(STUDIO.fillIntensity)

    expect(env.practicalLight.intensity).toBe(STUDIO.practicalIntensity)
    expect(env.practicalLight.distance).toBe(STUDIO.practicalDistance)
    expect(env.practicalLight.decay).toBe(STUDIO.practicalDecay)
  })

  it('places the KEY upper-left-front and the RIM behind-right below the equator', () => {
    const env = new StudioEnvironment()
    // KEY: left (−x), up (+y), front (+z toward camera).
    expect(env.keyLight.position.x).toBeLessThan(0)
    expect(env.keyLight.position.y).toBeGreaterThan(0)
    expect(env.keyLight.position.z).toBeGreaterThan(0)
    // RIM: right (+x), below (−y), behind (−z) — the silhouette-separation insurance.
    expect(env.rimLight.position.x).toBeGreaterThan(0)
    expect(env.rimLight.position.y).toBeLessThan(0)
    expect(env.rimLight.position.z).toBeLessThan(0)
  })

  it('holds the hard luminance floor at #0A0C0E', () => {
    const env = new StudioEnvironment()
    expect(env.luminanceFloor.getHex()).toBe(0x0a0c0e)
  })

  it('drives the accent into the halo, mirror hint and core practical light', () => {
    const env = new StudioEnvironment()
    env.setAccent(ACCENTS.turbine)
    const expected = new Color(ACCENTS.turbine)
    expect((uniforms(env, 'presenceHalo').uAccent!.value as Color).getHex()).toBe(expected.getHex())
    expect((uniforms(env, 'floorMirror').uAccent!.value as Color).getHex()).toBe(expected.getHex())
    expect(env.practicalLight.color.getHex()).toBe(expected.getHex())
  })

  it('parks the panel-line parallax at zero until tilted, then offsets it', () => {
    const env = new StudioEnvironment()
    const tilt = uniforms(env, 'panelLines').uTilt!.value as { x: number; y: number }
    expect(tilt.x).toBe(0)
    expect(tilt.y).toBe(0)
    env.setTilt(1, -1)
    expect(tilt.x).toBeGreaterThan(0)
    expect(tilt.y).toBeLessThan(0)
  })

  it('kills the mirrored floor hint on low tier', () => {
    const env = new StudioEnvironment()
    expect(env.floorMirror.visible).toBe(true)
    env.setFloorMirrorEnabled(false)
    expect(env.floorMirror.visible).toBe(false)
  })

  it('fits the background planes to the camera frustum on resize', () => {
    const env = new StudioEnvironment()
    const camera = new PerspectiveCamera(35, 393 / 852, 0.1, 100)
    camera.position.set(0, 0, 2.8)
    env.resize(camera, 393, 852)
    // Every layer scaled to a positive, portrait-shaped quad.
    for (const child of env.root.children) {
      expect(child.scale.x).toBeGreaterThan(0)
      expect(child.scale.y).toBeGreaterThan(child.scale.x) // portrait: taller than wide
    }
    // The gradient shader learned the viewport aspect.
    expect(uniforms(env, 'backdrop').uAspect!.value).toBeCloseTo(393 / 852, 5)
    expect(uniforms(env, 'backdrop').uMaxR!.value as number).toBeGreaterThan(0)
  })
})
