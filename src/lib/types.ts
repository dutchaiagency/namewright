export const SUPPORTED_TLDS = ['com', 'io', 'co', 'net', 'org', 'app', 'dev', 'ai', 'xyz'] as const
export type SupportedTld = (typeof SUPPORTED_TLDS)[number]
export const DEFAULT_TLDS: SupportedTld[] = ['com', 'io', 'co']

export type DomainStatus = 'available' | 'taken' | 'likely taken' | 'for_sale' | 'uncertain'
export type DomainConfidence = 'dns-only' | 'registry-confirmed' | 'multi-source'

// Raw per-source signals captured during domain checking. Exposed to the
// user as a "confidence matrix" so they see why a status is what it is,
// rather than trusting a black-box label. null = source returned no signal
// (API down, rate-limited, or not configured — e.g. WhoisJSON without key).
export interface DomainSignals {
  dns: 'taken' | 'enotfound' | 'error' | 'parked' | null
  rdap: 'taken' | 'available' | null
  registrar: 'taken' | 'available' | null
}

export interface DomainAvailability {
  tlds: Record<string, DomainStatus>
  // Optional — older KV-stored reports and reports generated before the
  // confidence-matrix feature shipped won't have this. UI must handle
  // absence gracefully.
  tldSignals?: Record<string, DomainSignals>
  // Optional — indicates how many sources contributed to each TLD status.
  tldConfidence?: Record<string, DomainConfidence>
  alternates: string[]
}

export const CANDIDATE_NAME_MIN_LENGTH = 2
export const CANDIDATE_NAME_MAX_LENGTH = 40
export const CANDIDATE_NAME_MAX_COUNT = 10

// Returns null on success, or an error message string. Used on both client
// and server so validation rules stay in sync without duplication.
export function validateCandidateNameEntry(name: string): string | null {
  if (name.length < CANDIDATE_NAME_MIN_LENGTH)
    return `Candidate names must be at least ${CANDIDATE_NAME_MIN_LENGTH} characters.`
  if (name.length > CANDIDATE_NAME_MAX_LENGTH)
    return `Candidate names must be ${CANDIDATE_NAME_MAX_LENGTH} characters or fewer.`
  if (name.includes('://') || name.includes('@'))
    return 'Candidate names should be names, not URLs or emails.'
  if (/\.\w{2,6}$/.test(name)) return 'Candidate names should be names, not URLs or domains.'
  if (!/^[a-zA-Z0-9 '\-]+$/.test(name))
    return 'Some candidate names contain unsupported characters.'
  return null
}

// Parses a raw textarea string (newline- or comma-separated) into a validated,
// deduped list. Returns { names, error } — error is null on success.
export function parseCandidateNames(input: string): { names: string[]; error: string | null } {
  const raw = input
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const names: string[] = []
  for (const name of raw) {
    const lower = name.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    names.push(name)
  }
  if (names.length > CANDIDATE_NAME_MAX_COUNT)
    return {
      names: [],
      error: `Please enter at most ${CANDIDATE_NAME_MAX_COUNT} candidate names.`,
    }
  for (const name of names) {
    const err = validateCandidateNameEntry(name)
    if (err) return { names: [], error: err }
  }
  return { names, error: null }
}

export interface CandidateProposal {
  name: string
  style: 'descriptive' | 'invented' | 'metaphorical' | 'acronym' | 'compound'
  rationale: string
}

export interface RejectedCandidate {
  name: string
  reason: string
}

export interface Candidate extends CandidateProposal {
  trademarkRisk: 'low' | 'moderate' | 'high' | 'uncertain'
  trademarkNotes: string
  domains: DomainAvailability
  // NEW Phase 2 Fields
  scores?: {
    // LLM-produced Brand Potential dimensions (1-10, higher = better)
    strategicFit?: number
    distinctiveness?: number
    memorability?: number
    clarity?: number
    pronunciationSpelling?: number
    expansionFlexibility?: number
    // LLM-produced Commitment Readiness sub-dimensions (1-10, higher = better)
    // competitorSimilarity: 1=very similar to competitors, 10=very different
    competitorSimilarity?: number
    // categoryConfusion: 1=very confusing category signal, 10=very clear
    categoryConfusion?: number
    // nextStepConfidence: 1=unclear next action, 10=very clear
    nextStepConfidence?: number
    // Server-computed aggregate scores (never LLM-produced)
    brandPotential?: number // 0-100
    commitmentReadiness?: number // 0-100
    domainStrength?: number // 1-5
    trademarkSignal?: number // 1-5
  }
  mechanism?: string // e.g., "The hard 'T' and 'K' sounds imply precision..."
  triadLabel?: 'safe' | 'bold' | 'best' | 'avoid' | null
  /**
   * 'usable' if at least one TLD is 'available' or 'for_sale'; 'considered' otherwise.
   * Computed server-side after the trust-but-verify loop. Drives the curated-report
   * rendering split. Optional for backward compat with R2-stored pre-2026-04-27
   * reports — UI must compute the flag from `domains.tlds` when missing.
   */
  usability?: 'usable' | 'considered'
  /**
   * 'user_provided' if this candidate was submitted by the founder; 'generated' if
   * it was produced by the pipeline. Optional for backward compat with pre-v2 reports.
   */
  source?: 'user_provided' | 'generated'
}

export interface TopPick {
  name: string
  reasoning: string
  nextSteps: string
}

export interface ReportData {
  summary: string
  candidates: Candidate[]
  topPicks: TopPick[]
  recommendation: string
  // NEW Phase 2 Fields
  rejectedCandidates?: RejectedCandidate[]
  /**
   * Optional top-of-report note when the brief lands in a contested namespace
   * (usable count < MIN_USABLE_FOR_HEALTHY_REPORT). Set server-side; rendered
   * above `recommendation` in distinct visual treatment. Null when the report
   * has a healthy usable count.
   */
  tightNamespaceNote?: string | null
  /**
   * Shown when one or more external providers (Signa, RDAP, registrar) were
   * unavailable during generation, lowering signal confidence. Null when all
   * sources returned data. Optional for backward compat with pre-v2 reports.
   */
  providerCaveat?: string | null
  /**
   * Integer version of the report schema. Absent on pre-v2 reports stored
   * before this field was introduced. Consumers must treat absence as v1.
   * Current version: 2.
   */
  schemaVersion?: number
}

export interface GenerateRequest {
  description: string
  personality: string
  constraints?: string
  geography: string
  tlds: string[]
  nameType: 'company' | 'product'
  candidateNames?: string[]
  avoidNames?: string[]
  turnstileToken?: string
}

// Sanitized teaser returned by /api/preview and stored in job-status KV.
// Contains only the fields needed to render the pre-paywall preview — no
// trademarkNotes, domain breakdown, tldSignals, alternates, or dimension scores.
// teaserRationale is intentionally included (≤160 chars) for conversion; the
// full rationale is only available in the paid report.
export interface PreviewCandidate {
  name: string
  style: CandidateProposal['style']
  teaserRationale: string
  trademarkRisk: 'low' | 'moderate' | 'high' | 'uncertain'
  triadLabel?: 'safe' | 'bold' | 'best' | 'avoid' | null
  source?: 'user_provided' | 'generated'
  usability?: 'usable' | 'considered'
  hasMarketplaceTld: boolean
  scores?: {
    brandPotential?: number
    commitmentReadiness?: number
  }
}

export function toPreviewCandidates(candidates: Candidate[]): PreviewCandidate[] {
  return candidates.map((c) => ({
    name: c.name,
    style: c.style,
    teaserRationale: c.rationale.length > 160 ? c.rationale.slice(0, 160) + '…' : c.rationale,
    trademarkRisk: c.trademarkRisk,
    triadLabel: c.triadLabel,
    source: c.source,
    usability: c.usability,
    hasMarketplaceTld: Object.values(c.domains.tlds).includes('for_sale'),
    scores:
      c.scores?.brandPotential !== undefined || c.scores?.commitmentReadiness !== undefined
        ? {
            brandPotential: c.scores?.brandPotential,
            commitmentReadiness: c.scores?.commitmentReadiness,
          }
        : undefined,
  }))
}

export interface GenerateResponse {
  reportId: string
  preview: PreviewCandidate[]
  summary: string
}

export type SessionPayload =
  | { kind: 'single_report'; reportId: string; iat: number; exp: number }
  | { kind: 'user'; userId: string; iat: number; exp: number }

export type TrademarkRisk = 'low' | 'moderate' | 'high' | 'uncertain'

// Higher = more concerning. 'uncertain' below 'low' so a concrete result
// always beats a missing one.
export const RISK_RANK: Record<TrademarkRisk, number> = {
  uncertain: -1,
  low: 0,
  moderate: 1,
  high: 2,
}

// Allowlists for /api/generate boundary validation. Must stay in sync with
// IntakeForm chip values per .claude/rules/contracts.md.
export const PERSONALITY_VALUES = [
  'Serious / technical',
  'Playful / approachable',
  'Premium / refined',
  'Utilitarian / direct',
  'Bold / contrarian',
] as const
export type Personality = (typeof PERSONALITY_VALUES)[number]

export const GEOGRAPHY_VALUES = [
  'US-first',
  'Global',
  'Australia / APAC',
  'Europe',
  'China / Asia',
] as const
export type Geography = (typeof GEOGRAPHY_VALUES)[number]

export const NAME_TYPE_VALUES = ['company', 'product'] as const
export type NameType = (typeof NAME_TYPE_VALUES)[number]
