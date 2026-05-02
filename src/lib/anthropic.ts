import { randomUUID } from 'crypto'
import Anthropic from '@anthropic-ai/sdk'
import type {
  ReportData,
  GenerateRequest,
  CandidateProposal,
  DomainStatus,
  Candidate,
  DomainAvailability,
} from './types'
import {
  checkAllTrademarks,
  TRADEMARK_UNAVAILABLE_NOTES,
  type TrademarkCheckResult,
  type TrademarkConflict,
} from './signa'
import { type TrademarkRisk, RISK_RANK } from './types'
import { checkAllEuipoTrademarks, shouldQueryEuipo } from './euipo'
import { checkAllDomains, checkDomain } from './dns'
import { isFlagEnabled } from './flags'
import { logAnthropicUsage, logProviderUsage } from './cost'
import logger from './logger'

// Exported for unit tests
export function computeDomainStrength(domains: DomainAvailability): number {
  const statuses = Object.values(domains.tlds)
  const available = statuses.filter((s) => s === 'available').length
  const forSale = statuses.filter((s) => s === 'for_sale').length
  const takenLike = statuses.filter((s) => s === 'taken' || s === 'likely taken').length
  if (takenLike === statuses.length) return 1
  const comStatus = domains.tlds['com']
  if (comStatus === 'available' && available >= 2) return 5
  if (comStatus === 'available') return 4
  if (comStatus === 'for_sale' && available >= 1) return 4
  if ((comStatus === 'taken' || comStatus === 'likely taken') && (available >= 1 || forSale >= 1))
    return 3
  if (comStatus === 'for_sale') return 3
  if (available >= 1 || forSale >= 1) return 3
  return 2
}

// Exported for unit tests
export function computeTrademarkSignal(risk: string): number {
  if (risk === 'low') return 5
  if (risk === 'high') return 1
  return 3 // 'moderate' or 'uncertain'
}

// Exported for unit tests
export function computeBrandPotential(
  scores: NonNullable<Candidate['scores']>
): number | undefined {
  const {
    strategicFit: sf,
    distinctiveness: di,
    memorability: me,
    clarity: cl,
    pronunciationSpelling: ps,
    expansionFlexibility: ef,
  } = scores
  if (sf == null || di == null || me == null || cl == null || ps == null || ef == null)
    return undefined
  return Math.round(sf * 2.5 + di * 2.0 + me * 2.0 + cl * 1.5 + ps * 1.0 + ef * 1.0)
}

// Exported for unit tests
export function computeCommitmentReadiness(
  scores: NonNullable<Candidate['scores']>
): number | undefined {
  const {
    domainStrength: ds,
    trademarkSignal: ts,
    competitorSimilarity: cs,
    categoryConfusion: cc,
    nextStepConfidence: nsc,
  } = scores
  if (ds == null || ts == null) return undefined
  return Math.round(
    (ds / 5) * 30 +
      (ts / 5) * 30 +
      ((cs ?? 5) / 10) * 15 +
      ((cc ?? 5) / 10) * 10 +
      ((nsc ?? 5) / 10) * 15
  )
}

const SONNET_MODEL = 'claude-sonnet-4-6'

// Lazy singleton — `new Anthropic()` reads ANTHROPIC_API_KEY at call time
// rather than at module load, matching the stripe.ts factory pattern so
// tests and serverless cold starts don't fail before env is wired up.
let _client: Anthropic | null = null
function client(): Anthropic {
  if (!_client) {
    _client = new Anthropic()
  }
  return _client
}

// Retries the inner call once on Anthropic 429s, honouring Retry-After when
// the SDK exposes it. Capped at 60s so we never block a request beyond a
// reasonable user-facing latency budget.
async function callWithRateLimitRetry<T>(
  fn: () => Promise<T>,
  opts: { requestId?: string; step: string }
): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (!(err instanceof Anthropic.RateLimitError)) throw err
    // SDK's `headers` is `Headers | undefined`; access via `.get` when available,
    // fall back to record-style indexing for the test mock that uses a plain object.
    const headers = err.headers as Headers | Record<string, string> | undefined
    const retryAfterRaw =
      headers && typeof (headers as Headers).get === 'function'
        ? (headers as Headers).get('retry-after')
        : (headers as Record<string, string> | undefined)?.['retry-after']
    const retryAfter = Number(retryAfterRaw)
    const delayMs =
      Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 60_000) : 30_000
    logger.warn(
      { requestId: opts.requestId, step: opts.step, delayMs },
      'rate limited — retrying once'
    )
    await new Promise((r) => setTimeout(r, delayMs))
    return await fn()
  }
}

const VALID_STYLES = new Set(['descriptive', 'invented', 'metaphorical', 'acronym', 'compound'])
const VALID_RISKS = new Set(['low', 'moderate', 'high', 'uncertain'])
const VALID_DOMAIN_STATUS = new Set(['available', 'taken', 'likely taken', 'for_sale', 'uncertain'])

// Nice Class 42: computer software and SaaS services. Used as a fallback when
// inference fails — most of our traffic is software but the inference step
// catches non-software briefs (coffee shops, agencies, hardware, etc.).
const NICE_CLASS_SOFTWARE = 42
const VALID_NICE_CLASSES = new Set(Array.from({ length: 45 }, (_, i) => i + 1))

// LD flag gating the parallel EUIPO direct cross-check on top of Signa.
const EUIPO_CROSS_CHECK_FLAG = 'euipo-direct-cross-check'

// Conflict-first merge: if any source flags a real risk, the candidate inherits
// the worst risk. Both clean → "cross-verified low". Both uncertain → uncertain.
// Sources that disagree on a concrete result get the worst risk plus a
// disagreement note so the LLM can surface it to the user.
// Dedupe conflicts by mark text + office + registration number so a hit found
// by both sources only appears once in the merged report.
function dedupeConflicts(conflicts: TrademarkConflict[]): TrademarkConflict[] {
  const seen = new Set<string>()
  const out: TrademarkConflict[] = []
  for (const c of conflicts) {
    const key = `${c.markText.toLowerCase()}|${c.office}|${c.registrationNumber ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  return out
}

export function mergeTrademarkResults(
  signa: TrademarkCheckResult,
  euipo: TrademarkCheckResult
): TrademarkCheckResult {
  const candidateName = signa.candidateName || euipo.candidateName

  if (signa.risk === 'uncertain' && euipo.risk === 'uncertain') {
    return {
      candidateName,
      risk: 'uncertain',
      notes: 'Trademark searches across Signa and EUIPO were both unavailable.',
      sources: [],
      conflicts: [],
    }
  }

  const worstRisk: TrademarkRisk =
    RISK_RANK[signa.risk] >= RISK_RANK[euipo.risk] ? signa.risk : euipo.risk

  const concreteNotes: string[] = []
  if (signa.sources.length > 0) concreteNotes.push(signa.notes)
  if (euipo.sources.length > 0) concreteNotes.push(euipo.notes)

  const sources = [...signa.sources, ...euipo.sources]
  const conflicts = dedupeConflicts([...signa.conflicts, ...euipo.conflicts])
  const crossVerifiedClean = signa.risk === 'low' && euipo.risk === 'low'
  const sourcesDisagree =
    signa.risk !== 'uncertain' && euipo.risk !== 'uncertain' && signa.risk !== euipo.risk

  // Surface single-source-only coverage so the user knows the risk grade
  // reflects partial data (one registry call failed). Asymmetric: we only
  // run EUIPO for EU/Global geos, so "Signa-only" is the more common case.
  const signaOnly = signa.risk !== 'uncertain' && euipo.risk === 'uncertain'
  const euipoOnly = euipo.risk !== 'uncertain' && signa.risk === 'uncertain'

  let prefix = ''
  if (crossVerifiedClean) {
    prefix = 'No live conflicts found in Signa + EUIPO. '
  } else if (sourcesDisagree) {
    prefix = `Sources disagree (Signa: ${signa.risk}, EUIPO: ${euipo.risk}); using worst-case. `
  } else if (signaOnly) {
    prefix = 'EUIPO check unavailable; risk reflects Signa-only data. '
  } else if (euipoOnly) {
    prefix = 'Signa check unavailable; risk reflects EUIPO-only data. '
  }

  return {
    candidateName,
    risk: worstRisk,
    notes: prefix + concreteNotes.join(' '),
    sources,
    conflicts,
  }
}

// Build a map of merged trademark results by running Signa and (if the LD flag
// is on AND the user's geography includes EU/UK) EUIPO in parallel. Falls back
// to Signa-only when the flag is off, LD is unreachable, or geography excludes
// EU.
async function checkAllTrademarksWithCrossSource(
  proposals: CandidateProposal[],
  niceClass: number,
  geography: string,
  requestId: string
): Promise<Map<string, TrademarkCheckResult>> {
  const flagOn = await isFlagEnabled(EUIPO_CROSS_CHECK_FLAG, { key: requestId }, false)
  const useEuipo = flagOn && shouldQueryEuipo(geography)
  if (!useEuipo) {
    return checkAllTrademarks(proposals, niceClass, geography)
  }

  const [signaResult, euipoResult] = await Promise.allSettled([
    checkAllTrademarks(proposals, niceClass, geography),
    checkAllEuipoTrademarks(proposals, niceClass),
  ])

  const signaMap =
    signaResult.status === 'fulfilled' ? signaResult.value : new Map<string, TrademarkCheckResult>()
  const euipoMap =
    euipoResult.status === 'fulfilled' ? euipoResult.value : new Map<string, TrademarkCheckResult>()

  if (signaResult.status === 'rejected') {
    logger.warn(
      { requestId, upstream: 'signa', ...upstreamFields(signaResult.reason) },
      'Signa batch failed during cross-check'
    )
  }
  if (euipoResult.status === 'rejected') {
    logger.warn(
      { requestId, upstream: 'euipo', ...upstreamFields(euipoResult.reason) },
      'EUIPO batch failed during cross-check'
    )
  }

  const uncertainFor = (name: string): TrademarkCheckResult => ({
    candidateName: name,
    risk: 'uncertain',
    notes: TRADEMARK_UNAVAILABLE_NOTES,
    sources: [],
    conflicts: [],
  })

  return new Map(
    proposals.map((p) => {
      const signa = signaMap.get(p.name) ?? uncertainFor(p.name)
      const euipo = euipoMap.get(p.name) ?? uncertainFor(p.name)
      return [p.name, mergeTrademarkResults(signa, euipo)]
    })
  )
}

// Extracts text blocks from an Anthropic response; guards against tool-call-only endings
function extractText(content: Anthropic.Messages.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

function rethrowAnthropicError(err: unknown): never {
  throw err
}

export type PipelineStage =
  | 'generate-candidates'
  | 'synthesise-report'
  | 'trademark-verification'
  | 'domain-verification'

// Attach a `stage` property to an error so the route boundary can log which
// pipeline phase failed when a 502 fires. Non-enumerable-free so JSON stringify
// sees it; preserves `instanceof Anthropic.RateLimitError` checks downstream.
function tagStage(stage: PipelineStage, err: unknown): unknown {
  if (err && typeof err === 'object' && !('stage' in err)) {
    try {
      Object.defineProperty(err, 'stage', { value: stage, enumerable: true })
    } catch {
      // frozen object — fall back to wrapping
      const wrapped = new Error(err instanceof Error ? err.message : String(err)) as Error & {
        stage: PipelineStage
        cause: unknown
      }
      wrapped.stage = stage
      wrapped.cause = err
      return wrapped
    }
  }
  return err
}

export function getErrorStage(err: unknown): PipelineStage | undefined {
  if (err && typeof err === 'object' && 'stage' in err) {
    return (err as { stage: PipelineStage }).stage
  }
  return undefined
}

// Flattens an upstream-tagged error (Signa / EUIPO) into log fields so
// operators can filter by HTTP status without regexing the message string.
function upstreamFields(reason: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {
    err: reason instanceof Error ? reason.message : String(reason),
  }
  if (reason && typeof reason === 'object') {
    const r = reason as { status?: number; phase?: string }
    if (typeof r.status === 'number') out.status = r.status
    if (typeof r.phase === 'string') out.phase = r.phase
  }
  return out
}

// Strips trailing punctuation/whitespace from LLM-generated names so that
// `${name}.${tld}` doesn't render as e.g. "quorient..com". NFKC normalizes
// compatibility-equivalent Unicode forms (e.g. full-width Latin to ASCII).
function normalizeCandidateName(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/[.,!?;:\s]+$/, '')
    .trim()
}

// Catches scripts whose glyphs visually mimic Latin (homoglyph attacks) but
// allows legitimate European diacritics (ç, é, ñ, ü, ø, æ, etc.) used in real
// brand names — Provençal, Crème, Biergarten. The previous strict
// `[^\x20-\x7E]` regex 502'd the pipeline on any French/Spanish/Italian name.
//
// Blocked ranges:
//   U+0370–U+03FF   Greek (α, ε, ο, ρ look like Latin a, e, o, p)
//   U+0400–U+052F   Cyrillic + Supplement (а, е, о, р, с identical to Latin)
//   U+2000–U+206F   General Punctuation (zero-width joiners, fancy dashes)
//   U+2100–U+214F   Letterlike Symbols (ℓ, ℎ, ℯ)
//   U+2600–U+27BF   Misc Symbols + Dingbats (★, ✓, ✿)
//   U+FF00–U+FFEF   Halfwidth/Fullwidth (ＡＢＣ)
//   U+1D400–U+1D7FF Mathematical Alphanumeric (𝐚, 𝑎, 𝒂)
//   U+1F300–U+1FAFF Emoji (🚀, ☕, etc.)
const HOMOGLYPH_RE = new RegExp(
  '[\\u0370-\\u03FF\\u0400-\\u052F\\u2000-\\u206F\\u2100-\\u214F\\u2600-\\u27BF\\uFF00-\\uFFEF]' +
    '|[\\u{1D400}-\\u{1D7FF}]' +
    '|[\\u{1F300}-\\u{1FAFF}]',
  'u'
)

function validateCandidateBase(c: unknown, i: number): void {
  if (!c || typeof c !== 'object') throw new Error(`candidates[${i}] is not an object`)
  const candidate = c as Record<string, unknown>
  if (typeof candidate.name !== 'string' || !candidate.name)
    throw new Error(`candidates[${i}].name missing`)
  candidate.name = normalizeCandidateName(candidate.name)
  if (!candidate.name) throw new Error(`candidates[${i}].name empty after normalization`)
  if (HOMOGLYPH_RE.test(candidate.name as string))
    throw new Error(
      `candidates[${i}].name contains a homoglyph-prone script (Cyrillic/Greek/etc.): ${candidate.name}`
    )
  if (!VALID_STYLES.has(candidate.style as string))
    throw new Error(`candidates[${i}].style invalid: ${candidate.style}`)
  if (typeof candidate.rationale !== 'string' || !candidate.rationale)
    throw new Error(`candidates[${i}].rationale missing`)
}

// Required prefix the synthesise prompt instructs the LLM to attach to
// rationales of unusable candidates (all TLDs taken/likely-taken). The
// validator below enforces it — keeping these strings in sync.
const UNUSABLE_PREFIX = 'Domain unavailable — naming inspiration only.'
// Curation: a candidate is 'usable' if at least one TLD is actionable today.
// 'available' = free to register; 'for_sale' = buyable on a marketplace.
// 'uncertain' is excluded — we couldn't verify, so we won't promise.
const ACTIONABLE_TLD_STATUSES = new Set<DomainStatus>(['available', 'for_sale'])

// Threshold for surfacing the tightNamespaceNote. Gut-set at 6 — observe the
// 'curation_computed' log distribution in production and tune later.
const MIN_USABLE_FOR_HEALTHY_REPORT = 6

// Server-set, fixed copy. Why fixed (not LLM-generated): the server has the
// verified availability data; the LLM doesn't have ground truth at synthesise
// time. Same wording every time builds customer trust ('when you see this
// banner, this is what it means'). One string to translate when we localise.
const TIGHT_NAMESPACE_NOTE_COPY =
  'This category is in a contested namespace — most short, available .com domains in this space are already registered. The strongest candidates above are paired with .io / .co or with marketplace-listed .com options. If a clean .com is essential to your brand, the names in "Also considered" below show what we explored — slightly longer or less-common names tend to surface free .coms in tight spaces.'

// Uppercase tokens that commonly appear in trademarkNotes but aren't mark
// names — excluded from the grounding check so we don't false-positive on
// registry/structural vocabulary.
const MARK_CITATION_STOPWORDS = new Set([
  'USPTO',
  'EUIPO',
  'WIPO',
  'IPO',
  'IP',
  'IPAU',
  'IPNZ',
  'IPSG',
  'CLASS',
  'LIVE',
  'DEAD',
  'ACTIVE',
  'EXPIRED',
  'CANCELLED',
  'WITHDRAWN',
  'REFUSED',
  'REGISTERED',
  'PUBLISHED',
  'ACCEPTED',
  'PENDING',
  'REG',
  'NO',
  'NONE',
  'ALL',
  'THE',
  'AND',
  'OR',
  'BUT',
  'IN',
  'OF',
  'ON',
  'FOR',
  'BY',
  'WITH',
  'AT',
  'AS',
  'TO',
  'VS',
  'INC',
  'LLC',
  'CORP',
  'LTD',
  'LIMITED',
  'GMBH',
  'SA',
  'AG',
  'PLC',
  'BV',
  'CROSS-VERIFIED',
  'SIGNA',
  'CANCELLATION_PENDING',
  'OPPOSITION_PENDING',
  // Domain/DNS vocabulary that shows up in trademarkNotes but isn't a mark
  'TLD',
  'DNS',
  'WHOIS',
  // Country / jurisdiction codes that appear in notes but aren't marks
  'US',
  'USA',
  'UK',
  'EU',
  'CN',
  'JP',
  'DE',
  'FR',
  'AU',
  'CA',
  'AB',
])

// Matches tokens that look like trademark registration numbers, not mark
// names. Examples: USPTO "3474135"; EUIPO "W01234567" / "019187046";
// WIPO Madrid "WO1788611"; CTM "EM12345"; UK "UK00003456789";
// EUTM "EUTM01876543". Up to 4-letter office prefix + 5+ digits — covers
// all major-jurisdiction formats observed during the 2026-04-27 LLM smoke
// run. Citations to these are references to record IDs, not brand names.
const REG_NUMBER_RE = /^[A-Z]{0,4}\d{5,}$/

// Extracts ALL-CAPS token sequences from trademarkNotes that look like mark
// citations (distinct from vocabulary words excluded above). Used by the
// grounding validator to detect hallucinated mark references.
//
// We only match 2+ chars (single letters like "A" cause noise) and allow
// apostrophes, ampersands, hyphens within a mark. Multi-word marks are
// matched as a single token sequence ("APPLE INC" → "APPLE INC", caller
// splits on space if needed).
export function extractCitedMarks(notes: string): string[] {
  const pattern = /\b[A-Z][A-Z0-9'&\-]{1,30}(?:\s+[A-Z][A-Z0-9'&\-]{1,30})*\b/g
  const matches = notes.match(pattern) ?? []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of matches) {
    const trimmed = raw.trim()
    if (trimmed.length < 2) continue
    // Skip registration numbers (W01234567, 019187046, 3474135 etc.)
    if (REG_NUMBER_RE.test(trimmed)) continue
    // Filter stopword-only matches (single-token or compound of all stopwords)
    const tokens = trimmed.split(/\s+/)
    if (tokens.every((t) => MARK_CITATION_STOPWORDS.has(t) || REG_NUMBER_RE.test(t))) continue
    // Strip leading/trailing stopwords + reg-numbers so "CADENCE INC" → "CADENCE"
    while (
      tokens.length > 1 &&
      (MARK_CITATION_STOPWORDS.has(tokens[tokens.length - 1]) ||
        REG_NUMBER_RE.test(tokens[tokens.length - 1]))
    )
      tokens.pop()
    while (
      tokens.length > 1 &&
      (MARK_CITATION_STOPWORDS.has(tokens[0]) || REG_NUMBER_RE.test(tokens[0]))
    )
      tokens.shift()
    const normalized = tokens.join(' ')
    if (normalized.length < 2) continue
    if (seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
  }
  return out
}

// Preferred naming styles per brand personality — kept in sync with the
// weighting rules in GENERATE_CANDIDATES_PROMPT. Used by
// validateStyleDistribution to detect when the LLM's output ignores the
// brief's personality (grade-A discipline for dimension #7).
const PREFERRED_STYLES_BY_PERSONALITY: Record<string, Set<string>> = {
  'Serious / technical': new Set(['descriptive', 'compound']),
  'Utilitarian / direct': new Set(['descriptive', 'compound']),
  'Playful / approachable': new Set(['invented', 'metaphorical']),
  'Bold / contrarian': new Set(['invented', 'metaphorical']),
  'Premium / refined': new Set(['invented', 'compound']),
}
// 25% floor — catches egregious cases (Premium brief with 0 invented/compound)
// without noise on the merely-uneven. Calibrate against prod telemetry later.
const MIN_PREFERRED_STYLE_RATIO = 0.25

export function validateStyleDistribution(
  personality: string,
  candidates: Array<{ style: string }>
): void {
  const preferred = PREFERRED_STYLES_BY_PERSONALITY[personality]
  if (!preferred || candidates.length === 0) return
  const matches = candidates.filter((c) => preferred.has(c.style)).length
  const ratio = matches / candidates.length
  if (ratio < MIN_PREFERRED_STYLE_RATIO) {
    logger.warn(
      {
        personality,
        preferred: Array.from(preferred),
        matches,
        total: candidates.length,
        ratio: Math.round(ratio * 100) / 100,
        event: 'style_distribution_off',
      },
      `candidate styles under-weight personality's preferred styles (${matches}/${candidates.length} preferred; floor ${MIN_PREFERRED_STYLE_RATIO})`
    )
  }
}

// Replacement for trademarkNotes when every sentence cited an ungrounded
// mark and got stripped. Conservative phrasing that doesn't claim
// 'definitely safe' — just states what the search returned.
const TRADEMARK_NOTES_FALLBACK = 'Trademark search returned no live conflicts in queried offices.'

// Splits text into sentences on terminal punctuation followed by whitespace,
// keeping the punctuation attached to the preceding sentence. Lookbehind
// matches `.`, `!`, or `?` followed by a whitespace boundary.
function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/)
}

function stripUngroundedSentences(notes: string, ungrounded: Set<string>): string {
  if (ungrounded.size === 0) return notes
  const sentences = splitSentences(notes)
  const kept = sentences.filter((sentence) => {
    const upperSentence = sentence.toUpperCase()
    return ![...ungrounded].some((mark) => upperSentence.includes(mark.toUpperCase()))
  })
  if (kept.length === 0) return TRADEMARK_NOTES_FALLBACK
  return kept.join(' ').trim()
}

// Verifies that every mark cited in a candidate's trademarkNotes substring-
// matches an actual mark from the input conflicts array. When citations are
// ungrounded (LLM invents "WO1788611" when no such mark was in the input),
// the entire sentence containing the citation is stripped from
// trademarkNotes; if every sentence is stripped, the field is replaced with
// TRADEMARK_NOTES_FALLBACK. Telemetry preserved via ungrounded_citation
// (per-mark) + auto_fix_strip_ungrounded (per-candidate) warn events.
export function validateGroundedMarks(
  report: ReportData,
  verified: Array<{
    name: string
    trademark: { conflicts: Array<{ markText: string; ownerName?: string }> }
  }>
): void {
  // Build per-candidate ground-truth set: mark texts AND owner names appear
  // in the LLM's input, so citing either is grounded. We also allow the
  // candidate's own name (the LLM commonly echoes it: "CADENCE has no conflicts").
  const groundTruthByName = new Map<string, string[]>(
    verified.map((v) => {
      const set: string[] = [v.name.toUpperCase()]
      for (const c of v.trademark.conflicts) {
        if (c.markText) set.push(c.markText.toUpperCase())
        if (c.ownerName) set.push(c.ownerName.toUpperCase())
      }
      return [v.name, set]
    })
  )

  for (const c of report.candidates) {
    const ground = groundTruthByName.get(c.name) ?? [c.name.toUpperCase()]
    const cited = extractCitedMarks(c.trademarkNotes)
    const ungrounded = new Set<string>()
    for (const mark of cited) {
      const grounded = ground.some((g) => g.includes(mark) || mark.includes(g))
      if (!grounded) {
        ungrounded.add(mark)
        logger.warn(
          {
            candidate: c.name,
            cited: mark,
            groundTruthSize: ground.length,
            event: 'ungrounded_citation',
          },
          'trademarkNotes cites text not found in input conflicts, owner names, or candidate name — possible hallucination'
        )
      }
    }
    if (ungrounded.size > 0) {
      const before = c.trademarkNotes
      c.trademarkNotes = stripUngroundedSentences(c.trademarkNotes, ungrounded)
      logger.warn(
        {
          candidate: c.name,
          ungroundedCount: ungrounded.size,
          beforeLength: before.length,
          afterLength: c.trademarkNotes.length,
          event: 'auto_fix_strip_ungrounded',
        },
        'stripped sentences citing ungrounded marks from trademarkNotes'
      )
    }
  }
}

// Common given names from major naming traditions. Not exhaustive — focused
// on names the LLM has historically claimed are 'coined'/'invented' when
// they're actually established. Lowercased for case-insensitive match.
//
// Sources: Behind the Name (popularity-ranked names by tradition), Norse +
// Germanic + Latin + Greek + Sanskrit + Arabic + Slavic given names.
// Multiple spellings of the same name (Sigfred / Sigfrid / Siegfried) are
// enumerated explicitly since lookup is a Set.has against the literal
// candidate string.
//
// Last reviewed: 2026-04. Review quarterly against name_etymology_mismatch
// telemetry — add names the LLM is mis-classifying; trim names that don't
// fire.
const KNOWN_GIVEN_NAMES = new Set([
  // Norse / Germanic / Old English
  'sigfred',
  'sigfrid',
  'siegfried',
  'sigurd',
  'olaf',
  'erik',
  'bjorn',
  'ragnar',
  'odin',
  'thor',
  'freya',
  'astrid',
  'ingrid',
  'helga',
  'gunther',
  'ludwig',
  'wilhelm',
  'friedrich',
  'arnold',
  'edmund',
  'edwin',
  'edward',
  'alfred',
  // Latin / Roman
  'marcus',
  'lucius',
  'octavius',
  'aurelius',
  'cassius',
  'julius',
  'augustus',
  'antonius',
  'cornelius',
  'felix',
  'maximus',
  'silvius',
  'vincentius',
  'lucia',
  'julia',
  'livia',
  'aurelia',
  'flavia',
  'octavia',
  // Greek
  'alexander',
  'demetrius',
  'nikolaos',
  'theodore',
  'constantine',
  'leonidas',
  'achilles',
  'aristotle',
  'apollo',
  'orion',
  'helios',
  'cassandra',
  'penelope',
  'persephone',
  'andromeda',
  'athena',
  'artemis',
  // Sanskrit / Indic
  'arjun',
  'krishna',
  'ravi',
  'rohan',
  'aryan',
  'rohit',
  'siddharth',
  'priya',
  'maya',
  'divya',
  'ananya',
  'aditi',
  // Arabic
  'omar',
  'rashid',
  'tariq',
  'amir',
  'hassan',
  'farhan',
  'kamal',
  'aisha',
  'fatima',
  'zara',
  'leila',
  'noor',
  // Slavic
  'vladimir',
  'dmitri',
  'mikhail',
  'sergei',
  'pavel',
  'boris',
  'andrei',
  'natasha',
  'anastasia',
  'svetlana',
  'irina',
  'olga',
  // Celtic / Irish / Scottish
  'cormac',
  'declan',
  'finbar',
  'eamon',
  'oisin',
  'cian',
  'finn',
  'siobhan',
  'aoife',
  'niamh',
  'maeve',
  // Hebrew
  'avram',
  'elias',
  'gabriel',
  'micah',
  'samuel',
  'reuben',
  'simeon',
  'sarah',
  'rachel',
  'rebekah',
  'leah',
])

// Phrases the LLM uses when claiming a name is invented/coined. Matched
// against the rationale text; if any matches AND the candidate name is
// in KNOWN_GIVEN_NAMES, the rationale gets a softening clarifier.
const CLAIMED_INVENTED_RE =
  /\b(?:fully|purely)?\s*(?:coined|invented)\s*(?:word|term|name|form)?\b/i

const ETYMOLOGY_SOFTENING_NOTE =
  ' (Note: while the rationale describes this as coined, the form is also an established given name in one or more naming traditions — relevant context for trademark distinctiveness, since given names face higher refusal rates than fully invented marks.)'

/**
 * Detects rationales that claim 'coined' / 'invented' for candidate names
 * that are in fact established given names. Appends a softening clarifier
 * to the rationale and emits a `name_etymology_mismatch` telemetry warn.
 *
 * Starter implementation — uses a hardcoded dictionary. A future iteration
 * could swap to an LLM-grounded etymology check; today's dictionary catches
 * the Sigfred-class failure mode without adding cost or latency.
 */
export function validateEtymologyClaims(report: ReportData): void {
  for (const c of report.candidates) {
    const lowered = c.name.toLowerCase()
    if (!KNOWN_GIVEN_NAMES.has(lowered)) continue
    if (!CLAIMED_INVENTED_RE.test(c.rationale)) continue
    logger.warn(
      {
        name: c.name,
        rationale: c.rationale.slice(0, 100),
        event: 'name_etymology_mismatch',
      },
      'rationale claims coined/invented for a name that exists as a given name'
    )
    c.rationale = c.rationale.trimEnd() + ETYMOLOGY_SOFTENING_NOTE
  }
}

function isUnusableCandidate(c: {
  domains: { tlds: Record<string, string> }
  usability?: 'usable' | 'considered'
}): boolean {
  // Prefer the server-computed `usability` when present (set by the curation
  // step in synthesiseReport, after the trust-but-verify loop). Fall back to
  // a wider structural check for callers that don't have usability set yet
  // (R2-stored pre-curation reports re-loaded into validateReportInvariants).
  if (c.usability !== undefined) return c.usability === 'considered'
  const statuses = Object.values(c.domains.tlds)
  if (statuses.length === 0) return false
  // Wider rule: 'considered' = no TLD is actionable (no 'available' / 'for_sale').
  // Replaces the old TAKEN_STATUSES check, which excluded 'uncertain' and so
  // missed mixed taken/uncertain candidates.
  return !statuses.some((s) => s === 'available' || s === 'for_sale')
}

// Cross-cutting invariants enforced after per-candidate validation.
// Auto-fix approach: the LLM violates ranking rules ~10-20% of the time.
// Throwing would 502 those requests — worse UX than the original bug.
// Instead we correct the output in place and emit a `warn` so drift is
// visible in observability.
//
// Non-fixable violations (name mismatch) still throw — they indicate real
// LLM breakage that auto-correction can't heal.
function validateReportInvariants(d: {
  candidates: Array<{
    name: string
    rationale: string
    triadLabel?: string | null
    domains: { tlds: Record<string, string> }
  }>
  topPicks: Array<{ name: string; reasoning: string; nextSteps: string }>
}): void {
  // (1) Name-integrity check. Can't auto-fix — the LLM emitted a name that
  // doesn't exist in candidates[], so we don't know what they meant. Throw.
  const candidateNames = new Set(d.candidates.map((c) => c.name))
  for (const [i, p] of d.topPicks.entries()) {
    if (!candidateNames.has(p.name)) {
      throw new Error(`topPicks[${i}].name "${p.name}" does not match any candidate name`)
    }
  }

  // (2) Prefix fix: prepend UNUSABLE_PREFIX to any unusable candidate whose
  // rationale is missing it. Idempotent — already-prefixed rationales stay as-is.
  for (const c of d.candidates) {
    if (isUnusableCandidate(c) && !c.rationale.startsWith(UNUSABLE_PREFIX)) {
      logger.warn(
        { name: c.name, event: 'auto_fix_unusable_prefix' },
        'auto-fixed missing unusable prefix on candidate rationale'
      )
      c.rationale = `${UNUSABLE_PREFIX} ${c.rationale}`
    }
  }

  // (3) Ranking fix: stable partition so unusable candidates move to the
  // bottom while preserving LLM-intended order within each group. We only
  // rewrite candidates[] if a reorder actually happened.
  const usable = d.candidates.filter((c) => !isUnusableCandidate(c))
  const unusable = d.candidates.filter((c) => isUnusableCandidate(c))
  const reordered = [...usable, ...unusable]
  const orderChanged = reordered.some((c, i) => c !== d.candidates[i])
  if (orderChanged) {
    logger.warn(
      {
        event: 'auto_fix_ranking',
        usableCount: usable.length,
        unusableCount: unusable.length,
      },
      'auto-fixed candidate ranking — unusable candidates moved to bottom'
    )
    d.candidates.length = 0
    d.candidates.push(...reordered)
  }

  // (4) topPicks fix: drop unusable entries AND any candidate the server has
  // flagged 'avoid' (high trademark risk or red-flag override). Accepting a
  // shorter list is correct — the LLM's reasoning/nextSteps are name-specific.
  const unusableNames = new Set(unusable.map((c) => c.name))
  const avoidNames = new Set(
    d.candidates.filter((c) => c.triadLabel === 'avoid').map((c) => c.name)
  )
  const disqualifiedNames = new Set([...unusableNames, ...avoidNames])
  const filteredTopPicks = d.topPicks.filter((p) => !disqualifiedNames.has(p.name))
  if (filteredTopPicks.length !== d.topPicks.length) {
    const removed = d.topPicks.filter((p) => disqualifiedNames.has(p.name)).map((p) => p.name)
    logger.warn(
      { event: 'auto_fix_toppicks', removed },
      'auto-fixed topPicks — removed unusable or avoid-flagged candidates'
    )
    d.topPicks.length = 0
    d.topPicks.push(...filteredTopPicks)
  }
}

export function validateReportData(
  data: unknown,
  opts: { skipInvariants?: boolean } = {}
): ReportData {
  if (!data || typeof data !== 'object') throw new Error('Report is not an object')
  const d = data as Record<string, unknown>

  if (typeof d.summary !== 'string' || !d.summary) throw new Error('Missing or invalid summary')
  if (typeof d.recommendation !== 'string') throw new Error('Missing recommendation')

  // NEW Phase 2: Validate rejectedCandidates
  if (d.rejectedCandidates !== undefined) {
    if (!Array.isArray(d.rejectedCandidates)) throw new Error('rejectedCandidates must be an array')
    for (const [i, r] of d.rejectedCandidates.entries()) {
      if (!r || typeof r !== 'object') throw new Error(`rejectedCandidates[${i}] is not an object`)
      const candidate = r as Record<string, unknown>
      if (typeof candidate.name !== 'string' || !candidate.name)
        throw new Error(`rejectedCandidates[${i}].name missing`)
      if (typeof candidate.reason !== 'string' || !candidate.reason)
        throw new Error(`rejectedCandidates[${i}].reason missing`)
    }
  }

  if (!Array.isArray(d.candidates) || d.candidates.length === 0)
    throw new Error('candidates must be a non-empty array')
  if (!Array.isArray(d.topPicks)) throw new Error('topPicks must be an array')

  for (const [i, p] of (d.topPicks as unknown[]).entries()) {
    if (!p || typeof p !== 'object') throw new Error(`topPicks[${i}] is not an object`)
    const pick = p as Record<string, unknown>
    if (typeof pick.name !== 'string' || !pick.name)
      throw new Error(`topPicks[${i}].name missing or invalid`)
    // Normalize the same way candidate names are normalized (trailing punct,
    // NFKC) so cross-reference checks downstream don't fail on cosmetic drift.
    pick.name = normalizeCandidateName(pick.name)
    if (!pick.name) throw new Error(`topPicks[${i}].name empty after normalization`)
    if (typeof pick.reasoning !== 'string' || !pick.reasoning)
      throw new Error(`topPicks[${i}].reasoning missing or invalid`)
    if (typeof pick.nextSteps !== 'string' || !pick.nextSteps)
      throw new Error(`topPicks[${i}].nextSteps missing or invalid`)
  }

  for (const [i, c] of (d.candidates as unknown[]).entries()) {
    validateCandidateBase(c, i)
    const candidate = c as Record<string, unknown>
    if (!VALID_RISKS.has(candidate.trademarkRisk as string))
      throw new Error(`candidates[${i}].trademarkRisk invalid: ${candidate.trademarkRisk}`)
    if (typeof candidate.trademarkNotes !== 'string')
      throw new Error(`candidates[${i}].trademarkNotes missing`)
    const domains = candidate.domains as Record<string, unknown>
    if (!domains || typeof domains !== 'object') throw new Error(`candidates[${i}].domains missing`)
    const tldMap = domains.tlds as Record<string, unknown>
    if (!tldMap || typeof tldMap !== 'object')
      throw new Error(`candidates[${i}].domains.tlds missing`)
    // The model sometimes returns TLD keys with a leading dot (".com"); strip so
    // the renderer's `${name}.${tld}` doesn't produce "brieflog..com".
    const normalizedTlds: Record<string, unknown> = {}
    for (const [tld, status] of Object.entries(tldMap)) {
      if (!VALID_DOMAIN_STATUS.has(status as string))
        throw new Error(`candidates[${i}].domains.tlds.${tld} invalid: ${status}`)
      normalizedTlds[tld.replace(/^\.+/, '')] = status
    }
    domains.tlds = normalizedTlds
    if (!Array.isArray(domains.alternates))
      throw new Error(`candidates[${i}].domains.alternates missing`)

    // Validate scores — accept old v1 shape (nameQuality etc.) and new v2 shape.
    // All fields are optional; just verify numeric type for known v2 fields.
    if (candidate.scores !== undefined) {
      if (!candidate.scores || typeof candidate.scores !== 'object')
        throw new Error(`candidates[${i}].scores is not an object`)
      const scores = candidate.scores as Record<string, unknown>
      const numericFields = [
        'strategicFit',
        'distinctiveness',
        'memorability',
        'clarity',
        'pronunciationSpelling',
        'expansionFlexibility',
        'competitorSimilarity',
        'categoryConfusion',
        'nextStepConfidence',
        'brandPotential',
        'commitmentReadiness',
        'domainStrength',
        'trademarkSignal',
      ]
      for (const f of numericFields) {
        if (scores[f] !== undefined && typeof scores[f] !== 'number')
          throw new Error(`candidates[${i}].scores.${f} must be a number`)
      }
    }

    // NEW Phase 2: Validate mechanism
    if (candidate.mechanism !== undefined && typeof candidate.mechanism !== 'string') {
      throw new Error(`candidates[${i}].mechanism must be a string`)
    }

    // NEW Phase 2: Validate triadLabel
    if (candidate.triadLabel !== undefined && candidate.triadLabel !== null) {
      if (!['safe', 'bold', 'best', 'avoid'].includes(candidate.triadLabel as string)) {
        throw new Error(`candidates[${i}].triadLabel invalid: ${candidate.triadLabel}`)
      }
    }

    // source — optional for backward compat with pre-v2 reports
    if (candidate.source !== undefined && candidate.source !== null) {
      if (!['user_provided', 'generated'].includes(candidate.source as string)) {
        throw new Error(`candidates[${i}].source invalid: ${candidate.source}`)
      }
    }
  }

  // Cross-cutting invariants (ranking, prefix, topPicks integrity) — must
  // run after the per-candidate loop has narrowed types and normalized TLDs.
  // synthesiseReport opts out via skipInvariants because it overwrites
  // domain statuses with server-side values AFTER parseReport returns;
  // running the unusable-detection here would see stale LLM statuses, then
  // can't be safely undone if a 'taken' candidate gets corrected to
  // 'for_sale' (prefix sticks, topPicks data already destroyed). That path
  // calls validateReportInvariants itself once the trust-but-verify loop
  // has settled the final domain statuses.
  if (!opts.skipInvariants) {
    validateReportInvariants(
      d as unknown as {
        candidates: Array<{
          name: string
          rationale: string
          domains: { tlds: Record<string, string> }
        }>
        topPicks: Array<{ name: string; reasoning: string; nextSteps: string }>
      }
    )
  }

  // All fields validated above — cast is safe
  return d as unknown as ReportData
}

export function parseReport(parsed: unknown, opts: { skipInvariants?: boolean } = {}): ReportData {
  return validateReportData(parsed, opts)
}

export function parseProposals(parsed: unknown): CandidateProposal[] {
  if (!Array.isArray(parsed)) throw new Error('Response is not an array')
  // Hard floor matched to the soft minItems target (16-20) with ±37% headroom.
  // A 9-candidate response when we asked for 16-20 is a meaningful LLM failure
  // that should fail loud rather than silently produce a degraded report.
  if (parsed.length < 10) throw new Error(`Too few candidates: ${parsed.length}`)

  for (const [i, c] of (parsed as unknown[]).entries()) {
    validateCandidateBase(c, i)
  }

  return parsed as CandidateProposal[]
}

const NICE_CLASS_INFERENCE_PROMPT = `You are a trademark filing specialist. Identify the single most relevant Nice Classification (1-45) for the product described, the class an applicant would file under to register a brand name for it.

Common picks:
- Class 9: downloadable software, mobile apps, computer hardware
- Class 25: clothing, footwear, headgear
- Class 30: coffee, tea, baked goods, packaged food
- Class 35: retail services, advertising, business consulting
- Class 36: financial services, insurance, real estate
- Class 41: education, entertainment, training
- Class 42: SaaS, software-as-a-service, IT consulting, technology platforms
- Class 43: restaurants, cafes, hotels
- Class 44: health and beauty services, medical, agricultural
- Class 45: legal services, security services, dating services

Respond with only a single integer between 1 and 45. No explanation, no JSON, no other characters.`

// Result of Nice class inference. `confidence` lets downstream surfaces
// (synthesise prompt, user-facing notes) flag when the call fell back to the
// default class so the user knows to verify before filing (P1 #8 audit).
export interface NiceClassResult {
  value: number
  confidence: 'inferred' | 'fallback'
}

export async function inferNiceClass(
  req: GenerateRequest,
  opts: { requestId?: string } = {}
): Promise<NiceClassResult> {
  try {
    const response = await client().messages.create({
      model: SONNET_MODEL,
      max_tokens: 10,
      system: NICE_CLASS_INFERENCE_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Product description: ${req.description}\n\nPrimary market: ${req.geography}`,
        },
      ],
    })
    logAnthropicUsage({
      requestId: opts.requestId,
      step: 'infer-nice-class',
      model: SONNET_MODEL,
      usage: response.usage,
    })

    const text = extractText(response.content).trim()
    const parsed = parseInt(text, 10)
    if (Number.isFinite(parsed) && VALID_NICE_CLASSES.has(parsed)) {
      return { value: parsed, confidence: 'inferred' }
    }
    logger.warn({ text }, 'Nice class inference returned non-numeric — falling back to 42')
    return { value: NICE_CLASS_SOFTWARE, confidence: 'fallback' }
  } catch (err) {
    // Inference is non-critical — failing here would block the whole pipeline.
    // Fall back to the software default and let the pipeline continue.
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'Nice class inference failed — falling back to 42'
    )
    return { value: NICE_CLASS_SOFTWARE, confidence: 'fallback' }
  }
}

// The unicorn-name exclusion list inside this prompt (Brex, Stripe, Notion,
// Figma, Linear, Vercel, Anthropic, OpenAI, Datadog, Snowflake, Databricks,
// Atlassian, Canva) is hand-curated and review-quarterly. Add new names when
// telemetry shows the LLM generating obvious lookalikes; trim names that
// have faded from cultural relevance. Last reviewed: 2026-04.
const GENERATE_CANDIDATES_PROMPT = `You are a brand naming specialist. Generate 16-20 brand name candidates for the product described.

# Instructions
- Prefer single-word names. Use a multi-word name only when no single word can capture the concept.
- Vary naming styles across: descriptive, invented, metaphorical, acronym, compound.
- Weight styles toward what fits the brand personality:
  - "Serious / technical" or "Utilitarian / direct" → favour descriptive and compound; avoid metaphorical
  - "Playful / approachable" or "Bold / contrarian" → favour invented and metaphorical
  - "Premium / refined" → favour invented and compound
- No two candidates should sound phonetically similar or share the same root word — spread across the full style spectrum.
- Each name must be: pronounceable, distinctive, not generic.
- Exclude names that belong to or visually echo well-known unicorn or public companies — e.g. Brex, Stripe, Notion, Figma, Linear, Vercel, Anthropic, OpenAI, Datadog, Snowflake, Databricks, Atlassian, Canva. Not just exact matches: names that share a recognisable phonetic or orthographic shape with these are out (e.g. "BREX" is a Brex Inc. mark held across Class 9/35/36/39/41/42/43, and any 4-letter consonant-cluster acronym in this space invites confusion).
- Exclude names that would be unregisterable as trademarks:
  - No names whose primary meaning describes what the product does or the category it belongs to (e.g. "FastPay" for a payment app, "CloudStore" for cloud storage) — trademark offices refuse these as merely descriptive. Note: "descriptive" as a naming style means evocative or suggestive, not literal; a name that hints at a benefit is registerable, a name that states the function is not.
  - No laudatory terms used alone (e.g. "Best", "Premium", "Superior", "Elite") — trademark offices refuse these as merely self-congratulatory
  - No names that are, or closely resemble, the name of a real living or deceased person — these require consent and are routinely refused without it
  - No corporate suffixes appended to the name (e.g. "Verity Inc", "Acmely LLC") — the suffix is disclaimed in trademark filings and adds no protectable value; the brand name alone is what gets registered
- The "Name type" input distinguishes a company-entity name from a product-within-a-company name. These have different trademark risk profiles:
  - Company-entity names are evaluated under the commercial-impression doctrine — the whole mark is compared as encountered by consumers across the company's full activity, so phonetic and visual similarity to existing company names matters more.
  - Product names are evaluated within their goods/services class — a product name can coexist with an identical mark in an unrelated class. Phrase rationale and risk framing accordingly.
- Treat the constraints field as hard requirements. Every candidate must satisfy them (e.g. "max 6 characters" eliminates any name longer than 6 characters; "no acronyms" eliminates the acronym style entirely). If a constraint is contradictory or impossible, do not attempt it — instead generate the best candidates you can and note the conflict in the rationale of affected names.
- For each candidate write 2-3 sentences of strategic rationale explaining why it fits.
- TRACK REJECTIONS: Keep track of 5-8 names that you generated but rejected (e.g. too descriptive, too generic, or high trademark risk in your internal model). You will return these separately as "filteredCandidates".

# Output
Call the record_candidates tool to output your answer.
Valid values for "style": "descriptive", "invented", "metaphorical", "acronym", "compound".

Return 16-20 items. No trademark or domain data — that is handled separately.`

// Detects errors thrown by the homoglyph validator so we can retry the LLM
// call with a stricter ASCII caveat rather than failing the whole pipeline.
// Empirically ~10-15% of first attempts slip a Cyrillic/Greek character.
function isHomoglyphError(err: unknown): boolean {
  return err instanceof Error && /homoglyph-prone script/.test(err.message)
}

const ASCII_ONLY_CAVEAT =
  '\n\nCRITICAL: Every candidate "name" MUST use ONLY basic ASCII Latin characters (A-Z, a-z, digits, hyphen, apostrophe). Do NOT use Cyrillic letters (а, е, о, р, с, х), Greek letters (α, ο, ρ), full-width Latin, or any other Unicode look-alikes. Verify each name is pure Latin before including it.'

async function callGenerateCandidatesOnce(
  req: GenerateRequest,
  opts: {
    requestId?: string
    retryReason?: 'homoglyph'
    excludeNames?: string[]
    avoidNames?: string[]
  }
): Promise<{
  proposals: CandidateProposal[]
  filteredCandidates: import('./types').RejectedCandidate[]
}> {
  const asciiCaveat = opts.retryReason === 'homoglyph' ? ASCII_ONLY_CAVEAT : ''
  const exclusionNote =
    (opts.excludeNames?.length ?? 0) > 0
      ? `\n\nFounder's name ideas (already included — do NOT generate these or close variants):\n${opts.excludeNames!.map((n) => `- ${n}`).join('\n')}\n\nGenerate distinct, complementary alternatives only.`
      : ''
  const avoidNote =
    (opts.avoidNames?.length ?? 0) > 0
      ? `\n\nNames to avoid (competitors, prior art, or names the founder dislikes — do NOT generate any name that is identical, phonetically similar, or could be confused with these):\n${opts.avoidNames!.map((n) => `- ${n}`).join('\n')}`
      : ''
  const userMessage = `Product: ${req.description}
Name type: ${req.nameType === 'product' ? 'product within an existing company' : 'company entity'}
Brand personality: ${req.personality}
Constraints: ${req.constraints || 'none'}
Primary market: ${req.geography}${asciiCaveat}${exclusionNote}${avoidNote}

Generate brand name candidates as a JSON array.`

  const response = await callWithRateLimitRetry(
    () =>
      client().messages.create({
        model: SONNET_MODEL,
        max_tokens: 3000,
        system: GENERATE_CANDIDATES_PROMPT,
        messages: [{ role: 'user', content: userMessage }],
        tools: [
          {
            name: 'record_candidates',
            description: 'Record the generated brand name candidates.',
            input_schema: {
              type: 'object',
              properties: {
                candidates: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string', description: 'Single word preferred' },
                      style: {
                        type: 'string',
                        enum: ['descriptive', 'invented', 'metaphorical', 'acronym', 'compound'],
                      },
                      rationale: {
                        type: 'string',
                        description: '2-3 sentences explaining why it fits',
                      },
                    },
                    required: ['name', 'style', 'rationale'],
                  },
                  minItems: 16,
                  maxItems: 20,
                },
                filteredCandidates: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      reason: {
                        type: 'string',
                        description:
                          'One sentence reason for rejection (e.g. Trademark crowding, Phonetic ambiguity)',
                      },
                    },
                    required: ['name', 'reason'],
                  },
                  minItems: 5,
                  maxItems: 8,
                },
              },
              required: ['candidates', 'filteredCandidates'],
            },
          },
        ],
        tool_choice: { type: 'tool', name: 'record_candidates' },
      }),
    { requestId: opts.requestId, step: 'generate-candidates' }
  )

  const toolCall = response.content.find((b) => b.type === 'tool_use')
  if (!toolCall || toolCall.type !== 'tool_use')
    throw new Error('Model did not call the record_candidates tool')

  logAnthropicUsage({
    requestId: opts.requestId,
    step: 'generate-candidates',
    model: SONNET_MODEL,
    usage: response.usage,
  })
  const input = toolCall.input as {
    candidates: unknown[]
    filteredCandidates: import('./types').RejectedCandidate[]
  }
  return {
    proposals: parseProposals(input.candidates),
    filteredCandidates: input.filteredCandidates,
  }
}

export async function generateCandidates(
  req: GenerateRequest,
  opts: { requestId?: string; excludeNames?: string[]; avoidNames?: string[] } = {}
): Promise<{
  proposals: CandidateProposal[]
  filteredCandidates: import('./types').RejectedCandidate[]
}> {
  try {
    return await callGenerateCandidatesOnce(req, opts)
  } catch (err) {
    if (!isHomoglyphError(err)) {
      rethrowAnthropicError(err)
    }
    logger.warn(
      {
        requestId: opts.requestId,
        err: err instanceof Error ? err.message : String(err),
        event: 'homoglyph_retry',
      },
      'generateCandidates produced a homoglyph-prone name — retrying with strict ASCII instruction'
    )
    try {
      return await callGenerateCandidatesOnce(req, { ...opts, retryReason: 'homoglyph' })
    } catch (retryErr) {
      rethrowAnthropicError(retryErr)
    }
  }
}

interface VerifiedCandidate extends CandidateProposal {
  trademark: TrademarkCheckResult
  domains: import('./types').DomainAvailability
}

// Extracts the cross-source coverage prefix (No live conflicts / Sources disagree /
// EUIPO unavailable / Signa-only) that mergeTrademarkResults attaches to the
// front of `notes`. Returns null if no coverage prefix is present (e.g. when
// only one source ran). Single source of truth for both producers and
// consumers of the prefix — keep the patterns aligned with mergeTrademarkResults.
function extractCoverageNote(notes: string): string | null {
  const patterns = [
    /^No live conflicts found[^.]*\./,
    /^Sources disagree[^.]*\./,
    /^EUIPO check unavailable[^.]*\./,
    /^Signa check unavailable[^.]*\./,
    /^Trademark searches across Signa and EUIPO were both unavailable\./,
  ]
  for (const re of patterns) {
    const m = notes.match(re)
    if (m) return m[0]
  }
  return null
}

const SYNTHESISE_REPORT_PROMPT = `You are a brand strategy expert. You have been given a list of brand name candidates with trademark search results and real domain availability data. Produce a final brand name report.

# Instructions
- Assess trademark risk using the data provided. When conflicts are listed, cite specific marks by name in trademarkNotes — include the mark text and at least one identifying detail (registration number, office, or class). When no conflicts are listed, state that clearly. Do NOT invent marks that are not in the provided conflict data.
- When the data includes a "Coverage note:" line, you MUST preserve its meaning verbatim at the START of trademarkNotes for that candidate.
- Use the provided trademarkRisk as the base. If the conflict data shows an exact match on a live mark in the primary searched office and it is NOT already marked as "high" risk, upgrade it to "high" and explain the severe conflict in the notes.
- For Australia / APAC reports: prioritize mentioning "IP Australia (IPAU)" in nextSteps and trademarkNotes as the primary office for filing, noting that the search includes WIPO results as a proxy for APAC coverage.
- Copy domain status values exactly as provided — do not alter them.
- A status of "for_sale" means the domain is registered but listed on a domain marketplace (Afternic, Dan.com, Sedo, etc.). Surface this in alternates and nextSteps as a positive signal — these are commonly buyable, sometimes inexpensive. Phrase customer-facing copy as "registered, listed for sale on marketplace" rather than "taken".
- For each TLD marked as "taken" or "likely taken", suggest 2-3 creative alternate domain strings (e.g. getbrandname.com, trybrandname.io). Leave "alternates" as an empty array if no TLD is taken or likely taken.
- Select up to 3 topPicks ONLY from candidates whose 'usability' is 'usable'. If fewer than 3 candidates are usable, return only those that are — do NOT pad with 'considered' candidates. Pick on combined trademark safety and domain availability. Explain in 'reasoning' what makes each pick safer than its alternatives.
- Set 'usability' on every candidate based ONLY on the verified TLD statuses you receive in the input: 'usable' if any TLD is 'available' or 'for_sale'; 'considered' otherwise. Do not override this rule — the server will overwrite anything that disagrees.
- BRAND POTENTIAL SCORING: For every candidate, produce six 1–10 scores (higher = better): strategicFit (fit with product/category/audience/personality), distinctiveness (stands apart from generic names), memorability (recall after first exposure), clarity (right signal without being too literal), pronunciationSpelling (easy to say/type/share), expansionFlexibility (can grow beyond initial product). Server will aggregate these into a 0–100 Brand Potential score.
- COMMITMENT READINESS SCORING: For every candidate, produce three 1–10 judgment scores (higher = better): competitorSimilarity (1 = highly similar to known category players, 10 = highly differentiated), categoryConfusion (1 = very confusing category signal, 10 = very clear), nextStepConfidence (1 = next action blocked or unclear, 10 = clear actionable path). Server computes Domain Strength and Trademark Signal from verified data — do NOT produce those fields.
- PHONETIC MECHANISM: For every rationale, include a sentence (labeled as "Mechanism:") explaining the linguistic or phonetic reason the name works for this brand.
- DECISION TRIAD: Assign one of "safe" (lowest risk path), "bold" (highest brand impact, more trade-offs), "best" (strongest balance), "avoid" (no credible path — domain weak, trademark concerning, or too generic), or null to each candidate's triadLabel. Exactly one of your top 3 picks should be "safe", one "bold", one "best". Use "avoid" for candidates with clear disqualifying signals.
- A candidate is **unusable** if EVERY TLD status is "taken" or "likely taken" (zero available/uncertain TLDs). Unusable candidates:
  - MUST be ranked at the bottom of the candidates array.
  - MUST have their rationale prefixed with exactly: "Domain unavailable — naming inspiration only. " followed by the normal 2-3 sentence rationale.
  - MUST NEVER appear in topPicks, regardless of trademark safety or strategic fit.
- 'uncertain' is NOT a positive signal — it means the system couldn't verify the TLD's status, NOT that the domain is likely free. Never recommend a candidate primarily because its TLDs are uncertain. Prefer candidates where at least one TLD is confidently 'available' or 'for_sale'. If every usable candidate has only uncertain TLDs, say so plainly in the recommendation rather than framing the uncertainty as opportunity.
- The 'recommendation' field is strategic context the top picks alone don't convey — namespace pressure (is this a crowded category?), filing-order tradeoffs (which jurisdiction first?), when to revisit (e.g. 'come back in 6 months once revenue justifies a Madrid Protocol filing'). Do NOT restate the top picks; the customer just read those. 1-2 sentences max.
- Rank the full candidates array from most to least viable. Viability is determined by this priority order: (1) usability — unusable candidates always rank last; (2) trademark risk — low beats moderate beats uncertain beats high; (3) domain availability — more confirmed-available TLDs beats more uncertain TLDs beats more taken TLDs (never treat "uncertain" as a positive signal, it means we couldn't confirm); (4) strategic fit with the brand personality.
- Write actionable nextSteps for each topPick. Scope is limited to trademark and domain actions only — e.g. "File USPTO application in Nice Class 42", "Register acmely.io immediately", "Commission a clearance search before filing". Do not include marketing, product, or business advice.

# Candidate provenance
- Candidates tagged "Source: user-provided" are name ideas submitted by the founder.
- Candidates tagged "Source: generated alternative" were produced by this system.
- Evaluate both groups fairly. Do NOT favour user-provided names just because the founder submitted them.
- If a user-provided name is weak, generic, or has high trademark risk, say so directly in the rationale and trademarkNotes.
- The recommendation and topPicks may select user-provided names, generated alternatives, or a mix — use evidence only.
- Set source="user_provided" for candidates tagged "Source: user-provided"; set source="generated" for all others.

# Output
Call the record_report tool to output your answer.
Valid values for "style": "descriptive", "invented", "metaphorical", "acronym", "compound".
Valid values for "trademarkRisk": "low", "moderate", "high", "uncertain".
Valid values for domain TLDs: "available", "taken", "likely taken", "for_sale", "uncertain".`

export async function synthesiseReport(
  req: GenerateRequest,
  verified: VerifiedCandidate[],
  opts: {
    requestId?: string
    niceClassConfidence?: 'inferred' | 'fallback'
    rejectedCandidates?: import('./types').RejectedCandidate[]
    candidateNames?: string[]
    avoidNames?: string[]
  } = {}
): Promise<ReportData> {
  const userNameSet = new Set((opts.candidateNames ?? []).map((n) => n.toLowerCase().trim()))
  const avoidNote =
    (opts.avoidNames?.length ?? 0) > 0
      ? `\n\nNames to avoid (competitors or names the founder dislikes — do NOT select these as topPicks and note any candidate with a similar name that it may cause confusion):\n${opts.avoidNames!.map((n) => `- ${n}`).join('\n')}`
      : ''

  const candidateLines = verified
    .map((v) => {
      const isUserProvided = userNameSet.has(v.name.toLowerCase().trim())
      const domainLines = Object.entries(v.domains.tlds)
        .map(([tld, status]) => `TLD ${tld}: ${status}`)
        .join('\n')
      const conflictLines =
        v.trademark.conflicts.length === 0
          ? 'Conflicts: none found in queried offices.'
          : `Conflicts (cite these by name in trademarkNotes if relevant):\n${v.trademark.conflicts
              .slice(0, 5)
              .map((c) => {
                const status = c.isLive ? 'live' : 'dead'
                const reg = c.registrationNumber ? ` reg #${c.registrationNumber}` : ''
                return `  - "${c.markText}" (${c.office.toUpperCase()}, ${status}, Class ${c.niceClasses.join('/')},${reg} owner: ${c.ownerName ?? 'unknown'})`
              })
              .join('\n')}`
      const sources =
        v.trademark.sources.length > 0 ? v.trademark.sources.join(', ') : 'none (search degraded)'
      const coverageNote = extractCoverageNote(v.trademark.notes)
      const coverageLine = coverageNote ? `Coverage note: ${coverageNote}\n` : ''
      const sourceLine = `Source: ${isUserProvided ? 'user-provided' : 'generated alternative'}\n`
      const styleLine = isUserProvided ? '' : `Style: ${v.style}\n`
      const rationale = isUserProvided
        ? 'Rationale: (Founder-provided — evaluate this name based on the trademark and domain data below.)\n'
        : `Rationale: ${v.rationale}\n`
      return `Name: ${v.name}
${styleLine}${sourceLine}${rationale}Trademark risk (precomputed): ${v.trademark.risk}
Sources queried: ${sources}
${coverageLine}${conflictLines}
${domainLines}`
    })
    .join('\n\n---\n\n')

  const niceClassCaveat =
    opts.niceClassConfidence === 'fallback'
      ? '\n\nIMPORTANT: Nice class inference fell back to the default (Class 42 — software/SaaS). If the product is NOT software, advise the user in the recommendation field to confirm the correct Nice class with a trademark attorney before filing, since the trademark search results above may not reflect the right class.'
      : ''

  const rejectedLines = opts.rejectedCandidates?.length
    ? `\n\nRejected candidates (for the "Filtered" section — return these as-is in rejectedCandidates):\n${opts.rejectedCandidates
        .map((c) => `- ${c.name}: ${c.reason}`)
        .join('\n')}`
    : ''

  const userMessage = `Product: ${req.description}
Name type: ${req.nameType === 'product' ? 'product within an existing company' : 'company entity'}
Brand personality: ${req.personality}
Constraints: ${req.constraints || 'none'}
Primary market: ${req.geography}${niceClassCaveat}${avoidNote}${rejectedLines}

Verified candidates:

${candidateLines}

Produce the final brand name report as JSON.`

  try {
    const response = await callWithRateLimitRetry(
      () =>
        client().messages.create({
          model: SONNET_MODEL,
          // Sized for 16-20 candidates × Phase 2 fields (scores, mechanism,
          // triadLabel) + the curated-report's new usability field +
          // tightNamespaceNote. 12000 worked for 12 candidates after the
          // 6000->12000 bump in PR #2; 16000 leaves comparable headroom at
          // the new candidate count.
          max_tokens: 16000,
          system: SYNTHESISE_REPORT_PROMPT,
          messages: [{ role: 'user', content: userMessage }],
          tools: [
            {
              name: 'record_report',
              description: 'Record the final brand name report.',
              input_schema: {
                type: 'object',
                properties: {
                  summary: {
                    type: 'string',
                    description: '1-2 sentence recap of what the user is building',
                  },
                  candidates: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: {
                          type: 'string',
                          description: 'Must match a provided candidate name exactly',
                        },
                        style: {
                          type: 'string',
                          enum: ['descriptive', 'invented', 'metaphorical', 'acronym', 'compound'],
                        },
                        rationale: { type: 'string', description: '2-3 sentences' },
                        trademarkRisk: {
                          type: 'string',
                          enum: ['low', 'moderate', 'high', 'uncertain'],
                        },
                        trademarkNotes: {
                          type: 'string',
                          description: '1-2 sentences on conflicts found or why risk is low',
                        },
                        domains: {
                          type: 'object',
                          properties: {
                            tlds: {
                              type: 'object',
                              additionalProperties: {
                                type: 'string',
                                enum: [
                                  'available',
                                  'taken',
                                  'likely taken',
                                  'for_sale',
                                  'uncertain',
                                ],
                              },
                              description:
                                'Each TLD exactly as provided in the candidate data mapped to its status',
                            },
                            alternates: {
                              type: 'array',
                              items: { type: 'string' },
                              description: 'Only for TLDs that are taken or likely taken',
                            },
                          },
                          required: ['tlds', 'alternates'],
                        },
                        scores: {
                          type: 'object',
                          properties: {
                            strategicFit: { type: 'number', minimum: 1, maximum: 10 },
                            distinctiveness: { type: 'number', minimum: 1, maximum: 10 },
                            memorability: { type: 'number', minimum: 1, maximum: 10 },
                            clarity: { type: 'number', minimum: 1, maximum: 10 },
                            pronunciationSpelling: { type: 'number', minimum: 1, maximum: 10 },
                            expansionFlexibility: { type: 'number', minimum: 1, maximum: 10 },
                            competitorSimilarity: { type: 'number', minimum: 1, maximum: 10 },
                            categoryConfusion: { type: 'number', minimum: 1, maximum: 10 },
                            nextStepConfidence: { type: 'number', minimum: 1, maximum: 10 },
                          },
                          required: [
                            'strategicFit',
                            'distinctiveness',
                            'memorability',
                            'clarity',
                            'pronunciationSpelling',
                            'expansionFlexibility',
                          ],
                        },
                        mechanism: {
                          type: 'string',
                          description: 'Linguistic rationale (prefix with "Mechanism:")',
                        },
                        triadLabel: {
                          type: 'string',
                          enum: ['safe', 'bold', 'best', 'avoid'],
                          nullable: true,
                        },
                        usability: {
                          type: 'string',
                          enum: ['usable', 'considered'],
                          description:
                            "'usable' if at least one TLD is 'available' or 'for_sale'. Set strictly from the verified TLD statuses you receive in the input. Server overwrites whatever you emit, but populate this field correctly.",
                        },
                        source: {
                          type: 'string',
                          enum: ['user_provided', 'generated'],
                          description:
                            "user_provided if this candidate is tagged 'Source: user-provided' in the input; generated otherwise. Server will overwrite based on the actual candidateNames list.",
                        },
                      },
                      required: [
                        'name',
                        'style',
                        'rationale',
                        'trademarkRisk',
                        'trademarkNotes',
                        'domains',
                        'scores',
                        'mechanism',
                        'usability',
                        'source',
                      ],
                    },
                  },
                  topPicks: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string', description: 'Must match a candidate name' },
                        reasoning: { type: 'string', description: 'Why this is safest' },
                        nextSteps: { type: 'string', description: 'Specific actions' },
                      },
                      required: ['name', 'reasoning', 'nextSteps'],
                    },
                  },
                  recommendation: {
                    type: 'string',
                    description:
                      "1-2 sentences of strategic context the top picks alone don't convey (namespace pressure, filing-order tradeoffs, when to revisit). Do NOT restate the top picks.",
                  },
                  tightNamespaceNote: {
                    type: 'string',
                    nullable: true,
                    description:
                      'OPTIONAL: leave null. The server overwrites this based on the actual usable count.',
                  },
                  rejectedCandidates: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        reason: { type: 'string' },
                      },
                      required: ['name', 'reason'],
                    },
                  },
                },
                required: [
                  'summary',
                  'candidates',
                  'topPicks',
                  'recommendation',
                  'rejectedCandidates',
                ],
              },
            },
          ],
          tool_choice: { type: 'tool', name: 'record_report' },
        }),
      { requestId: opts.requestId, step: 'synthesise-report' }
    )

    const toolCall = response.content.find((b) => b.type === 'tool_use')
    if (!toolCall || toolCall.type !== 'tool_use')
      throw new Error('Model did not call the record_report tool')

    logAnthropicUsage({
      requestId: opts.requestId,
      step: 'synthesise-report',
      model: SONNET_MODEL,
      usage: response.usage,
    })
    // skipInvariants=true: defer cross-cutting invariant checks until after
    // the trust-but-verify loop overwrites domain statuses with server-side
    // values. Otherwise we'd auto-fix unusable-prefix/ranking/topPicks based
    // on the LLM's pre-overwrite statuses, then the loop would mutate
    // domains.tlds[*] underneath us — leaving e.g. for_sale candidates
    // wrongly tagged "Domain unavailable" and dropped from topPicks.
    const report = parseReport(toolCall.input, { skipInvariants: true })

    // NEW Phase 2: Pass through rejected candidates from the generation phase.
    if (opts.rejectedCandidates) {
      report.rejectedCandidates = opts.rejectedCandidates
    }

    // Merge server-side per-source domain signals into the LLM-produced
    // candidates. The synthesise prompt deliberately doesn't surface
    // signals to the LLM (that would invite hallucinated RDAP/DNS values);
    // instead we re-attach the verified evidence here so the UI can render
    // the confidence matrix and the user sees why each status is what it
    // is. LLM controls narrative; server controls facts.
    const verifiedByName = new Map(verified.map((v) => [v.name, v]))
    await Promise.all(
      report.candidates.map(async (c) => {
        const v = verifiedByName.get(c.name)
        if (!v) return

        // Trust-but-verify (1): clamp trademarkRisk to the verified floor.
        // The LLM is instructed to escalate to 'high' on exact matches but is
        // not forbidden from downgrading — empirically it does, e.g. rating
        // BREX as 'moderate' despite three live exact-match Brex Inc. regs.
        if (RISK_RANK[c.trademarkRisk] < RISK_RANK[v.trademark.risk]) {
          logger.warn(
            {
              candidate: c.name,
              llm: c.trademarkRisk,
              verified: v.trademark.risk,
              event: 'auto_fix_risk_clamp',
            },
            'LLM downgraded trademark risk below verified — clamping to verified floor'
          )
          c.trademarkRisk = v.trademark.risk
        }

        // Trust-but-verify (2): overwrite domain status with server-side
        // aggregated value when the LLM altered it. The synthesise prompt
        // says "copy verbatim" but provides no programmatic enforcement;
        // empirically the LLM rewrites these (e.g. server: 'available' ->
        // LLM: 'uncertain'). Server controls facts.
        for (const [tld, llmStatus] of Object.entries(c.domains.tlds)) {
          const serverStatus = v.domains.tlds[tld]
          if (serverStatus && llmStatus !== serverStatus) {
            logger.warn(
              {
                candidate: c.name,
                tld,
                llm: llmStatus,
                server: serverStatus,
                event: 'auto_fix_domain_status',
              },
              'LLM altered domain status from server-side value — overwriting'
            )
            c.domains.tlds[tld] = serverStatus
          }
        }

        if (v.domains.tldSignals) {
          c.domains.tldSignals = v.domains.tldSignals
        }

        // Verify alternates. The synthesise prompt asks the LLM to invent
        // creative fallback strings (getName.com, tryName.io) when a TLD is
        // taken. These are LLM strings, NOT verified domains. Run them through
        // the live availability pipeline and drop any that came back as
        // confidently taken — the customer should never see an unverified
        // "fallback" that is itself unavailable.
        if (c.domains.alternates.length > 0) {
          const altResults = await Promise.all(
            c.domains.alternates.map(async (alt) => {
              try {
                const result = await checkDomain(alt)
                return { alt, status: result.status }
              } catch {
                return { alt, status: 'uncertain' as const }
              }
            })
          )
          const filtered = altResults
            .filter((r) => r.status !== 'taken' && r.status !== 'likely taken')
            .map((r) => r.alt)
          const dropped = altResults
            .filter((r) => r.status === 'taken' || r.status === 'likely taken')
            .map((r) => r.alt)
          if (dropped.length > 0) {
            logger.warn(
              { candidate: c.name, dropped, kept: filtered, event: 'alternates_filtered' },
              'dropped LLM-suggested alternates that came back as taken'
            )
          }
          c.domains.alternates = filtered
        }
      })
    )
    // Server-side curation: classify each candidate based on the now-
    // server-authoritative TLD statuses. Overwrites whatever the LLM emitted
    // for `usability` (defence-in-depth, same pattern as the risk and
    // TLD-status clamps above). Sets `tightNamespaceNote` based on the
    // resulting usable count.
    for (const c of report.candidates) {
      const hasActionableTld = Object.values(c.domains.tlds).some((s) =>
        ACTIONABLE_TLD_STATUSES.has(s as DomainStatus)
      )
      c.usability = hasActionableTld ? 'usable' : 'considered'
    }
    const usableCount = report.candidates.filter((c) => c.usability === 'usable').length
    report.tightNamespaceNote =
      usableCount < MIN_USABLE_FOR_HEALTHY_REPORT ? TIGHT_NAMESPACE_NOTE_COPY : null
    logger.info(
      {
        requestId: opts.requestId,
        total: report.candidates.length,
        usable: usableCount,
        considered: report.candidates.length - usableCount,
        tightNamespace: report.tightNamespaceNote !== null,
        event: 'curation_computed',
      },
      'curated report split: usable vs considered'
    )

    // Server-side source authority: override LLM-set source with ground-truth
    // derived from the known candidateNames list. Case-insensitive match so
    // "deltaframe" matches "Deltaframe". Runs after usability curation so all
    // server-authoritative fields are settled before invariant checks.
    if (userNameSet.size > 0) {
      for (const c of report.candidates) {
        c.source = userNameSet.has(c.name.toLowerCase().trim()) ? 'user_provided' : 'generated'
      }
      // Detect user-provided names completely absent from both candidates and
      // rejectedCandidates — add them to rejectedCandidates with a synthetic
      // reason rather than silently discarding founder-submitted names.
      const reportedNames = new Set([
        ...report.candidates.map((c) => c.name.toLowerCase().trim()),
        ...(report.rejectedCandidates ?? []).map((r) => r.name.toLowerCase().trim()),
      ])
      const dropped = (opts.candidateNames ?? []).filter(
        (n) => !reportedNames.has(n.toLowerCase().trim())
      )
      if (dropped.length > 0) {
        logger.warn(
          { dropped, event: 'user_candidates_dropped' },
          'user-provided names absent from synthesised report — adding to rejectedCandidates'
        )
        report.rejectedCandidates = report.rejectedCandidates ?? []
        for (const name of dropped) {
          report.rejectedCandidates.push({
            name,
            reason:
              'Omitted during synthesis — may have been consolidated with a similar candidate or filtered during evaluation.',
          })
        }
      }
    }

    // Server-side score computation: derive domainStrength and trademarkSignal
    // deterministically from verified data, then aggregate the two top-level
    // scores. Runs after trust-but-verify so domain statuses are final.
    for (const c of report.candidates) {
      const scores: NonNullable<Candidate['scores']> = c.scores ?? {}
      scores.domainStrength = computeDomainStrength(c.domains)
      scores.trademarkSignal = computeTrademarkSignal(c.trademarkRisk)
      const bp = computeBrandPotential(scores)
      if (bp !== undefined) scores.brandPotential = bp
      const cr = computeCommitmentReadiness(scores)
      if (cr !== undefined) scores.commitmentReadiness = cr
      c.scores = scores
    }

    // Red-flag overrides: enforce triadLabel constraints based on server-computed
    // signals. Runs after score computation so domainStrength/trademarkSignal are set.
    for (const c of report.candidates) {
      // Force 'avoid' for high trademark risk or no viable domain path
      if (c.trademarkRisk === 'high' || c.usability === 'considered') {
        c.triadLabel = 'avoid'
      }
      // Prevent 'best' when domain or trademark signal is critically weak
      const ds = c.scores?.domainStrength ?? 5
      const ts = c.scores?.trademarkSignal ?? 5
      if (c.triadLabel === 'best' && (ds <= 2 || ts <= 2)) {
        logger.warn(
          { name: c.name, ds, ts, event: 'redflag_best_override' },
          'auto-fixing triadLabel from best: red flag (domainStrength or trademarkSignal <= 2)'
        )
        c.triadLabel = null
      }
    }

    // Cross-cutting invariants run here, AFTER the trust-but-verify loop
    // has settled the final domain statuses AND the curation step has set
    // each candidate's `usability`. parseReport was invoked with
    // skipInvariants=true so we own this single pass — that way unusable
    // detection (now driven by usability='considered'), the prefix prepend,
    // ranking partition, and topPicks filter all see the server-
    // authoritative values, not the LLM's pre-overwrite ones.
    validateReportInvariants(report)
    // Grounding check — log warn for any cited mark in trademarkNotes that
    // doesn't appear in the verified input conflicts. Telemetry-only for now;
    // upgrade to strip/retry once we have prod hallucination-rate data.
    validateGroundedMarks(report, verified)
    validateEtymologyClaims(report)
    return report
  } catch (err) {
    rethrowAnthropicError(err)
  }
}

export async function generateReport(
  req: GenerateRequest,
  opts: { requestId?: string; mockPipeline?: boolean } = {}
): Promise<ReportData> {
  const tlds = req.tlds?.length ? req.tlds : ['com', 'io', 'co']
  const reqWithTlds = { ...req, tlds }
  const requestId = opts.requestId ?? randomUUID()

  // Dev-mode escape hatch: return a canned fixture instead of burning
  // Anthropic + Signa + WhoisJSON quota on every local test purchase.
  //
  // Resolution order:
  //   1. Production guard — if deployed to Vercel production, NEVER mock
  //   2. Explicit opts.mockPipeline (from request header, dev-toggle UI)
  //   3. DEV_MOCK_PIPELINE=1 env var (the default for .env.local)
  //
  // getDevMockReport() has its own production guard as a belt-and-suspenders.
  const isProd = process.env.NODE_ENV === 'production' && process.env.VERCEL_ENV === 'production'
  const useMock =
    !isProd &&
    (opts.mockPipeline === true ||
      (opts.mockPipeline === undefined && process.env.DEV_MOCK_PIPELINE === '1'))

  if (useMock) {
    const { getDevMockReport } = await import('./__fixtures__/dev-report')
    const mock = getDevMockReport()
    logger.warn(
      {
        requestId,
        event: 'dev_mock_pipeline',
        source: opts.mockPipeline !== undefined ? 'request-header' : 'env-var',
      },
      'dev-mode mock pipeline active — returning canned fixture, no LLM/Signa/WhoisJSON calls made'
    )
    return mock
  }

  // Build user-provided proposals from candidateNames. These bypass the LLM
  // generation step but go through the same trademark/domain enrichment. The
  // synthesis LLM receives them with a "Source: user-provided" tag and writes
  // fresh style + rationale; the server then sets source authoritatively.
  const userCandidateNames = (req.candidateNames ?? []).map(normalizeCandidateName).filter(Boolean)
  const userProposals: CandidateProposal[] = userCandidateNames.map((name) => ({
    name,
    style: 'compound' as const, // placeholder; synthesis LLM re-classifies
    rationale: 'Founder-provided candidate.',
  }))

  // Step 1: candidate generation and Nice class inference run in parallel.
  // Both depend only on the brief, neither depends on the other, and
  // inference is cheap (~500ms) so the merged latency is dominated by
  // generateCandidates. inferNiceClass never throws — it falls back to 42.
  let proposals: CandidateProposal[]
  let filteredCandidates: import('./types').RejectedCandidate[]
  let niceClassResult: NiceClassResult
  try {
    const [genRes, ncRes] = await Promise.all([
      generateCandidates(reqWithTlds, {
        requestId,
        excludeNames: userCandidateNames,
        avoidNames: req.avoidNames,
      }),
      inferNiceClass(reqWithTlds, { requestId }),
    ])
    proposals = genRes.proposals
    filteredCandidates = genRes.filteredCandidates
    niceClassResult = ncRes
  } catch (err) {
    throw tagStage('generate-candidates', err)
  }

  // Merge: user-provided first so they're evaluated prominently, then generated
  // alternatives. Deduplicate case-insensitively so an LLM-generated name that
  // matches a user-provided name is dropped (user's version takes precedence).
  const seenNames = new Set<string>()
  const allProposals: CandidateProposal[] = []
  for (const p of [...userProposals, ...proposals]) {
    const key = p.name.toLowerCase()
    if (seenNames.has(key)) continue
    seenNames.add(key)
    allProposals.push(p)
  }
  const niceClass = niceClassResult.value
  logger.info(
    { requestId, niceClass, niceClassConfidence: niceClassResult.confidence },
    'inferred Nice class for trademark search'
  )

  // Telemetry: warn if the LLM's style mix ignores the brief's personality.
  // Use the generated proposals only — user-provided names have placeholder styles.
  validateStyleDistribution(req.personality, proposals)

  logProviderUsage({
    requestId,
    provider: 'signa',
    calls: allProposals.length,
    notes: 'one search per candidate',
  })
  if (await isFlagEnabled(EUIPO_CROSS_CHECK_FLAG, { key: requestId }, false)) {
    if (shouldQueryEuipo(req.geography)) {
      logProviderUsage({
        requestId,
        provider: 'euipo-direct',
        calls: allProposals.length,
        notes: 'parallel cross-check via LD flag',
      })
    }
  }
  logProviderUsage({
    requestId,
    provider: 'dns-lookup',
    calls: allProposals.length * tlds.length,
    notes: '3-layer aggregation (DNS+RDAP+WhoisJSON) per candidate × tld',
  })

  let trademarkMap: Map<string, TrademarkCheckResult> = new Map()
  let domainMap: Map<string, import('./types').DomainAvailability> = new Map()

  // Run trademark (Signa, optionally + EUIPO via LD flag + geography gating)
  // and domain checks in parallel — independent I/O, fail open on either
  const [trademarkResult, domainResult] = await Promise.allSettled([
    checkAllTrademarksWithCrossSource(allProposals, niceClass, req.geography, requestId),
    checkAllDomains(allProposals, tlds),
  ])

  if (trademarkResult.status === 'fulfilled') {
    trademarkMap = trademarkResult.value
  } else {
    logger.warn(
      { requestId, ...upstreamFields(trademarkResult.reason) },
      'trademark verification failed — degrading to uncertain'
    )
  }

  if (domainResult.status === 'fulfilled') {
    domainMap = domainResult.value
  } else {
    logger.warn(
      { requestId, ...upstreamFields(domainResult.reason) },
      'domain verification failed — degrading to uncertain'
    )
  }

  if (trademarkResult.status === 'rejected' && domainResult.status === 'rejected') {
    throw tagStage(
      'trademark-verification',
      new Error(
        'Both trademark and domain verification failed. Report cannot be generated without research data.'
      )
    )
  }

  const verified: VerifiedCandidate[] = allProposals.map((p) => ({
    ...p,
    trademark: trademarkMap.get(p.name) ?? {
      candidateName: p.name,
      risk: 'uncertain' as const,
      notes: TRADEMARK_UNAVAILABLE_NOTES,
      sources: [],
      conflicts: [],
    },
    domains: domainMap.get(p.name) ?? {
      tlds: Object.fromEntries(tlds.map((tld) => [tld, 'uncertain' as const])),
      alternates: [],
    },
  }))

  // Compute provider-confidence summary before synthesis so we can attach
  // a caveat when sources were degraded. DNS-only checks (rdap=null,
  // registrar=null) are weak — we warn when >50% of checks fall into this.
  const signaUnavailable = !process.env.SIGNA_API_KEY || trademarkResult.status === 'rejected'
  let dnsOnlyChecks = 0
  let totalDomainChecks = 0
  for (const availability of domainMap.values()) {
    if (!availability.tldSignals) continue
    for (const sig of Object.values(availability.tldSignals)) {
      totalDomainChecks++
      if (sig.rdap === null && sig.registrar === null) dnsOnlyChecks++
    }
  }
  const domainConfidenceLow = totalDomainChecks > 0 && dnsOnlyChecks / totalDomainChecks > 0.5

  try {
    const report = await synthesiseReport(reqWithTlds, verified, {
      requestId,
      niceClassConfidence: niceClassResult.confidence,
      rejectedCandidates: filteredCandidates,
      candidateNames: userCandidateNames.length > 0 ? userCandidateNames : undefined,
      avoidNames: req.avoidNames,
    })

    report.schemaVersion = 2

    const caveats: string[] = []
    if (signaUnavailable) caveats.push('Trademark screening was unavailable for this run.')
    if (domainConfidenceLow)
      caveats.push(
        'Most domain checks relied on DNS-only signals; registry and registrar sources were unavailable.'
      )
    report.providerCaveat =
      caveats.length > 0
        ? `Some data sources were unavailable during this run — readiness signals may be lower-confidence. ${caveats.join(' ')} Verify shortlisted names directly before committing.`
        : null

    return report
  } catch (err) {
    throw tagStage('synthesise-report', err)
  }
}
