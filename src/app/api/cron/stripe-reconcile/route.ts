import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import type Stripe from 'stripe'
import stripe from '@/lib/stripe'
import { getReport } from '@/lib/r2'
import { prisma } from '@/lib/db'
import { notifySlack } from '@/lib/alerts'
import logger from '@/lib/logger'
import { validateEnv } from '@/lib/env'

// Reconciles Stripe paid sessions against R2 reports and Postgres ReportRecord
// mappings to catch the "webhook never arrived" failure mode (local stripe listen
// crashed, prod webhook misconfigured, endpoint 5xx'd, etc.). Invoked daily at
// 03:00 UTC by Vercel Cron (see vercel.json: "0 3 * * *") with:
//   - Header `Authorization: Bearer $CRON_SECRET`

const LOOKBACK_SECONDS = 24 * 60 * 60
const MAX_SESSIONS = 100

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const auth = req.headers.get('authorization') ?? ''
  const fromHeader = auth.replace(/^Bearer\s+/i, '')
  return fromHeader === secret
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    validateEnv()
  } catch {
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 })
  }

  const requestId = randomUUID()
  const log = logger.child({ requestId, route: 'cron/stripe-reconcile' })
  const startedAt = Date.now()
  const since = Math.floor(Date.now() / 1000) - LOOKBACK_SECONDS

  let sessions: Stripe.Checkout.Session[] = []
  try {
    const page = await stripe().checkout.sessions.list({
      limit: MAX_SESSIONS,
      created: { gte: since },
    })
    sessions = page.data
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    log.error({ err: errMsg }, 'Stripe sessions.list failed')
    try {
      await notifySlack({
        severity: 'warning',
        title: 'Stripe reconciliation job failed to list sessions',
        details: { error: errMsg },
        requestId,
      })
    } catch (slackErr) {
      log.warn(
        { err: slackErr instanceof Error ? slackErr.message : String(slackErr) },
        'Slack alert failed'
      )
    }
    return NextResponse.json({ error: 'Stripe list failed' }, { status: 502 })
  }

  const paid = sessions.filter((s) => s.payment_status === 'paid' && s.metadata?.reportId)
  const missing: Array<{
    sessionId: string
    reportId: string
    reportEmail: string | null
    missingR2: boolean
    missingDb: boolean
  }> = []

  for (const s of paid) {
    const reportId = s.metadata!.reportId as string
    const reportEmail = (s.metadata?.reportEmail as string) || null

    let report: Awaited<ReturnType<typeof getReport>>
    let dbRecord: { id: string } | null

    try {
      ;[report, dbRecord] = await Promise.all([
        getReport(reportId),
        prisma.reportRecord.findUnique({ where: { id: reportId } }),
      ])
    } catch (err) {
      log.warn(
        { reportId, err: err instanceof Error ? err.message : String(err) },
        'R2/DB check failed during reconcile — skipping session'
      )
      continue
    }

    const missingR2 = !report
    const missingDb = !dbRecord

    if (missingR2 || missingDb) {
      missing.push({ sessionId: s.id, reportId, reportEmail, missingR2, missingDb })
    }
  }

  const durationMs = Date.now() - startedAt
  log.info(
    {
      event: 'cron_reconcile',
      sessionsChecked: paid.length,
      missing: missing.length,
      durationMs,
    },
    'stripe reconciliation completed'
  )

  if (missing.length > 0) {
    // Sessions may have gaps because: (a) Inngest pipeline failed (missing R2),
    // (b) webhook was never delivered or failed (missing DB), or (c) both.
    // Surface each type separately so on-call knows which system to investigate.
    try {
      await notifySlack({
        severity: 'critical',
        title: `Stripe reconciliation: ${missing.length} paid session(s) with gaps`,
        details: { missing: missing.slice(0, 10), totalMissing: missing.length },
        requestId,
      })
    } catch (slackErr) {
      log.warn(
        { err: slackErr instanceof Error ? slackErr.message : String(slackErr) },
        'Slack alert failed'
      )
    }
  }

  return NextResponse.json({
    sessionsChecked: paid.length,
    missing: missing.length,
    durationMs,
  })
}
