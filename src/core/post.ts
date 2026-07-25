/**
 * Post chain (spec §3 "Post chain" — v1's sharpest edge).
 *
 * SELECTIVE emissive-only bloom (spec §3: "metal must never bloom" — enforced by
 * construction). Two composers share the renderer:
 *
 *   bloomComposer  : RenderPass(only the bloom LAYER) → UnrealBloomPass
 *   composer(final): RenderPass(full scene) → Combine(+bloom) → OutputPass(ACES+sRGB) → GrainVignette
 *
 * The metal families (A/B) live on the default layer only; the emissive-seam
 * family (C) is tagged RENDER.bloomLayer (parts.ts). Before the bloom pass the
 * camera is masked to that layer, so ONLY the emissive nodes reach the bloom
 * extractor — the KEY (int 2.2) specular on metalness-1.0 satin can be as hot as
 * it likes and can never bloom. Threshold/strength/radius/exposure keep their
 * pinned spec values; the discrimination is structural, not a threshold gamble
 * (the v1 metal-blowout root cause).
 *
 * - Both composer targets are HalfFloat so emissiveIntensity 2.2 survives to the
 *   linear-HDR bloom threshold; the FINAL target is 4× multisampled so chamfer
 *   edges don't shimmer (spec: MSAA). The bloom of soft glows needs no MSAA.
 * - The Combine pass adds the (HDR) bloom texture to the full-scene HDR render
 *   BEFORE tone mapping; OutputPass then ACES-compresses the sum.
 * - The final GrainVignettePass runs in display space and does three cheap things
 *   in one draw: vignette, film grain (pattern held N frames — per-frame grain
 *   shimmers on OLED), and the HARD LUMINANCE FLOOR as its last op
 *   (out = max(out, floor)). The floor guarantees the spec's "no rendered pixel
 *   darker than #0A0C0E" — and thus the darkest-pixel audit — by construction.
 *
 * Zero per-frame allocation: render() bumps a frame counter, occasionally writes
 * one grain-seed float, and toggles the camera layer mask (an integer) around the
 * bloom render — no objects, materials or vectors are created per frame.
 */
import {
  HalfFloatType,
  type PerspectiveCamera,
  type Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { RENDER } from '../feel/constants'

/** Adds the selectively-bloomed emissive texture back onto the full-scene HDR render. */
const COMBINE_SHADER = {
  uniforms: {
    baseTexture: { value: null },
    uBloom: { value: null },
    uBloomFactor: { value: RENDER.bloomCombineFactor },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D baseTexture;
    uniform sampler2D uBloom;
    uniform float uBloomFactor;
    void main() {
      vec4 base = texture2D(baseTexture, vUv);
      vec3 bloom = texture2D(uBloom, vUv).rgb;
      gl_FragColor = vec4(base.rgb + bloom * uBloomFactor, base.a);
    }
  `,
}

const GRAIN_VIGNETTE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uGrainAmount: { value: RENDER.grainIntensity },
    uSeed: { value: 0 },
    uVignetteStrength: { value: RENDER.vignetteStrength },
    uVignetteInner: { value: RENDER.vignetteInner },
    uVignetteSoftness: { value: RENDER.vignetteSoftness },
    uLuminanceFloor: { value: new Vector3() },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform float uGrainAmount;
    uniform float uSeed;
    uniform float uVignetteStrength;
    uniform float uVignetteInner;
    uniform float uVignetteSoftness;
    uniform vec3 uLuminanceFloor;

    // Cheap signed hash noise; constant per pixel while uSeed is held.
    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 345.45));
      p += dot(p, p + 34.345);
      return fract(p.x * p.y);
    }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 color = tex.rgb;

      // Vignette in display space (0 centre → ~1 corner).
      float dist = length(vUv - 0.5) * 1.41421356;
      float vig = 1.0 - uVignetteStrength *
        smoothstep(uVignetteInner, uVignetteInner + uVignetteSoftness, dist);
      color *= vig;

      // Film grain, held N frames via uSeed.
      float n = hash(gl_FragCoord.xy + uSeed) - 0.5;
      color += n * uGrainAmount;

      // Hard luminance floor — LAST op. No rendered pixel darker than #0A0C0E.
      color = max(color, uLuminanceFloor);

      gl_FragColor = vec4(color, tex.a);
    }
  `,
}

export class Post {
  readonly composer: EffectComposer
  readonly bloomComposer: EffectComposer
  readonly bloomPass: UnrealBloomPass
  private readonly camera: PerspectiveCamera
  private readonly combinePass: ShaderPass
  private readonly grainPass: ShaderPass
  private readonly renderTarget: WebGLRenderTarget
  private readonly bloomTarget: WebGLRenderTarget
  private frame = 0
  private bloomEnabled = true

  constructor(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    this.camera = camera
    const size = renderer.getDrawingBufferSize(new Vector2())

    // — Bloom composer: renders ONLY the bloom-layer (emissive) objects, blurs them —
    // HalfFloat so emissiveIntensity 2.2 survives to the threshold; no MSAA (soft glow).
    this.bloomTarget = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType })
    this.bloomComposer = new EffectComposer(renderer, this.bloomTarget)
    this.bloomComposer.renderToScreen = false
    this.bloomComposer.addPass(new RenderPass(scene, camera))
    this.bloomPass = new UnrealBloomPass(
      new Vector2(size.x, size.y),
      RENDER.bloomStrength,
      RENDER.bloomRadius,
      RENDER.bloomThreshold,
    )
    this.bloomPass.threshold = RENDER.bloomThreshold
    this.bloomPass.strength = RENDER.bloomStrength
    this.bloomPass.radius = RENDER.bloomRadius
    this.bloomComposer.addPass(this.bloomPass)

    // — Final composer: full scene HDR + bloom composite → ACES → grain/vignette/floor —
    this.renderTarget = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: 4 })
    this.composer = new EffectComposer(renderer, this.renderTarget)
    this.composer.addPass(new RenderPass(scene, camera))

    this.combinePass = new ShaderPass(COMBINE_SHADER, 'baseTexture')
    this.combinePass.material.toneMapped = false
    this.combinePass.uniforms.uBloom!.value = this.bloomComposer.renderTarget2.texture
    this.composer.addPass(this.combinePass)

    this.composer.addPass(new OutputPass())

    // Final grain + vignette + luminance-floor pass (display space).
    this.grainPass = new ShaderPass(GRAIN_VIGNETTE_SHADER)
    this.grainPass.material.toneMapped = false
    const eps = 0.6 / 255 // +0.6 LSB guards renderer rounding below the floor
    const floor = this.grainPass.uniforms.uLuminanceFloor!.value as Vector3
    floor.set(
      srgbChannel(RENDER.luminanceFloorHex, 16) + eps,
      srgbChannel(RENDER.luminanceFloorHex, 8) + eps,
      srgbChannel(RENDER.luminanceFloorHex, 0) + eps,
    )
    this.composer.addPass(this.grainPass)
  }

  /** Render one frame; advances the grain hold. */
  render(): void {
    if (this.frame % RENDER.grainHoldFrames === 0) {
      this.grainPass.uniforms.uSeed!.value = (this.frame * 0.618) % 1000
    }
    this.frame++

    // 1) Bloom pass — mask the camera to the emissive layer so metal never reaches
    //    the bloom extractor, then restore. Integer mask swap: zero allocation.
    if (this.bloomEnabled) {
      const savedMask = this.camera.layers.mask
      this.camera.layers.set(RENDER.bloomLayer)
      this.bloomComposer.render()
      this.camera.layers.mask = savedMask
    }

    // 2) Final pass — full scene + bloom composite + ACES + grain/vignette/floor.
    this.composer.render()
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.bloomComposer.setPixelRatio(pixelRatio)
    this.bloomComposer.setSize(width, height)
    this.composer.setPixelRatio(pixelRatio)
    this.composer.setSize(width, height)
    this.bloomPass.setSize(width * pixelRatio, height * pixelRatio)
  }

  /** Quality tier: bloom on/off (the combine zeroes its contribution when off). */
  setBloomEnabled(enabled: boolean): void {
    this.bloomEnabled = enabled
    // Scale by the combine factor (not 1): the emissive core already carries its own
    // emission in the full-scene render, so adding the full bloom on top double-counts
    // it and the core reads hot (carried review finding). Off tiers zero it entirely.
    this.combinePass.uniforms.uBloomFactor!.value = enabled ? RENDER.bloomCombineFactor : 0
  }

  /** Quality tier: grain on/off (the floor clamp + vignette always stay on). */
  setGrainEnabled(enabled: boolean): void {
    this.grainPass.uniforms.uGrainAmount!.value = enabled ? RENDER.grainIntensity : 0
  }

  dispose(): void {
    this.renderTarget.dispose()
    this.bloomTarget.dispose()
    this.bloomComposer.dispose()
    this.composer.dispose()
  }
}

/** Fractional sRGB value (0..1) of one byte channel of a 0xRRGGBB literal. */
function srgbChannel(hex: number, shift: number): number {
  return ((hex >> shift) & 0xff) / 255
}
