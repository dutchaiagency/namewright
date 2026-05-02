jest.mock('@/lib/r2', () => ({
  getReport: jest.fn(),
}))

import { getReport } from '@/lib/r2'
import { GET } from '@/app/api/preview/route'
import { NextRequest } from 'next/server'
import type { ReportData } from '@/lib/types'

const VALID_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'

const SAMPLE_REPORT: ReportData = {
  summary: 'Test summary',
  candidates: [
    {
      name: 'Acme',
      style: 'descriptive',
      rationale: 'A'.repeat(200),
      trademarkRisk: 'low',
      trademarkNotes: 'Clear.',
      domains: { tlds: { com: 'available' }, alternates: [] },
    },
    {
      name: 'Bravo',
      style: 'invented',
      rationale: 'Short rationale.',
      trademarkRisk: 'moderate',
      trademarkNotes: 'One conflict.',
      domains: { tlds: { com: 'taken' }, alternates: [] },
    },
    {
      name: 'Charlie',
      style: 'metaphorical',
      rationale: 'Another candidate.',
      trademarkRisk: 'uncertain',
      trademarkNotes: 'Unknown.',
      domains: { tlds: { com: 'uncertain' }, alternates: [] },
    },
    {
      name: 'Delta',
      style: 'compound',
      rationale: 'Fourth candidate, should not appear in preview.',
      trademarkRisk: 'low',
      trademarkNotes: 'Clear.',
      domains: { tlds: { com: 'available' }, alternates: [] },
    },
  ],
  topPicks: [],
  recommendation: 'Go with Acme.',
}

function makeRequest(reportId?: string) {
  const url = reportId
    ? `http://localhost/api/preview?report_id=${reportId}`
    : 'http://localhost/api/preview'
  return new NextRequest(url)
}

describe('GET /api/preview', () => {
  beforeEach(() => {
    ;(getReport as jest.Mock).mockReset()
  })

  it('returns 400 when report_id is missing', async () => {
    const res = await GET(makeRequest() as Parameters<typeof GET>[0])
    expect(res.status).toBe(400)
  })

  it('returns 400 when report_id is not a valid UUID', async () => {
    const res = await GET(makeRequest('not-a-uuid') as Parameters<typeof GET>[0])
    expect(res.status).toBe(400)
    expect(getReport).not.toHaveBeenCalled()
  })

  it('returns 404 when report is not found', async () => {
    ;(getReport as jest.Mock).mockResolvedValue(null)
    const res = await GET(makeRequest(VALID_UUID) as Parameters<typeof GET>[0])
    expect(res.status).toBe(404)
  })

  it('returns preview DTO with teaserRationale (no full rationale)', async () => {
    ;(getReport as jest.Mock).mockResolvedValue(SAMPLE_REPORT)
    const res = await GET(makeRequest(VALID_UUID) as Parameters<typeof GET>[0])
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.summary).toBe('Test summary')
    expect(json.totalCount).toBe(4)
    expect(json.preview).toHaveLength(3)

    for (const candidate of json.preview) {
      expect(candidate).not.toHaveProperty('rationale')
      expect(candidate).toHaveProperty('teaserRationale')
      expect(typeof candidate.teaserRationale).toBe('string')
      expect(candidate.teaserRationale.length).toBeLessThanOrEqual(161) // 160 + '…'
    }
  })

  it('truncates teaserRationale at 160 chars with ellipsis', async () => {
    ;(getReport as jest.Mock).mockResolvedValue(SAMPLE_REPORT)
    const res = await GET(makeRequest(VALID_UUID) as Parameters<typeof GET>[0])
    const json = await res.json()

    // First candidate has 200-char rationale — should be truncated
    const first = json.preview[0]
    expect(first.teaserRationale).toHaveLength(161) // 160 + '…'
    expect(first.teaserRationale.endsWith('…')).toBe(true)
  })

  it('does not truncate short rationale', async () => {
    ;(getReport as jest.Mock).mockResolvedValue(SAMPLE_REPORT)
    const res = await GET(makeRequest(VALID_UUID) as Parameters<typeof GET>[0])
    const json = await res.json()

    // Second candidate has 'Short rationale.' — should not be truncated
    const second = json.preview[1]
    expect(second.teaserRationale).toBe('Short rationale.')
    expect(second.teaserRationale.endsWith('…')).toBe(false)
  })

  it('exposes only the first 3 candidates', async () => {
    ;(getReport as jest.Mock).mockResolvedValue(SAMPLE_REPORT)
    const res = await GET(makeRequest(VALID_UUID) as Parameters<typeof GET>[0])
    const json = await res.json()

    const names = json.preview.map((c: { name: string }) => c.name)
    expect(names).toContain('Acme')
    expect(names).toContain('Bravo')
    expect(names).toContain('Charlie')
    expect(names).not.toContain('Delta')
  })
})
