/**
 * Studio environment (spec §3 "Art direction").
 *
 * The v1 postmortem's #1 lesson: never a void. This builds the lit industrial
 * design studio the artifact is held in — four screen-space background layers +
 * a product light rig + a neutral PMREM. It is NEVER outer space.
 *
 * Background layers (screen-space quads fitted to the frustum at the wall depth,
 * drawn behind the object via negative renderOrder). The floor-band layers
 * (floor / floorMirror / contactShadow / seamGlow) are DEPTH-TESTED so the opaque
 * artifact — nearer and depth-writing — occludes them: without this they render in
 * the transparent pass AFTER the object and paint over its lower ~20% (T2 review
 * R2). The full-screen backdrop and the additive wall detail (panelLines /
 * presenceHalo, meant to sit behind the silhouette) keep depthTest off.
 *   1. backdrop      — radial gradient wall (core→mid→edge), the ≥#0A0C0E floor
 *   2. floor         — cyclorama band below 78% screen height (near→far)
 *      seamGlow      — wall/floor seam glow line
 *      contactShadow — baked radial contact-shadow blob grounding the object
 *      floorMirror   — faint mirrored-floor hint (killed on low tier)
 *   3. presenceHalo  — ultra-soft accent wash behind the silhouette (setAccent)
 *      panelLines    — faint engraved panel-line parallax detail (setTilt)
 *
 * Light rig: KEY + RIM directionals, FILL hemisphere, PRACTICAL core point —
 * the rim light is the daylight-legibility insurance (silhouette never merges
 * with the backdrop). Plus a neutral PMREM RoomEnvironment, NEVER rotated
 * (static reflections raking across moving parts make morphs legible).
 *
 * Zero per-frame allocation: setAccent/setTilt mutate existing uniforms via a
 * scratch Color; resize is event-driven. Colours are authored sRGB in constants;
 * background layers are lifted into linear space × backgroundLinearGain so they
 * survive ACES tone mapping.
 */
import {
  AdditiveBlending,
  type Blending,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  type PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  type Scene,
  ShaderMaterial,
  type Texture,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { ACCENTS, STUDIO } from '../feel/constants'

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

/** Authored sRGB hex → linear working colour lifted by the background gain. */
function bgColor(hex: number): Color {
  return new Color(hex).multiplyScalar(STUDIO.backgroundLinearGain)
}

/** Unit direction from origin toward a light at (azimuth, elevation), az from +Z toward +X. */
function dirFromAzEl(azDeg: number, elDeg: number): Vector3 {
  const az = MathUtils.degToRad(azDeg)
  const el = MathUtils.degToRad(elDeg)
  return new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az))
}

export class StudioEnvironment {
  /** Background layers — added to the scene by main.ts. */
  readonly root = new Group()
  /** Light rig — added to the scene by main.ts. */
  readonly lights = new Group()

  // Named background layers (spec §3).
  readonly backdrop: Mesh
  readonly floor: Mesh
  readonly seamGlow: Mesh
  readonly contactShadow: Mesh
  readonly floorMirror: Mesh
  readonly presenceHalo: Mesh
  readonly panelLines: Mesh

  // Light rig (spec §3).
  readonly keyLight: DirectionalLight
  readonly rimLight: DirectionalLight
  readonly fillLight: HemisphereLight
  readonly practicalLight: PointLight

  /** The spec's hard luminance floor as a Color, for tests/consumers. */
  readonly luminanceFloor = new Color(0x0a0c0e)

  private readonly geometry = new PlaneGeometry(1, 1)
  private readonly layers: Mesh[] = []
  private envTexture: Texture | null = null

  constructor() {
    this.root.name = 'studio'
    this.lights.name = 'lightRig'

    // — Layer 1: backdrop gradient wall —
    this.backdrop = this.makeLayer('backdrop', -60, false, false, /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uEdge;
      uniform vec2 uCenter; uniform float uMidStop; uniform float uAspect; uniform float uMaxR;
      void main() {
        vec2 d = vUv - uCenter; d.x *= uAspect;
        float r = clamp(length(d) / uMaxR, 0.0, 1.0);
        vec3 col = r < uMidStop
          ? mix(uCore, uMid, r / uMidStop)
          : mix(uMid, uEdge, (r - uMidStop) / (1.0 - uMidStop));
        gl_FragColor = vec4(col, 1.0);
      }
    `, {
      uCore: { value: bgColor(STUDIO.backdropCoreHex) },
      uMid: { value: bgColor(STUDIO.backdropMidHex) },
      uEdge: { value: bgColor(STUDIO.backdropEdgeHex) },
      uCenter: { value: new Vector2(STUDIO.backdropCenterX, 1 - STUDIO.backdropCenterY) },
      uMidStop: { value: STUDIO.backdropMidStop },
      uAspect: { value: 1 },
      uMaxR: { value: 1 },
    }, false)

    // — Layer 3 (drawn early, behind object): engraved panel lines —
    this.panelLines = this.makeLayer('panelLines', -58, true, false, /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uColor; uniform float uOpacity; uniform vec2 uTilt; uniform float uSeamY;
      void main() {
        vec2 uv = vUv + uTilt;
        float lx = smoothstep(0.985, 1.0, abs(sin(uv.x * 3.14159265 * 8.0)));
        float ly = smoothstep(0.985, 1.0, abs(sin(uv.y * 3.14159265 * 14.0)));
        // Engraved lines live on the WALL only — fade them out over the floor.
        float wall = smoothstep(uSeamY - 0.01, uSeamY + 0.03, vUv.y);
        float lines = max(lx, ly) * uOpacity * 0.12 * wall;
        gl_FragColor = vec4(uColor, lines);
      }
    `, {
      uColor: { value: bgColor(STUDIO.panelLineHex) },
      uOpacity: { value: STUDIO.panelLineOpacity },
      uTilt: { value: new Vector2(0, 0) },
      uSeamY: { value: 1 - STUDIO.floorHorizonY },
    }, AdditiveBlending)

    // — Layer 3: presence halo (accent wash behind the silhouette) —
    this.presenceHalo = this.makeLayer('presenceHalo', -56, true, false, /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uAccent; uniform vec2 uCenter; uniform float uRadius; uniform float uAspect; uniform float uOpacity;
      void main() {
        vec2 d = vUv - uCenter; d.x *= uAspect;
        float r = length(d) / uRadius;
        float a = (1.0 - smoothstep(0.0, 1.0, r)) * uOpacity;
        gl_FragColor = vec4(uAccent, a);
      }
    `, {
      uAccent: { value: new Color(ACCENTS.cortex) },
      uCenter: { value: new Vector2(0.5, 0.52) },
      uRadius: { value: STUDIO.haloWidth * 0.5 },
      uAspect: { value: 1 },
      uOpacity: { value: STUDIO.haloOpacity },
    }, AdditiveBlending)

    // — Layer 2: cyclorama floor band —
    this.floor = this.makeLayer('floor', -50, true, true, /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uNear; uniform vec3 uFar; uniform float uSeamY;
      void main() {
        float mask = smoothstep(uSeamY + 0.02, uSeamY - 0.02, vUv.y);
        float g = clamp((uSeamY - vUv.y) / uSeamY, 0.0, 1.0);
        vec3 col = mix(uNear, uFar, g);
        gl_FragColor = vec4(col, mask);
      }
    `, {
      uNear: { value: bgColor(STUDIO.floorNearHex).multiplyScalar(STUDIO.floorLightBoost) },
      uFar: { value: bgColor(STUDIO.floorFarHex).multiplyScalar(STUDIO.floorLightBoost) },
      uSeamY: { value: 1 - STUDIO.floorHorizonY },
    }, false)

    // — Layer 2: mirrored floor hint (killed on low tier) —
    this.floorMirror = this.makeLayer('floorMirror', -48, true, true, /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uAccent; uniform float uSeamY; uniform float uOpacity; uniform vec2 uCenter;
      void main() {
        float inFloor = smoothstep(uSeamY + 0.01, uSeamY - 0.01, vUv.y);
        float horiz = exp(-pow((vUv.x - uCenter.x) * 6.0, 2.0));
        float vert = smoothstep(0.0, uSeamY, vUv.y);
        gl_FragColor = vec4(uAccent, inFloor * horiz * vert * uOpacity);
      }
    `, {
      uAccent: { value: new Color(ACCENTS.cortex) },
      uSeamY: { value: 1 - STUDIO.floorHorizonY },
      uOpacity: { value: STUDIO.floorMirrorOpacity },
      uCenter: { value: new Vector2(0.5, 0) },
    }, AdditiveBlending)

    // — Layer 2: baked contact-shadow blob —
    this.contactShadow = this.makeLayer('contactShadow', -44, true, true, /* glsl */ `
      varying vec2 vUv;
      uniform vec2 uCenter; uniform vec2 uRadius; uniform float uOpacity;
      void main() {
        vec2 d = (vUv - uCenter) / uRadius;
        float r = length(d);
        float a = (1.0 - smoothstep(0.0, 1.0, r)) * uOpacity;
        gl_FragColor = vec4(0.0, 0.0, 0.0, a);
      }
    `, {
      uCenter: { value: new Vector2(0.5, 1 - STUDIO.floorHorizonY + 0.02) },
      uRadius: { value: new Vector2(STUDIO.contactShadowWidth * 0.5, STUDIO.contactShadowWidth * 0.5 * 0.32) },
      uOpacity: { value: STUDIO.contactShadowOpacity },
    }, false)

    // — Layer 2: wall/floor seam glow line —
    this.seamGlow = this.makeLayer('seamGlow', -46, true, true, /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uColor; uniform float uSeamY; uniform float uOpacity;
      void main() {
        float d = vUv.y - uSeamY;
        float glow = exp(-(d * d) / (2.0 * 0.0012));
        gl_FragColor = vec4(uColor, glow * uOpacity);
      }
    `, {
      uColor: { value: bgColor(STUDIO.seamGlowHex) },
      uSeamY: { value: 1 - STUDIO.floorHorizonY },
      uOpacity: { value: STUDIO.seamGlowOpacity },
    }, AdditiveBlending)

    // — Product light rig —
    this.keyLight = new DirectionalLight(STUDIO.keyColorHex, STUDIO.keyIntensity)
    this.keyLight.name = 'keyLight'
    this.keyLight.position
      .copy(dirFromAzEl(STUDIO.keyAzimuthDeg, STUDIO.keyElevationDeg))
      .multiplyScalar(STUDIO.lightDistance)

    this.rimLight = new DirectionalLight(STUDIO.rimColorHex, STUDIO.rimIntensity)
    this.rimLight.name = 'rimLight'
    this.rimLight.position
      .copy(dirFromAzEl(STUDIO.rimAzimuthDeg, STUDIO.rimElevationDeg))
      .multiplyScalar(STUDIO.lightDistance)

    this.fillLight = new HemisphereLight(STUDIO.fillSkyHex, STUDIO.fillGroundHex, STUDIO.fillIntensity)
    this.fillLight.name = 'fillLight'

    this.practicalLight = new PointLight(
      ACCENTS.cortex,
      STUDIO.practicalIntensity,
      STUDIO.practicalDistance,
      STUDIO.practicalDecay,
    )
    this.practicalLight.name = 'practicalLight'

    this.lights.add(
      this.keyLight,
      this.keyLight.target,
      this.rimLight,
      this.rimLight.target,
      this.fillLight,
      this.practicalLight,
    )
  }

  private makeLayer(
    name: string,
    renderOrder: number,
    transparent: boolean,
    depthTest: boolean,
    fragmentShader: string,
    uniforms: Record<string, { value: unknown }>,
    blending: Blending | false,
  ): Mesh {
    const material = new ShaderMaterial({
      uniforms,
      vertexShader: VERTEX,
      fragmentShader,
      transparent,
      // Depth-tested floor-band layers let the nearer opaque artifact occlude them
      // (T2 review R2); wall/backdrop layers pass false and always paint.
      depthTest,
      depthWrite: false,
      toneMapped: true,
    })
    if (blending !== false) material.blending = blending
    const mesh = new Mesh(this.geometry, material)
    mesh.name = name
    mesh.renderOrder = renderOrder
    mesh.position.z = -STUDIO.backdropDistance
    mesh.frustumCulled = false
    this.root.add(mesh)
    this.layers.push(mesh)
    return mesh
  }

  /** Fit the background planes to the camera frustum at the wall depth. */
  resize(camera: PerspectiveCamera, width: number, height: number): void {
    const aspect = width / height
    const dist = camera.position.z + STUDIO.backdropDistance
    const halfH = dist * Math.tan(MathUtils.degToRad(camera.fov) * 0.5)
    const margin = 1.06
    const planeH = 2 * halfH * margin
    const planeW = planeH * aspect
    for (const mesh of this.layers) mesh.scale.set(planeW, planeH, 1)

    // Aspect-dependent uniforms.
    const bd = this.backdrop.material as ShaderMaterial
    bd.uniforms.uAspect!.value = aspect
    bd.uniforms.uMaxR!.value = this.cornerRadius(
      bd.uniforms.uCenter!.value as Vector2,
      aspect,
    )
    ;(this.presenceHalo.material as ShaderMaterial).uniforms.uAspect!.value = aspect
  }

  /** Largest aspect-corrected distance from the gradient centre to a UV corner. */
  private cornerRadius(center: Vector2, aspect: number): number {
    let maxR = 0
    for (const cx of [0, 1]) {
      for (const cy of [0, 1]) {
        const dx = (cx - center.x) * aspect
        const dy = cy - center.y
        maxR = Math.max(maxR, Math.hypot(dx, dy))
      }
    }
    return maxR
  }

  /** Set the active division accent — drives halo, mirror hint and the core practical light. */
  setAccent(hex: number): void {
    ;((this.presenceHalo.material as ShaderMaterial).uniforms.uAccent!.value as Color).set(hex)
    ;((this.floorMirror.material as ShaderMaterial).uniforms.uAccent!.value as Color).set(hex)
    this.practicalLight.color.set(hex)
  }

  /**
   * Parallax the engraved panel lines by a normalised tilt (-1..1 per axis).
   * The "chamber" cue without chamber geometry (adjudicated).
   */
  setTilt(x: number, y: number): void {
    const f = STUDIO.panelLineParallaxPx / 1000
    ;((this.panelLines.material as ShaderMaterial).uniforms.uTilt!.value as Vector2).set(x * f, y * f)
  }

  /** Quality tier: kill the mirrored floor hint on low tier. */
  setFloorMirrorEnabled(enabled: boolean): void {
    this.floorMirror.visible = enabled
  }

  /**
   * Overview dim (spec §7 — "the background dims one stop"). Scales the product light
   * rig by `factor` (1 = full studio, 0.5 = one stop down) so the studio recedes and
   * the exploded bench reads as the foreground. The bench draws its own dim/grid
   * overlay for the background image; this dims the lit surfaces. Idle layer-2
   * breathing (which re-writes keyLight each frame) is paused while the bench is open,
   * so this value holds.
   */
  setDim(factor: number): void {
    this.keyLight.intensity = STUDIO.keyIntensity * factor
    this.rimLight.intensity = STUDIO.rimIntensity * factor
    this.fillLight.intensity = STUDIO.fillIntensity * factor
  }

  /**
   * Build + apply the neutral PMREM (RoomEnvironment). Renderer-dependent, so
   * only called from main.ts with a real GL context — never rotated afterwards.
   */
  applyEnvironment(renderer: WebGLRenderer, scene: Scene): void {
    const pmrem = new PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    this.envTexture = pmrem.fromScene(room, 0.04).texture
    scene.environment = this.envTexture
    room.dispose()
    pmrem.dispose()
  }

  dispose(): void {
    for (const mesh of this.layers) (mesh.material as ShaderMaterial).dispose()
    this.geometry.dispose()
    this.envTexture?.dispose()
  }
}
