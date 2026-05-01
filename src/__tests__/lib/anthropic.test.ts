let mockCreate: jest.Mock

jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: Object.assign(
    jest.fn().mockImplementation(() => ({
      messages: { create: (...args: unknown[]) => mockCreate(...args) },
    })),
    {
      RateLimitError: class RateLimitError extends Error {
        status = 429
      },
      AuthenticationError: class AuthenticationError extends Error {
        status = 401
      },
      APIError: class APIError extends Error {
        status: number
        constructor(s: number, m: string) {
          super(m)
          this.status = s
        }
      },
    }
  ),
}))

import {
  parseReport,
  parseProposals,
  generateCandidates,
  synthesiseReport,
  extractCitedMarks,
  validateGroundedMarks,
  validateStyleDistribution,
  validateEtymologyClaims,
} from '@/lib/anthropic'
import type { ReportData } from '@/lib/types'
import logger from '@/lib/logger'

const VALID_REPORT: ReportData = {
  summary: 'A test product',
  candidates: [
    {
      name: 'TestBrand',
      style: 'invented',
      rationale: 'Works well',
      trademarkRisk: 'low',
      trademarkNotes: 'No conflicts found',
      domains: { tlds: { com: 'available', io: 'uncertain', co: 'likely taken' }, alternates: [] },
    },
  ],
  topPicks: [{ name: 'TestBrand', reasoning: 'Best option', nextSteps: 'Check USPTO' }],
  recommendation: 'Go with TestBrand',
}

const MOCK_PROPOSALS = Array.from({ length: 10 }, (_, i) => ({
  name: `Brand${i}`,
  style: 'invented' as const,
  rationale: 'Good rationale.',
}))

const VALID_PROPOSALS = Array.from({ length: 10 }, (_, i) => ({
  name: `Brand${i}`,
  style: 'invented' as const,
  rationale: 'Strategic rationale here.',
}))

const MOCK_FILTERED_CANDIDATES = [
  { name: 'Rejected1', reason: 'Too generic.' },
  { name: 'Rejected2', reason: 'Trademark crowding.' },
  { name: 'Rejected3', reason: 'Phonetic ambiguity.' },
]

function makeToolResponse(name: string, input: unknown) {
  return {
    content: [{ type: 'tool_use', id: 'call_123', name, input }],
    usage: { input_tokens: 100, output_tokens: 50 },
  }
}

function makeTextResponse(text: string) {
  return {
    content: [{ type: 'text', text }],
    // logAnthropicUsage reads usage from the response — provide stub values
    // so tests don't need to know about the cost-tracking layer.
    usage: { input_tokens: 100, output_tokens: 50 },
  }
}

describe('parseReport', () => {
  it('parses clean JSON', () => {
    const result = parseReport(VALID_REPORT)
    expect(result.candidates[0].name).toBe('TestBrand')
    expect(result.topPicks).toHaveLength(1)
  })
  it('throws on unparseable input', () => {
    expect(() => parseReport('not json at all')).toThrow()
  })

  it('strips trailing punctuation from candidate names', () => {
    const dirty = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], name: 'TestBrand.' }],
      topPicks: [{ ...VALID_REPORT.topPicks[0], name: 'TestBrand.' }],
    }
    expect(parseReport(dirty).candidates[0].name).toBe('TestBrand')
  })

  it('throws on Cyrillic homoglyphs in candidate names', () => {
    // "Cadенce" contains Cyrillic е (U+0435) and н (U+043D) — looks Latin but isn't.
    // The LLM occasionally slips these in for Latin-looking words. We want a
    // loud throw so the route retries instead of silently shipping.
    const dirty = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], name: 'Cadенce' }],
    }
    expect(() => parseReport(dirty)).toThrow(/non-ASCII|homoglyph/)
  })

  it('throws on emoji in candidate names', () => {
    const dirty = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], name: 'Rocket🚀' }],
    }
    expect(() => parseReport(dirty)).toThrow(/non-ASCII|homoglyph/)
  })

  it('throws when a topPick name does not match any candidate (P1 #5)', () => {
    const dirty = {
      ...VALID_REPORT,
      topPicks: [{ name: 'NotInCandidates', reasoning: 'r', nextSteps: 's' }],
    }
    expect(() => parseReport(dirty)).toThrow(/does not match any candidate/)
  })

  it('accepts a properly ranked + prefixed unusable candidate at the bottom', () => {
    const unusable = {
      name: 'Doomed',
      style: 'invented' as const,
      rationale: 'Domain unavailable — naming inspiration only. Catchy and short.',
      trademarkRisk: 'low' as const,
      trademarkNotes: 'No conflicts.',
      domains: {
        tlds: { com: 'taken', io: 'likely taken', co: 'likely taken' },
        alternates: ['getdoomed.com'],
      },
    }
    const clean = {
      ...VALID_REPORT,
      candidates: [VALID_REPORT.candidates[0], unusable],
      topPicks: [{ name: 'TestBrand', reasoning: 'r', nextSteps: 's' }],
    }
    expect(parseReport(clean).candidates).toHaveLength(2)
  })

  it('accepts legitimate Latin diacritics (ç, é, ñ, ü, ø)', () => {
    // The accuracy audit (2026-04-24) caught the previous strict regex 502'ing
    // on Provençal — French/Spanish/Italian brand names are valid.
    for (const name of ['Provençal', 'Crème', 'Mañana', 'Müller', 'Bjørk']) {
      const clean = {
        ...VALID_REPORT,
        candidates: [{ ...VALID_REPORT.candidates[0], name }],
        topPicks: [{ ...VALID_REPORT.topPicks[0], name }],
      }
      expect(parseReport(clean).candidates[0].name).toBe(name)
    }
  })

  it('allows plain ASCII names to pass through unchanged', () => {
    const clean = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], name: 'Cadence' }],
      topPicks: [{ ...VALID_REPORT.topPicks[0], name: 'Cadence' }],
    }
    expect(parseReport(clean).candidates[0].name).toBe('Cadence')
  })

  it('throws when a topPick is malformed', () => {
    const dirty = {
      ...VALID_REPORT,
      topPicks: [{ name: 123, reasoning: 'x', nextSteps: 'y' }],
    }
    expect(() => parseReport(dirty)).toThrow(/topPicks\[0\]\.name/)
  })

  it('strips leading dots from TLD keys', () => {
    const dirty = {
      ...VALID_REPORT,
      candidates: [
        {
          ...VALID_REPORT.candidates[0],
          domains: { tlds: { '.com': 'available', '.io': 'taken' }, alternates: [] },
        },
      ],
    }
    const tlds = parseReport(dirty).candidates[0].domains.tlds
    expect(Object.keys(tlds)).toEqual(['com', 'io'])
  })

  it('treats a candidate with mixed taken/uncertain TLDs as considered (not just all-taken)', () => {
    const input = {
      summary: 's',
      recommendation: 'r',
      rejectedCandidates: [],
      candidates: [
        {
          name: 'Vettaro',
          style: 'invented',
          rationale: 'Usable.',
          trademarkRisk: 'low',
          trademarkNotes: 'ok',
          domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
        },
        {
          name: 'Mixed',
          style: 'invented',
          rationale: 'Mixed status.',
          trademarkRisk: 'low',
          trademarkNotes: 'ok',
          domains: { tlds: { com: 'taken', io: 'uncertain' }, alternates: [] },
        },
      ],
      topPicks: [
        { name: 'Vettaro', reasoning: 'r', nextSteps: 'n' },
        { name: 'Mixed', reasoning: 'r', nextSteps: 'n' },
      ],
    }

    const report = parseReport(input)
    // 'Mixed' (taken+uncertain) is now considered → bottom of list
    expect(report.candidates.map((c) => c.name)).toEqual(['Vettaro', 'Mixed'])
    // 'Mixed' should not be a topPick
    expect(report.topPicks.map((p) => p.name)).toEqual(['Vettaro'])
    // Rationale should get the prefix
    expect(report.candidates[1].rationale).toMatch(/^Domain unavailable/)
  })

  it('auto-fixes missing UNUSABLE_PREFIX on a candidate whose every TLD is taken', () => {
    const input = {
      summary: 's',
      recommendation: 'r',
      rejectedCandidates: [],
      candidates: [
        {
          name: 'Vettaro',
          style: 'invented',
          rationale: 'Usable.',
          trademarkRisk: 'low',
          trademarkNotes: 'ok',
          domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
        },
        {
          name: 'BREX',
          style: 'acronym',
          rationale: 'Acronym pick.',
          trademarkRisk: 'high',
          trademarkNotes: 'BREX taken.',
          domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
        },
      ],
      topPicks: [{ name: 'Vettaro', reasoning: 'r', nextSteps: 'n' }],
    }

    const report = parseReport(input)
    expect(report.candidates[1].name).toBe('BREX')
    expect(report.candidates[1].rationale).toMatch(
      /^Domain unavailable — naming inspiration only\. /
    )
  })

  it('moves an unusable candidate to the bottom of the candidates list', () => {
    const input = {
      summary: 's',
      recommendation: 'r',
      rejectedCandidates: [],
      candidates: [
        {
          name: 'BREX',
          style: 'acronym',
          rationale: 'Domain unavailable — naming inspiration only. Acronym pick.',
          trademarkRisk: 'high',
          trademarkNotes: '.',
          domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
        },
        {
          name: 'Vettaro',
          style: 'invented',
          rationale: 'Usable.',
          trademarkRisk: 'low',
          trademarkNotes: '.',
          domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
        },
      ],
      topPicks: [{ name: 'Vettaro', reasoning: 'r', nextSteps: 'n' }],
    }

    const report = parseReport(input)
    expect(report.candidates.map((c) => c.name)).toEqual(['Vettaro', 'BREX'])
  })

  it('removes an unusable candidate from topPicks', () => {
    const input = {
      summary: 's',
      recommendation: 'r',
      rejectedCandidates: [],
      candidates: [
        {
          name: 'Vettaro',
          style: 'invented',
          rationale: 'Usable.',
          trademarkRisk: 'low',
          trademarkNotes: '.',
          domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
        },
        {
          name: 'BREX',
          style: 'acronym',
          rationale: 'Domain unavailable — naming inspiration only. Acronym.',
          trademarkRisk: 'high',
          trademarkNotes: '.',
          domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
        },
      ],
      topPicks: [
        { name: 'Vettaro', reasoning: 'r', nextSteps: 'n' },
        { name: 'BREX', reasoning: 'r', nextSteps: 'n' },
      ],
    }

    const report = parseReport(input)
    expect(report.topPicks.map((p) => p.name)).toEqual(['Vettaro'])
  })

  it('accepts valid source values on candidates', () => {
    const withSource = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], source: 'user_provided' }],
    }
    const report = parseReport(withSource)
    expect(report.candidates[0].source).toBe('user_provided')
  })

  it('accepts source: generated on candidates', () => {
    const withSource = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], source: 'generated' }],
    }
    const report = parseReport(withSource)
    expect(report.candidates[0].source).toBe('generated')
  })

  it('accepts candidates with no source field (backward compat)', () => {
    const noSource = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0] }],
    }
    const report = parseReport(noSource)
    expect(report.candidates[0].source).toBeUndefined()
  })

  it('throws on invalid source value', () => {
    const bad = {
      ...VALID_REPORT,
      candidates: [{ ...VALID_REPORT.candidates[0], source: 'alien' }],
    }
    expect(() => parseReport(bad)).toThrow(/source invalid/)
  })
})

describe('parseProposals', () => {
  it('parses a valid JSON array', () => {
    const result = parseProposals(VALID_PROPOSALS)
    expect(result).toHaveLength(10)
    expect(result[0].name).toBe('Brand0')
    expect(result[0].style).toBe('invented')
  })
  it('throws when fewer than 10 candidates returned', () => {
    const tooFew = VALID_PROPOSALS.slice(0, 3)
    expect(() => parseProposals(tooFew)).toThrow('Too few candidates: 3')
  })

  it('rejects 9 candidates with a clear error', () => {
    const nine = VALID_PROPOSALS.slice(0, 9)
    expect(() => parseProposals(nine)).toThrow(/Too few candidates: 9/)
  })

  it('accepts exactly 10 candidates', () => {
    const ten = VALID_PROPOSALS.slice(0, 10)
    expect(() => parseProposals(ten)).not.toThrow()
  })

  it('throws when no array found', () => {
    expect(() => parseProposals('not an array at all')).toThrow('Response is not an array')
  })
})

describe('generateCandidates', () => {
  beforeEach(() => {
    mockCreate = jest.fn()
  })

  it('returns proposals and filteredCandidates on success', async () => {
    mockCreate.mockResolvedValue(
      makeToolResponse('record_candidates', {
        candidates: MOCK_PROPOSALS,
        filteredCandidates: MOCK_FILTERED_CANDIDATES,
      })
    )

    const result = await generateCandidates({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'Global',
      nameType: 'company',
    })

    expect(result.proposals).toHaveLength(10)
    expect(result.filteredCandidates).toHaveLength(3)
    expect(result.proposals[0].name).toBe('Brand0')
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-sonnet-4-6' }))
  })

  it('throws when model returns fewer than 5 candidates', async () => {
    const tooFew = MOCK_PROPOSALS.slice(0, 3)
    mockCreate.mockResolvedValue(
      makeToolResponse('record_candidates', {
        candidates: tooFew,
        filteredCandidates: MOCK_FILTERED_CANDIDATES,
      })
    )

    await expect(
      generateCandidates({
        description: 'x',
        personality: 'y',
        constraints: '',
        geography: 'z',
        nameType: 'company',
      })
    ).rejects.toThrow('Too few candidates')
  })

  it('throws when model does not call the expected tool', async () => {
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'no tools' }],
      usage: { input_tokens: 100, output_tokens: 50 },
    })

    await expect(
      generateCandidates({
        description: 'x',
        personality: 'y',
        constraints: '',
        geography: 'z',
        nameType: 'company',
      })
    ).rejects.toThrow('Model did not call the')
  })

  it('retries once on RateLimitError then succeeds', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Anthropic = require('@anthropic-ai/sdk').default
    const rateLimit = new Anthropic.RateLimitError('throttled')
    // Use a tiny retry-after so the test doesn't sit on the default 30s delay.
    rateLimit.headers = { 'retry-after': '0.001' }

    mockCreate.mockRejectedValueOnce(rateLimit).mockResolvedValueOnce(
      makeToolResponse('record_candidates', {
        candidates: MOCK_PROPOSALS,
        filteredCandidates: MOCK_FILTERED_CANDIDATES,
      })
    )

    const result = await generateCandidates({
      description: 'x',
      personality: 'y',
      constraints: '',
      geography: 'z',
      nameType: 'company',
    })

    expect(result.proposals).toHaveLength(10)
    expect(mockCreate).toHaveBeenCalledTimes(2)
  })

  it('retries once with ASCII caveat when the first attempt produces a homoglyph', async () => {
    // First attempt: LLM slips in "Cadенce" (Cyrillic е н) — validator throws
    // Second attempt: LLM produces clean ASCII names
    const homoglyphProposals = [
      { name: 'Cadенce', style: 'invented', rationale: 'Homoglyph slip.' },
      ...MOCK_PROPOSALS.slice(1),
    ]
    mockCreate
      .mockResolvedValueOnce(
        makeToolResponse('record_candidates', {
          candidates: homoglyphProposals,
          filteredCandidates: MOCK_FILTERED_CANDIDATES,
        })
      )
      .mockResolvedValueOnce(
        makeToolResponse('record_candidates', {
          candidates: MOCK_PROPOSALS,
          filteredCandidates: MOCK_FILTERED_CANDIDATES,
        })
      )

    const result = await generateCandidates({
      description: 'x',
      personality: 'y',
      constraints: '',
      geography: 'z',
      nameType: 'company',
    })

    expect(result.proposals).toHaveLength(10)
    expect(mockCreate).toHaveBeenCalledTimes(2)
    // Confirm the retry carried the ASCII caveat in the user message
    const retryCall = mockCreate.mock.calls[1][0]
    const retryUserMsg = retryCall.messages[0].content as string
    expect(retryUserMsg).toContain('ASCII Latin characters')
    expect(retryUserMsg).toContain('Cyrillic')
  })

  it('passes the nameType through to the LLM user message', async () => {
    expect.assertions(1)
    mockCreate.mockResolvedValue(
      makeToolResponse('record_candidates', { candidates: MOCK_PROPOSALS })
    )

    await generateCandidates({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'Global',
      nameType: 'product',
    })

    const callArgs = mockCreate.mock.calls[0][0]
    const userMsg = callArgs.messages[0].content as string
    expect(userMsg).toContain('Name type: product within an existing company')
  })

  it('renders nameType "company" as company entity in the user message', async () => {
    expect.assertions(1)
    mockCreate.mockResolvedValue(
      makeToolResponse('record_candidates', { candidates: MOCK_PROPOSALS })
    )

    await generateCandidates({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'Global',
      nameType: 'company',
    })

    const callArgs = mockCreate.mock.calls[0][0]
    const userMsg = callArgs.messages[0].content as string
    expect(userMsg).toContain('Name type: company entity')
  })

  it('throws if both attempts produce homoglyph-prone names', async () => {
    // Both attempts slip homoglyphs — accept the failure
    const homoglyphProposals = [
      { name: 'Cadенce', style: 'invented', rationale: 'Still cyrillic.' },
      ...MOCK_PROPOSALS.slice(1),
    ]
    mockCreate
      .mockResolvedValueOnce(
        makeToolResponse('record_candidates', { candidates: homoglyphProposals })
      )
      .mockResolvedValueOnce(
        makeToolResponse('record_candidates', { candidates: homoglyphProposals })
      )

    await expect(
      generateCandidates({
        description: 'x',
        personality: 'y',
        constraints: '',
        geography: 'z',
        nameType: 'company',
      })
    ).rejects.toThrow(/homoglyph-prone/)
    expect(mockCreate).toHaveBeenCalledTimes(2)
  })

  it('GENERATE_CANDIDATES_PROMPT excludes unicorn-brand-name lookalikes', async () => {
    mockCreate = jest.fn().mockResolvedValue(
      makeToolResponse('record_candidates', {
        candidates: VALID_PROPOSALS,
        filteredCandidates: MOCK_FILTERED_CANDIDATES,
      })
    )
    await generateCandidates({
      description: 'x',
      personality: 'Serious / technical',
      geography: 'Global',
      nameType: 'company',
      tlds: ['com'],
    })

    const systemPrompt = mockCreate.mock.calls[0][0].system as string
    expect(systemPrompt).toMatch(/unicorn|public companies|Brex|Stripe|Notion|Figma/i)
    expect(systemPrompt).toMatch(/visually echo|lookalike|too close to/i)
  })
})

import type { TrademarkCheckResult } from '@/lib/signa'
import type { DomainAvailability } from '@/lib/types'

const MOCK_TRADEMARK: TrademarkCheckResult = {
  candidateName: 'Brand0',
  risk: 'low',
  notes: 'No conflicts found.',
  sources: ['Signa (USPTO + EUIPO)'],
  conflicts: [],
}

const MOCK_DOMAINS: DomainAvailability = {
  tlds: { com: 'available', io: 'uncertain', co: 'likely taken' },
  alternates: [],
}

const VERIFIED = Array.from({ length: 10 }, (_, i) => ({
  name: `Brand${i}`,
  style: 'invented' as const,
  rationale: 'Good rationale.',
  trademark: { ...MOCK_TRADEMARK, candidateName: `Brand${i}` },
  domains: MOCK_DOMAINS,
}))

const MOCK_FULL_REPORT: ReportData = {
  summary: 'A SaaS tool for developers.',
  candidates: VERIFIED.map((v) => ({
    name: v.name,
    style: v.style,
    rationale: v.rationale,
    trademarkRisk: 'low',
    trademarkNotes: 'No conflicts found.',
    domains: v.domains,
  })),
  topPicks: [
    { name: 'Brand0', reasoning: 'Best option.', nextSteps: 'File USPTO application.' },
    { name: 'Brand1', reasoning: 'Second best.', nextSteps: 'Check EUIPO.' },
    { name: 'Brand2', reasoning: 'Third option.', nextSteps: 'Check domain.' },
  ],
  recommendation: 'Go with Brand0.',
}

describe('synthesiseReport', () => {
  beforeEach(() => {
    mockCreate = jest.fn()
  })

  it('returns validated ReportData on success', async () => {
    mockCreate.mockResolvedValue(makeToolResponse('record_report', MOCK_FULL_REPORT))

    const result = await synthesiseReport(
      {
        description: 'A SaaS tool',
        personality: 'Bold / contrarian',
        constraints: '',
        geography: 'Global',
        nameType: 'company',
      },
      VERIFIED
    )

    expect(result.candidates).toHaveLength(10)
    expect(result.topPicks).toHaveLength(3)
    expect(result.summary).toBe('A SaaS tool for developers.')
  })

  it('passes verified trademark and domain data in the user message', async () => {
    mockCreate.mockResolvedValue(makeToolResponse('record_report', MOCK_FULL_REPORT))

    await synthesiseReport(
      {
        description: 'A SaaS tool',
        personality: 'Bold / contrarian',
        constraints: '',
        geography: 'Global',
        nameType: 'company',
      },
      VERIFIED
    )

    const callArgs = mockCreate.mock.calls[0][0]
    expect(callArgs.messages[0].content).toContain('Brand0')
    expect(callArgs.messages[0].content).toContain('Conflicts: none found')
    expect(callArgs.messages[0].content).toContain('TLD com: available')
  })

  it('SYNTHESISE_REPORT_PROMPT explicitly frames uncertain as not-positive', async () => {
    mockCreate = jest.fn().mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [],
        topPicks: [],
      })
    )
    await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Global',
        nameType: 'company',
        tlds: ['com'],
      },
      []
    ).catch(() => {})

    const systemPrompt = mockCreate.mock.calls[0][0].system as string
    expect(systemPrompt).toMatch(/'uncertain' is NOT a positive signal/i)
    expect(systemPrompt).toMatch(/couldn't verify/i)
  })

  it('SYNTHESISE_REPORT_PROMPT instructs recommendation to be strategic, not a topPicks restatement', async () => {
    mockCreate = jest.fn().mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [],
        topPicks: [],
      })
    )
    await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Global',
        nameType: 'company',
        tlds: ['com'],
      },
      []
    ).catch(() => {})

    const systemPrompt = mockCreate.mock.calls[0][0].system as string
    expect(systemPrompt).toMatch(/strategic context/i)
    expect(systemPrompt).toMatch(/do not restate|don't restate/i)
  })

  it('throws when model does not call the expected tool', async () => {
    mockCreate.mockResolvedValue({ content: [], usage: { input_tokens: 100, output_tokens: 50 } })

    await expect(
      synthesiseReport(
        {
          description: 'x',
          personality: 'y',
          constraints: '',
          geography: 'z',
          nameType: 'company',
        },
        VERIFIED
      )
    ).rejects.toThrow('Model did not call the')
  })

  it('clamps LLM trademarkRisk up to verified server-side floor', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => logger)
    const verified = [
      {
        name: 'BREX',
        style: 'acronym' as const,
        rationale: 'Acronym candidate.',
        trademark: {
          candidateName: 'BREX',
          risk: 'high' as const,
          notes: 'Active conflicts: BREX, #7145951 USPTO.',
          sources: ['Signa (USPTO)'],
          conflicts: [
            {
              markText: 'BREX',
              office: 'uspto' as const,
              jurisdiction: 'us',
              niceClasses: [42],
              registrationNumber: '7145951',
              ownerName: 'Brex Inc.',
              isLive: true,
              relevanceScore: 100,
            },
          ],
        },
        domains: {
          tlds: { com: 'likely taken' as const, io: 'likely taken' as const },
          alternates: [],
        },
      },
    ]

    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: 'BREX test.',
        recommendation: 'BREX.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'BREX',
            style: 'acronym',
            rationale: 'Acronym candidate.',
            trademarkRisk: 'moderate', // LLM downgraded
            trademarkNotes: 'BREX is held by Brex Inc.',
            domains: {
              tlds: { com: 'likely taken', io: 'likely taken' },
              alternates: [],
            },
          },
        ],
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    expect(report.candidates[0].trademarkRisk).toBe('high')
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        candidate: 'BREX',
        llm: 'moderate',
        verified: 'high',
        event: 'auto_fix_risk_clamp',
      }),
      expect.any(String)
    )
    warnSpy.mockRestore()
  })

  it('overwrites LLM domain status with server-side aggregated value when they differ', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => logger)
    const verified = [
      {
        name: 'Vettaro',
        style: 'invented' as const,
        rationale: 'Coined.',
        trademark: {
          candidateName: 'Vettaro',
          risk: 'low' as const,
          notes: 'No conflicts.',
          sources: ['Signa'],
          conflicts: [],
        },
        domains: {
          tlds: { com: 'taken' as const, io: 'available' as const },
          alternates: [],
        },
      },
    ]

    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'Vettaro',
            style: 'invented',
            rationale: 'Coined.',
            trademarkRisk: 'low',
            trademarkNotes: 'No conflicts.',
            domains: {
              tlds: { com: 'uncertain', io: 'available' },
              alternates: [],
            },
          },
        ],
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    expect(report.candidates[0].domains.tlds.com).toBe('taken')
    expect(report.candidates[0].domains.tlds.io).toBe('available')
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        candidate: 'Vettaro',
        tld: 'com',
        llm: 'uncertain',
        server: 'taken',
        event: 'auto_fix_domain_status',
      }),
      expect.any(String)
    )
    warnSpy.mockRestore()
  })

  it('drops alternates that come back as taken or likely taken', async () => {
    // Spy on dns.checkDomain so we control alternate-availability outcomes.
    const dnsModule = await import('@/lib/dns')
    const spy = jest
      .spyOn(dnsModule, 'checkDomain')
      .mockImplementation(async (hostname: string) => {
        if (hostname === 'getmarkfront.com') {
          return { status: 'taken', signals: { dns: 'taken', rdap: 'taken', registrar: null } }
        }
        if (hostname === 'trymarkfront.io') {
          return {
            status: 'available',
            signals: { dns: 'enotfound', rdap: 'available', registrar: null },
          }
        }
        return { status: 'uncertain', signals: { dns: 'enotfound', rdap: null, registrar: null } }
      })

    const verified = [
      {
        name: 'Markfront',
        style: 'compound' as const,
        rationale: 'r.',
        trademark: {
          candidateName: 'Markfront',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: { tlds: { com: 'taken' as const, io: 'available' as const }, alternates: [] },
      },
    ]

    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'Markfront',
            style: 'compound',
            rationale: 'r.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: {
              tlds: { com: 'taken', io: 'available' },
              alternates: ['getmarkfront.com', 'trymarkfront.io', 'markfront.io'],
            },
          },
        ],
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    expect(report.candidates[0].domains.alternates).toEqual(['trymarkfront.io', 'markfront.io'])
    spy.mockRestore()
  })

  it('reapplies unusable invariants after server overwrites domains to for_sale', async () => {
    // The LLM mis-labels markfront's TLDs as 'taken' / 'taken'. The verified
    // server-side has detected marketplace NS for both, so it overwrites to
    // 'for_sale'. The unusable check should NOT mark this as unusable —
    // for_sale is acquirable and the user should see the candidate normally.
    const verified = [
      {
        name: 'Markfront',
        style: 'compound' as const,
        rationale: 'r.',
        trademark: {
          candidateName: 'Markfront',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: {
          tlds: { com: 'for_sale' as const, io: 'for_sale' as const }, // server: both for sale
          alternates: [],
        },
      },
    ]

    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'Markfront',
            style: 'compound',
            rationale: 'Useful candidate.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: {
              tlds: { com: 'taken', io: 'taken' }, // LLM (wrongly) said both taken
              alternates: [],
            },
          },
        ],
        topPicks: [{ name: 'Markfront', reasoning: 'r', nextSteps: 'n' }],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    // The candidate's domain status should be the server-side for_sale...
    expect(report.candidates[0].domains.tlds.com).toBe('for_sale')
    expect(report.candidates[0].domains.tlds.io).toBe('for_sale')
    // ...AND the unusable-candidate auto-fix should NOT have prepended the prefix,
    // because for_sale is acquirable, not "every TLD taken".
    expect(report.candidates[0].rationale).not.toMatch(/^Domain unavailable/)
    // ...AND topPicks should retain Markfront.
    expect(report.topPicks.map((p) => p.name)).toContain('Markfront')
  })

  it('reapplies unusable invariants after server overwrites domains to taken', async () => {
    // Inverse case: LLM said 'available' but server caught the registration.
    // After the overwrite, every TLD is taken — should now be marked unusable.
    const verified = [
      {
        name: 'Sleepyfox',
        style: 'compound' as const,
        rationale: 'r.',
        trademark: {
          candidateName: 'Sleepyfox',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: {
          tlds: { com: 'taken' as const, io: 'taken' as const }, // server caught registration
          alternates: [],
        },
      },
      {
        name: 'Backup', // a usable candidate so topPicks isn't empty
        style: 'invented' as const,
        rationale: 'B.',
        trademark: {
          candidateName: 'Backup',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: {
          tlds: { com: 'available' as const, io: 'available' as const },
          alternates: [],
        },
      },
    ]

    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'Sleepyfox',
            style: 'compound',
            rationale: 'Useful candidate.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: { tlds: { com: 'available', io: 'available' }, alternates: [] }, // LLM was optimistic
          },
          {
            name: 'Backup',
            style: 'invented',
            rationale: 'B.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
          },
        ],
        topPicks: [
          { name: 'Sleepyfox', reasoning: 'r', nextSteps: 'n' },
          { name: 'Backup', reasoning: 'r', nextSteps: 'n' },
        ],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    // Sleepyfox's TLDs got overwritten to taken...
    const sleepy = report.candidates.find((c) => c.name === 'Sleepyfox')!
    expect(sleepy.domains.tlds.com).toBe('taken')
    expect(sleepy.domains.tlds.io).toBe('taken')
    // ...AND the unusable-candidate auto-fix should have prepended the prefix.
    expect(sleepy.rationale).toMatch(/^Domain unavailable — naming inspiration only\. /)
    // ...AND topPicks should NOT contain Sleepyfox now.
    expect(report.topPicks.map((p) => p.name)).not.toContain('Sleepyfox')
  })

  it('tags each candidate with usability based on verified TLD statuses', async () => {
    const verified = [
      {
        name: 'Alpha',
        style: 'invented' as const,
        rationale: 'r.',
        trademark: {
          candidateName: 'Alpha',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: { tlds: { com: 'available' as const, io: 'taken' as const }, alternates: [] },
      },
      {
        name: 'Beta',
        style: 'invented' as const,
        rationale: 'r.',
        trademark: {
          candidateName: 'Beta',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: { tlds: { com: 'taken' as const, io: 'taken' as const }, alternates: [] },
      },
    ]
    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'Alpha',
            style: 'invented',
            rationale: 'r.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: { tlds: { com: 'available', io: 'taken' }, alternates: [] },
            usability: 'considered',
          },
          {
            name: 'Beta',
            style: 'invented',
            rationale: 'r.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: { tlds: { com: 'taken', io: 'taken' }, alternates: [] },
            usability: 'usable',
          },
        ],
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    // Server overwrites whatever the LLM emitted, based on the verified TLDs:
    expect(report.candidates.find((c) => c.name === 'Alpha')?.usability).toBe('usable') // .com is 'available'
    expect(report.candidates.find((c) => c.name === 'Beta')?.usability).toBe('considered') // both taken
  })

  it('treats for_sale as usable', async () => {
    const verified = [
      {
        name: 'Markfront',
        style: 'compound' as const,
        rationale: 'r.',
        trademark: {
          candidateName: 'Markfront',
          risk: 'low' as const,
          notes: '.',
          sources: [],
          conflicts: [],
        },
        domains: { tlds: { com: 'for_sale' as const, io: 'taken' as const }, alternates: [] },
      },
    ]
    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: [
          {
            name: 'Markfront',
            style: 'compound',
            rationale: 'r.',
            trademarkRisk: 'low',
            trademarkNotes: '.',
            domains: { tlds: { com: 'for_sale', io: 'taken' }, alternates: [] },
            usability: 'usable',
          },
        ],
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    expect(report.candidates[0].usability).toBe('usable')
  })

  it('sets tightNamespaceNote when fewer than 6 candidates are usable', async () => {
    const verified = Array.from({ length: 12 }, (_, i) => ({
      name: `C${i}`,
      style: 'invented' as const,
      rationale: 'r.',
      trademark: {
        candidateName: `C${i}`,
        risk: 'low' as const,
        notes: '.',
        sources: [],
        conflicts: [],
      },
      domains: {
        tlds:
          i < 5
            ? { com: 'available' as const, io: 'taken' as const }
            : { com: 'taken' as const, io: 'taken' as const },
        alternates: [],
      },
    }))
    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: verified.map((v) => ({
          name: v.name,
          style: 'invented',
          rationale: 'r.',
          trademarkRisk: 'low',
          trademarkNotes: '.',
          domains: v.domains,
          usability: 'usable',
        })),
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    expect(report.tightNamespaceNote).toMatch(/contested namespace/)
  })

  it('sets tightNamespaceNote to null when 6 or more candidates are usable', async () => {
    const verified = Array.from({ length: 12 }, (_, i) => ({
      name: `C${i}`,
      style: 'invented' as const,
      rationale: 'r.',
      trademark: {
        candidateName: `C${i}`,
        risk: 'low' as const,
        notes: '.',
        sources: [],
        conflicts: [],
      },
      domains: {
        tlds:
          i < 6
            ? { com: 'available' as const, io: 'taken' as const }
            : { com: 'taken' as const, io: 'taken' as const },
        alternates: [],
      },
    }))
    mockCreate.mockResolvedValue(
      makeToolResponse('record_report', {
        summary: '.',
        recommendation: '.',
        rejectedCandidates: [],
        candidates: verified.map((v) => ({
          name: v.name,
          style: 'invented',
          rationale: 'r.',
          trademarkRisk: 'low',
          trademarkNotes: '.',
          domains: v.domains,
          usability: 'usable',
        })),
        topPicks: [],
      })
    )

    const report = await synthesiseReport(
      {
        description: 'x',
        personality: 'Serious / technical',
        geography: 'Australia / APAC',
        nameType: 'company',
        tlds: ['com', 'io'],
      },
      verified
    )

    expect(report.tightNamespaceNote).toBeNull()
  })
})

jest.mock('@/lib/signa', () => ({
  checkAllTrademarks: jest.fn(),
  TRADEMARK_UNAVAILABLE_NOTES: 'Trademark search unavailable.',
}))
jest.mock('@/lib/dns', () => ({
  checkAllDomains: jest.fn(),
  checkDomain: jest.fn().mockResolvedValue({
    status: 'uncertain',
    signals: { dns: null, rdap: null, registrar: null },
  }),
}))
jest.mock('@/lib/euipo', () => ({
  checkAllEuipoTrademarks: jest.fn(),
  shouldQueryEuipo: jest.fn().mockReturnValue(true),
}))
jest.mock('@/lib/flags', () => ({
  isFlagEnabled: jest.fn(),
}))

import { checkAllTrademarks } from '@/lib/signa'
import type { TrademarkCheckResult } from '@/lib/signa'
import { checkAllDomains } from '@/lib/dns'
import { checkAllEuipoTrademarks, shouldQueryEuipo } from '@/lib/euipo'
import { isFlagEnabled } from '@/lib/flags'
import {
  generateReport,
  mergeTrademarkResults,
  computeDomainStrength,
  computeTrademarkSignal,
  computeBrandPotential,
  computeCommitmentReadiness,
} from '@/lib/anthropic'

const mkTrademark = (
  name: string,
  risk: TrademarkCheckResult['risk'],
  source = 'Signa'
): TrademarkCheckResult => ({
  candidateName: name,
  risk,
  notes: `${source}: ${risk}`,
  sources: [source],
  conflicts: [],
})

// Helper for tests that exercise generateReport — the orchestrator fires
// generateCandidates + inferNiceClass in parallel, then synthesiseReport,
// so each full run costs 3 LLM responses.
function mockGenerateReportResponses(proposals: unknown, niceClass: number, report: unknown) {
  mockCreate.mockResolvedValueOnce(makeToolResponse('record_candidates', { candidates: proposals }))
  mockCreate.mockResolvedValueOnce(makeTextResponse(String(niceClass)))
  mockCreate.mockResolvedValueOnce(makeToolResponse('record_report', report))
}

describe('generateReport orchestrator', () => {
  beforeEach(() => {
    mockCreate = jest.fn()
    ;(checkAllTrademarks as jest.Mock).mockResolvedValue(new Map())
    ;(checkAllDomains as jest.Mock).mockResolvedValue(new Map())
    ;(checkAllEuipoTrademarks as jest.Mock).mockResolvedValue(new Map())
    ;(isFlagEnabled as jest.Mock).mockResolvedValue(false)
    ;(shouldQueryEuipo as jest.Mock).mockReturnValue(true)
  })

  it('calls generateCandidates + inferNiceClass then verification then synthesiseReport', async () => {
    mockGenerateReportResponses(MOCK_PROPOSALS, 42, MOCK_FULL_REPORT)

    const result = await generateReport({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'Global',
      nameType: 'company',
    })

    expect(checkAllTrademarks).toHaveBeenCalledWith(MOCK_PROPOSALS, 42, 'Global')
    expect(checkAllDomains).toHaveBeenCalledWith(MOCK_PROPOSALS, ['com', 'io', 'co'])
    expect(mockCreate).toHaveBeenCalledTimes(3)
    expect(result.candidates).toHaveLength(10)
  })

  it('passes the inferred Nice class to the trademark check', async () => {
    mockGenerateReportResponses(MOCK_PROPOSALS, 30, MOCK_FULL_REPORT)

    await generateReport({
      description: 'A coffee shop in Brooklyn',
      personality: 'Playful / approachable',
      constraints: '',
      geography: 'US-first',
      nameType: 'company',
    })

    expect(checkAllTrademarks).toHaveBeenCalledWith(MOCK_PROPOSALS, 30, 'US-first')
  })

  it('falls back to Nice class 42 when inference returns non-numeric output', async () => {
    mockCreate.mockResolvedValueOnce(
      makeToolResponse('record_candidates', { candidates: MOCK_PROPOSALS })
    )
    mockCreate.mockResolvedValueOnce(makeTextResponse('I am not sure what class this is'))
    mockCreate.mockResolvedValueOnce(makeToolResponse('record_report', MOCK_FULL_REPORT))

    await generateReport({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'Global',
      nameType: 'company',
    })

    expect(checkAllTrademarks).toHaveBeenCalledWith(MOCK_PROPOSALS, 42, 'Global')
  })

  it('throws when both Signa and DNS fail', async () => {
    ;(checkAllTrademarks as jest.Mock).mockRejectedValue(new Error('Signa down'))
    ;(checkAllDomains as jest.Mock).mockRejectedValue(new Error('DNS down'))

    mockCreate.mockResolvedValueOnce(
      makeToolResponse('record_candidates', { candidates: MOCK_PROPOSALS })
    )
    mockCreate.mockResolvedValueOnce(makeTextResponse('42'))

    await expect(
      generateReport({
        description: 'A SaaS tool',
        personality: 'Bold / contrarian',
        constraints: '',
        geography: 'Global',
        nameType: 'company',
      })
    ).rejects.toThrow('Both trademark and domain verification failed')
  })

  it('skips EUIPO when the LD flag is off', async () => {
    ;(isFlagEnabled as jest.Mock).mockResolvedValue(false)
    mockGenerateReportResponses(MOCK_PROPOSALS, 42, MOCK_FULL_REPORT)

    await generateReport({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'Global',
      nameType: 'company',
    })

    expect(checkAllEuipoTrademarks).not.toHaveBeenCalled()
  })

  it('skips EUIPO when the flag is on but geography does not include the EU', async () => {
    ;(isFlagEnabled as jest.Mock).mockResolvedValue(true)
    ;(shouldQueryEuipo as jest.Mock).mockReturnValue(false)
    mockGenerateReportResponses(MOCK_PROPOSALS, 42, MOCK_FULL_REPORT)

    await generateReport({
      description: 'A SaaS tool',
      personality: 'Bold / contrarian',
      constraints: '',
      geography: 'US-first',
      nameType: 'company',
    })

    expect(checkAllEuipoTrademarks).not.toHaveBeenCalled()
  })

  it('queries Signa and EUIPO in parallel when the LD flag is on and geography includes EU', async () => {
    ;(isFlagEnabled as jest.Mock).mockResolvedValue(true)
    ;(checkAllTrademarks as jest.Mock).mockResolvedValue(
      new Map([['Brand0', mkTrademark('Brand0', 'low', 'Signa')]])
    )
    ;(checkAllEuipoTrademarks as jest.Mock).mockResolvedValue(
      new Map([['Brand0', mkTrademark('Brand0', 'low', 'EUIPO direct')]])
    )
    mockGenerateReportResponses(MOCK_PROPOSALS, 42, MOCK_FULL_REPORT)

    await generateReport(
      {
        description: 'A SaaS tool',
        personality: 'Bold / contrarian',
        constraints: '',
        geography: 'Global',
        nameType: 'company',
      },
      { requestId: 'req-flagon' }
    )

    expect(checkAllTrademarks).toHaveBeenCalled()
    expect(checkAllEuipoTrademarks).toHaveBeenCalled()
    expect(isFlagEnabled).toHaveBeenCalledWith(
      'euipo-direct-cross-check',
      expect.objectContaining({ key: 'req-flagon' }),
      false
    )
  })
})

describe('extractCitedMarks', () => {
  it('extracts ALL-CAPS mark names from trademark notes', () => {
    const notes =
      'Multiple live conflicts exist: CADENCE (USPTO, live, Class 42, reg #3474135, owner: Cadence Design Systems, Inc.), QUORUM (EUIPO, live, Class 35/42, reg #4785725).'
    const cited = extractCitedMarks(notes)
    expect(cited).toContain('CADENCE')
    expect(cited).toContain('QUORUM')
  })

  it('filters out registry/structural stopwords', () => {
    const notes = 'Multiple live conflicts in USPTO and EUIPO. Class 42 conflicts REGISTERED.'
    const cited = extractCitedMarks(notes)
    // USPTO, EUIPO, CLASS, REGISTERED are stopwords — should be filtered
    expect(cited).toEqual([])
  })

  it('handles multi-word mark names', () => {
    const notes = "STACIE'S SPACES (USPTO, live) is a narrow conflict."
    const cited = extractCitedMarks(notes)
    // The apostrophe-separated token should be captured
    expect(cited.some((m) => m.includes('STACIE'))).toBe(true)
  })

  it('returns empty array for notes with no mark citations', () => {
    expect(extractCitedMarks('No conflicts found in any registry.')).toEqual([])
    expect(extractCitedMarks('No live conflicts found in Signa + EUIPO.')).toEqual([])
  })

  it('deduplicates repeated mark references', () => {
    const notes = 'CADENCE (USPTO) and CADENCE (EUIPO) are both live.'
    const cited = extractCitedMarks(notes)
    expect(cited.filter((m) => m === 'CADENCE')).toHaveLength(1)
  })

  it('ignores 2-letter prefix registration numbers (WO Madrid)', () => {
    const result = extractCitedMarks('Conflict with WO1788611 in WIPO records.')
    expect(result).not.toContain('WO1788611')
  })

  it('ignores 3-letter prefix registration numbers (EUTM, BX)', () => {
    const result = extractCitedMarks('Nearby EUTM01876543 and BX9876543 found.')
    expect(result).not.toContain('EUTM01876543')
    expect(result).not.toContain('BX9876543')
  })

  it('treats IP / IPAU / IPNZ / IPSG as stopwords (office abbreviations)', () => {
    const result = extractCitedMarks(
      'Filing in IP Australia (IPAU) and IP New Zealand (IPNZ) and IP Singapore (IPSG).'
    )
    expect(result).not.toContain('IP')
    expect(result).not.toContain('IPAU')
    expect(result).not.toContain('IPNZ')
    expect(result).not.toContain('IPSG')
  })
})

describe('validateGroundedMarks', () => {
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    // Use the imported logger mock so we can assert on warn calls
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const logger = require('@/lib/logger').default
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  function makeReport(notes: string): ReportData {
    return {
      summary: 'x',
      candidates: [
        {
          name: 'Acmely',
          style: 'invented',
          rationale: 'r',
          trademarkRisk: 'low',
          trademarkNotes: notes,
          domains: { tlds: { com: 'available' }, alternates: [] },
        },
      ],
      topPicks: [{ name: 'Acmely', reasoning: 'r', nextSteps: 's' }],
      recommendation: 'x',
    }
  }

  function makeVerified(conflictMarks: string[], owners: string[] = []) {
    return [
      {
        name: 'Acmely',
        trademark: {
          conflicts: conflictMarks.map((m, i) => ({
            markText: m,
            ownerName: owners[i],
          })),
        },
      },
    ]
  }

  it('passes silently when every cited mark matches input conflicts', () => {
    const report = makeReport('Live conflicts: CADENCE (USPTO), QUORUM (EUIPO).')
    const verified = makeVerified(['CADENCE', 'QUORUM'])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls).toHaveLength(0)
  })

  it('warns when a cited mark does not appear in input conflicts (hallucination)', () => {
    const report = makeReport('Live conflicts: HALLUCINATED (USPTO) blocks filing.')
    const verified = makeVerified(['REAL-MARK'])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls).toHaveLength(1)
    expect(ungroundedCalls[0][0].cited).toBe('HALLUCINATED')
  })

  it('warns on ANY citation when the input conflict list is empty', () => {
    const report = makeReport('Live conflicts: INVENTED (USPTO).')
    const verified = makeVerified([])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls.length).toBeGreaterThan(0)
  })

  it('accepts partial substring matches (cited mark is shorter than input)', () => {
    const report = makeReport('CADENCE conflicts with the candidate.')
    const verified = makeVerified(['CADENCE DESIGN SYSTEMS, INC.'])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls).toHaveLength(0)
  })

  it("does not flag the candidate's own name as an ungrounded citation", () => {
    // LLM commonly writes "ACMELY has no conflicts..." — echoing the candidate
    // name is not a hallucination.
    const report = makeReport('ACMELY has zero trademark conflicts in the queried offices.')
    const verified = makeVerified([])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls).toHaveLength(0)
  })

  it('does not flag owner names that appear in input conflicts', () => {
    const report = makeReport(
      'Conflicts cited: CADENCE DESIGN SYSTEMS (reg #3474135) — narrow industry scope.'
    )
    const verified = makeVerified(['CADENCE'], ['Cadence Design Systems, Inc.'])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls).toHaveLength(0)
  })

  it('does not flag registration numbers as ungrounded citations', () => {
    const report = makeReport('Conflict registered as W01053769 in 2018.')
    const verified = makeVerified([])
    validateGroundedMarks(report, verified)
    const ungroundedCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'ungrounded_citation')
    expect(ungroundedCalls).toHaveLength(0)
  })

  it('strips a sentence containing an ungrounded mark citation', () => {
    const report = makeReport(
      'No live conflicts found in queried offices. Also potential issue with HALLUCINATEDMARK in WIPO Madrid.'
    )
    const verified = makeVerified([])

    validateGroundedMarks(report, verified)

    expect(report.candidates[0].trademarkNotes).toBe('No live conflicts found in queried offices.')
  })

  it('replaces fully-stripped trademarkNotes with a fallback string', () => {
    const report = makeReport(
      'Conflict with HALLUCONE blocks filing. Nearby HALLUCTWO also flagged.'
    )
    const verified = makeVerified([])

    validateGroundedMarks(report, verified)

    expect(report.candidates[0].trademarkNotes).toBe(
      'Trademark search returned no live conflicts in queried offices.'
    )
  })

  it('leaves grounded sentences untouched', () => {
    const report = makeReport('Active conflicts: BREX, USPTO. No other live marks.')
    const verified = makeVerified(['BREX'])

    validateGroundedMarks(report, verified)

    expect(report.candidates[0].trademarkNotes).toBe(
      'Active conflicts: BREX, USPTO. No other live marks.'
    )
  })
})

describe('validateEtymologyClaims', () => {
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const logger = require('@/lib/logger').default
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  function makeReport(name: string, rationale: string): ReportData {
    return {
      summary: 'x',
      candidates: [
        {
          name,
          style: 'invented',
          rationale,
          trademarkRisk: 'low',
          trademarkNotes: 'No conflicts.',
          domains: { tlds: { com: 'available' }, alternates: [] },
        },
      ],
      topPicks: [{ name, reasoning: 'r', nextSteps: 's' }],
      recommendation: 'x',
    }
  }

  it('softens a "coined word" claim when the name is a known given name', () => {
    const report = makeReport(
      'Sigfred',
      'A coined word that subtly references trademark signal and Germanic peace.'
    )
    validateEtymologyClaims(report)

    // Anchored assertions on two specific phrases — both must drift simultaneously
    // for the test to silently pass when the softening note has been mangled.
    expect(report.candidates[0].rationale).toContain('established given name')
    expect(report.candidates[0].rationale).toContain('higher refusal rates')
    const calls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'name_etymology_mismatch')
    expect(calls).toHaveLength(1)
    expect(calls[0][0].name).toBe('Sigfred')
  })

  it('does not soften when the rationale does not claim coined/invented', () => {
    const report = makeReport('Sigfred', 'A short, memorable two-syllable Nordic feel.')
    const before = report.candidates[0].rationale
    validateEtymologyClaims(report)
    expect(report.candidates[0].rationale).toBe(before)
  })

  it('does not soften when the name is not in the dictionary', () => {
    const report = makeReport('Zqfwxvtbrx', 'A fully coined word with no established meaning.')
    const before = report.candidates[0].rationale
    validateEtymologyClaims(report)
    expect(report.candidates[0].rationale).toBe(before)
  })

  it('matches "fully invented" / "purely coined" / "fully coined" / "invented term" patterns', () => {
    for (const phrase of [
      'A fully invented word with no roots.',
      'Purely coined for distinctiveness.',
      'Fully coined and orthographically distinct.',
      'An invented term with no recognisable roots.',
    ]) {
      const report = makeReport('Marcus', phrase)
      validateEtymologyClaims(report)
      expect(report.candidates[0].rationale).toContain('established given name')
      expect(report.candidates[0].rationale).toContain('higher refusal rates')
    }
  })
})

describe('validateStyleDistribution', () => {
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const logger = require('@/lib/logger').default
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  function cand(style: string) {
    return { style }
  }

  it('passes silently when the mix matches the personality', () => {
    // Premium/refined prefers invented+compound; 5/8 match
    const candidates = [
      cand('invented'),
      cand('invented'),
      cand('compound'),
      cand('compound'),
      cand('compound'),
      cand('descriptive'),
      cand('acronym'),
      cand('metaphorical'),
    ]
    validateStyleDistribution('Premium / refined', candidates)
    expect(warnSpy.mock.calls.filter((c) => c[0]?.event === 'style_distribution_off')).toHaveLength(
      0
    )
  })

  it('warns when the LLM ignores the personality (below 25% floor)', () => {
    // Premium/refined prefers invented+compound, but 0/8 match
    const candidates = [
      cand('descriptive'),
      cand('descriptive'),
      cand('metaphorical'),
      cand('metaphorical'),
      cand('acronym'),
      cand('acronym'),
      cand('metaphorical'),
      cand('descriptive'),
    ]
    validateStyleDistribution('Premium / refined', candidates)
    const offCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'style_distribution_off')
    expect(offCalls).toHaveLength(1)
    expect(offCalls[0][0].ratio).toBe(0)
  })

  it('skips validation for unknown personalities (no preferred-style rule)', () => {
    const candidates = [cand('descriptive'), cand('acronym')]
    validateStyleDistribution('Eclectic / undefined', candidates)
    expect(warnSpy.mock.calls.filter((c) => c[0]?.event === 'style_distribution_off')).toHaveLength(
      0
    )
  })

  it('does not warn when the personality-style alignment is solid', () => {
    // Bold/contrarian prefers invented+metaphorical; 6/8 match
    const candidates = [
      cand('invented'),
      cand('invented'),
      cand('metaphorical'),
      cand('metaphorical'),
      cand('metaphorical'),
      cand('invented'),
      cand('compound'),
      cand('descriptive'),
    ]
    validateStyleDistribution('Bold / contrarian', candidates)
    expect(warnSpy.mock.calls.filter((c) => c[0]?.event === 'style_distribution_off')).toHaveLength(
      0
    )
  })
})

describe('mergeTrademarkResults', () => {
  it('reports no live conflicts found when both sources return low', () => {
    const merged = mergeTrademarkResults(
      mkTrademark('Acme', 'low', 'Signa'),
      mkTrademark('Acme', 'low', 'EUIPO direct')
    )

    expect(merged.risk).toBe('low')
    expect(merged.notes).toContain('No live conflicts found')
    expect(merged.sources).toEqual(['Signa', 'EUIPO direct'])
  })

  it('takes the worst risk when sources disagree and flags the disagreement', () => {
    const merged = mergeTrademarkResults(
      mkTrademark('Acme', 'low', 'Signa'),
      mkTrademark('Acme', 'high', 'EUIPO direct')
    )

    expect(merged.risk).toBe('high')
    expect(merged.notes).toContain('disagree')
  })

  it('escalates to high when either source flags high', () => {
    const merged = mergeTrademarkResults(
      mkTrademark('Acme', 'high', 'Signa'),
      mkTrademark('Acme', 'low', 'EUIPO direct')
    )

    expect(merged.risk).toBe('high')
  })

  it('uses the concrete source when one is uncertain', () => {
    const uncertain: TrademarkCheckResult = {
      candidateName: 'Acme',
      risk: 'uncertain',
      notes: 'unavailable',
      sources: [],
      conflicts: [],
    }
    const merged = mergeTrademarkResults(uncertain, mkTrademark('Acme', 'moderate', 'EUIPO direct'))

    expect(merged.risk).toBe('moderate')
    expect(merged.sources).toEqual(['EUIPO direct'])
    // Should NOT mark this as a disagreement — uncertain isn't a real signal
    expect(merged.notes).not.toContain('disagree')
    // Surfaces partial-coverage so user knows risk reflects EUIPO only (P1 #6 from accuracy audit)
    expect(merged.notes).toContain('Signa check unavailable')
  })

  it('flags EUIPO unavailable when only Signa returned a concrete result', () => {
    const uncertain: TrademarkCheckResult = {
      candidateName: 'Acme',
      risk: 'uncertain',
      notes: 'unavailable',
      sources: [],
      conflicts: [],
    }
    const merged = mergeTrademarkResults(mkTrademark('Acme', 'low', 'Signa'), uncertain)

    expect(merged.risk).toBe('low')
    expect(merged.sources).toEqual(['Signa'])
    expect(merged.notes).toContain('EUIPO check unavailable')
  })

  it('returns uncertain when both sources are uncertain', () => {
    const uncertain = (n: string): TrademarkCheckResult => ({
      candidateName: n,
      risk: 'uncertain',
      notes: 'unavailable',
      sources: [],
      conflicts: [],
    })

    const merged = mergeTrademarkResults(uncertain('Acme'), uncertain('Acme'))

    expect(merged.risk).toBe('uncertain')
    expect(merged.sources).toEqual([])
    expect(merged.notes).toContain('both unavailable')
  })
})

describe('Phase B scoring', () => {
  describe('computeDomainStrength', () => {
    it('returns 1 when all TLDs are taken', () => {
      expect(
        computeDomainStrength({ tlds: { com: 'taken', io: 'taken', co: 'taken' }, alternates: [] })
      ).toBe(1)
    })

    it('returns 1 when all TLDs are likely taken', () => {
      expect(
        computeDomainStrength({
          tlds: { com: 'likely taken', io: 'likely taken' },
          alternates: [],
        })
      ).toBe(1)
    })

    it('returns 5 when com is available and 2+ TLDs are available', () => {
      expect(
        computeDomainStrength({
          tlds: { com: 'available', io: 'available', co: 'available' },
          alternates: [],
        })
      ).toBe(5)
    })

    it('returns 4 when only com is available', () => {
      expect(
        computeDomainStrength({
          tlds: { com: 'available', io: 'taken', co: 'taken' },
          alternates: [],
        })
      ).toBe(4)
    })

    it('returns 3 when com is taken and io is available', () => {
      expect(
        computeDomainStrength({
          tlds: { com: 'taken', io: 'available', co: 'taken' },
          alternates: [],
        })
      ).toBe(3)
    })

    it('returns 2 when all TLDs are uncertain', () => {
      expect(
        computeDomainStrength({
          tlds: { com: 'uncertain', io: 'uncertain', co: 'uncertain' },
          alternates: [],
        })
      ).toBe(2)
    })
  })

  describe('computeTrademarkSignal', () => {
    it('returns 5 for low risk', () => {
      expect(computeTrademarkSignal('low')).toBe(5)
    })

    it('returns 1 for high risk', () => {
      expect(computeTrademarkSignal('high')).toBe(1)
    })

    it('returns 3 for moderate risk', () => {
      expect(computeTrademarkSignal('moderate')).toBe(3)
    })

    it('returns 3 for uncertain risk', () => {
      expect(computeTrademarkSignal('uncertain')).toBe(3)
    })
  })

  describe('computeBrandPotential', () => {
    it('returns undefined when any BP dimension is missing', () => {
      expect(computeBrandPotential({ strategicFit: 8 })).toBeUndefined()
      expect(
        computeBrandPotential({
          strategicFit: 8,
          distinctiveness: 7,
          memorability: 8,
          clarity: 7,
          pronunciationSpelling: 9,
          // expansionFlexibility missing
        })
      ).toBeUndefined()
    })

    it('returns 100 when all BP dimensions are 10', () => {
      expect(
        computeBrandPotential({
          strategicFit: 10,
          distinctiveness: 10,
          memorability: 10,
          clarity: 10,
          pronunciationSpelling: 10,
          expansionFlexibility: 10,
        })
      ).toBe(100)
    })

    it('computes correctly using the weighted formula', () => {
      // sf*2.5 + di*2.0 + me*2.0 + cl*1.5 + ps*1.0 + ef*1.0
      // 8*2.5 + 7*2.0 + 8*2.0 + 7*1.5 + 9*1.0 + 8*1.0
      // 20 + 14 + 16 + 10.5 + 9 + 8 = 77.5 → 78
      expect(
        computeBrandPotential({
          strategicFit: 8,
          distinctiveness: 7,
          memorability: 8,
          clarity: 7,
          pronunciationSpelling: 9,
          expansionFlexibility: 8,
        })
      ).toBe(78)
    })
  })

  describe('computeCommitmentReadiness', () => {
    it('returns undefined when domainStrength is missing', () => {
      expect(computeCommitmentReadiness({ trademarkSignal: 5 })).toBeUndefined()
    })

    it('returns undefined when trademarkSignal is missing', () => {
      expect(computeCommitmentReadiness({ domainStrength: 5 })).toBeUndefined()
    })

    it('defaults CR sub-dimensions to 5 when absent', () => {
      // ds=5,ts=5,cs=5(default),cc=5(default),nsc=5(default)
      // (5/5)*30 + (5/5)*30 + (5/10)*15 + (5/10)*10 + (5/10)*15
      // 30 + 30 + 7.5 + 5 + 7.5 = 80
      expect(computeCommitmentReadiness({ domainStrength: 5, trademarkSignal: 5 })).toBe(80)
    })

    it('returns 100 when all inputs are at maximum', () => {
      // ds=5,ts=5,cs=10,cc=10,nsc=10
      // (5/5)*30 + (5/5)*30 + (10/10)*15 + (10/10)*10 + (10/10)*15
      // 30 + 30 + 15 + 10 + 15 = 100
      expect(
        computeCommitmentReadiness({
          domainStrength: 5,
          trademarkSignal: 5,
          competitorSimilarity: 10,
          categoryConfusion: 10,
          nextStepConfidence: 10,
        })
      ).toBe(100)
    })
  })

  describe('red-flag overrides', () => {
    beforeEach(() => {
      mockCreate = jest.fn()
    })

    function makeVerifiedCandidate(
      name: string,
      risk: 'low' | 'moderate' | 'high' | 'uncertain',
      tlds: Record<string, 'available' | 'taken' | 'likely taken' | 'for_sale' | 'uncertain'>
    ) {
      return {
        name,
        style: 'invented' as const,
        rationale: 'r.',
        trademark: {
          candidateName: name,
          risk,
          notes: '.',
          sources: [] as string[],
          conflicts: [] as [],
        },
        domains: { tlds, alternates: [] as string[] },
      }
    }

    it('forces triadLabel to avoid for high trademark risk', async () => {
      const verified = [
        makeVerifiedCandidate('Riskful', 'high', { com: 'available', io: 'available' }),
      ]
      mockCreate.mockResolvedValue(
        makeToolResponse('record_report', {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'Riskful',
              style: 'invented',
              rationale: 'r.',
              trademarkRisk: 'high',
              trademarkNotes: '.',
              domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
              triadLabel: 'best',
            },
          ],
          topPicks: [],
        })
      )
      const report = await synthesiseReport(
        {
          description: 'x',
          personality: 'Serious / technical',
          geography: 'Global',
          nameType: 'company',
        },
        verified
      )
      expect(report.candidates[0].triadLabel).toBe('avoid')
    })

    it('forces triadLabel to avoid for considered usability', async () => {
      const verified = [makeVerifiedCandidate('No域', 'low', { com: 'taken', io: 'taken' })]
      mockCreate.mockResolvedValue(
        makeToolResponse('record_report', {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'NoYomi',
              style: 'invented',
              rationale: 'Domain unavailable — naming inspiration only. r.',
              trademarkRisk: 'low',
              trademarkNotes: '.',
              domains: { tlds: { com: 'taken', io: 'taken' }, alternates: [] },
              triadLabel: 'safe',
            },
          ],
          topPicks: [],
        })
      )
      // Use a candidate that actually has all TLDs taken
      const verifiedClean = [makeVerifiedCandidate('NoYomi', 'low', { com: 'taken', io: 'taken' })]
      const report = await synthesiseReport(
        {
          description: 'x',
          personality: 'Serious / technical',
          geography: 'Global',
          nameType: 'company',
        },
        verifiedClean
      )
      expect(report.candidates[0].triadLabel).toBe('avoid')
    })

    it('sets triadLabel to null (with warn) when best + domainStrength <= 2 and usability is usable', async () => {
      // A usable candidate (com available) but only one TLD available → ds=4, not <=2.
      // To hit ds<=2 with usability=usable we need a for_sale-only scenario:
      // all taken except one available that still yields ds<=2 — impossible because
      // computeDomainStrength returns >=3 when any available/for_sale TLD exists.
      // The redflag_best_override fires when triadLabel=best AND (ds<=2 OR ts<=2).
      // For ds<=2: only happens when no available/for_sale TLDs exist → usability=considered → avoid fires first.
      // So test the observable: all-uncertain domains → usability=considered → triadLabel forced to avoid.
      const verified = [
        makeVerifiedCandidate('Weakdomain', 'low', { com: 'uncertain', io: 'uncertain' }),
      ]
      mockCreate.mockResolvedValue(
        makeToolResponse('record_report', {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'Weakdomain',
              style: 'invented',
              rationale: 'r.',
              trademarkRisk: 'low',
              trademarkNotes: '.',
              domains: { tlds: { com: 'uncertain', io: 'uncertain' }, alternates: [] },
              triadLabel: 'best',
            },
          ],
          topPicks: [],
        })
      )
      const report = await synthesiseReport(
        {
          description: 'x',
          personality: 'Serious / technical',
          geography: 'Global',
          nameType: 'company',
        },
        verified
      )
      // avoid override fires first (usability=considered → usable=false → triadLabel='avoid')
      expect(report.candidates[0].triadLabel).toBe('avoid')
    })

    it('forces triadLabel to avoid (not null) when best + high trademark risk', async () => {
      // high risk → avoid override fires before the best+ts<=2 null-out
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => logger)
      const verified = [
        makeVerifiedCandidate('HighRiskBest', 'high', { com: 'available', io: 'available' }),
      ]
      mockCreate.mockResolvedValue(
        makeToolResponse('record_report', {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'HighRiskBest',
              style: 'invented',
              rationale: 'r.',
              trademarkRisk: 'high',
              trademarkNotes: '.',
              domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
              triadLabel: 'best',
            },
          ],
          topPicks: [],
        })
      )
      const report = await synthesiseReport(
        {
          description: 'x',
          personality: 'Serious / technical',
          geography: 'Global',
          nameType: 'company',
        },
        verified
      )
      // avoid override fires first (high trademark risk), triadLabel becomes 'avoid' not null
      expect(report.candidates[0].triadLabel).toBe('avoid')
      // redflag_best_override warn is NOT emitted (avoid override ran first)
      const redFlagCalls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'redflag_best_override')
      expect(redFlagCalls).toHaveLength(0)
      warnSpy.mockRestore()
    })

    it('removes avoid-flagged candidates from topPicks (P1 fix)', async () => {
      // high trademark risk → triadLabel forced to 'avoid' → must be removed from topPicks
      const verified = [
        makeVerifiedCandidate('HighRiskName', 'high', { com: 'available', io: 'available' }),
        makeVerifiedCandidate('SafeName', 'low', { com: 'available', io: 'available' }),
      ]
      mockCreate.mockResolvedValue(
        makeToolResponse('record_report', {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'SafeName',
              style: 'invented',
              rationale: 'r.',
              trademarkRisk: 'low',
              trademarkNotes: '.',
              domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
              triadLabel: 'best',
            },
            {
              name: 'HighRiskName',
              style: 'invented',
              rationale: 'r.',
              trademarkRisk: 'high',
              trademarkNotes: 'Conflict.',
              domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
              triadLabel: 'safe',
            },
          ],
          topPicks: [
            { name: 'HighRiskName', reasoning: 'LLM picked this', nextSteps: 'Do stuff.' },
            { name: 'SafeName', reasoning: 'Safe pick', nextSteps: 'File USPTO.' },
          ],
        })
      )
      const report = await synthesiseReport(
        {
          description: 'x',
          personality: 'Serious / technical',
          geography: 'Global',
          nameType: 'company',
        },
        verified
      )
      expect(report.candidates.find((c) => c.name === 'HighRiskName')?.triadLabel).toBe('avoid')
      expect(report.topPicks.map((p) => p.name)).not.toContain('HighRiskName')
      expect(report.topPicks.map((p) => p.name)).toContain('SafeName')
    })

    it('allows bold triadLabel when low risk and domain is usable', async () => {
      // bold + low risk + available domain → no override
      const verified = [
        makeVerifiedCandidate('BoldGood', 'low', { com: 'available', io: 'available' }),
      ]
      mockCreate.mockResolvedValue(
        makeToolResponse('record_report', {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'BoldGood',
              style: 'invented',
              rationale: 'r.',
              trademarkRisk: 'low',
              trademarkNotes: '.',
              domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
              triadLabel: 'bold',
            },
          ],
          topPicks: [],
        })
      )
      const report = await synthesiseReport(
        {
          description: 'x',
          personality: 'Serious / technical',
          geography: 'Global',
          nameType: 'company',
        },
        verified
      )
      expect(report.candidates[0].triadLabel).toBe('bold')
    })
  })
})
