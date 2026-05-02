jest.mock('@/lib/stripe', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    checkout: { sessions: { list: jest.fn() } },
  })),
}))
jest.mock('@/lib/env', () => ({ validateEnv: jest.fn() }))
jest.mock('@/lib/r2', () => ({ getReport: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: { reportRecord: { findUnique: jest.fn() } },
}))
jest.mock('@/lib/alerts', () => ({ notifySlack: jest.fn().mockResolvedValue(undefined) }))

import stripe from '@/lib/stripe'
import { getReport } from '@/lib/r2'
import { prisma } from '@/lib/db'
import { notifySlack } from '@/lib/alerts'
import { GET } from '@/app/api/cron/stripe-reconcile/route'

process.env.CRON_SECRET = 'test-cron-secret'

const mockStripe = stripe as jest.Mock
const mockGetReport = getReport as jest.Mock
const mockFindUnique = prisma.reportRecord.findUnique as jest.Mock
const mockNotifySlack = notifySlack as jest.Mock

function makeRequest() {
  return new Request('http://localhost/api/cron/stripe-reconcile', {
    headers: { authorization: 'Bearer test-cron-secret' },
  })
}

function mockSessions(sessions: object[]) {
  mockStripe.mockReturnValue({
    checkout: {
      sessions: {
        list: jest.fn().mockResolvedValue({ data: sessions, has_more: false }),
      },
    },
  })
}

const PAID_SESSION = {
  id: 'cs_test_1',
  payment_status: 'paid',
  metadata: { reportId: 'report-abc', reportEmail: 'buyer@example.com' },
  customer_details: { email: 'buyer@example.com' },
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('GET /api/cron/stripe-reconcile', () => {
  it('returns 401 without the cron secret', async () => {
    const res = await GET(new Request('http://localhost/api/cron/stripe-reconcile'))
    expect(res.status).toBe(401)
  })

  it('reports zero critical when report exists in both R2 and Postgres', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ summary: 'ok', candidates: [] })
    mockFindUnique.mockResolvedValue({ id: 'report-abc', userId: 'user-1', createdAt: new Date() })

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.critical).toBe(0)
    expect(json.expectedNoEmail).toBe(0)
    expect(mockNotifySlack).not.toHaveBeenCalled()
  })

  it('flags critical when session is missing from R2', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({ id: 'report-abc', userId: 'user-1', createdAt: new Date() })

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(expect.objectContaining({ severity: 'critical' }))
  })

  it('flags critical when session has email but is missing from Postgres', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ summary: 'ok', candidates: [] })
    mockFindUnique.mockResolvedValue(null)

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(expect.objectContaining({ severity: 'critical' }))
  })

  it('flags critical when missing from both R2 and Postgres', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue(null)

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'critical',
        details: expect.objectContaining({
          critical: expect.arrayContaining([
            expect.objectContaining({ missingR2: true, missingDb: true }),
          ]),
        }),
      })
    )
  })

  it('treats missing DB as expectedNoEmail when no email is available', async () => {
    const noEmailSession = {
      id: 'cs_test_2',
      payment_status: 'paid',
      metadata: { reportId: 'report-xyz' },
      customer_details: null,
    }
    mockSessions([noEmailSession])
    mockGetReport.mockResolvedValue({ summary: 'ok', candidates: [] })
    mockFindUnique.mockResolvedValue(null)

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(0)
    expect(json.expectedNoEmail).toBe(1)
    expect(mockNotifySlack).not.toHaveBeenCalled()
  })

  it('does not flag unpaid sessions', async () => {
    mockSessions([{ ...PAID_SESSION, payment_status: 'unpaid' }])
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.sessionsChecked).toBe(0)
    expect(json.critical).toBe(0)
  })
})
