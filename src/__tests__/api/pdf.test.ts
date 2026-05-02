jest.mock('@/lib/session', () => ({
  verifySession: jest.fn(),
}))
jest.mock('@/lib/r2', () => ({
  getReportDetailed: jest.fn(),
  getReportPdfDetailed: jest.fn(),
  saveReportPdf: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  prisma: {
    reportRecord: {
      findUnique: jest.fn(),
    },
  },
}))
jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}))
jest.mock('@react-pdf/renderer', () => ({
  renderToBuffer: jest.fn(),
}))
jest.mock('@/components/ReportPdfDocument', () => ({
  ReportPdfDocument: () => null,
}))

import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { verifySession } from '@/lib/session'
import { getReportDetailed, getReportPdfDetailed, saveReportPdf } from '@/lib/r2'
import { prisma } from '@/lib/db'
import { renderToBuffer } from '@react-pdf/renderer'
import { GET } from '@/app/api/report/[id]/pdf/route'
import type { ReportData } from '@/lib/types'

const VALID_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
const OTHER_UUID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901'
const USER_ID = 'user-uuid-0000-0000-000000000001'
const FAKE_PDF = Buffer.from('fake pdf content')

const SAMPLE_REPORT: ReportData = {
  summary: 'Test summary',
  candidates: [
    {
      name: 'Acme',
      style: 'descriptive',
      rationale: 'Strong recognition.',
      trademarkRisk: 'low',
      trademarkNotes: 'Clear.',
      domains: { tlds: { com: 'available' }, alternates: [] },
    },
  ],
  topPicks: [],
  recommendation: 'Go with Acme.',
}

function makeRequest(id: string) {
  return new NextRequest(`http://localhost/api/report/${id}/pdf`)
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function mockCookies(sessionValue: string | undefined) {
  ;(cookies as jest.Mock).mockResolvedValue({
    get: jest.fn().mockReturnValue(sessionValue ? { value: sessionValue } : undefined),
  })
}

describe('GET /api/report/[id]/pdf', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(saveReportPdf as jest.Mock).mockResolvedValue(undefined)
    ;(renderToBuffer as jest.Mock).mockResolvedValue(FAKE_PDF)
  })

  it('returns 400 for an invalid UUID', async () => {
    mockCookies(undefined)
    const res = await GET(makeRequest('not-a-uuid'), makeParams('not-a-uuid'))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid report ID' })
  })

  it('returns 401 when no session cookie is present', async () => {
    mockCookies(undefined)
    ;(verifySession as jest.Mock).mockResolvedValue(null)
    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns 403 when single-report session reportId does not match', async () => {
    mockCookies('session-token')
    ;(verifySession as jest.Mock).mockResolvedValue({ kind: 'single_report', reportId: OTHER_UUID })
    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
  })

  it('returns 200 with PDF when single-report session matches and R2 has the file', async () => {
    mockCookies('session-token')
    ;(verifySession as jest.Mock).mockResolvedValue({ kind: 'single_report', reportId: VALID_UUID })
    ;(getReportPdfDetailed as jest.Mock).mockResolvedValue({ status: 'found', buffer: FAKE_PDF })

    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/pdf')
    expect(res.headers.get('Content-Disposition')).toContain(VALID_UUID)
  })

  it('returns 403 when userId session does not own the report', async () => {
    mockCookies('session-token')
    ;(verifySession as jest.Mock).mockResolvedValue({ kind: 'user', userId: USER_ID })
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue(null)

    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
  })

  it('returns 200 with PDF when userId session owns the report and R2 has the file', async () => {
    mockCookies('session-token')
    ;(verifySession as jest.Mock).mockResolvedValue({ kind: 'user', userId: USER_ID })
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: VALID_UUID,
      userId: USER_ID,
    })
    ;(getReportPdfDetailed as jest.Mock).mockResolvedValue({ status: 'found', buffer: FAKE_PDF })

    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/pdf')
  })

  it('falls back to on-demand render when R2 has no cached PDF', async () => {
    mockCookies('session-token')
    ;(verifySession as jest.Mock).mockResolvedValue({ kind: 'single_report', reportId: VALID_UUID })
    ;(getReportPdfDetailed as jest.Mock).mockResolvedValue({ status: 'missing' })
    ;(getReportDetailed as jest.Mock).mockResolvedValue({ status: 'found', report: SAMPLE_REPORT })

    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(renderToBuffer).toHaveBeenCalled()
    expect(saveReportPdf).toHaveBeenCalledWith(VALID_UUID, FAKE_PDF)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/pdf')
  })

  it('returns 404 when R2 has no PDF and the report itself is missing', async () => {
    mockCookies('session-token')
    ;(verifySession as jest.Mock).mockResolvedValue({ kind: 'single_report', reportId: VALID_UUID })
    ;(getReportPdfDetailed as jest.Mock).mockResolvedValue({ status: 'missing' })
    ;(getReportDetailed as jest.Mock).mockResolvedValue({ status: 'missing' })

    const res = await GET(makeRequest(VALID_UUID), makeParams(VALID_UUID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Report not found' })
  })
})
