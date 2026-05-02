import type { ReportData } from '../types'

// Public-safe ReportData fixture rendered by the /sample route to show
// prospective customers the format and depth of a paid Namewright report
// without requiring payment.
//
// Distinct from dev-report.ts (which exists for dev-mock-pipeline end-to-end
// testing) because:
//   - All trademark conflict citations are FICTIONAL — invented owner
//     entities, invented registration numbers — to avoid implying Namewright
//     has cleared a real-world brand or to associate any real entity with a
//     conflict.
//   - Registration numbers use an obviously out-of-range pattern (9,500,xxx)
//     that does not collide with real USPTO issued numbering. If you change
//     these, keep them clearly fictional — do not use plausible-looking 4M
//     or 5M-series numbers.
//   - All candidate names are fictional and were composed for this fixture.
//
// The brief is a believable solo-founder scenario (AI-powered customer
// support agent for SaaS teams) and exercises the same UI surface area as a
// real report: 9 candidates spanning the style enum, mixed trademark risk,
// realistic per-source domain signals, 3 topPicks with nextSteps, and the
// full v2 scoring model (brandPotential, commitmentReadiness, domainStrength,
// trademarkSignal, sub-dimension scores, triadLabel, usability, source).
export const SAMPLE_REPORT: ReportData = {
  summary:
    'A solo founder building an AI agent that resolves customer-support tickets autonomously for B2B SaaS teams. Personality: serious / technical. Geography: US-first. Names should sound credible to engineering buyers and avoid customer-service genericisms.',
  candidates: [
    {
      name: 'Resolvyn',
      style: 'invented',
      rationale:
        "An invented mark built from 'resolve' with a distinctive '-yn' suffix that gives it a software-product cadence. Strong trademark posture because the combined form has no prior art, and the meaning is still legible to a buyer reading it cold.",
      mechanism:
        "Mechanism: The '-yn' ending is recognizable across SaaS tooling (Calendyn, Netlify) and creates a distinctive final syllable that anchors recall without tipping into genericness.",
      trademarkRisk: 'low',
      trademarkNotes:
        'No live conflicts found in Signa + EUIPO across Class 9 / 42. Closest located mark is RESOLVE+ (USPTO, dead, reg #9,500,001) — abandoned, no continued-use claim.',
      domains: {
        tlds: { com: 'available', io: 'available', co: 'available' },
        tldSignals: {
          com: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          io: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          co: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
        },
        alternates: [],
      },
      scores: {
        strategicFit: 8,
        distinctiveness: 9,
        memorability: 8,
        clarity: 7,
        pronunciationSpelling: 9,
        expansionFlexibility: 8,
        competitorSimilarity: 9,
        categoryConfusion: 8,
        nextStepConfidence: 10,
        brandPotential: 82,
        commitmentReadiness: 79,
        domainStrength: 5,
        trademarkSignal: 5,
      },
      triadLabel: 'best',
      usability: 'usable',
      source: 'generated',
    },
    {
      name: 'Quietstack',
      style: 'compound',
      rationale:
        "Compound of 'quiet' (the result of resolved tickets) + 'stack' (the technical layer the product slots into). The pairing is unusual enough to stand out and conveys product positioning at the same time.",
      mechanism:
        "Mechanism: The contrast between 'quiet' (soft, outcome-focused) and 'stack' (hard, technical) creates a memorable conceptual tension that encodes the core value proposition in two syllables.",
      trademarkRisk: 'low',
      trademarkNotes:
        'No live Class 9 / 42 conflicts in Signa + EUIPO. One QUIETSTACK (USPTO, dead, reg #9,500,007, abandoned 2018) — no continued use, low risk on revival.',
      domains: {
        tlds: { com: 'available', io: 'available', co: 'available' },
        tldSignals: {
          com: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          io: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          co: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
        },
        alternates: [],
      },
      scores: {
        strategicFit: 8,
        distinctiveness: 8,
        memorability: 8,
        clarity: 8,
        pronunciationSpelling: 8,
        expansionFlexibility: 7,
        competitorSimilarity: 9,
        categoryConfusion: 8,
        nextStepConfidence: 10,
        brandPotential: 79,
        commitmentReadiness: 78,
        domainStrength: 5,
        trademarkSignal: 5,
      },
      triadLabel: 'safe',
      usability: 'usable',
      source: 'generated',
    },
    {
      name: 'Quoraline',
      style: 'invented',
      rationale:
        "A coined word combining 'quorum' (consensus, agreement) with the '-line' suffix found in support-channel branding. Distinctive enough to register, soft enough to read as approachable.",
      mechanism:
        "Mechanism: The 'quor-' root carries latent meaning (consensus, a deciding threshold) without stating it literally, giving the mark semantic depth that becomes clearer once the founder defines it.",
      trademarkRisk: 'low',
      trademarkNotes:
        'No conflicts located in Signa + EUIPO. Fully invented term — no prior registrations identified across queried offices.',
      domains: {
        tlds: { com: 'available', io: 'available', co: 'uncertain' },
        tldSignals: {
          com: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          io: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          co: { dns: 'enotfound', rdap: null, registrar: null },
        },
        alternates: [],
      },
      scores: {
        strategicFit: 7,
        distinctiveness: 9,
        memorability: 7,
        clarity: 6,
        pronunciationSpelling: 7,
        expansionFlexibility: 9,
        competitorSimilarity: 10,
        categoryConfusion: 7,
        nextStepConfidence: 8,
        brandPotential: 75,
        commitmentReadiness: 72,
        domainStrength: 4,
        trademarkSignal: 5,
      },
      triadLabel: 'bold',
      usability: 'usable',
      source: 'generated',
    },
    {
      name: 'Tendril',
      style: 'metaphorical',
      rationale:
        'Evokes the way a support agent reaches into many threads at once — visual, organic, and quietly technical. Reads as a serious software product without leaning on overused AI tropes.',
      mechanism:
        "Mechanism: Organic metaphors ('tendril', 'root', 'branch') land differently in B2B than mechanical ones — they imply adaptability and reach without the rigidity of pipeline or infrastructure language.",
      trademarkRisk: 'low',
      trademarkNotes:
        'No live Class 9 / 42 conflicts in Signa + EUIPO. One historical TENDRIL (USPTO, dead, reg #9,500,002, abandoned 2020) in Class 25 (apparel) — unrelated field, low confusion risk.',
      domains: {
        tlds: { com: 'likely taken', io: 'available', co: 'available' },
        tldSignals: {
          com: { dns: 'taken', rdap: null, registrar: null },
          io: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          co: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
        },
        alternates: ['trytendril.com', 'tendril.app'],
      },
      scores: {
        strategicFit: 7,
        distinctiveness: 8,
        memorability: 8,
        clarity: 6,
        pronunciationSpelling: 9,
        expansionFlexibility: 7,
        competitorSimilarity: 9,
        categoryConfusion: 6,
        nextStepConfidence: 8,
        brandPotential: 75,
        commitmentReadiness: 68,
        domainStrength: 3,
        trademarkSignal: 5,
      },
      triadLabel: null,
      usability: 'usable',
      source: 'generated',
    },
    {
      name: 'Helpcraft',
      style: 'compound',
      rationale:
        "Compound of 'help' + 'craft' — positions the product as a deliberate, well-built support tool rather than a chatbot. Pronounceable, indexable, and easy to say aloud in a sales call.",
      mechanism:
        "Mechanism: The '-craft' suffix has gained traction in SaaS as a signal of deliberate workmanship (Webflow, Figma). Pairing it with 'help' is direct enough to communicate category while staying registerable as suggestive.",
      trademarkRisk: 'moderate',
      trademarkNotes:
        'Crowded help-prefixed field. Closest live conflict: HELPCRAFT (USPTO, live, Class 42, reg #9,500,003, owner: Brightseam Studios LLC) covers software for help-desk workflows — direct overlap. Recommend attorney clearance before filing.',
      domains: {
        tlds: { com: 'taken', io: 'available', co: 'available' },
        tldSignals: {
          com: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          io: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          co: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
        },
        alternates: ['gethelpcraft.com', 'helpcraft.app'],
      },
      scores: {
        strategicFit: 7,
        distinctiveness: 5,
        memorability: 7,
        clarity: 9,
        pronunciationSpelling: 9,
        expansionFlexibility: 5,
        competitorSimilarity: 5,
        categoryConfusion: 8,
        nextStepConfidence: 5,
        brandPotential: 70,
        commitmentReadiness: 48,
        domainStrength: 3,
        trademarkSignal: 2,
      },
      triadLabel: 'avoid',
      usability: 'usable',
      source: 'generated',
    },
    {
      name: 'TRIA',
      style: 'acronym',
      rationale:
        'Reads as a short, declarative system name (Triage / Resolution / Intelligence / Assist). Tight four-letter mark with strong typographic presence — fitting for a serious-toned engineering buyer.',
      mechanism:
        "Mechanism: Four-letter marks derive their power from visual symmetry and ease of integration into product UI (e.g., JIRA, Figma, Zoom). 'TRIA' fits this mold but carries dilution risk from the crowded short-mark register.",
      trademarkRisk: 'moderate',
      trademarkNotes:
        'Short marks are heavily contested. TRIA (USPTO, live, Class 9, reg #9,500,006, owner: Marshfield Lane Health Inc.) covers medical-device software — different field, but the visual/aural similarity in a four-letter mark warrants caution.',
      domains: {
        tlds: { com: 'taken', io: 'taken', co: 'uncertain' },
        tldSignals: {
          com: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          io: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          co: { dns: 'enotfound', rdap: null, registrar: null },
        },
        alternates: ['trytria.com', 'tria.ai'],
      },
      scores: {
        strategicFit: 7,
        distinctiveness: 6,
        memorability: 9,
        clarity: 5,
        pronunciationSpelling: 10,
        expansionFlexibility: 8,
        competitorSimilarity: 6,
        categoryConfusion: 5,
        nextStepConfidence: 4,
        brandPotential: 71,
        commitmentReadiness: 42,
        domainStrength: 1,
        trademarkSignal: 2,
      },
      triadLabel: 'avoid',
      usability: 'considered',
      source: 'generated',
    },
    {
      name: 'Cleardesk',
      style: 'descriptive',
      rationale:
        "Plainly describes the outcome — an empty queue. Easy to remember and explain, but the descriptive register makes the mark harder to defend on a trademark register and crowds it among 'clear-' help-desk tools.",
      mechanism:
        "Mechanism: Compound descriptives work in consumer markets where clarity wins at shelf; in B2B SaaS they create trademark risk (offices refuse 'merely descriptive' marks) and invite confusion with adjacent clear-desk products.",
      trademarkRisk: 'moderate',
      trademarkNotes:
        'Several live marks in adjacent classes. Closest: CLEARDESK (USPTO, live, Class 9, reg #9,500,005, owner: Stoneridge Avenue Software Co.) covers ticketing software — meaningful overlap with the proposed use.',
      domains: {
        tlds: { com: 'likely taken', io: 'available', co: 'uncertain' },
        tldSignals: {
          com: { dns: 'taken', rdap: null, registrar: null },
          io: { dns: 'enotfound', rdap: 'available', registrar: 'available' },
          co: { dns: 'enotfound', rdap: null, registrar: null },
        },
        alternates: ['clrdesk.com', 'cleardesk.app'],
      },
      scores: {
        strategicFit: 6,
        distinctiveness: 4,
        memorability: 7,
        clarity: 9,
        pronunciationSpelling: 9,
        expansionFlexibility: 4,
        competitorSimilarity: 5,
        categoryConfusion: 8,
        nextStepConfidence: 5,
        brandPotential: 65,
        commitmentReadiness: 45,
        domainStrength: 3,
        trademarkSignal: 2,
      },
      triadLabel: 'avoid',
      usability: 'usable',
      source: 'generated',
    },
    {
      name: 'Lattice',
      style: 'metaphorical',
      rationale:
        'Suggests an interconnected support structure — fitting for an agent that ties tickets, knowledge bases, and humans together. The metaphor lands quickly with technical buyers.',
      mechanism:
        "Mechanism: Structural metaphors are effective for enterprise tooling, but 'Lattice' is already dominant in the HR/workforce SaaS space — the existing brand's recall will override the new product's intended meaning for most buyers.",
      trademarkRisk: 'high',
      trademarkNotes:
        'Heavily conflicted. Multiple live Class 9 / 42 registrations including LATTICE (USPTO, live, Class 42, reg #9,500,004, owner: Northwind Performance Systems Inc.) covering HR / workforce SaaS. Consumer recognition of the term in this field creates strong confusion risk.',
      domains: {
        tlds: { com: 'taken', io: 'taken', co: 'uncertain' },
        tldSignals: {
          com: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          io: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          co: { dns: 'taken', rdap: null, registrar: null },
        },
        alternates: [],
      },
      scores: {
        strategicFit: 6,
        distinctiveness: 4,
        memorability: 7,
        clarity: 6,
        pronunciationSpelling: 8,
        expansionFlexibility: 5,
        competitorSimilarity: 2,
        categoryConfusion: 4,
        nextStepConfidence: 2,
        brandPotential: 60,
        commitmentReadiness: 22,
        domainStrength: 1,
        trademarkSignal: 1,
      },
      triadLabel: 'avoid',
      usability: 'considered',
      source: 'generated',
    },
    {
      name: 'Inboxwarden',
      style: 'compound',
      rationale:
        "Domain unavailable — naming inspiration only. Compound of 'inbox' + 'warden' captures the role (someone who guards the queue) but every common TLD is taken and no obvious modifier creates a viable alternative.",
      mechanism:
        "Mechanism: The 'warden' suffix implies authority and custody — rare in SaaS, which typically avoids authoritarian language. The tension may appeal to a niche buyer but limits the addressable market.",
      trademarkRisk: 'low',
      trademarkNotes:
        'No live conflicts located in Signa + EUIPO across Class 9 / 42. Listed primarily for naming inspiration — pursue only if the domain situation changes.',
      domains: {
        tlds: { com: 'taken', io: 'taken', co: 'taken' },
        tldSignals: {
          com: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          io: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
          co: { dns: 'taken', rdap: 'taken', registrar: 'taken' },
        },
        alternates: [],
      },
      scores: {
        strategicFit: 6,
        distinctiveness: 7,
        memorability: 7,
        clarity: 7,
        pronunciationSpelling: 6,
        expansionFlexibility: 4,
        competitorSimilarity: 8,
        categoryConfusion: 7,
        nextStepConfidence: 1,
        brandPotential: 63,
        commitmentReadiness: 18,
        domainStrength: 1,
        trademarkSignal: 5,
      },
      triadLabel: 'avoid',
      usability: 'considered',
      source: 'generated',
    },
  ],
  topPicks: [
    {
      name: 'Resolvyn',
      reasoning:
        'Strongest overall posture in this set — clear trademark field, all three priority TLDs available, and the meaning of the mark is still legible to a buyer reading it for the first time. Low initial conflict signals and available to register today. Brand Potential 82/100, Commitment Readiness 79/100.',
      nextSteps:
        'Register resolvyn.com, resolvyn.io, and resolvyn.co before announcing. File a US intent-to-use application in Nice Class 42 once an attorney has run a full clearance search.',
    },
    {
      name: 'Quietstack',
      reasoning:
        'Strong second pick — every priority TLD is available and the register is clean. Brand Potential 79/100, Commitment Readiness 78/100. The compound is unusual enough to own and the meaning ties directly to the product outcome. Good fit if the founder wants a name with built-in positioning.',
      nextSteps:
        'Register quietstack.com, quietstack.io, and quietstack.co. File US Class 42 intent-to-use after attorney clearance. Consider a Class 9 filing alongside Class 42 to cover the downloadable-software dimension.',
    },
    {
      name: 'Quoraline',
      reasoning:
        'Fully invented and registerable globally — the highest distinctiveness ceiling of the three (Brand Potential 75/100). Slightly softer phonetics than Resolvyn, which may or may not match the serious / technical personality the founder picked. Commitment Readiness 72/100 reflects the single uncertain .co signal.',
      nextSteps:
        'Register quoraline.com and quoraline.io. Confirm quoraline.co status with a registrar lookup (signal sources disagreed). File US Class 42 intent-to-use under the invented-mark exception for fastest path to registration.',
    },
  ],
  recommendation:
    'Resolvyn is the strongest single candidate and the one to secure first — clear trademark field, every priority TLD available, and the mark still communicates the product on first read. The help-prefixed and descriptive-compound space (Helpcraft, Cleardesk) is too crowded for a clean filing without significant attorney spend.',
  rejectedCandidates: [
    {
      name: 'Resolvebot',
      reason: 'Too descriptive — "bot" suffix signals chatbot, not enterprise agent.',
    },
    {
      name: 'Ticketly',
      reason: 'Phonetically similar to Ticketmaster; too generic for Class 42 registration.',
    },
    {
      name: 'Autosolve',
      reason: 'Merely descriptive — trademark offices refuse names that state the function.',
    },
    {
      name: 'SupportAI',
      reason: 'Descriptive phrase with no distinctive character; unregisterable.',
    },
    {
      name: 'HelpGenius',
      reason: 'Laudatory suffix ("Genius") — trademark offices refuse self-congratulatory terms.',
    },
  ],
  tightNamespaceNote: null,
}
