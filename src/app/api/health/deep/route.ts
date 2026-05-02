import { NextResponse } from 'next/server'
import { kv } from '@vercel/kv'
import { prisma } from '@/lib/db'
import { pingR2 } from '@/lib/r2'
import logger from '@/lib/logger'
import { PRODUCTION_OPS_ENV_VARS, shouldEnforceProductionOpsEnv } from '@/lib/env'

// Detailed dependency health. Requires CRON_SECRET Bearer token so dependency
// status and env-var names are not exposed to unauthenticated callers.

const REQUIRED_ENV_VARS = [
  'ANTHROPIC_API_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'SESSION_SECRET',
  'NEXT_PUBLIC_APP_URL',
  'DATABASE_URL',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
] as const

const OPTIONAL_ENV_VARS = [
  'R2_ACCOUNT_ID',
  'R2_ENDPOINT_URL',
  'SIGNA_API_KEY',
  'WHOISJSON_API_KEY',
  'LAUNCHDARKLY_SDK_KEY',
  'EUIPO_CLIENT_ID',
  'EUIPO_CLIENT_SECRET',
  'SENTRY_DSN',
  'SLACK_ALERT_WEBHOOK_URL',
  'RESEND_API_KEY',
] as const

const KV_PING_TIMEOUT_MS = 1500
const DB_PING_TIMEOUT_MS = 1500

async function pingKv(): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string }> {
  const start = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      kv.set('healthcheck', '1', { ex: 60 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('KV ping timeout')), KV_PING_TIMEOUT_MS)
      }),
    ])
    return { ok: true, latencyMs: Date.now() - start }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function pingDb(): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string }> {
  const start = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('DB ping timeout')), DB_PING_TIMEOUT_MS)
      }),
    ])
    return { ok: true, latencyMs: Date.now() - start }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function envSummary(): {
  required: Record<string, boolean>
  optional: Record<string, boolean>
  prodOps: Record<string, boolean>
} {
  const required = Object.fromEntries(REQUIRED_ENV_VARS.map((k) => [k, !!process.env[k]]))
  const optional = Object.fromEntries(OPTIONAL_ENV_VARS.map((k) => [k, !!process.env[k]]))
  const prodOps = Object.fromEntries(PRODUCTION_OPS_ENV_VARS.map((k) => [k, !!process.env[k]]))
  return { required, optional, prodOps }
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const [kvResult, dbResult, r2Result] = await Promise.all([pingKv(), pingDb(), pingR2()])
  const env = envSummary()
  const missingRequired = Object.entries(env.required)
    .filter(([, present]) => !present)
    .map(([k]) => k)
  const missingProdOps = Object.entries(env.prodOps)
    .filter(([, present]) => !present)
    .map(([k]) => k)
  const prodOpsDegraded = shouldEnforceProductionOpsEnv() && missingProdOps.length > 0

  const allOk = kvResult.ok && dbResult.ok && r2Result.ok && !prodOpsDegraded
  const status = allOk ? 'ok' : 'degraded'
  const httpStatus = allOk ? 200 : 503

  if (!kvResult.ok) logger.warn({ kvError: kvResult.error }, 'health check: KV ping failed')
  if (!dbResult.ok) logger.warn({ dbError: dbResult.error }, 'health check: DB ping failed')
  if (!r2Result.ok) logger.warn({ r2Error: r2Result.error }, 'health check: R2 ping failed')
  if (prodOpsDegraded) {
    logger.warn({ missingProdOps }, 'health check: production ops env vars missing')
  }

  const optionalEnabled = Object.entries(env.optional)
    .filter(([, present]) => present)
    .map(([k]) => k)
  logger.info({ optionalEnabled }, 'health check env summary')

  return NextResponse.json(
    {
      status,
      kv: kvResult,
      db: dbResult,
      r2: r2Result,
      env: { missingRequired, missingProdOps },
      slackAlertingConfigured: Boolean(process.env.SLACK_ALERT_WEBHOOK_URL),
      timestamp: new Date().toISOString(),
    },
    { status: httpStatus }
  )
}
