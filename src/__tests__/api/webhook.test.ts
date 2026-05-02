jest.mock('@/lib/stripe', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    webhooks: {
      constructEvent: jest.fn(),
    },
  })),
}))
jest.mock('@/lib/env', () => ({
  validateEnv: jest.fn(),
  validateWebhookEnv: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  prisma: {
    user: {
      upsert: jest.fn().mockResolvedValue({ id: 'user-test', email: 'buyer@example.com' }),
    },
    reportRecord: {
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest
        .fn()
        .mockResolvedValue({ id: 'report-abc', userId: 'user-test', createdAt: new Date() }),
      upsert: jest
        .fn()
        .mockResolvedValue({ id: 'report-abc', userId: 'user-test', createdAt: new Date() }),
    },
  },
}))
jest.mock('@/lib/r2', () => ({
  getReportDetailed: jest
    .fn()
    .mockResolvedValue({ status: 'found', report: { summary: 'test', candidates: [] } }),
}))
jest.mock('@/lib/email', () => ({
  sendReportEmail: jest.fn().mockResolvedValue({ ok: true }),
}))
jest.mock('@/lib/alerts', () => ({
  notifySlack: jest.fn().mockResolvedValue(undefined),
}))

import stripe from '@/lib/stripe'
import { POST } from '@/app/api/webhook/route'
import { prisma } from '@/lib/db'
import { notifySlack } from '@/lib/alerts'

const mockPrisma = prisma as {
  user: { upsert: jest.Mock }
  reportRecord: { findUnique: jest.Mock; update: jest.Mock; upsert: jest.Mock }
}
const mockNotifySlack = notifySlack as jest.Mock

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test'

function makeRequest() {
  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: { 'stripe-signature': 'sig_test' },
    body: JSON.stringify({}),
  })
}

function mockConstructEvent(returnValue: object) {
  ;(stripe as jest.Mock).mockReturnValue({
    webhooks: { constructEvent: jest.fn().mockReturnValue(returnValue) },
  })
}

function mockConstructEventThrow() {
  ;(stripe as jest.Mock).mockReturnValue({
    webhooks: {
      constructEvent: jest.fn().mockImplementation(() => {
        throw new Error('Invalid signature')
      }),
    },
  })
}

describe('POST /api/webhook', () => {
  it('returns { received: true } with no cookie on checkout.session.completed', async () => {
    mockConstructEvent({
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', metadata: { reportId: 'report-abc' } } },
    })

    const res = await POST(makeRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json).toEqual({ received: true })
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('ignores unpaid sessions', async () => {
    mockConstructEvent({
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'unpaid', metadata: { reportId: 'report-abc' } } },
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('returns 200 when reportId is missing in metadata', async () => {
    mockConstructEvent({
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', metadata: {} } },
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
  })

  it('returns 400 on invalid signature', async () => {
    mockConstructEventThrow()

    const res = await POST(makeRequest())
    expect(res.status).toBe(400)
  })

  it('returns { received: true } for unrelated event types', async () => {
    mockConstructEvent({
      type: 'payment_intent.created',
      data: { object: {} },
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})

describe('POST /api/webhook — DB idempotency', () => {
  function makeEmailEvent() {
    return {
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_abc',
          payment_status: 'paid',
          amount_total: 1900,
          currency: 'usd',
          metadata: { reportId: 'report-abc', reportEmail: 'buyer@example.com' },
        },
      },
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockPrisma.user.upsert.mockResolvedValue({ id: 'user-test', email: 'buyer@example.com' })
    mockPrisma.reportRecord.findUnique.mockResolvedValue(null)
    mockPrisma.reportRecord.update.mockResolvedValue({
      id: 'report-abc',
      userId: 'user-test',
      createdAt: new Date(),
    })
    mockPrisma.reportRecord.upsert.mockResolvedValue({
      id: 'report-abc',
      userId: 'user-test',
      createdAt: new Date(),
    })
  })

  it('upserts the ReportRecord with PAID status on first receipt', async () => {
    mockConstructEvent(makeEmailEvent())
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockPrisma.reportRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'report-abc' },
        update: expect.objectContaining({ userId: 'user-test' }),
        create: expect.objectContaining({ id: 'report-abc', userId: 'user-test' }),
      })
    )
  })

  it('re-upserts idempotently when the ReportRecord already belongs to this user', async () => {
    mockPrisma.reportRecord.findUnique.mockResolvedValue({
      id: 'report-abc',
      userId: 'user-test',
      createdAt: new Date(),
    })
    mockConstructEvent(makeEmailEvent())
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockPrisma.reportRecord.upsert).toHaveBeenCalled()
    expect(mockNotifySlack).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('conflict') })
    )
  })

  it('preserves existing owner and writes payment metadata only when Stripe email resolves to a different user', async () => {
    mockPrisma.reportRecord.findUnique.mockResolvedValue({
      id: 'report-abc',
      userId: 'auth-user',
      createdAt: new Date(),
    })
    mockConstructEvent(makeEmailEvent())
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)

    expect(mockPrisma.reportRecord.update).toHaveBeenCalledWith({
      where: { id: 'report-abc' },
      data: expect.objectContaining({
        status: expect.stringMatching(/PAID|EMAIL_SENT/),
        stripeSessionId: 'cs_test_abc',
        customerEmail: 'buyer@example.com',
        amountPaidCents: 1900,
        currency: 'usd',
        paidAt: expect.any(Date),
      }),
    })
    expect(mockPrisma.reportRecord.update.mock.calls[0][0].data).not.toHaveProperty('userId')

    expect(mockNotifySlack).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'critical',
        title: expect.stringContaining('conflict'),
      })
    )

    expect(mockPrisma.reportRecord.upsert).not.toHaveBeenCalled()
  })

  it('upserts normally when the ReportRecord exists but userId is null (unowned record)', async () => {
    // userId: null means the record was created by generate/route.ts but the
    // webhook never mapped it to a user. This is not an ownership conflict — it
    // is the expected path on first webhook receipt for a record seeded at
    // job-dispatch time.
    mockPrisma.reportRecord.findUnique.mockResolvedValue({
      id: 'report-abc',
      userId: null,
      createdAt: new Date(),
    })
    mockConstructEvent(makeEmailEvent())
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockPrisma.reportRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'report-abc' },
        update: expect.objectContaining({ userId: 'user-test' }),
      })
    )
    expect(mockNotifySlack).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('conflict') })
    )
  })
})
