/**
 * The WebGLRenderer (spec §3 post, §11).
 *
 * ACESFilmicToneMapping @ exposure 0.75, sRGB output, DPR capped at 2. Tone
 * mapping + sRGB encode are actually applied by post.ts's OutputPass when the
 * EffectComposer path is active; setting them on the renderer keeps the values
 * authoritative and correct for any direct (non-composer) render.
 *
 * WebGL cannot boot under jsdom, so this factory is only ever called from
 * main.ts with a real canvas — never imported by unit tests.
 */
import { ACESFilmicToneMapping, SRGBColorSpace, WebGLRenderer } from 'three'
import { RENDER } from '../feel/constants'

export function createRenderer(canvas: HTMLCanvasElement): WebGLRenderer {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true, // MSAA on the default target; the composer path uses a multisampled RT (post.ts)
    powerPreference: 'high-performance',
    stencil: false,
    alpha: false,
  })
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = RENDER.toneMappingExposure
  renderer.outputColorSpace = SRGBColorSpace
  renderer.setPixelRatio(clampPixelRatio())
  return renderer
}

/** DPR bounded by the spec cap. */
export function clampPixelRatio(deviceRatio = typeof window !== 'undefined' ? window.devicePixelRatio : 1): number {
  return Math.min(deviceRatio || 1, RENDER.maxPixelRatio)
}

/**
 * Resize the drawing buffer. `updateStyle` is false — the canvas is sized to the
 * full viewport by CSS; three only owns the backing-store resolution.
 */
export function resizeRenderer(
  renderer: WebGLRenderer,
  width: number,
  height: number,
  pixelRatio = clampPixelRatio(),
): void {
  renderer.setPixelRatio(pixelRatio)
  renderer.setSize(width, height, false)
}
