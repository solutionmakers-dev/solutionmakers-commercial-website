/**
 * The exploded overview — "The Bench" (spec §7).
 *
 * The only map. Pinch-out drops the studio one stop, fades in an engraved measuring
 * grid, and lays the six forms out as ghost miniatures along a portrait S-curve (the
 * layout quotes the logo). The CURRENT form stays solid + accent-lit at its station
 * (rendered by the real artifact, placed there by the orchestrator); the other five
 * are dark-chrome fresnel-shell ghosts — one InstancedMesh per part kind, 6 forms ×
 * 70 parts = 420 instances total (mobile-safe), each rimmed in its own division accent.
 * The orbital ring "unrolls into the S-path" as per-station tick studs. Engraved DOM
 * nameplates ("FORM 0n / CODENAME — Division") are positioned by projecting each
 * station to screen.
 *
 * Testable core: station geometry along the S-path, the 420-instance count, current-
 * form hiding, and ghost pick-testing are all pure Three data (no GL context), driven
 * and asserted directly under the node test environment. Only rendering + DOM labels
 * need a browser; the label container is injected (omitted in tests).
 */
import {
  Color,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  type Raycaster,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import { ACCENTS, BENCH, STUDIO } from '../feel/constants'
import { FORMS } from '../content/content'
import { buildGeometries, PARTS, type PartKind } from '../artifact/parts'
import { FORM_LAYOUTS, sampleSPath } from '../artifact/forms'

const DEG = Math.PI / 180
const KINDS: PartKind[] = ['VANE', 'SPAR', 'ROD', 'RING', 'NODE']

// Module-scope scratch — zero per-frame allocation.
const _m = new Matrix4()
const _pos = new Vector3()
const _quat = new Quaternion()
const _scl = new Vector3()
const _proj = new Vector3()

export interface BenchStation {
  x: number
  y: number
}

interface KindGroup {
  kind: PartKind
  members: number[] // part ids of this kind, in id order
  mesh: InstancedMesh
  accent: InstancedBufferAttribute
}

export class Bench {
  readonly root = new Group()
  private readonly groups: KindGroup[] = []
  private readonly stations: BenchStation[] = []
  private readonly colliders: InstancedMesh
  private readonly studs: InstancedMesh
  private readonly studMat: MeshStandardMaterial
  private readonly studAccent: InstancedBufferAttribute
  private readonly dimOverlay: Mesh
  private readonly grid: Mesh
  private readonly ghostMat: MeshStandardMaterial

  private currentForm = 6
  private opacity = 0
  private opacityTarget = 0
  private open = false

  private readonly labels: HTMLElement[] = []
  // Last WRITTEN numeric label state — guard DOM style writes on the NUMBERS (not the
  // built strings) so a settled bench stops mutating the DOM without building ~18
  // throwaway strings per frame (T4 review R1).
  private readonly labelState: Array<{ cx: number; top: number; opacity: number }> = []
  private readonly labelContainer: HTMLElement | null

  constructor(labelContainer: HTMLElement | null = null) {
    this.root.name = 'overviewBench'
    this.root.visible = false
    this.labelContainer = labelContainer

    // — Station positions along the portrait S-path (spec §7) —
    for (const f of FORMS) {
      const s = sampleSPath(f.benchT)
      this.stations.push({ x: s.x * BENCH.pathScaleX, y: s.y * BENCH.pathScaleY })
    }

    // — Dark-chrome fresnel shell material (shared across kinds) —
    this.ghostMat = new MeshStandardMaterial({
      color: BENCH.ghostBodyHex,
      metalness: 0.85,
      roughness: 0.5,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
    this.ghostMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aAccent;\nvarying vec3 vAccent;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAccent = aAccent;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vAccent;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           float _fres = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), ${BENCH.fresnelPower.toFixed(2)});
           totalEmissiveRadiance += vAccent * _fres * ${BENCH.fresnelRimBoost.toFixed(2)};`,
        )
    }

    // — Ghost shells: one InstancedMesh per kind, 6 forms × members = 420 instances —
    const geos = buildGeometries()
    for (const kind of KINDS) {
      const members = PARTS.filter((p) => p.kind === kind).map((p) => p.id)
      const count = members.length * FORMS.length
      const geo = geos[kind]
      const accent = new InstancedBufferAttribute(new Float32Array(count * 3), 3)
      accent.setUsage(DynamicDrawUsage)
      geo.setAttribute('aAccent', accent)
      const mesh = new InstancedMesh(geo, this.ghostMat, count)
      mesh.name = `benchGhost-${kind}`
      mesh.frustumCulled = false
      this.groups.push({ kind, members, mesh, accent })
      this.root.add(mesh)
    }

    // — Per-station tick studs (the orbital ring "unrolled into the path", spec §7).
    //   Dark, matte and small (T6 controller punch list §4): the old ⌀0.05 satin balls
    //   caught a specular pinpoint and read as bright solid-white spheres scattered
    //   between stations. A per-station accent emissive floor tints each stud to its
    //   division so it still reads as that station's tick — never a hotspot. —
    const studGeo = new SphereGeometry(BENCH.studRadiusU, 8, 6)
    this.studAccent = new InstancedBufferAttribute(new Float32Array(FORMS.length * 3), 3)
    this.studAccent.setUsage(DynamicDrawUsage)
    studGeo.setAttribute('aStudAccent', this.studAccent)
    this.studMat = new MeshStandardMaterial({
      color: BENCH.studColorHex,
      metalness: BENCH.studMetalness,
      roughness: BENCH.studRoughness,
      transparent: true,
      opacity: 0,
    })
    this.studMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aStudAccent;\nvarying vec3 vStudAccent;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvStudAccent = aStudAccent;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vStudAccent;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vStudAccent * ${BENCH.studEmissiveFloor.toFixed(2)};`,
        )
    }
    this.studs = new InstancedMesh(studGeo, this.studMat, FORMS.length)
    this.studs.name = 'benchStuds'
    this.studs.frustumCulled = false
    this.root.add(this.studs)

    // — Invisible per-station ghost hit-spheres on the dedicated raycast layer —
    this.colliders = new InstancedMesh(
      new SphereGeometry(BENCH.colliderRadiusU, 6, 4),
      new MeshBasicMaterial(),
      FORMS.length,
    )
    this.colliders.name = 'benchColliders'
    this.colliders.visible = false // 0 draw calls; still raycastable
    this.colliders.layers.set(BENCH.raycastLayer)
    this.root.add(this.colliders)

    // — Dim backdrop overlay + engraved measuring grid (screen-covering quads) —
    this.dimOverlay = new Mesh(
      new PlaneGeometry(12, 18),
      new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
    )
    this.dimOverlay.name = 'benchDim'
    this.dimOverlay.position.z = -2
    this.dimOverlay.frustumCulled = false
    this.root.add(this.dimOverlay)

    this.grid = new Mesh(new PlaneGeometry(12, 18), this.makeGridMaterial())
    this.grid.name = 'benchGrid'
    this.grid.position.z = -1.9
    this.grid.frustumCulled = false
    this.root.add(this.grid)

    this.seatStations()
    this.seatColliders()
    this.buildLabels()
    this.setCurrentForm(6)
  }

  private makeGridMaterial(): ShaderMaterial {
    return new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        uOpacity: { value: 0 },
        uDivs: { value: BENCH.gridDivisions },
        uColor: { value: new Color(STUDIO.panelLineHex).multiplyScalar(STUDIO.backgroundLinearGain) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uOpacity; uniform float uDivs; uniform vec3 uColor;
        void main() {
          vec2 g = abs(fract(vUv * uDivs - 0.5) - 0.5) / fwidth(vUv * uDivs);
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          gl_FragColor = vec4(uColor, line * uOpacity);
        }
      `,
    })
  }

  // ------------------------------------------------------------------ //
  // Instance seating                                                   //
  // ------------------------------------------------------------------ //

  /** Seat every ghost instance (420) — each form's mini-layout translated to its
   * station; the CURRENT form's instances collapse to scale 0 (the real solid form
   * renders there). Cheap, called only on open / current-form change. */
  private seatStations(): void {
    for (const g of this.groups) {
      const acc = g.accent.array as Float32Array
      for (let f = 0; f < FORMS.length; f++) {
        const layout = FORM_LAYOUTS[f]!
        const st = this.stations[f]!
        const col = new Color(FORMS[f]!.accent)
        const hidden = f + 1 === this.currentForm
        for (let j = 0; j < g.members.length; j++) {
          const t = layout.transforms[g.members[j]!]!
          const idx = f * g.members.length + j
          if (hidden) {
            _scl.set(0, 0, 0)
            _pos.set(st.x, st.y, 0)
            _quat.identity()
          } else {
            _pos.set(st.x + t.p[0] * BENCH.miniScale, st.y + t.p[1] * BENCH.miniScale, t.p[2] * BENCH.miniScale)
            _quat.set(t.q[0], t.q[1], t.q[2], t.q[3])
            _scl.set(t.s[0] * BENCH.miniScale, t.s[1] * BENCH.miniScale, t.s[2] * BENCH.miniScale)
          }
          _m.compose(_pos, _quat, _scl)
          g.mesh.setMatrixAt(idx, _m)
          acc[idx * 3] = col.r
          acc[idx * 3 + 1] = col.g
          acc[idx * 3 + 2] = col.b
        }
      }
      g.mesh.instanceMatrix.needsUpdate = true
      g.accent.needsUpdate = true
    }
    // Station studs — seated just under each station centre with its division accent
    // baked into the per-instance emissive (a dim tick, not a bright ball).
    _quat.identity()
    _scl.set(1, 1, 1)
    const sAcc = this.studAccent.array as Float32Array
    for (let f = 0; f < FORMS.length; f++) {
      const st = this.stations[f]!
      _pos.set(st.x, st.y - BENCH.miniScale * 0.5, 0.02)
      _m.compose(_pos, _quat, _scl)
      this.studs.setMatrixAt(f, _m)
      const col = new Color(FORMS[f]!.accent)
      sAcc[f * 3] = col.r
      sAcc[f * 3 + 1] = col.g
      sAcc[f * 3 + 2] = col.b
    }
    this.studs.instanceMatrix.needsUpdate = true
    this.studAccent.needsUpdate = true
  }

  private seatColliders(): void {
    _quat.identity()
    _scl.set(1, 1, 1)
    for (let f = 0; f < FORMS.length; f++) {
      const st = this.stations[f]!
      _pos.set(st.x, st.y, 0)
      _m.compose(_pos, _quat, _scl)
      this.colliders.setMatrixAt(f, _m)
    }
    this.colliders.instanceMatrix.needsUpdate = true
  }

  // ------------------------------------------------------------------ //
  // DOM nameplates (spec §7 — the one place text labels everything)     //
  // ------------------------------------------------------------------ //

  private buildLabels(): void {
    if (!this.labelContainer || typeof document === 'undefined') return
    for (const f of FORMS) {
      const el = document.createElement('div')
      el.className = 'sm-bench-label'
      el.textContent = `${f.designation} — ${f.division}`
      Object.assign(el.style, {
        position: 'absolute',
        transform: 'translate(-50%, 0)',
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: '11px',
        letterSpacing: '0.14em',
        textTransform: 'uppercase',
        color: '#8a9098',
        // Engraved feel via a faint light lower-bevel only — a dark drop shadow over
        // the dim bench backdrop would push composited pixels below the #0A0C0E floor.
        textShadow: '0 1px 0 rgba(210,220,230,0.06)',
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        opacity: '0',
      })
      this.labelContainer.appendChild(el)
      this.labels.push(el)
      this.labelState.push({ cx: NaN, top: NaN, opacity: NaN })
    }
  }

  /** Project each station to screen and place its nameplate just BELOW its own
   * miniature (browser only). The drop is a small fraction of a station gap so the
   * label reads as that form's, never the next one down; edge stations are clamped so
   * FORM 06 stays fully on-screen (T4 review R1). */
  updateLabels(camera: PerspectiveCamera, w: number, h: number): void {
    if (!this.labels.length) return
    this.root.updateWorldMatrix(true, false)
    for (let f = 0; f < FORMS.length; f++) {
      const st = this.stations[f]!
      _proj.set(st.x, st.y - BENCH.labelOffsetU, 0).applyMatrix4(this.root.matrixWorld).project(camera)
      const el = this.labels[f]!
      const s = this.labelState[f]!
      // Clamp the (centre-anchored) label so edge stations keep it fully on-screen.
      // ~8.6px/char at 11px IBM Plex Mono + 0.14em letter-spacing → half ≈ 4.3/char.
      const halfW = (el.textContent?.length ?? 0) * 4.3
      const cx = Math.max(halfW + 4, Math.min(w - halfW - 4, ((_proj.x + 1) / 2) * w))
      // Vertical clamp keeps the bottom nameplate (FORM 06) off the frame edge — leave
      // room below the 11px line so it is fully readable, not half-cut.
      const top = Math.max(14, Math.min(h - 18, ((-_proj.y + 1) / 2) * h))
      const opacity = this.opacity * (f + 1 === this.currentForm ? 1 : 0.7)
      // Guard writes on the NUMBERS (no per-frame string building).
      if (cx !== s.cx) { el.style.left = `${cx}px`; s.cx = cx }
      if (top !== s.top) { el.style.top = `${top}px`; s.top = top }
      if (opacity !== s.opacity) { el.style.opacity = String(opacity); s.opacity = opacity }
    }
  }

  // ------------------------------------------------------------------ //
  // Public API (orchestrator)                                          //
  // ------------------------------------------------------------------ //

  get miniScale(): number {
    return BENCH.miniScale
  }
  get isOpen(): boolean {
    return this.open
  }
  get opacityValue(): number {
    return this.opacity
  }

  /** Bench-plane coords of a form's station (for placing / streaming the solid form). */
  stationLocal(form: number): BenchStation {
    return this.stations[form - 1]!
  }

  setCurrentForm(form: number): void {
    this.currentForm = form
    this.seatStations()
  }

  setAccent(_hex: number): void {
    // The current form's station is empty of a ghost (the solid renders there); the
    // per-ghost rim accents are baked per form, so there is nothing to recolour here.
    // Kept for API symmetry with the ring/env accent setters.
  }

  setOpen(open: boolean): void {
    this.open = open
    this.opacityTarget = open ? 1 : 0
    if (open) this.root.visible = true
    // A close with nothing to fade (already at opacity 0 — e.g. setOpen(true) then
    // setOpen(false) with no update between) must drop visible now, or the empty bench
    // keeps drawing its ~8 meshes at opacity 0 (T4 review R1).
    else if (this.opacity === 0) this.root.visible = false
  }

  /** Instantly hide the bench with no fade — used by a clean seatForm reset (a fade
   * never advances while the frame loop is frozen for a screenshot). Also zeroes the
   * DOM nameplates, which live outside bench.root. */
  hideImmediate(): void {
    this.open = false
    this.opacity = 0
    this.opacityTarget = 0
    this.applyOpacity()
    this.root.visible = false
    for (let i = 0; i < this.labels.length; i++) {
      this.labels[i]!.style.opacity = '0'
      this.labelState[i]!.opacity = 0
    }
  }

  setParallax(x: number, y: number): void {
    this.root.rotation.y = x * BENCH.parallaxTiltDeg * DEG
    this.root.rotation.x = -y * BENCH.parallaxTiltDeg * DEG
  }

  /** Return the 1-based form under the ray, or null (caller aims at BENCH.raycastLayer). */
  pickGhost(raycaster: Raycaster): number | null {
    const id = raycaster.intersectObject(this.colliders, false)[0]?.instanceId
    return id === undefined ? null : id + 1
  }

  update(dtMs: number): void {
    if (this.opacity !== this.opacityTarget) {
      const dir = Math.sign(this.opacityTarget - this.opacity)
      this.opacity += dir * (dtMs / BENCH.fadeMs)
      if ((dir > 0 && this.opacity >= this.opacityTarget) || (dir < 0 && this.opacity <= this.opacityTarget)) {
        this.opacity = this.opacityTarget
      }
      this.applyOpacity()
      if (this.opacity === 0) this.root.visible = false
    }
  }

  private applyOpacity(): void {
    this.ghostMat.opacity = this.opacity
    this.ghostMat.depthWrite = this.opacity >= 0.99
    this.studMat.opacity = this.opacity
    ;(this.dimOverlay.material as MeshBasicMaterial).opacity = (1 - BENCH.backdropDimFactor) * this.opacity
    ;(this.grid.material as ShaderMaterial).uniforms.uOpacity!.value = BENCH.gridOpacity * this.opacity
  }

  dispose(): void {
    for (const g of this.groups) g.mesh.geometry.dispose()
    this.ghostMat.dispose()
    this.studs.geometry.dispose()
    this.studMat.dispose()
    this.colliders.geometry.dispose()
    ;(this.colliders.material as MeshBasicMaterial).dispose()
    this.dimOverlay.geometry.dispose()
    ;(this.dimOverlay.material as MeshBasicMaterial).dispose()
    this.grid.geometry.dispose()
    ;(this.grid.material as ShaderMaterial).dispose()
    for (const el of this.labels) el.remove()
  }
}
