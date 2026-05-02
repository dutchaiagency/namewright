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
  consumeAuthNonce: jest.fn(),
}))
jest.mock('@/lib/r2', () => ({
  getReport: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import stripe from '@/lib/stripe'
import { signSession, verifySession } from '@/lib/session'
import { consumeAuthNonce } from '@/lib/kv'
import { getReport } from '@/lib/r2'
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
          metadata: { reportId: REPORT_ID },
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
    ;(getReport as jest.Mock).mockResolvedValue({
      summary: 'mock',
      candidates: [],
      topPicks: [],
      recommendation: '',
    })
    // Default: nonce is valid. Individual tests override for the rejection paths.
    ;(consumeAuthNonce as jest.Mock).mockReset().mockResolvedValue(true)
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
    expect(consumeAuthNonce).toHaveBeenCalledWith('cs_test_abc', 'nonce-xyz')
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
    expect(consumeAuthNonce).not.toHaveBeenCalled()
  })

  it('returns 403 when nonce does not match the stored value', async () => {
    mockStripeSession()
    ;(consumeAuthNonce as jest.Mock).mockResolvedValueOnce(false)

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'wrong-nonce' })
    )
    expect(res.status).toBe(403)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('returns 403 the second time the same nonce is presented', async () => {
    mockStripeSession()
    // First call consumes the nonce; second call sees it gone.
    ;(consumeAuthNonce as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false)

    const params = { session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' }
    const first = await GET(makeRequest(params))
    expect(first.status).toBe(307)

    const second = await GET(makeRequest(params))
    expect(second.status).toBe(403)
    expect(second.headers.get('set-cookie')).toBeNull()
  })

  it('redirects to /preview when payment_status is not paid', async () => {
    mockStripeSession({ payment_status: 'unpaid' })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(`/preview?report_id=${REPORT_ID}`)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('redirects to /preview when reportId in metadata does not match query param', async () => {
    mockStripeSession({ metadata: { reportId: DIFFERENT_REPORT_ID } })

    const res = await GET(
      makeRequest({ session_id: 'cs_test_abc', report_id: REPORT_ID, nonce: 'nonce-xyz' })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain(`/preview?report_id=${REPORT_ID}`)
    expect(res.headers.get('set-cookie')).toBeNull()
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
  })

  it('does not overwrite an existing user session cookie on paid checkout', async () => {
    mockStripeSession()
    ;(verifySession as jest.Mock).mockResolvedValue({
      kind: 'user',
      userId: 'existing-user',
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
})
