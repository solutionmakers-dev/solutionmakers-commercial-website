/**
 * Post chain (spec §3 "Post chain" — v1's sharpest edge).
 *
 * Pipeline (linear HDR until OutputPass, then display sRGB):
 *   RenderPass → UnrealBloomPass → OutputPass(ACES + sRGB) → GrainVignettePass
 *
 * - UnrealBloom runs in linear HDR (threshold 0.95): only the emissive-seam
 *   family (emissiveIntensity 2.2) clears it — metal never blooms.
 * - OutputPass applies ACESFilmic tone mapping (renderer.toneMappingExposure)
 *   and the sRGB encode.
 * - The final GrainVignettePass runs in display space and does three cheap
 *   things in one draw: vignette, film grain (pattern held N frames — per-frame
 *   grain shimmers on OLED), and the HARD LUMINANCE FLOOR as its last op
 *   (out = max(out, floor)). The floor guarantees the spec's "no rendered pixel
 *   darker than #0A0C0E" by construction — and thus the darkest-pixel audit —
 *   regardless of how far ACES + vignette pull the wall down. The floor is
 *   nudged +0.6 LSB to survive renderer rounding. It is ALWAYS enforced; only
 *   the grain amount is toggled by the quality tier.
 *
 * Zero per-frame allocation: the only per-frame work is bumping a frame counter
 * and, every grainHoldFrames, writing one float uniform (the grain seed).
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
  readonly bloomPass: UnrealBloomPass
  private readonly grainPass: ShaderPass
  private readonly renderTarget: WebGLRenderTarget
  private frame = 0

  constructor(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new Vector2())

    // HDR + MSAA composer target: HalfFloat so emissiveIntensity 2.2 survives to
    // the bloom threshold; 4× samples so chamfer edges don't shimmer (spec: MSAA).
    this.renderTarget = new WebGLRenderTarget(size.x, size.y, {
      type: HalfFloatType,
      samples: 4,
    })
    this.composer = new EffectComposer(renderer, this.renderTarget)

    this.composer.addPass(new RenderPass(scene, camera))

    this.bloomPass = new UnrealBloomPass(
      new Vector2(size.x, size.y),
      RENDER.bloomStrength,
      RENDER.bloomRadius,
      RENDER.bloomThreshold,
    )
    this.bloomPass.threshold = RENDER.bloomThreshold
    this.bloomPass.strength = RENDER.bloomStrength
    this.bloomPass.radius = RENDER.bloomRadius
    this.composer.addPass(this.bloomPass)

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
    this.composer.render()
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio)
    this.composer.setSize(width, height)
    this.bloomPass.setSize(width * pixelRatio, height * pixelRatio)
  }

  /** Quality tier: bloom on/off. */
  setBloomEnabled(enabled: boolean): void {
    this.bloomPass.enabled = enabled
  }

  /** Quality tier: grain on/off (the floor clamp + vignette always stay on). */
  setGrainEnabled(enabled: boolean): void {
    this.grainPass.uniforms.uGrainAmount!.value = enabled ? RENDER.grainIntensity : 0
  }

  dispose(): void {
    this.renderTarget.dispose()
    this.composer.dispose()
  }
}

/** Fractional sRGB value (0..1) of one byte channel of a 0xRRGGBB literal. */
function srgbChannel(hex: number, shift: number): number {
  return ((hex >> shift) & 0xff) / 255
}
