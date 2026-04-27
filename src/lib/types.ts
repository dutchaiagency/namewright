export const SUPPORTED_TLDS = ['com', 'io', 'co', 'net', 'org', 'app', 'dev', 'ai', 'xyz'] as const
export type SupportedTld = (typeof SUPPORTED_TLDS)[number]
export const DEFAULT_TLDS: SupportedTld[] = ['com', 'io', 'co']

export type DomainStatus = 'available' | 'taken' | 'likely taken' | 'for_sale' | 'uncertain'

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
  alternates: string[]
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
    nameQuality: number // 1-10
    strategicFit: number // 1-10
    trademarkSignal: number // 1-10
    domainSignal: number // 1-10
    differentiation: number // 1-10
    expansionPotential: number // 1-10
  }
  mechanism?: string // e.g., "The hard 'T' and 'K' sounds imply precision..."
  triadLabel?: 'safe' | 'bold' | 'best' | null
  /**
   * 'usable' if at least one TLD is 'available' or 'for_sale'; 'considered' otherwise.
   * Computed server-side after the trust-but-verify loop. Drives the curated-report
   * rendering split. Optional for backward compat with R2-stored pre-2026-04-27
   * reports — UI must compute the flag from `domains.tlds` when missing.
   */
  usability?: 'usable' | 'considered'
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
}

export interface GenerateRequest {
  description: string
  personality: string
  constraints?: string
  geography: string
  tlds: string[]
  nameType: 'company' | 'product'
}

export interface GenerateResponse {
  reportId: string
  preview: Candidate[]
  summary: string
}

export interface SessionPayload {
  reportId?: string
  userId?: string
  paid: boolean
  iat: number
  exp: number
}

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
