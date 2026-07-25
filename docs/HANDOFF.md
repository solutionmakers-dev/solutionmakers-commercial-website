# Handoff Report — THE ARTIFACT (v2)

_Rewritten 2026-07-26 at v2 completion. v1 ("The Solution Space") was rejected by the founder and razed on 2026-07-25; its handoff lives in git history (`git show 0ce48a6:docs/HANDOFF.md`). Everything below is verified fact._

## 1. Where things stand

v2 is **finished per the binding spec, merged to `main`, and live** at
https://solutionmakers-dev.github.io/solutionmakers-commercial-website/

- Repo `solutionmakers-dev/solutionmakers-commercial-website` (public; `gh` authenticated as `solutionmakers-dev`).
- Verification at merge: **300 unit tests, 21 Playwright e2e green serially** (mobile incremental-touch + desktop), typecheck + build green. Bundle ≈ **180 KB gz** (budget 500). Hero scene: 19 draw calls / 32.6k tris.
- A 65s human-paced real-GPU session recording + 24-frame contact sheet were reviewed by the controller before merge (zero dead-black frames — the v1 failure mode is structurally dead).
- Auto-deploy: push to `main` → test → typecheck → build → GitHub Pages (`.github/workflows/deploy-pages.yml`, unchanged from v1).

## 2. What v2 is

**One machined kinetic artifact** (~70 rigid parts, 5 instanced geometries derived from the S-logo's crescent "feather") that fills the portrait frame and **reconfigures between six forms** — COMPASS/Consulting, STACK/Software, CORTEX/AI, TURBINE/Hardware, ORRERY/R&D (4 venture satellites), SIGNATURE/Home+Contact (the monogram itself). Morphs replace navigation; a diegetic watch-bezel ring is the only persistent nav UI; pinch-out opens "The Bench" (S-curve schematic map). Studio-photography environment — never a void (hard luminance floor `#0A0C0E`, clamped in the post shader).

Binding docs: `docs/superpowers/specs/2026-07-25-artifact-design.md` (spec), `.superpowers/sdd/progress.md` (ledger: per-stage verdicts + adjudications; gitignored, local-only).

## 3. Architecture in one paragraph

`src/feel/constants.ts` holds EVERY tuning number (pinned by tests, incl. a no-stray-keys guard). `nav/gestures.ts` (Pointer Events: 10px axis-lock, capture only at lock, tap 8px/250ms, pinch, wheel accumulator+lockout) feeds `nav/state.ts` (arrival → idle(form) ⇄ morphing / sheetOpen / overview; illegal transitions = silent no-op). `nav/orchestrator.ts` composes: swipe scrub ≤10% → commit/refund into `artifact/choreographer.ts` (per-part tween pool, core-out/outside-in tier stagger, single cubic-bezier(0.2,0.8,0.15,1) easing, rotation-only 1.5° detent, mid-flight re-target queue-depth-1); `artifact/ring.ts` (bezel r 0.33u, tilt 52°) rotates in lockstep; `artifact/idle.ts` runs the 5 incommensurate idle layers; `overview/bench.ts` streams parts along the S-path between stations. `studio/environment.ts` is the 4-layer lit room + 4-light rig + static PMREM. `core/post.ts`: ACES 0.75 exposure, selective bloom 0.95/0.35/0.4 (only emissive family C on `RENDER.bloomLayer` blooms, combine factor 0.6), grain+vignette, luminance-floor clamp. All copy in `content/content.ts`; sheets/title/mirror generated from it.

## 4. Sharp edges (read before touching)

- **Brightness is a coupled system** (ACES exposure × envMapIntensity × bloom threshold × combine factor). Debug ladder is in spec §3. Metal must never bloom — held structurally by the bloom layer mask, don't break it.
- **Floor-band occlusion**: floor/seam/contact-shadow are depthTest:true + depthWrite:false transparent quads; the artifact must stay opaque + depth-writing in the same RenderPass or parts get painted over in the bottom ~20% of frame (regression test checks material flags only — re-verify visually after any render-path change).
- **Instanced hiding**: scale ALL axes to 0. A Y-only collapse leaves degenerate boxes that rasterize as dark debris chips (shipped once; fixed in `4f93019`).
- **touch-action**: every gesture-hosting element is `touch-action:none` (sheet content `pan-y`), `overscroll-behavior:none` on html/body — without it mobile browsers pointercancel drags (v1's fatal bug).
- **E2E touch must use incremental moves** (12+ steps). Single-jump moves masked v1's fatal bug and an unfrozen run exposed a real v2 bug the frozen path missed: `endPinch()` once read pointer state deleted by pointerUp, so pinch-out never committed the overview. Keep both the frozen-input recognition tests AND an unfrozen real-GPU session as gates.
- **E2E harness accommodations** (documented in `e2e/helpers.ts`): render loop frozen only during input dispatch; mobile project runs DPR1 (behaviorally inert to the CSS-pixel gesture stack; DPR3 visuals covered by screenshot gates + recording). Definitive runs are serial (`pnpm e2e --workers=1`); SwiftShader parallel runs flake.
- The darkest-pixel audit passes by construction (post-shader clamp) — it guards the clamp, not the art. Judge art by LOOKING at frames.
- `#mirror` uses clip-path hiding — never `display:none`. `__smE2E`/`__smForm` seams are DEV-gated and verified tree-shaken from prod.
- vitest is scoped to `src/**`; CI runs unit+typecheck+build only (no browser).

## 5. Business placeholders (grep `EDIT-ME`)

1. Contact email `contact@solutionmakers.io` — `src/content/content.ts`.
2. LinkedIn company slug — `src/content/content.ts`.
3. `og:image`/`og:url` absolute URLs → update on custom domain (with `index.html` noscript block).

## 6. Backlog (none started)

1. Real values for §5, push (auto-deploys).
2. **Real-device feel pass** — all feel constants have tuning ranges as comments in `src/feel/constants.ts`; verify 60fps on a mid-range Android (dev-GPU measurement was 28–45fps under heavy machine load — not representative).
3. Touch-glow (spec §11) — designed, cut-safe, not implemented.
4. Overview nameplates can cross *adjacent* ghosts (long labels, tight S-curve) — acceptable now, revisit with shorter labels or two-line wrap.
5. SIGNATURE nib-collar reads as a loose monocle (seated but wide) — possible tighten.
6. Custom domain (Cloudflare needs `npx wrangler login` or an API token; no CF auth on this machine).
7. French locale (copy deck is one file).

## 7. Working conventions (keep them)

- Opus implements, Fable reviews/adjudicates (user directive 2026-07-25); every stage = implement → independent review → fix loop, verdicts logged in the ledger.
- Visual work verified by LOOKING at screenshots/recordings, never by assumption; art gates score the spec §3 premium checklist.
- Zero per-frame allocation; materials mutated never recreated; TDD with structural tests (vacuous tests were rejected twice in review — reviewers re-run everything themselves).
- Commit trailers: `Co-Authored-By: <model> <noreply@anthropic.com>` + `Claude-Session` link.
