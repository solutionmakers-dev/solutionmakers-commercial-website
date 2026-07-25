/**
 * Content deck (spec §2, §10) — the single source of division copy.
 *
 * v2 schema. The v1 copy is carried over VERBATIM (titles, taglines, bodies,
 * capabilities, satellites, EDIT-ME markers) — see `git show 0ce48a6:src/content/content.ts`.
 * Only the shape changed: v1's `STATIONS[]` (motif + spline-t) became `FORMS[]`
 * keyed to the six machined forms, each carrying its codename, one-based index,
 * designation string ("FORM 01 / COMPASS"), division label and accent hue.
 *
 * Deep-link ids (`consulting … contact`) are STABLE — they back `#/consulting`
 * … `#/contact` and never change. Form 06 is the SIGNATURE monogram that doubles
 * as Home + Contact (spec §2, adjudication 2026-07-25): its persistent title is
 * the v1 contact title "Make With Us"; arrival overrides it with the wordmark +
 * manifesto (handled in a later stage, copy lives in SITE).
 *
 * Accent hues are NOT re-declared here — they are imported from the feel
 * constants (single source of truth for every colour/tuning number).
 */
import { ACCENTS } from '../feel/constants'

/** An R&D venture micro-icon (ORRERY satellite). Copy carried verbatim from v1. */
export interface Satellite {
  /** Stable id — also the ORRERY satellite-grouping key in forms.ts. */
  id: string
  title: string
  blurb: string
}

/** One machined form = one division's content + presentation metadata. */
export interface FormContent {
  /** Stable deep-link id (`#/<id>`). Never change these. */
  id: string
  /** One-based form number, 1–6, = swipe order = ring-tick order. */
  index: number
  /** Form codename (COMPASS, STACK, …) — the mechanical identity. */
  codename: string
  /** Diegetic designation microlabel, e.g. "FORM 01 / COMPASS". */
  designation: string
  /** Division label for overview nameplates ("… — Consulting"). */
  division: string
  /** Sheet/title copy (v1 verbatim). */
  title: string
  tagline: string
  body: string
  capabilities: string[]
  /** Active accent hue (0xRRGGBB) — imported from feel constants. */
  accent: number
  /** Normalised station position along the overview S-curve (spec §7), 0→1. */
  benchT: number
  /** ORRERY only — the four incubated ventures. */
  satellites?: Satellite[]
}

export const SITE = {
  name: 'SOLUTION MAKERS',
  email: 'contact@solutionmakers.io', // EDIT-ME: replace with the real contact address
  linkedin: 'https://www.linkedin.com/company/solutionmakers', // EDIT-ME: confirm company slug
  manifesto: {
    line1: 'We make solutions.',
    line2: 'Software, intelligence and hardware — imagined, engineered and shipped end to end.',
  },
  hint: 'slide to enter',
  tiltHint: 'Tilt to look around',
} as const

export const FORMS: FormContent[] = [
  {
    id: 'consulting',
    index: 1,
    codename: 'COMPASS',
    designation: 'FORM 01 / COMPASS',
    division: 'Consulting',
    title: 'Consulting',
    tagline: 'Senior minds on hard problems.',
    body: 'We embed with your teams to untangle architecture, rescue delivery and design systems that survive contact with reality. Strategy that ships.',
    capabilities: [
      'Architecture & audits',
      'Delivery rescue & leadership',
      'Cloud & platform engineering',
      'Security by design',
    ],
    accent: ACCENTS.compass,
    benchT: 0.08,
  },
  {
    id: 'software',
    index: 2,
    codename: 'STACK',
    designation: 'FORM 02 / STACK',
    division: 'Software Products',
    title: 'Software Products',
    tagline: 'Apps and SaaS, crafted like instruments.',
    body: 'From consumer apps to industrial SaaS, we design, build and operate products people rely on daily — fast, beautiful and maintainable.',
    capabilities: ['Mobile & web apps', 'SaaS platforms', 'Design systems & UX', 'Product operations'],
    accent: ACCENTS.stack,
    benchT: 0.26,
  },
  {
    id: 'ai',
    index: 3,
    codename: 'CORTEX',
    designation: 'FORM 03 / CORTEX',
    division: 'AI Systems',
    title: 'AI Systems',
    tagline: 'Intelligence, applied with judgment.',
    body: 'We build AI that earns its place in production: agents, copilots, vision and language systems wired into real workflows with real guardrails.',
    capabilities: ['LLM agents & copilots', 'Applied ML & vision', 'RAG & knowledge systems', 'Evaluation & safety'],
    accent: ACCENTS.cortex,
    benchT: 0.44,
  },
  {
    id: 'hardware',
    index: 4,
    codename: 'TURBINE',
    designation: 'FORM 04 / TURBINE',
    division: 'Hardware Innovation',
    title: 'Hardware Innovation',
    tagline: 'Atoms, meet bits.',
    body: 'Connected devices, embedded platforms and the firmware that makes them feel alive — prototyped in-house and taken to production.',
    capabilities: ['Embedded & IoT', 'Prototyping to production', 'Firmware & connectivity', 'Industrial design partners'],
    accent: ACCENTS.turbine,
    benchT: 0.62,
  },
  {
    id: 'rd',
    index: 5,
    codename: 'ORRERY',
    designation: 'FORM 05 / ORRERY',
    division: 'R&D Lab',
    title: 'R&D Lab',
    tagline: 'Where the next divisions are born.',
    body: 'A standing lab exploring domains where technology can still surprise: ventures we incubate, operate and spin out.',
    capabilities: ['Venture incubation', 'Domain research', 'Rapid pilots', 'Spin-out engineering'],
    accent: ACCENTS.orrery,
    benchT: 0.80,
    satellites: [
      {
        id: 'consumer',
        title: 'Consumer Apps',
        blurb: 'Products for daily life, from social to lifestyle — designed for retention, not addiction.',
      },
      {
        id: 'real-estate',
        title: 'Real Estate',
        blurb: 'Property tech that moves markets: listings intelligence, media automation, transaction tooling.',
      },
      {
        id: 'trade',
        title: 'Import / Export',
        blurb: 'Trade tooling for a connected world: sourcing, logistics visibility and cross-border commerce.',
      },
      {
        id: 'health',
        title: 'Medical & Health',
        blurb: 'Careful technology for care: patient experience, clinical workflow and health data done right.',
      },
    ],
  },
  {
    id: 'contact',
    index: 6,
    codename: 'SIGNATURE',
    designation: 'FORM 06 / SIGNATURE',
    division: 'Home + Contact',
    // Persistent title (return visits). Arrival replaces it with wordmark +
    // manifesto (SITE.name / SITE.manifesto) — spec §2, §9.
    title: 'Make With Us',
    tagline: 'Have a problem worth solving?',
    body: 'Tell us what you are trying to build — or untangle. We answer personally, usually within a day.',
    capabilities: ['Projects & partnerships', 'Product co-development', 'Long-term engineering'],
    accent: ACCENTS.signature,
    benchT: 0.96,
  },
]

/** Deep-link id → form, for hash routing and layout lookup. */
export const FORM_BY_ID: Record<string, FormContent> = Object.fromEntries(
  FORMS.map((f) => [f.id, f]),
)

/** Ordered deep-link ids, index 0 = FORM 01. */
export const FORM_IDS: string[] = FORMS.map((f) => f.id)
