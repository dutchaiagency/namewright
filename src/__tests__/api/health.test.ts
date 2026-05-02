jest.mock('@vercel/kv', () => ({
  kv: { set: jest.fn() },
}))
jest.mock('@/lib/db', () => ({
  prisma: { $queryRaw: jest.fn() },
}))
jest.mock('@/lib/r2', () => ({
  pingR2: jest.fn(),
}))

import { kv } from '@vercel/kv'
import { prisma } from '@/lib/db'
import { pingR2 } from '@/lib/r2'
import { GET } from '@/app/api/health/deep/route'

const mockKvSet = kv.set as jest.Mock
const mockPrismaQuery = prisma.$queryRaw as jest.Mock
const mockPingR2 = pingR2 as jest.Mock

const TEST_CRON_SECRET = 'test-secret'

function makeRequest() {
  return new Request('http://localhost/api/health/deep', {
    headers: { Authorization: `Bearer ${TEST_CRON_SECRET}` },
  })
}

function setAllOk() {
  mockKvSet.mockResolvedValue('OK')
  mockPrismaQuery.mockResolvedValue([{ '?column?': 1 }])
  mockPingR2.mockResolvedValue({ ok: true, latencyMs: 5 })
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.CRON_SECRET = TEST_CRON_SECRET
})

describe('GET /api/health/deep', () => {
  it('returns 401 when CRON_SECRET is missing', async () => {
    delete process.env.CRON_SECRET
    setAllOk()
    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it('returns 401 when Bearer token is wrong', async () => {
    setAllOk()
    const res = await GET(
      new Request('http://localhost/api/health/deep', {
        headers: { Authorization: 'Bearer wrong-token' },
      })
    )
    expect(res.status).toBe(401)
  })

  it('returns 200 and status ok when all three probes succeed', async () => {
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.status).toBe('ok')
    expect(json.kv.ok).toBe(true)
    expect(json.db.ok).toBe(true)
    expect(json.r2.ok).toBe(true)
  })

  it('returns 503 and status degraded when KV is down', async () => {
    mockKvSet.mockRejectedValue(new Error('KV unavailable'))
    mockPrismaQuery.mockResolvedValue([])
    mockPingR2.mockResolvedValue({ ok: true, latencyMs: 5 })
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(res.status).toBe(503)
    expect(json.status).toBe('degraded')
    expect(json.kv.ok).toBe(false)
  })

  it('returns 503 and status degraded when DB is down', async () => {
    mockKvSet.mockResolvedValue('OK')
    mockPrismaQuery.mockRejectedValue(new Error('DB connection refused'))
    mockPingR2.mockResolvedValue({ ok: true, latencyMs: 5 })
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(res.status).toBe(503)
    expect(json.status).toBe('degraded')
    expect(json.db.ok).toBe(false)
  })

  it('returns 503 and status degraded when R2 is down', async () => {
    mockKvSet.mockResolvedValue('OK')
    mockPrismaQuery.mockResolvedValue([])
    mockPingR2.mockResolvedValue({ ok: false, error: 'R2 ping timeout' })
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(res.status).toBe(503)
    expect(json.status).toBe('degraded')
    expect(json.r2.ok).toBe(false)
  })

  it('response includes timestamp and env.missingRequired', async () => {
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.timestamp).toBeDefined()
    expect(Array.isArray(json.env.missingRequired)).toBe(true)
  })
})
