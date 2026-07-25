/**
 * A11y mirror + live announcements (spec §5, §10).
 *
 * The 3D artifact is decorative (`aria-hidden`), so the entire site's meaning lives
 * in a visually-hidden but screen-reader-present mirror generated from the content
 * deck. It is hidden with clip-path, NEVER `display:none` (that would drop it from
 * the a11y tree and defeat the JS-off `<noscript>` parallel) — spec §10.
 *
 * The mirror carries: the wordmark + manifesto, one section per division (its
 * designation, title, tagline, body and capabilities), the ORRERY ventures, and the
 * contact essentials (email + LinkedIn). An `aria-live="polite"` region announces
 * each form change with copy derived from the deck.
 *
 * The pure model (`mirrorModel`, `announcementFor`) is exported and unit-tested; the
 * DOM builder is a thin shell that renders it into the mirror element.
 */
import { FORMS, SITE, type FormContent } from '../content/content'

export interface MirrorFormSection {
  id: string
  designation: string
  title: string
  division: string
  tagline: string
  body: string
  capabilities: string[]
  ventures: { title: string; blurb: string }[]
}

export interface MirrorModel {
  wordmark: string
  manifesto: string
  forms: MirrorFormSection[]
  contact: { email: string; emailHref: string; linkedin: string; linkedinHref: string }
}

function sectionFor(form: FormContent): MirrorFormSection {
  return {
    id: form.id,
    designation: form.designation,
    title: form.title,
    division: form.division,
    tagline: form.tagline,
    body: form.body,
    capabilities: [...form.capabilities],
    ventures: form.satellites?.map((s) => ({ title: s.title, blurb: s.blurb })) ?? [],
  }
}

/** Build the full a11y mirror model from the content deck (spec §10). Pure. */
export function mirrorModel(): MirrorModel {
  return {
    wordmark: SITE.name,
    manifesto: `${SITE.manifesto.line1} ${SITE.manifesto.line2}`,
    forms: FORMS.map(sectionFor),
    contact: {
      email: SITE.email,
      emailHref: `mailto:${SITE.email}`,
      linkedin: SITE.linkedin,
      linkedinHref: SITE.linkedin,
    },
  }
}

/**
 * The polite live-region announcement when the object settles on a form (spec §5).
 * Reads as "Form 3 of 6: AI Systems. Intelligence, applied with judgment." — the
 * numeral + division + tagline, so a screen-reader user tracks the morphs.
 */
export function announcementFor(formIndex: number): string {
  const n = FORMS.length
  const form = FORMS[(((formIndex - 1) % n) + n) % n]!
  return `Form ${form.index} of ${n}: ${form.title}. ${form.tagline}`
}

// ------------------------------------------------------------------ //
// DOM layer — the only browser-touching code                          //
// ------------------------------------------------------------------ //

export class MirrorLayer {
  private readonly live: HTMLElement
  private lastAnnounced = ''

  /**
   * Populate the mirror element with the generated model and mount a polite
   * live-region. `mirrorEl` is the existing `<main id="mirror">` (which keeps its
   * clip-path hide from CSS and its `<noscript>` fallback). We render into a child
   * so the noscript block is untouched.
   */
  constructor(mirrorEl: HTMLElement) {
    const doc = mirrorEl.ownerDocument
    const model = mirrorModel()

    const root = doc.createElement('div')
    root.className = 'sm-mirror'

    const h1 = doc.createElement('h1')
    h1.textContent = model.wordmark
    const manifesto = doc.createElement('p')
    manifesto.textContent = model.manifesto
    root.append(h1, manifesto)

    for (const form of model.forms) {
      const section = doc.createElement('section')
      const h2 = doc.createElement('h2')
      h2.textContent = `${form.designation} — ${form.division}`
      const tagline = doc.createElement('p')
      tagline.textContent = form.tagline
      const body = doc.createElement('p')
      body.textContent = form.body
      section.append(h2, tagline, body)
      if (form.capabilities.length) {
        const ul = doc.createElement('ul')
        for (const cap of form.capabilities) {
          const liEl = doc.createElement('li')
          liEl.textContent = cap
          ul.appendChild(liEl)
        }
        section.appendChild(ul)
      }
      if (form.ventures.length) {
        const h3 = doc.createElement('h3')
        h3.textContent = 'Ventures'
        section.appendChild(h3)
        const ul = doc.createElement('ul')
        for (const v of form.ventures) {
          const liEl = doc.createElement('li')
          liEl.textContent = `${v.title}: ${v.blurb}`
          ul.appendChild(liEl)
        }
        section.appendChild(ul)
      }
      root.appendChild(section)
    }

    const contact = doc.createElement('section')
    const contactHeading = doc.createElement('h2') // parity with the division sections
    contactHeading.textContent = 'Contact'
    const emailLink = doc.createElement('a')
    emailLink.href = model.contact.emailHref
    emailLink.textContent = model.contact.email
    const liLink = doc.createElement('a')
    liLink.href = model.contact.linkedinHref
    liLink.textContent = 'LinkedIn'
    liLink.rel = 'noopener'
    contact.append(contactHeading, emailLink, liLink)
    root.appendChild(contact)

    this.live = doc.createElement('div')
    this.live.setAttribute('aria-live', 'polite')
    this.live.setAttribute('aria-atomic', 'true')
    this.live.className = 'sm-mirror__live'
    root.appendChild(this.live)

    mirrorEl.appendChild(root)
  }

  /** Announce a form change to the polite live region (spec §5). Deduped so a
   * re-announce of the same form does not spam assistive tech. */
  announce(text: string): void {
    if (text === this.lastAnnounced) return
    this.lastAnnounced = text
    this.live.textContent = text
  }

  /** Convenience: announce by form index. */
  announceForm(formIndex: number): void {
    this.announce(announcementFor(formIndex))
  }
}
