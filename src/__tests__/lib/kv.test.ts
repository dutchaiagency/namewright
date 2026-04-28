jest.mock('@vercel/kv', () => ({
  kv: {
    set: jest.fn(),
    get: jest.fn(),
    getdel: jest.fn(),
    del: jest.fn(),
  },
}))

import { kv } from '@vercel/kv'
import { setMagicLink, consumeMagicLink, isJobTimedOut, getJobStatus, setJobStatus } from '@/lib/kv'

const mockKv = kv as { set: jest.Mock; get: jest.Mock; getdel: jest.Mock; del: jest.Mock }

beforeEach(() => {
  jest.clearAllMocks()
})

describe('consumeMagicLink', () => {
  it('uses kv.getdel for atomic single-use consumption', async () => {
    mockKv.getdel.mockResolvedValueOnce('alice@example.com')
    const result = await consumeMagicLink('tok-abc')
    expect(mockKv.getdel).toHaveBeenCalledWith('magic_link:tok-abc')
    expect(mockKv.del).not.toHaveBeenCalled()
    expect(result).toBe('alice@example.com')
  })

  it('returns null when the token does not exist or was already consumed', async () => {
    mockKv.getdel.mockResolvedValueOnce(null)
    const result = await consumeMagicLink('tok-abc')
    expect(result).toBeNull()
    expect(mockKv.del).not.toHaveBeenCalled()
  })
})

describe('setMagicLink', () => {
  it('stores the email under the magic_link key with a 15-minute TTL', async () => {
    mockKv.set.mockResolvedValueOnce('OK')
    await setMagicLink('tok-xyz', 'bob@example.com')
    expect(mockKv.set).toHaveBeenCalledWith('magic_link:tok-xyz', 'bob@example.com', { ex: 900 })
  })
})

describe('isJobTimedOut', () => {
  it('returns false for completed status', () => {
    expect(
      isJobTimedOut(
        { status: 'completed', reportId: 'r', preview: [], summary: 's', totalCount: 1 },
        Date.now()
      )
    ).toBe(false)
  })

  it('returns false for failed status', () => {
    expect(isJobTimedOut({ status: 'failed', error: 'e' }, Date.now())).toBe(false)
  })

  it('returns false for pending without startedAt (backwards compatible with old payloads)', () => {
    expect(isJobTimedOut({ status: 'pending' }, Date.now())).toBe(false)
  })

  it('returns false for a pending job within the 10-minute default window', () => {
    const startedAt = Date.now() - 5 * 60 * 1000
    expect(isJobTimedOut({ status: 'pending', startedAt }, Date.now())).toBe(false)
  })

  it('returns true for a pending job past the 10-minute default window', () => {
    const startedAt = Date.now() - 11 * 60 * 1000
    expect(isJobTimedOut({ status: 'pending', startedAt }, Date.now())).toBe(true)
  })

  it('times out a dispatch-success/worker-never-started pending job set by /api/generate', () => {
    // /api/generate writes startedAt before dispatching; if the worker never
    // picks up the job the pending payload retains that timestamp indefinitely.
    const startedAt = Date.now() - 11 * 60 * 1000
    const pendingFromGenerate = { status: 'pending' as const, startedAt }
    expect(isJobTimedOut(pendingFromGenerate, Date.now())).toBe(true)
  })

  it('respects a custom timeoutMs', () => {
    const startedAt = Date.now() - 2 * 60 * 1000
    expect(isJobTimedOut({ status: 'pending', startedAt }, Date.now(), 60 * 1000)).toBe(true)
    expect(isJobTimedOut({ status: 'pending', startedAt }, Date.now(), 10 * 60 * 1000)).toBe(false)
  })
})

describe('setJobStatus / getJobStatus', () => {
  it('stores and retrieves a pending payload with startedAt', async () => {
    const startedAt = Date.now()
    const payload = { status: 'pending' as const, startedAt }
    mockKv.set.mockResolvedValueOnce('OK')
    mockKv.get.mockResolvedValueOnce(payload)
    await setJobStatus('job-1', payload)
    const result = await getJobStatus('job-1')
    expect(result).toEqual(payload)
  })
})
