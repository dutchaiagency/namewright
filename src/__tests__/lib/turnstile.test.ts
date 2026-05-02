const mockFetch = jest.fn()
global.fetch = mockFetch

import { verifyTurnstile } from '@/lib/turnstile'

describe('verifyTurnstile', () => {
  const originalEnv = process.env.TURNSTILE_SECRET_KEY
  const originalNodeEnv = process.env.NODE_ENV

  afterEach(() => {
    mockFetch.mockReset()
    if (originalEnv === undefined) {
      delete process.env.TURNSTILE_SECRET_KEY
    } else {
      process.env.TURNSTILE_SECRET_KEY = originalEnv
    }
    Object.defineProperty(process.env, 'NODE_ENV', { value: originalNodeEnv, configurable: true })
  })

  it('returns true in non-production when TURNSTILE_SECRET_KEY is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    Object.defineProperty(process.env, 'NODE_ENV', { value: 'test', configurable: true })
    const result = await verifyTurnstile('any-token')
    expect(result).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('returns false in production when TURNSTILE_SECRET_KEY is missing', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    Object.defineProperty(process.env, 'NODE_ENV', { value: 'production', configurable: true })
    const result = await verifyTurnstile('any-token')
    expect(result).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('returns true when Cloudflare responds with success=true', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    mockFetch.mockResolvedValueOnce({
      json: async () => ({ success: true }),
    })
    const result = await verifyTurnstile('valid-token', '1.2.3.4')
    expect(result).toBe(true)
  })

  it('returns false when Cloudflare responds with success=false', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    mockFetch.mockResolvedValueOnce({
      json: async () => ({ success: false }),
    })
    const result = await verifyTurnstile('invalid-token')
    expect(result).toBe(false)
  })

  it('returns false in production when fetch throws a network error', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    Object.defineProperty(process.env, 'NODE_ENV', { value: 'production', configurable: true })
    mockFetch.mockRejectedValueOnce(new Error('network timeout'))
    const result = await verifyTurnstile('any-token')
    expect(result).toBe(false)
  })

  it('returns true in development when fetch throws a network error', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    Object.defineProperty(process.env, 'NODE_ENV', { value: 'development', configurable: true })
    mockFetch.mockRejectedValueOnce(new Error('network timeout'))
    const result = await verifyTurnstile('any-token')
    expect(result).toBe(true)
  })
})
