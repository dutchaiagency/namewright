jest.mock('@/lib/stripe', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('@/lib/env', () => ({
  validateEnv: jest.fn(),
  validateCheckoutEnv: jest.fn(),
}))
jest.mock('@/lib/kv', () => ({
  setAuthNonce: jest.fn(),
}))
jest.mock('@/lib/r2', () => ({
  getReport: jest.fn(),
}))
jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}))
jest.mock('@/lib/session', () => ({
  verifySession: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  prisma: {
    reportRecord: {
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  },
}))

import { cookies } from 'next/headers'
import stripe from '@/lib/stripe'
import { verifySession } from '@/lib/session'
import { setAuthNonce } from '@/lib/kv'
import { getReport } from '@/lib/r2'
import { prisma } from '@/lib/db'
import { POST } from '@/app/api/checkout/route'

process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'

const REPORT_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
const OTHER_REPORT_ID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901'

function mockStripeCreate(resolvedValue: object) {
  // Always ensure a session id exists — the route uses it as the nonce key.
  ;(stripe as jest.Mock).mockReturnValue({
    checkout: {
      sessions: {
        create: jest.fn().mockResolvedValue({ id: 'cs_test_abc', ...resolvedValue }),
      },
    },
  })
}

const STUB_REPORT = { summary: 'stub', candidates: [], topPicks: [], recommendation: '' }

describe('POST /api/checkout', () => {
  beforeEach(() => {
    ;(setAuthNonce as jest.Mock).mockReset().mockResolvedValue(undefined)
    ;(getReport as jest.Mock).mockReset().mockResolvedValue(STUB_REPORT)
    ;(cookies as jest.Mock).mockReset().mockResolvedValue({
      get: jest.fn().mockReturnValue(undefined),
    })
    ;(verifySession as jest.Mock).mockReset().mockResolvedValue(null)
    ;(prisma.reportRecord.findUnique as jest.Mock).mockReset().mockResolvedValue(null)
    ;(prisma.reportRecord.updateMany as jest.Mock).mockReset().mockResolvedValue({ count: 1 })
    ;(prisma.reportRecord.createMany as jest.Mock).mockReset().mockResolvedValue({ count: 1 })
    // Default Stripe client so routes that short-circuit never touch undefined.
    ;(stripe as jest.Mock).mockReturnValue({
      checkout: {
        sessions: {
          create: jest
            .fn()
            .mockResolvedValue({
              id: 'cs_default',
              url: 'https://checkout.stripe.com/pay/cs_default',
            }),
        },
      },
    })
  })

  it('creates a Stripe session and returns the URL', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })

    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.url).toBe('https://checkout.stripe.com/pay/cs_test_abc')
    expect((stripe as jest.Mock)().checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'payment',
        metadata: { reportId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', reportEmail: '' },
      })
    )
  })

  it('forwards a valid reportEmail into Stripe metadata + customer_email', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_def' })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        reportEmail: 'Maya@Example.COM',
      }),
    })
    const res = await POST(req)

    expect(res.status).toBe(200)
    expect((stripe as jest.Mock)().checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ reportEmail: 'maya@example.com' }),
        customer_email: 'maya@example.com',
      })
    )
  })

  it('returns 400 when reportEmail is provided but invalid', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_ghi' })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        reportEmail: 'not-an-email',
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('returns 400 when reportId is missing', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('persists a single-use nonce in KV and embeds it in success_url', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)

    const createCall = (stripe as jest.Mock)().checkout.sessions.create.mock.calls[0][0]
    const successUrl: string = createCall.success_url
    const match = successUrl.match(/[?&]nonce=([0-9a-f-]{36})(?:&|$)/)
    expect(match).not.toBeNull()
    const nonce = match![1]

    expect(setAuthNonce).toHaveBeenCalledWith('cs_test_abc', nonce)
    expect(successUrl).toContain('session_id={CHECKOUT_SESSION_ID}')
  })

  it('does not persist a nonce when Stripe session creation fails', async () => {
    const Stripe = (await import('stripe')).default
    ;(stripe as jest.Mock).mockReturnValue({
      checkout: {
        sessions: {
          create: jest
            .fn()
            .mockRejectedValue(
              new Stripe.errors.StripeConnectionError({ message: 'Network error' })
            ),
        },
      },
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    expect(res.status).toBe(502)
    expect(setAuthNonce).not.toHaveBeenCalled()
  })

  it('returns 404 when the report does not exist in R2', async () => {
    ;(getReport as jest.Mock).mockResolvedValue(null)

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    expect(res.status).toBe(404)
    const json = await res.json()
    expect(json.error).toMatch(/not found/i)
  })

  it('returns 502 when Stripe throws', async () => {
    const Stripe = (await import('stripe')).default
    ;(stripe as jest.Mock).mockReturnValue({
      checkout: {
        sessions: {
          create: jest
            .fn()
            .mockRejectedValue(
              new Stripe.errors.StripeConnectionError({ message: 'Network error' })
            ),
        },
      },
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    expect(res.status).toBe(502)
  })

  it('marks ReportRecord as CHECKOUT_STARTED after session creation', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        reportEmail: 'buyer@example.com',
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(prisma.reportRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          status: expect.objectContaining({ notIn: ['PAID', 'EMAIL_SENT'] }),
        }),
        data: expect.objectContaining({
          status: 'CHECKOUT_STARTED',
          stripeSessionId: 'cs_test_abc',
          customerEmail: 'buyer@example.com',
        }),
      })
    )
    expect(prisma.reportRecord.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
            status: 'CHECKOUT_STARTED',
          }),
        ]),
        skipDuplicates: true,
      })
    )
  })

  it('does not downgrade PAID or EMAIL_SENT records on second checkout attempt', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })
    // updateMany with notIn guard returns 0 (terminal state, skipped)
    ;(prisma.reportRecord.updateMany as jest.Mock).mockResolvedValue({ count: 0 })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    // The route always calls updateMany with the notIn guard, not upsert
    expect(prisma.reportRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: expect.objectContaining({ notIn: ['PAID', 'EMAIL_SENT'] }),
        }),
      })
    )
  })

  it('proceeds and returns URL even if DB write fails', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })
    ;(prisma.reportRecord.updateMany as jest.Mock).mockRejectedValue(new Error('DB down'))

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })

    const res = await POST(req)
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.url).toBe('https://checkout.stripe.com/pay/cs_test_abc')
  })

  it('redirects to /results when ReportRecord is PAID and caller has matching single_report session', async () => {
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: REPORT_ID,
      status: 'PAID',
      userId: null,
    })
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'single_report',
      reportId: REPORT_ID,
      iat: 1,
      exp: 9999999999,
    })
    ;(cookies as jest.Mock).mockResolvedValue({
      get: jest.fn().mockReturnValue({ value: 'jwt-token' }),
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.url).toBe(`http://localhost:3000/results?report_id=${REPORT_ID}`)
    expect((stripe as jest.Mock)().checkout.sessions.create).not.toHaveBeenCalled()
    expect(setAuthNonce).not.toHaveBeenCalled()
    expect(prisma.reportRecord.updateMany).not.toHaveBeenCalled()
    expect(prisma.reportRecord.createMany).not.toHaveBeenCalled()
  })

  it('redirects to /results when ReportRecord is EMAIL_SENT and caller has matching single_report session', async () => {
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: REPORT_ID,
      status: 'EMAIL_SENT',
      userId: null,
    })
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'single_report',
      reportId: REPORT_ID,
      iat: 1,
      exp: 9999999999,
    })
    ;(cookies as jest.Mock).mockResolvedValue({
      get: jest.fn().mockReturnValue({ value: 'jwt-token' }),
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.url).toBe(`http://localhost:3000/results?report_id=${REPORT_ID}`)
    expect((stripe as jest.Mock)().checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('redirects to /results when ReportRecord is PAID and user session owns the record', async () => {
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: REPORT_ID,
      status: 'PAID',
      userId: 'user-owns',
    })
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'user-owns',
      iat: 1,
      exp: 9999999999,
    })
    ;(cookies as jest.Mock).mockResolvedValue({
      get: jest.fn().mockReturnValue({ value: 'jwt-token' }),
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.url).toBe(`http://localhost:3000/results?report_id=${REPORT_ID}`)
    expect((stripe as jest.Mock)().checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('returns 409 when ReportRecord is PAID and there is no session', async () => {
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: REPORT_ID,
      status: 'PAID',
      userId: 'some-user',
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(409)
    expect(json.error).toMatch(/already been unlocked/i)
    expect((stripe as jest.Mock)().checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('returns 409 when user session does not own the paid record', async () => {
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: REPORT_ID,
      status: 'PAID',
      userId: 'owner-id',
    })
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'other-id',
      iat: 1,
      exp: 9999999999,
    })
    ;(cookies as jest.Mock).mockResolvedValue({
      get: jest.fn().mockReturnValue({ value: 'jwt-token' }),
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(409)
    expect(json.error).toMatch(/already been unlocked/i)
    expect((stripe as jest.Mock)().checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('returns 409 when single_report session is for a different report', async () => {
    ;(prisma.reportRecord.findUnique as jest.Mock).mockResolvedValue({
      id: REPORT_ID,
      status: 'PAID',
      userId: null,
    })
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'single_report',
      reportId: OTHER_REPORT_ID,
      iat: 1,
      exp: 9999999999,
    })
    ;(cookies as jest.Mock).mockResolvedValue({
      get: jest.fn().mockReturnValue({ value: 'jwt-token' }),
    })

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)

    expect(res.status).toBe(409)
    expect((stripe as jest.Mock)().checkout.sessions.create).not.toHaveBeenCalled()
  })

  it('proceeds to Stripe when ReportRecord lookup throws', async () => {
    mockStripeCreate({ url: 'https://checkout.stripe.com/pay/cs_test_abc' })
    ;(prisma.reportRecord.findUnique as jest.Mock).mockRejectedValue(new Error('DB unavailable'))

    const req = new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: REPORT_ID }),
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.url).toBe('https://checkout.stripe.com/pay/cs_test_abc')
    expect((stripe as jest.Mock)().checkout.sessions.create).toHaveBeenCalled()
  })
})
