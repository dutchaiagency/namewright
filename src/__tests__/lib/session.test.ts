process.env.SESSION_SECRET = 'a'.repeat(64)

import { signSession, signUserSession, verifySession } from '@/lib/session'

describe('signSession / verifySession', () => {
  it('round-trips a single_report session', async () => {
    const token = await signSession('report-123')
    const payload = await verifySession(token)
    expect(payload?.kind).toBe('single_report')
    if (payload?.kind === 'single_report') {
      expect(payload.reportId).toBe('report-123')
    }
  })

  it('round-trips a user session', async () => {
    const token = await signUserSession('user-abc')
    const payload = await verifySession(token)
    expect(payload?.kind).toBe('user')
    if (payload?.kind === 'user') {
      expect(payload.userId).toBe('user-abc')
    }
  })

  it('returns null for a tampered token', async () => {
    const token = await signSession('report-123')
    const tampered = token.slice(0, -4) + 'xxxx'
    const result = await verifySession(tampered)
    expect(result).toBeNull()
  })

  it('returns null for empty string', async () => {
    expect(await verifySession('')).toBeNull()
  })

  it('throws when SESSION_SECRET is shorter than 32 characters', async () => {
    const original = process.env.SESSION_SECRET
    process.env.SESSION_SECRET = 'a'.repeat(31)
    try {
      await expect(signSession('report-123')).rejects.toThrow(/at least 32 characters/)
    } finally {
      process.env.SESSION_SECRET = original
    }
  })

  it('accepts a SESSION_SECRET exactly 32 characters long', async () => {
    const original = process.env.SESSION_SECRET
    process.env.SESSION_SECRET = 'a'.repeat(32)
    try {
      const token = await signSession('report-123')
      expect(typeof token).toBe('string')
      expect(token.length).toBeGreaterThan(0)
    } finally {
      process.env.SESSION_SECRET = original
    }
  })
})
