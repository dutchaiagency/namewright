jest.mock('@/lib/stripe', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('@/lib/session', () => ({
  signSession: jest.fn(),
  verifySession: jest.fn(),
}))
jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}))
jest.mock('@/lib/env', () => ({
  validateEnv: jest.fn(),
  validateAuthEnv: jest.fn(),
}))
jest.mock('@/lib/kv', () => ({
  peekAuthNonce: jest.fn(),
  consumeAuthNonce: jest.fn(),
}))
jest.mock('@/lib/r2', () => ({
  getReportDetailed: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  prisma: {
    reportRecord: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  },
}))

import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import stripe from '@/lib/stripe'
import { signSession, verifySession } from '@/lib/session'
import { consumeAuthNonce, peekAuthNonce } from '@/lib/kv'
import { getReportDetailed } from '@/lib/r2'
import { prisma } from '@/lib/db'
import { GET } from '@/app/api/auth/route'

const BASE_URL = 'http://localhost:3000'
const REPORT_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
const DIFFERENT_REPORT_ID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901'

function makeRequest(params: Record<string, string>) {
  const url = new URL('/api/auth', BASE_URL)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  return new NextRequest(url.toString())
}

function mockStripeSession(overrides: object = {}) {
  ;(stripe as jest.Mock).mockReturnValue({
    checkout: {
      sessions: {
        retrieve: jest.fn().mockResolvedValue({
          payment_status: 'paid',
          metadata: { reportId: REPORT_ID, reportEmail: 'buyer@example.com' },
          customer_details: { email: 'buyer@example.com' },
          amount_total: 1900,
          currency: 'usd',
          id: 'cs_test_abc',
          ...overrides,
        }),
      },
    },
  })
}

describe('GET /api/auth', () => {
  beforeEach(() => {
    ;(signSession as jest.Mock).mockReset().mockResolvedValue('signed-token')
    ;(verifySession as jest.Mock).mockReset().mockResolvedValue(null)
    ;(cookies as jest.Mock).mockResolvedValue({ get: jest.fn().mockReturnValue(undefined) })
    ;(getReportDetailed as jest.Mock).mockResolvedValue({
      status: 'found',
      report: { summary: 'mock', candidates: [], topPicks: [], recommendation: '' },
    })
    ;(peekAuthNonce as jest.Mock).mockReset().mockResolvedValue(true)
    ;(consumeAuthNonce as jest.Mock).mockReset().mockResolvedValue(true)
    ;(prisma.reportRecord.updateMany as jest.Mock).mockReset().mockResolvedValue({ count: 1 })
    ;(prisma.reportRecord.createMany as jest.Mock).mockReset().mockResolvedValue({ count: 1 })
  })

  it('sets HttpOnly session cookie and redirects to /results on valid paid session', async () => {
    mockStripeSession()

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(`/results?report_id=${REPORT_ID}`)

    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('session=signed-token')
    expect(cookie).toContain('HttpOnly')
    expect(cookie.toLowerCase()).toContain('samesite=lax')
    expect(signSession).toHaveBeenCalledWith(REPORT_ID)
    expect(peekAuthNonce).toHaveBeenCalledWith('cs_test_abc', 'nonce-xyz')
    expect(consumeAuthNonce).toHaveBeenCalledWith('cs_test_abc', 'nonce-xyz')
    expect((peekAuthNonce as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (consumeAuthNonce as jest.Mock).mock.invocationCallOrder[0]
    )
  })

  it('redirects to / when session_id or report_id is missing', async () => {
    const res = await GET(makeRequest({ session_id: 'cs_test_abc' }))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost:3000/')
  })

  it('returns 403 when nonce query param is missing', async () => {
    mockStripeSession()
    const res = await GET(makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID }))
    expect(res.status).toBe(403)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(peekAuthNonce).not.toHaveBeenCalled()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('returns 403 when nonce does not match the stored value', async () => {
    mockStripeSession()
    ;(peekAuthNonce as jest.Mock).mockResolvedValueOnce(false)

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'wrong-nonce' })
    )
    expect(res.status).toBe(403)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('returns 403 the second time the same nonce is presented', async () => {
    mockStripeSession()
    // First request passes peek + consume; second fails peek (nonce already deleted).
    ;(peekAuthNonce as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    ;(consumeAuthNonce as jest.Mock).mockResolvedValueOnce(true)

    const params = { session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' }
    const first = await GET(makeRequest(params))
    expect(first.status).toBe(307)

    const second = await GET(makeRequest(params))
    expect(second.status).toBe(403)
    expect(second.headers.get('set-cookie')).toBeNull()
    expect(consumeAuthNonce).toHaveBeenCalledTimes(1)
  })

  it('returns 403 when consume loses a race after Stripe and R2 checks pass', async () => {
    mockStripeSession()
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'existing-user-id',
      iat: 0,
      exp: 9999999999,
    })
    ;(consumeAuthNonce as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false)

    const params = { session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' }
    expect(await GET(makeRequest(params))).toMatchObject({ status: 307 })
    const prismaCallsAfterWinner = (prisma.reportRecord.updateMany as jest.Mock).mock.calls.length
    expect(prismaCallsAfterWinner).toBeGreaterThan(0)

    const loser = await GET(makeRequest(params))
    expect(loser.status).toBe(403)
    expect(loser.headers.get('set-cookie')).toBeNull()
    expect(consumeAuthNonce).toHaveBeenCalledTimes(2)
    expect((prisma.reportRecord.updateMany as jest.Mock).mock.calls.length).toBe(
      prismaCallsAfterWinner
    )
  })

  it('redirects to /preview when payment_status is not paid', async () => {
    mockStripeSession({ payment_status: 'unpaid' })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(`/preview?report_id=${REPORT_ID}`)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(peekAuthNonce).toHaveBeenCalled()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('redirects to /preview when reportId in metadata does not match query param', async () => {
    mockStripeSession({ metadata: { reportId: DIFFERENT_REPORT_ID } })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(`/preview?report_id=${REPORT_ID}`)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(peekAuthNonce).toHaveBeenCalled()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('redirects to payment recovery page when Stripe retrieve throws', async () => {
    ;(stripe as jest.Mock).mockReturnValue({
      checkout: {
        sessions: {
          retrieve: jest.fn().mockRejectedValue(new Error('Stripe error')),
        },
      },
    })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(
      `http://localhost:3000/payment/recovery?report_id=${REPORT_ID}&reason=stripe-retrieve-failed`
    )
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(peekAuthNonce).toHaveBeenCalled()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('maps ReportRecord ownership and does not overwrite session when user is already signed in', async () => {
    mockStripeSession()
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'existing-user-id',
      iat: 0,
      exp: 9999999999,
    })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(`/results?report_id=${REPORT_ID}`)
    expect(signSession).not.toHaveBeenCalled()
    expect(res.headers.get('set-cookie')).toBeNull()
    // Advances non-EMAIL_SENT records to PAID with full ownership
    expect(prisma.reportRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REPORT_ID, status: { not: 'EMAIL_SENT' } },
        data: expect.objectContaining({
          userId: 'existing-user-id',
          status: 'PAID',
          stripeSessionId: 'cs_test_abc',
        }),
      })
    )
    // Creates a record if none exists yet
    expect(prisma.reportRecord.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ id: REPORT_ID, userId: 'existing-user-id', status: 'PAID' }),
        ]),
        skipDuplicates: true,
      })
    )
  })

  it('preserves EMAIL_SENT status and only sets ownership fields when webhook already fired', async () => {
    mockStripeSession()
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'existing-user-id',
      iat: 0,
      exp: 9999999999,
    })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    // EMAIL_SENT update sets ownership only (no status field)
    expect(prisma.reportRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REPORT_ID, status: 'EMAIL_SENT' },
        data: expect.objectContaining({ userId: 'existing-user-id' }),
      })
    )
    // Confirm EMAIL_SENT update does NOT include a status override
    const emailSentCall = (prisma.reportRecord.updateMany as jest.Mock).mock.calls.find(
      ([arg]: [{ where: { status?: string } }]) => arg.where?.status === 'EMAIL_SENT'
    )
    expect(emailSentCall).toBeDefined()
    expect(emailSentCall![0].data).not.toHaveProperty('status')
  })

  it('does not call prisma when buyer is not signed in', async () => {
    mockStripeSession()
    // verifySession returns null by default (unauthenticated)

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(prisma.reportRecord.updateMany).not.toHaveBeenCalled()
    expect(prisma.reportRecord.createMany).not.toHaveBeenCalled()
    expect(signSession).toHaveBeenCalledWith(REPORT_ID)
  })

  it('redirects to /payment/recovery when the DB write fails for a signed-in user', async () => {
    mockStripeSession()
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'existing-user-id',
      iat: 0,
      exp: 9999999999,
    })
    ;(prisma.reportRecord.updateMany as jest.Mock).mockRejectedValue(new Error('DB error'))

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(
      `/payment/recovery?report_id=${REPORT_ID}&reason=db-mapping-failed`
    )
    expect(peekAuthNonce).toHaveBeenCalled()
    expect(consumeAuthNonce).toHaveBeenCalledWith('cs_test_abc', 'nonce-xyz')
  })

  it('overwrites an existing single_report session when a new report is purchased', async () => {
    mockStripeSession()
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'single_report',
      reportId: 'old-report-id',
      iat: 0,
      exp: 9999999999,
    })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(signSession).toHaveBeenCalledWith(REPORT_ID)
  })

  it('redirects to /payment/recovery with r2-storage-error when R2 is unreachable', async () => {
    mockStripeSession()
    ;(getReportDetailed as jest.Mock).mockResolvedValueOnce({
      status: 'storage_error',
      error: 'R2 timeout',
    })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(
      `http://localhost:3000/payment/recovery?report_id=${REPORT_ID}&reason=r2-storage-error`
    )
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(peekAuthNonce).toHaveBeenCalled()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('redirects to /payment/recovery with report-not-found when R2 report is missing', async () => {
    mockStripeSession()
    ;(getReportDetailed as jest.Mock).mockResolvedValueOnce({ status: 'missing' })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(
      `http://localhost:3000/payment/recovery?report_id=${REPORT_ID}&reason=report-not-found`
    )
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(peekAuthNonce).toHaveBeenCalled()
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })
})
