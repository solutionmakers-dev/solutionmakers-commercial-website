# THE ARTIFACT — v2 Design Specification (BINDING)

_2026-07-25. Supersedes the razed "Solution Space" (v1). Synthesized by the controller from a 4-lens design panel (critic / art director / interaction choreographer / form designer) plus the v1 postmortem. Implementers follow this exactly; deviations require a written adjudication in `.superpowers/sdd/progress.md`._

## 0. Why v1 died (do not rebuild these mistakes)

v1 flew a camera along a spline through dark space. Verdict: "very bad."
1. Vastness on a 6" portrait screen reads as **emptiness** — long near-black stretches.
2. The user was always **in transit between** content; the design celebrated the in-between.
3. Premium-dark drifted to **invisible-dark** (unusable in daylight).
4. A position on an invisible spline gives **no mental model**.
5. Passive fly-through feel — the classic 3D-website trap.

v2 inverts every one: the content-object **always fills the frame** (void impossible), **morphs replace travel** (transitions carry meaning, zero transit time), **product-photography lighting** (daylight-legible), **one object / six forms + a diegetic ring** (instant mental model), and **direct manipulation** (the finger drives the machine).

## 1. Concept

**One precision-machined kinetic artifact, held in the visitor's hand.** ~70 rigid machined parts (5 instanced geometries) derived from the S-curve logo mark. It reconfigures between **six forms** — one per division — via choreographed staggered rigid-part morphs. The environment is a lit industrial design studio (wall + floor + product lighting), never outer space, never a void.

The artifact **boots as the company's own monogram** (FORM 06 / SIGNATURE — the logo assembled in metal), then each swipe deconstructs the signature into a capability and finally resolves back into it. The site's thesis, told mechanically: *every solution we ship is the company's signature rearranged.*

Genericness gates (binding, from the critic — reviewers reject violations):
- All part geometry derives from the actual S-mark (`src/assets/logo-mark.svg` crescent "feather") — never a stock torus-knot/blob.
- Transitions are **discrete snapped mechanical sequences** (pre-tension ≤10% then commit/refund). Never a scroll-scrubbed timeline.
- Authored signature light rig; no stock-HDRI-car-configurator look.
- Idle is a living mechanism (5 layers, §8), never a dead turntable.
- The load sequence IS the intro: parts machine-assemble on screen. No spinner.
- Sheets dock diegetically (ink-drop node docks into the contact sheet header); machined aesthetic continues in the DOM layer.

## 2. The six forms

Shared inventory (all forms account for ALL 70 parts; morphs are position/rotation/instance-scale tweens only — no vertex morphing, parts never appear/disappear):
- **VANE ×18** — crescent blade traced from the logo feather; 6 large (chord 0.45–0.55u), 6 medium (0.28–0.38u), 6 small (0.14–0.22u); 0.012u thick, chamfered. The hero geometry.
- **SPAR ×12** — chamfered straight bar 0.03×0.015u section, lengths 0.15–0.40u.
- **ROD ×16** — pin r=0.010u, lengths 0.08–0.50u.
- **RING ×8** — machined annulus 0.02×0.012u section; 2 large (⌀0.45–0.55u), 3 medium (0.22–0.30u), 3 small (0.08–0.14u).
- **NODE ×16** — turned spherical hub with polar flat, ⌀0.025–0.06u.

(1u = artifact nominal height ≈ 60% of portrait viewport height.)

| # | Form | Division | Silhouette | Idle signature | Accent |
|---|------|----------|-----------|----------------|--------|
| 01 | COMPASS | Consulting | Vertical needle balancing on a point inside two tilted gimbal rings; small-vane compass rose at the tip; keel fletching of large vanes | Rings precess opposite ways around a dead-still needle; every 5–7s the needle micro-corrects (2° overshoot, damped settle) | Steel Blue `#5B8DEF` |
| 02 | STACK | Software Products | Stepped tower of floating decks (vane pairs = lens decks, spar bar-decks), each yawed 6–10° off the last, threaded by rod risers | Sequential shear wave bottom→top like a compile pass; crown node blinks on a 700ms caret rhythm; periodic 1-frame re-square snap | Violet `#8B7BFF` |
| 03 | CORTEX | AI Systems | Loose geodesic sphere of node hubs linked by rod synapses, 3 large vanes as skull-plates, 15 vanes folded as the glowing core, 2 ring halos | Stochastic firing chains (2–4 hops, never repeating) travel the rods; lattice breathes ±2% (only form allowed scale-breath); halos drift incommensurately | Ion Cyan `#46E3FF` (brand accent — AI is the flagship) |
| 04 | TURBINE | Hardware Innovation | Face-on radial rotor: 12 vanes as log-spiral blades on a ring hub, small-vane impeller row, ring shroud, rod axle, spar X-brace stator | Inner impeller indexes in 12° mechanical detents; shroud counter-rotates slowly; every ~10s one blade feathers 3° and returns | Signal Amber `#FFB454` |
| 05 | ORRERY | R&D Lab | Central reactor bud (nodes + small vanes + small rings) holding four micro-icon satellites on 4 tilted ring-tracks | Satellites orbit at incommensurate periods; every ~12s one nears the core and the bud-vanes flare to receive it; core nodes glimmer | Lab Green `#5BE49B` |
| 06 | SIGNATURE | Home + Contact | The monogram in metal: all 18 vanes shingled tip-to-root along the logo's S path, spar plinth nameplate below, ring nib-collars at the terminals, node ink-drops trailing off the tail | A light pulse re-signs the stroke every 4s; the ink-drop swells 1.3× as it arrives; plinth glow on the off-beat | Neutral `#EAF2F7`; Seal Crimson `#E8455A` on the ink-drop + CTA strokes only |

**Form 05 satellites** (silhouette-legible micro-icons): Consumer Apps = 2 medium vanes face-to-face as an app-tile lozenge + node home-button; Real Estate = 3 spars in a gabled A-frame + apex node; Import/Export = ring with a rod through its diameter (cargo hook); Medical & Health = 2 rods crossed at 90° + 4 tip nodes (medical cross).
Nested grammar: tap a satellite (≥44pt hit-sphere) → it swings front-center, scales 1.6×, core dims 40%, venture name on the nameplate; second tap → venture sheet; tap the core → R&D division sheet listing the 4 ventures. While ORRERY is active, the indicator ring grows 4 mint sub-ticks inside tick 05.

**Form 06 as home + contact**: arrival assembles SIGNATURE with the wordmark + manifesto as title copy; after first navigation away, returning to 06 titles it "Make With Us". Tap the pulsing ink-drop or plinth → contact sheet (email / LinkedIn / "Start a project"); on open, the ink-drop node visually docks into the sheet header. Swiping past 06→01 wraps through a brief all-parts scatter-and-regather.

Distinctness test (binding): six thumbnails must be blind-matchable to divisions — needle-in-rings / stepped tower / node-lattice sphere / face-on rotor / core-with-orbiters / S-monogram.

## 3. Art direction

**Background — never a void (4 layers):**
1. Radial backdrop gradient centered 50%x/42%y: `#1A1D22` core → `#111318` @55% → `#0B0D10` edge. **Hard rule: no rendered pixel darker than `#0A0C0E`.**
2. Cyclorama floor below 78% screen height: `#14171C`→`#0C0E11` band; wall/floor seam glow line (`#1E2229`, 12% op, 40px blur); baked radial contact-shadow blob under the object (#000 @35%, 25% screen width); optional 6% mirrored floor hint (kill on low tier).
3. Presence halo: ultra-soft radial wash of the active form's accent behind the silhouette, 5% op, ~70% screen width.
4. Grain 2% op (texture held 3 frames — per-frame grain shimmers on OLED) + vignette (strength 0.35, inner 0.7, softness 0.5).
Plus a faint engraved panel-line detail on the backdrop that parallaxes with tilt (the "chamber" cue without chamber geometry — adjudicated).

**Palette:** metals Satin Alloy `#C8CCD1` / Gunmetal `#4A4F56` / Anodized Graphite `#23262B`; text `#EDF0F3` / `#C6CBD2` / `#8A9098` (never pure white); sheet surface `#14161A` @94%. Restraint rules (binding): exactly one saturated hue on screen at a time; saturated pixels ≤ ~5% of screen; accent only as emission + thin UI strokes, never large albedo; outgoing→incoming hue crossfades over the middle 40% of a morph.

**Materials — exactly 3 PBR families:**
- **A. Machined Satin Alloy** (~70% of parts): base `#C8CCD1`, metalness 1.0, roughness 0.35 (subtle 0.28–0.45 variation), anisotropy 0.6 along each part's sweep, envMapIntensity 1.0.
- **B. Anodized Graphite** (~25%, chassis/joints): base `#23262B`, metalness 0.9, roughness 0.55, envInt 0.65. Chamfer highlights on A+B edges (chamfer geometry or baked edge tint) — the #1 machined cue.
- **C. Emissive Seam** (~5%: seams, ring ticks, ink-drop): base `#05070A`, metalness 0, roughness 0.2, emissive = active accent, emissiveIntensity 2.2 — **the only material allowed past the bloom threshold**.
Forbidden: a 4th family, tinted metal albedo, roughness <0.2, vertex-color gradients on metal.

**Lighting (product rig):** neutral PMREM studio env (RoomEnvironment; NEVER rotated — static reflections raking across moving parts make morphs legible); KEY directional `#FFF4E8` int 2.2 upper-left-front (az −45°, el 35°); RIM directional `#BFD6FF` int 1.4 behind-right below equator (az 135°, el −10°) — the daylight-legibility insurance (silhouette never merges with backdrop); FILL hemisphere sky `#2A3038`/ground `#14161A` int 0.5; PRACTICAL point light inside the core, color = active accent, int 0.6, dist 3, decay 2. No shadow maps; contact blob only. Keep rim:key ≈ 1.4:2.2.

**Post chain (coupled system — v1's sharpest edge):** ACESFilmicToneMapping, exposure **0.75**, sRGB out, DPR ≤2. UnrealBloom threshold **0.95** / strength **0.35** / radius **0.4**. Metal must never bloom. Debug order: too dark → raise fill+wall, NOT exposure; weak seams → raise emissiveIntensity, NOT bloom strength; hazy → threshold too low. Grain+vignette as one cheap final pass (or static CSS grain). AA: default MSAA, else FXAA — chamfer shimmer destroys the machined read. No SSAO; bake per-part cavity tint.

**Typography (self-hosted):** Space Grotesk 600 28px/-0.01em division titles, 500 16px/+0.18em uppercase wordmark; Inter 400 15px/1.55 sheet body (max 34ch), 500 14px uppercase CTAs in accent; IBM Plex Mono 500 11px/+0.14em uppercase for ALL diegetic microlabels ("03 / 06", instrument captions). ≤2 text sizes visible in the 3D view at once; body copy only inside sheets; ≥44px tap targets; title lower-third, microlabels upper-third.

**Premium checklist (every art review scores 5/5 or iterates):**
1. NO VOID — darkest pixel ≥ `#0A0C0E`; backdrop reads as a lit studio wall at 50% screen brightness.
2. SILHOUETTE — rim light separates the entire outline; zero dissolving edges.
3. SPECULAR STORY — rotation drags one long unbroken highlight streak across satin blades; chamfer glints everywhere; no flat gray planes.
4. COLOR RESTRAINT — ≤5% saturated pixels, one hue family, bloom only on seams/ticks.
5. MACHINED MOTION — parts arc in a visible tiered cascade, seat with a hard damped detent (no bounce, no interpenetration), drag-rotation coasts like a flywheel.

## 4. Morph choreography

- Standard morph ~**900ms**: 280ms stagger window + 420ms per-part tween + 90ms settle (overlapped). Fast/re-target mode **450ms** (stagger 120ms).
- **Stagger = core-out by structural tier** (never random, never flat): parts pre-tagged T0 chassis (~10) / T1 mechanism (~25) / T2 dress (~25); delay = tierBase (0/90/180ms) + normalizedRadialDistance × 100ms. Swipe DOWN inverts to outside-in — morph direction is legible in the object.
- Paths: quaternion slerp shortest-path; straight or single-arc position paths; authored clearance waypoints where parts would interpenetrate (30 form-pairs, mirror-reuse).
- **One easing curve everywhere:** `cubic-bezier(0.2, 0.8, 0.15, 1)` — hard attack, decisive deceleration, zero elastic. The machined signature is the **detent settle: rotation channels only** overshoot ≤1.5° and return in 90ms; position/scale arrive dead-on. Nothing bounces. Scale is never a morph tool.
- **Accent light score:** outgoing hue desaturates over 150ms; a neutral work-light strip sweeps once across the object t=25–60% (~300ms); rim +30% during morph; incoming hue fades up from t=70%, full at lock. Key intensity untouched.
- **Title type:** old title wipes out left→right 200ms synced to the sweep's leading edge; index numeral rolls like a flip counter; new title wipes in from t=60%, finishing exactly at part-lock. Type, light, ring, haptic all lock on the same frame.
- Haptics: light 10ms at commit, medium 20ms at lock (navigator.vibrate; iOS degrades silently). Continuous channels never vibrate.
- **Pre-tension coupling:** the first 10% of every morph is the same path the scrub uses — a committed swipe continues seamlessly from where the finger left the parts.
- **Re-target rule (master conflict resolution):** nav input mid-morph re-aims every part from its current interpolated transform to the new destination (queue depth 1, no snap-back, fast duration). Ring tick advances instantly per input (indicator = target; object = journey).

## 5. Gesture grammar

Full-viewport gesture overlay with `touch-action:none`; sheet content `touch-action:pan-y`; `overscroll-behavior:none` on html/body. `setPointerCapture` **only at axis-lock (10px), never on pointerdown** (v1 lessons — binding).

| Gesture | Effect |
|---|---|
| Swipe UP / DOWN | Next / previous form (wrap 6↔1). ≤10% pre-tension scrub 1:1 with finger; commit at 70px or 0.55px/ms release velocity; sub-threshold release refunds in 150ms. Axis-lock: vertical wins if \|dy\| > 1.25×\|dx\| at 10px; lock irrevocable per pointer session. |
| Horizontal drag | Rotate object Y, 0.35°/px 1:1; release fling from last 80ms history, clamp 540°/s, damping 0.94/frame (frame-rate-independent `pow(0.94, dt·60)`). Composes WITH in-flight morphs (rotation on parent group, morph on part locals). New touch kills inertia and re-grabs. |
| Tap object (<8px, <250ms) | Open division sheet (55vh; camera raises object ~18vh). Press ack: scale 0.98→1, 120ms. Ignored below 80% morph progress; ≥80% opens destination's sheet. Tap background: no-op closed, dismiss when open. |
| Tap ring tick (≥44px collider) | Jump-morph direct tween (never chained); ring sweeps through intermediate ticks; arrives together at 900ms. |
| Pinch-OUT >1.3× | Enter overview (§7). Scrubbed 1.0–1.3 live; refund below commit. Two-finger-down cancels any single-finger gesture instantly. Mid-morph: fast-forward 120ms first — never explode a half-configured object. |
| Pinch-IN <0.75× / tap current ghost | Exit overview. In overview: horizontal drag = gentle bench parallax; vertical swipes inert; browser Back exits (history state). |
| Device tilt | Parallax only, never navigation: counter-tilt ≤6°, deadzone 2°, lerp 0.08; ring parallax 1.3×; halved in overview. iOS permission requested lazily on first tap; denied → virtual-tilt sine (2°, 13s). |
| Wheel / trackpad | 120 accumulated deltaY = one step, drives the same pre-tension scrub, decays after 200ms idle; 400ms post-commit lockout defeats inertial-scroll machine-gunning. Ctrl+wheel or wheel-click = overview toggle. |
| Keyboard | Arrows/PageUp/Down = prev/next; Enter/Space = sheet; Esc = close/exit; M = overview; 1–6 = jump. :focus-visible ring only for keyboard modality. |
| Sheet open | Sheet interior scrolls natively; grab-strip drag or overscroll-past-top dismisses (only at scrollTop 0, follows finger 1:1); vertical swipe on the visible object still changes division and the sheet content cross-fades in place; tap above dismisses. Sheet pointer events never reach the object controller. |
| Degenerate input | pointercancel = zero-velocity release (refund, no inertia); 3rd+ pointers ignored; visibilitychange pauses tweens, resumes where paused; resize/orientation cancels active gesture with refund, reframes 300ms. Refunds always animate — state never teleports. |

**Feel constants** live in one file (`src/feel/constants.ts`) with the panel's values and tuning ranges as comments: tapMaxMovementPx 8, tapMaxDurationMs 250, axisLockSlopPx 10, axisLockVerticalBias 1.25, swipeCommitDistancePx 70, swipeCommitVelocityPxPerMs 0.55, preTensionMaxProgress 0.10, preTensionDragRangePx 160 (sqrt easing), refundDurationMs 150, rotateGainDegPerPx 0.35, rotateInertiaDamping 0.94, rotateFlingMaxDegPerS 540, morphDurationMs 900, morphFastDurationMs 450, partTweenDurationMs 420, staggerWindowMs 280, settleOvershootDeg 1.5, settleDurationMs 90, tapIgnoreUntilMorphProgress 0.8, pinchCommitScale 1.3, pinchExitScale 0.75, pinchFastForwardMs 120, tiltGainDeg 6, tiltDeadzoneDeg 2, tiltSmoothingLerp 0.08, wheelThresholdDeltaY 120, wheelLockoutMs 400, idleDriftDegPerS 0.6, idleBreathePeriodsS 7.3/11.9, idleMicroActionIntervalS 8–20, invitationDelayS 30, ringDetentDeg 1.0, ringOpacityStates 0.65/1.0/0.35, sheetHeightVh 55, sheetAnimMs 320, arrivalAssemblyMs 1400.

## 6. The orbital ring (only persistent nav UI — in-scene, not DOM)

Thin machined torus (~0.6% object height tube) at ~76% viewport width projected, tilted ~68° so it passes BEHIND the object at top, IN FRONT at bottom (occlusion = diegetic). Brushed metal, roughness 0.25, neutral emissive floor 0.15 (daylight-legible without bloom). Six machined tick studs at 60°, each subtly shaped after its division; active tick 1.4× length with accent emissive. Fixed bracket **reticle** at the near-bottom (thumb side); the ring rotates to seat the active tick — watch-bezel logic. During morphs: 60° rotation, same easing, 1° detent, arrives at lock frame; jump-morphs sweep intermediate ticks. During scrub: rotates ≤12° proportionally and refunds with the parts. Every tick has an invisible ≥44px collider. Opacity idle 65% / gesture 100% / sheet 35% (150ms ramps). After each morph, the traversed arc glows 400ms ("you came from there"). The ring never displays text.

## 7. Exploded overview — "The Bench" (the only map)

Pinch-out (or long two-finger press / M key): background dims one stop; a faint engraved measuring grid fades onto the backdrop. The six form-ghosts occupy stations along a **portrait S-curve** (top-left→bottom-right — the layout quotes the logo), ordered 01→06 so spatial order = swipe order. Ghosts ~26–30% viewport width; the current form stays **solid and accent-lit** at its station; the other five are dark-chrome fresnel-shell ghosts (instanced, 420 instances total, mobile-safe) rimmed in their own accents. The orbital ring **unrolls into the S-path** — ticks literally become stations. The one place where text labels everything: engraved nameplates ("FORM 01 / COMPASS — Consulting"), micro-points marking ORRERY's ventures. Tap a ghost → the solid form's 70 parts **stream along the S-path into that station, reconfiguring mid-flight** (parts never leave the screen — no travel void), then the camera recenters. Pinch-in / tap current / Back exits. Tilt gives the bench 3–4° parallax.

## 8. Idle (living machine, 5 layers, all incommensurate)

1. **Drift** 0.6°/s yaw, direction inherited from last fling; imperceptible correction (≤2°/s blend over ~20s) toward the nearest authored best-face.
2. **Light breathing** ±7% key intensity, sum of 7.3s + 11.9s sines; seam emissive pulses ±10% at 0.2Hz.
3. **Micro-mechanics** every 8–20s exactly ONE part performs a 600ms maintenance action from a per-form authored safe set (4–6 actions); never overlapping — the machine idles, it does not fidget.
4. **Tilt parallax** always live (or virtual-tilt fallback).
5. **Invitation** (first visit, pre-first-swipe): after 30s, a 15% partial morph toward the next form + 10° ring rotation, settling back over 800ms; max twice ever (localStorage); cancelled forever by the first real swipe.
Sheet open: layers 1+3 pause. prefers-reduced-motion: only layer 2.

## 9. Arrival (<2.5s to interactive; the intro IS a morph)

t=0–0.4s hairline rim-light silhouette traces where the object will stand (absorbs shader-compile jank). t=0.2–1.6s all parts fly in from just outside the frame edges (deterministic scatter by part index, all four edges) and assemble **FORM 06 / SIGNATURE** with the standard tier stagger stretched to 1.4s; work-light sweep at ~0.9s. **t=1.6s input arms** (early input re-targets like spam — never a lockout). t=1.8s lock + medium haptic. t=1.9–2.5s the ring fades in, performs one 600ms calibration spin, parks tick 6 in the reticle; wordmark + manifesto wipe in; numeral rolls 00→06. Teaching beat ~t=2.3s: 10% pre-tension toward Form 01 + settling back while a slim chevron rises and fades twice — zero tutorial copy. Return visits (localStorage): 0.9s assembly, no spin, no teaching. prefers-reduced-motion: 400ms fade-in, all information, no choreography.

## 10. Content, sheets, a11y, links

- All copy in `src/content/content.ts` (v2 schema; carry the v1 copy deck verbatim — titles, taglines, bodies, capabilities, satellites, EDIT-ME markers for email/LinkedIn/og).
- Bottom sheet: 55vh, surface `#14161A`@94% + 20px backdrop-blur, 28px top radius, 24px side padding, full-width grab strip (24px, `touch-action:none`) + centered 40×4 bar; content `pan-y`; capabilities as engraved list; per-division accent header rule; contact sheet has email, LinkedIn, "Start a project" mailto CTA.
- A11y: keyboard map (§5); aria-live region announcing form changes fed from content.ts; keep the v1 clip-path mirror pattern (never display:none); `user-select:none` + transparent tap-highlight on the 3D viewport only; `<noscript>` essentials block preserved.
- Deep links: `#/consulting … #/contact` land assembled on that form (compressed arrival); `#/overview` opens the bench. History state for overview (Back exits).
- SEO/social: keep index.html meta; regenerate `public/og.jpg` from the winning SIGNATURE hero frame at the art pass.

## 11. Performance & engineering budgets

- 60fps on mid-range phones; DPR ≤2; ≤20 draw calls for the 3D scene (5 part geometries × ≤3 material families, instanced; ring; backdrop; floor items); ≤150k triangles; bundle ≤500KB gz; interactive <2.5s.
- v1 conventions carry over (binding): zero per-frame allocation (scratch vectors/quats; preallocated per-part tween pool); materials mutated never recreated; fps-sampled quality tiers 0/1/2 (tier drops: DPR, grain, floor mirror hint, bloom); vitest scoped to `src/**`; e2e via dev-only `window.__smE2E` seam (`import.meta.env.DEV`-gated).
- Touch-glow (critic's graft from C — desired, cut-safe): fingertip contact point as shader uniform via onBeforeCompile on family A; local emissive warmth ~0.15u radius decaying over 600ms. If it endangers schedule or fps, cut and log.

## 12. Verification contract (nothing ships unverified)

1. **Unit (TDD for logic):** feel constants exported and consumed (no magic numbers); every form layout accounts for exactly 70 parts with per-part tier tags; silhouette-distinctness structural test (pairwise bounding-profile signatures differ); choreographer timing/re-target/refund/interrupt tests; axis-lock and tap classification tests; nav state machine legal/illegal transitions; reduced-motion path.
2. **Screenshot gates** (Playwright, LOOKED at with Read, iterated until pass): each of the 6 forms hero-framed; a mid-morph frame (visible tiered cascade, no interpenetration chaos); overview bench; sheet open; arrival mid-assembly; **darkest-pixel audit ≥ `#0A0C0E` on every gate frame** (scripted pixel check + eyeball). Score the 5-point premium checklist each round.
3. **E2E (mobile 393×852 touch + desktop 1440×900):** all touch via **incremental** CDP moves (never single-jump — v1's blind spot); swipe next/prev + wrap, refund below threshold, rotate+fling, tap→sheet→scroll→grab-strip dismiss, ring-tick jump, pinch overview enter/select/exit, wheel with lockout, keyboard map, deep links, spam re-target, reduced-motion. Definitive runs serial (`--workers=1`).
4. **Recording:** human-paced 60–90s headed session (real GPU) covering arrival → all six forms → sheet → overview → jump → contact CTA; contact-sheet montage; zero dead-black frames; controller (Fable) reviews before merge.
5. **Build/deploy:** typecheck + unit + build green; merge to main only after controller approves the recording; Pages deploy verified live with a real incremental-touch production smoke.
