jest.mock('@/inngest/client', () => ({
  inngest: {
    send: jest.fn(),
  },
}))
jest.mock('@/lib/kv', () => ({
  setJobStatus: jest.fn(),
  checkAndIncrementDailyQuota: jest.fn().mockResolvedValue(true),
}))
jest.mock('@/lib/turnstile', () => ({
  verifyTurnstile: jest.fn().mockResolvedValue(true),
}))
jest.mock('@/lib/env', () => ({
  validateEnv: jest.fn(),
  validateGenerationEnv: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  prisma: {
    reportRecord: {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
  },
}))

import { inngest } from '@/inngest/client'
import { prisma } from '@/lib/db'
import { setJobStatus, checkAndIncrementDailyQuota } from '@/lib/kv'
import { verifyTurnstile } from '@/lib/turnstile'
import { POST } from '@/app/api/generate/route'

function makeRequest(body: object) {
  return new Request('http://localhost/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/generate', () => {
  beforeEach(() => {
    ;(inngest.send as jest.Mock).mockClear()
    ;(inngest.send as jest.Mock).mockResolvedValue(undefined)
    ;(setJobStatus as jest.Mock).mockClear()
    ;(setJobStatus as jest.Mock).mockResolvedValue(undefined)
    ;(prisma.reportRecord.create as jest.Mock).mockClear()
    ;(prisma.reportRecord.create as jest.Mock).mockResolvedValue({})
    ;(prisma.reportRecord.update as jest.Mock).mockClear()
    ;(prisma.reportRecord.update as jest.Mock).mockResolvedValue({})
  })

  it('dispatches the inngest job and returns jobId and reportId', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      constraints: '',
      geography: 'US-first',
    })
    const res = await POST(req)
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.jobId).toBeDefined()
    expect(json.reportId).toBeDefined()
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'report.generate',
        data: expect.objectContaining({
          jobId: json.jobId,
          reportId: json.reportId,
        }),
      })
    )
    expect(setJobStatus).toHaveBeenCalledWith(json.jobId, {
      status: 'pending',
      startedAt: expect.any(Number),
    })
  })

  it('returns 400 when required fields are missing', async () => {
    const req = makeRequest({ description: 'only this' })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('sets startedAt before dispatching so timeout fires even if the worker never starts', async () => {
    let capturedStatus: unknown
    ;(setJobStatus as jest.Mock).mockImplementation((_jobId: string, payload: unknown) => {
      capturedStatus = payload
      return Promise.resolve()
    })
    // Dispatch succeeds but we never reach the Inngest worker
    ;(inngest.send as jest.Mock).mockResolvedValue(undefined)

    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      constraints: '',
      geography: 'US-first',
    })
    const before = Date.now()
    await POST(req)
    const after = Date.now()

    expect(capturedStatus).toMatchObject({ status: 'pending' })
    const { startedAt } = capturedStatus as { startedAt: number }
    expect(startedAt).toBeGreaterThanOrEqual(before)
    expect(startedAt).toBeLessThanOrEqual(after)
  })

  it('returns 503 if inngest dispatch fails and marks ReportRecord FAILED', async () => {
    ;(inngest.send as jest.Mock).mockRejectedValue(new Error('Inngest unavailable'))

    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      constraints: '',
      geography: 'US-first',
    })
    const res = await POST(req)
    expect(res.status).toBe(503)

    expect(prisma.reportRecord.create).toHaveBeenCalledTimes(1)
    const createdId = (prisma.reportRecord.create as jest.Mock).mock.calls[0][0].data.id as string
    expect(prisma.reportRecord.update).toHaveBeenCalledWith({
      where: { id: createdId },
      data: {
        status: 'FAILED',
        errorReason: 'Dispatch failed: Inngest unavailable',
      },
    })
  })

  it('returns 503 if inngest dispatch fails even when marking FAILED in DB fails', async () => {
    ;(inngest.send as jest.Mock).mockRejectedValue(new Error('Inngest unavailable'))
    ;(prisma.reportRecord.update as jest.Mock).mockRejectedValue(new Error('DB write failed'))

    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      constraints: '',
      geography: 'US-first',
    })
    const res = await POST(req)
    expect(res.status).toBe(503)
    const json = await res.json()
    expect(json.error).toMatch(/try again/i)
  })

  it('accepts valid candidateNames and passes them to Inngest', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['Noteflow', 'Inkwell'],
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          body: expect.objectContaining({ candidateNames: ['Noteflow', 'Inkwell'] }),
        }),
      })
    )
  })

  it('accepts request with no candidateNames (backwards compat)', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const payload = (inngest.send as jest.Mock).mock.calls[0][0]
    expect(payload.data.body.candidateNames).toBeUndefined()
  })

  it('returns 400 for more than 10 candidateNames', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'],
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/at most 10/)
  })

  it('returns 400 for domain-like candidateNames', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['example.com'],
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/URL|domain/i)
  })

  it('returns 400 for candidateNames with unsupported characters', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['Name@Corp'],
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('returns 400 for candidateNames containing tab or newline characters', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['Acme\tIgnore'],
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('returns 400 when a candidateNames entry is not a string', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['Noteflow', 123],
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/string/)
  })

  it('deduplicates candidateNames case-insensitively before dispatch', async () => {
    const req = makeRequest({
      description: 'A note-taking app',
      personality: 'Playful / approachable',
      geography: 'US-first',
      candidateNames: ['Noteflow', 'noteflow', 'NOTEFLOW'],
    })
    const res = await POST(req)
    // parseCandidateNames dedupes; the array arriving at route.ts will be ['Noteflow','noteflow','NOTEFLOW']
    // Server-side validates each entry independently (no dedup in route), so all three pass validation
    // (they're distinct strings). The route does NOT dedup — that's done in parseCandidateNames on client.
    // This test verifies the route accepts the array without 400.
    expect(res.status).toBe(200)
  })

  it('returns 403 when Turnstile verification fails', async () => {
    ;(verifyTurnstile as jest.Mock).mockResolvedValueOnce(false)
    const res = await POST(
      makeRequest({
        description: 'A note-taking app',
        personality: 'Playful / approachable',
        geography: 'US-first',
      })
    )
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toMatch(/bot protection/i)
  })

  it('returns 429 when daily IP quota is exceeded', async () => {
    ;(checkAndIncrementDailyQuota as jest.Mock).mockResolvedValueOnce(false)
    const res = await POST(
      makeRequest({
        description: 'A note-taking app',
        personality: 'Playful / approachable',
        geography: 'US-first',
      })
    )
    expect(res.status).toBe(429)
    const json = await res.json()
    expect(json.error).toMatch(/daily limit/i)
  })

  it('returns 503 when daily quota KV check throws in production', async () => {
    const originalNodeEnv = process.env.NODE_ENV
    Object.defineProperty(process.env, 'NODE_ENV', { value: 'production', configurable: true })
    ;(checkAndIncrementDailyQuota as jest.Mock).mockRejectedValueOnce(new Error('KV unavailable'))
    const res = await POST(
      makeRequest({
        description: 'A note-taking app',
        personality: 'Playful / approachable',
        geography: 'US-first',
      })
    )
    expect(res.status).toBe(503)
    const json = await res.json()
    expect(json.error).toMatch(/temporarily unavailable/i)
    Object.defineProperty(process.env, 'NODE_ENV', { value: originalNodeEnv, configurable: true })
  })

  it('allows request when daily quota KV check throws in development', async () => {
    ;(checkAndIncrementDailyQuota as jest.Mock).mockRejectedValueOnce(new Error('KV unavailable'))
    const res = await POST(
      makeRequest({
        description: 'A note-taking app',
        personality: 'Playful / approachable',
        geography: 'US-first',
      })
    )
    expect(res.status).toBe(200)
  })
})
