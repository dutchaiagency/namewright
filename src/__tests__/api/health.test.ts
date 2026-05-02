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

const PROD_OPS_ALL = {
  CRON_SECRET: TEST_CRON_SECRET,
  TURNSTILE_SECRET_KEY: 'ts-secret',
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'ts-site',
  INNGEST_SIGNING_KEY: 'inngest-signing',
}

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
  Object.assign(process.env, PROD_OPS_ALL)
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
    const prevNodeEnv = process.env.NODE_ENV
    const prevVercelEnv = process.env.VERCEL_ENV
    process.env.NODE_ENV = 'production'
    process.env.VERCEL_ENV = 'production'
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    process.env.NODE_ENV = prevNodeEnv
    if (prevVercelEnv === undefined) {
      delete process.env.VERCEL_ENV
    } else {
      process.env.VERCEL_ENV = prevVercelEnv
    }
    expect(res.status).toBe(200)
    expect(json.status).toBe('ok')
    expect(json.kv.ok).toBe(true)
    expect(json.db.ok).toBe(true)
    expect(json.r2.ok).toBe(true)
    expect(json.env.missingProdOps).toEqual([])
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

  it('returns 503 degraded in enforced production when a prod ops env var is missing', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    const prevVercelEnv = process.env.VERCEL_ENV
    process.env.NODE_ENV = 'production'
    process.env.VERCEL_ENV = 'production'
    delete process.env.INNGEST_SIGNING_KEY
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    process.env.NODE_ENV = prevNodeEnv
    if (prevVercelEnv === undefined) {
      delete process.env.VERCEL_ENV
    } else {
      process.env.VERCEL_ENV = prevVercelEnv
    }
    process.env.INNGEST_SIGNING_KEY = PROD_OPS_ALL.INNGEST_SIGNING_KEY
    expect(res.status).toBe(503)
    expect(json.status).toBe('degraded')
    expect(json.env.missingProdOps).toContain('INNGEST_SIGNING_KEY')
  })

  it('returns 200 ok on Vercel preview when prod ops vars are missing', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    const prevVercelEnv = process.env.VERCEL_ENV
    process.env.NODE_ENV = 'production'
    process.env.VERCEL_ENV = 'preview'
    delete process.env.INNGEST_SIGNING_KEY
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    process.env.NODE_ENV = prevNodeEnv
    if (prevVercelEnv === undefined) {
      delete process.env.VERCEL_ENV
    } else {
      process.env.VERCEL_ENV = prevVercelEnv
    }
    process.env.INNGEST_SIGNING_KEY = PROD_OPS_ALL.INNGEST_SIGNING_KEY
    expect(res.status).toBe(200)
    expect(json.status).toBe('ok')
    expect(json.env.missingProdOps).toContain('INNGEST_SIGNING_KEY')
  })

  it('slackAlertingConfigured is true when SLACK_ALERT_WEBHOOK_URL is set', async () => {
    process.env.SLACK_ALERT_WEBHOOK_URL = 'https://hooks.slack.example/test'
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    delete process.env.SLACK_ALERT_WEBHOOK_URL
    expect(json.slackAlertingConfigured).toBe(true)
  })

  it('slackAlertingConfigured is false when SLACK_ALERT_WEBHOOK_URL is unset', async () => {
    delete process.env.SLACK_ALERT_WEBHOOK_URL
    setAllOk()
    const res = await GET(makeRequest())
    const json = await res.json()
    expect(json.slackAlertingConfigured).toBe(false)
  })
})
