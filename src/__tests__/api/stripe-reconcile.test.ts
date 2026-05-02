jest.mock('@/lib/stripe', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    checkout: { sessions: { list: jest.fn() } },
  })),
}))
jest.mock('@/lib/env', () => ({ validateEnv: jest.fn() }))
jest.mock('@/lib/r2', () => ({ getReportDetailed: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: { reportRecord: { findUnique: jest.fn() } },
}))
jest.mock('@/lib/alerts', () => ({ notifySlack: jest.fn().mockResolvedValue(undefined) }))

import stripe from '@/lib/stripe'
import { getReportDetailed } from '@/lib/r2'
import { prisma } from '@/lib/db'
import { notifySlack } from '@/lib/alerts'
import { GET } from '@/app/api/cron/stripe-reconcile/route'

process.env.CRON_SECRET = 'test-cron-secret'

const mockStripe = stripe as jest.Mock
const mockGetReport = getReportDetailed as jest.Mock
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

// Full shape returned by the updated findUnique select
const HEALTHY_DB_RECORD = {
  id: 'report-abc',
  userId: 'user-1',
  status: 'PAID',
  stripeSessionId: 'cs_test_1',
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('GET /api/cron/stripe-reconcile', () => {
  it('returns 401 without the cron secret', async () => {
    const res = await GET(new Request('http://localhost/api/cron/stripe-reconcile'))
    expect(res.status).toBe(401)
  })

  it('reports zero critical when report exists in both R2 and Postgres with correct state', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'found', report: { summary: 'ok', candidates: [] } })
    mockFindUnique.mockResolvedValue(HEALTHY_DB_RECORD)

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.critical).toBe(0)
    expect(json.expectedNoEmail).toBe(0)
    expect(mockNotifySlack).not.toHaveBeenCalled()
  })

  it('flags critical when session is missing from R2', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'missing' })
    mockFindUnique.mockResolvedValue(HEALTHY_DB_RECORD)

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(expect.objectContaining({ severity: 'critical' }))
  })

  it('flags critical when session has email but is missing from Postgres', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'found', report: { summary: 'ok', candidates: [] } })
    mockFindUnique.mockResolvedValue(null)

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(expect.objectContaining({ severity: 'critical' }))
  })

  it('flags critical when missing from both R2 and Postgres', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'missing' })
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
    mockGetReport.mockResolvedValue({ status: 'found', report: { summary: 'ok', candidates: [] } })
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

  it('flags critical when dbRecord exists but userId is null and email is available', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'found', report: { summary: 'ok', candidates: [] } })
    mockFindUnique.mockResolvedValue({
      id: 'report-abc',
      userId: null,
      status: 'READY_FOR_PREVIEW',
      stripeSessionId: null,
    })

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'critical',
        details: expect.objectContaining({
          critical: expect.arrayContaining([expect.objectContaining({ nullOwnership: true })]),
        }),
      })
    )
  })

  it('flags critical when stripeSessionId in DB does not match Stripe session', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'found', report: { summary: 'ok', candidates: [] } })
    mockFindUnique.mockResolvedValue({
      id: 'report-abc',
      userId: 'user-1',
      status: 'PAID',
      stripeSessionId: 'cs_test_DIFFERENT',
    })

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(1)
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'critical',
        details: expect.objectContaining({
          critical: expect.arrayContaining([expect.objectContaining({ sessionMismatch: true })]),
        }),
      })
    )
  })

  it('flags a FAILED record as badStatus but does not count it as critical', async () => {
    // badStatus only fires on FAILED — a terminal state after a paid session.
    // It is surfaced in the missing list for operator visibility but is not
    // escalated to critical since it does not block report access (the JSON is
    // in R2 and a single-report session can still be issued).
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'found', report: { summary: 'ok', candidates: [] } })
    mockFindUnique.mockResolvedValue({
      id: 'report-abc',
      userId: 'user-1',
      status: 'FAILED',
      stripeSessionId: 'cs_test_1',
    })

    const res = await GET(makeRequest())
    const json = await res.json()
    // badStatus alone doesn't push to critical
    expect(json.critical).toBe(0)
  })

  it('does not flag transitional statuses (GENERATING, CHECKOUT_STARTED) as badStatus', async () => {
    // These are expected in-flight states within the 24h lookback window.
    for (const status of ['GENERATING', 'CHECKOUT_STARTED', 'READY_FOR_PREVIEW']) {
      jest.clearAllMocks()
      mockSessions([PAID_SESSION])
      mockGetReport.mockResolvedValue({
        status: 'found',
        report: { summary: 'ok', candidates: [] },
      })
      mockFindUnique.mockResolvedValue({
        id: 'report-abc',
        userId: 'user-1',
        status,
        stripeSessionId: 'cs_test_1',
      })

      const res = await GET(makeRequest())
      const json = await res.json()
      expect(json.critical).toBe(0)
      expect(mockNotifySlack).not.toHaveBeenCalled()
    }
  })

  it('skips session and does not flag as critical when R2 returns a storage error', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({ status: 'storage_error', error: 'R2 timeout' })
    mockFindUnique.mockResolvedValue(HEALTHY_DB_RECORD)

    const res = await GET(makeRequest())
    const json = await res.json()
    // Session skipped — checked count is still 1 (paid sessions list), but not flagged as critical
    expect(json.critical).toBe(0)
    expect(mockNotifySlack).not.toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'critical' })
    )
  })

  it('surfaces FAILED-status records in badStatus count without flagging as critical', async () => {
    mockSessions([PAID_SESSION])
    mockGetReport.mockResolvedValue({
      status: 'found',
      report: { summary: 'ok', candidates: [] },
    })
    mockFindUnique.mockResolvedValue({
      id: 'report-abc',
      userId: 'user-1',
      status: 'FAILED',
      stripeSessionId: 'cs_test_1',
    })

    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.critical).toBe(0)
    expect(json.badStatus).toBe(1)
    expect(mockNotifySlack).not.toHaveBeenCalled()
  })
})
