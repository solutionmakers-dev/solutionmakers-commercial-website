# Solution Makers — THE ARTIFACT

Mobile-first, immersive 3D commercial website for **Solution Makers** (IT consulting, software products, AI systems, hardware innovation, multi-domain R&D). The site is one precision-machined kinetic object held in your hand: ~70 instanced metal parts derived from the S-logo that **reconfigure between six forms**, one per division. Swiping doesn't scroll a page — it makes the machine rebuild itself. There are no menus; a diegetic watch-bezel ring around the object is the only persistent navigation, and pinch-out opens "The Bench," a schematic map of all six forms.

**Live:** https://solutionmakers-dev.github.io/solutionmakers-commercial-website/

## Stack

Vite 8 · TypeScript (strict) · three.js (vanilla, no framework) · vitest · Playwright. Static build, no backend. ~180 KB gz JS total; hero scene 19 draw calls.

## Commands

```bash
pnpm dev        # dev server (host-exposed)
pnpm test       # unit suite (vitest, src/**)
pnpm e2e        # Playwright e2e (definitive runs: --workers=1; needs chromium)
pnpm typecheck  # tsc --noEmit
pnpm build      # production build to dist/
```

## How it's organized

```
src/
  feel/      constants.ts — EVERY tuning number (values + ranges), pinned by tests
  core/      renderer (ACES, DPR, resize), adaptive quality tiers, post chain
             (selective bloom, grain/vignette, luminance floor)
  studio/    the lit room: 4-layer background, 4-light product rig, PMREM env
  artifact/  parts (5 instanced geometries, 70-part registry), forms (6 layouts),
             choreographer (staggered rigid morphs, re-target, scrub), idle
             (5-layer living machine), ring (diegetic bezel indicator)
  nav/       gestures (Pointer Events, axis-lock), state machine, orchestrator
  overview/  "The Bench" — S-curve schematic map, part-streaming jumps
  ui/        bottom sheets, title/numeral type layer, a11y mirror
  content/   content.ts — single source of truth for ALL copy
e2e/         Playwright suite (21 scenarios; incremental CDP touch only)
docs/        binding design spec (2026-07-25) + HANDOFF.md (read first)
```

**Interaction model:** swipe ↑/↓ = next/previous form (≤10% pre-tension scrub, then a committed machined morph) · horizontal drag = rotate with flywheel inertia · tap = division sheet · ring-tick tap = jump · pinch-out = Bench map · tilt = parallax · wheel/keyboard on desktop · deep links `#/consulting … #/contact`, `#/overview`.

The six forms: **COMPASS** (Consulting) · **STACK** (Software) · **CORTEX** (AI) · **TURBINE** (Hardware) · **ORRERY** (R&D + 4 venture satellites) · **SIGNATURE** (the monogram itself — home + contact).

Deploys automatically to GitHub Pages on every push to `main` (`.github/workflows/deploy-pages.yml`). See `docs/HANDOFF.md` for verified status, sharp edges, and backlog.
