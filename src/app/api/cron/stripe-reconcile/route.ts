import { NextResponse } from 'next/server'
import { randomUUID, createHash } from 'crypto'
import stripe from '@/lib/stripe'
import { getReportDetailed } from '@/lib/r2'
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
// Hard cap per pagination pass. If reached, a warning is logged and the Slack
// alert includes a truncation notice so operators know to run a manual backfill.
const PAGE_SIZE = 100
const MAX_SESSIONS = 500

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const auth = req.headers.get('authorization') ?? ''
  const fromHeader = auth.replace(/^Bearer\s+/i, '')
  return fromHeader === secret
}

// Hash email for Slack alerts — enough to correlate across messages without
// storing the plaintext address in the Slack channel.
function hashEmail(email: string): string {
  return createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 12)
}

type CheckoutSession = {
  id: string
  payment_status: string | null
  metadata: Record<string, string> | null
  customer_details: { email: string | null } | null
}

async function listPaidSessions(
  since: number
): Promise<{ sessions: CheckoutSession[]; truncated: boolean }> {
  const sessions: CheckoutSession[] = []
  let startingAfter: string | undefined
  let truncated = false

  while (sessions.length < MAX_SESSIONS) {
    const page = await stripe().checkout.sessions.list({
      limit: PAGE_SIZE,
      created: { gte: since },
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    })

    sessions.push(...page.data)

    if (!page.has_more) break
    if (sessions.length >= MAX_SESSIONS) {
      truncated = true
      break
    }
    startingAfter = page.data[page.data.length - 1]?.id
  }

  return { sessions, truncated }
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

  let sessions: CheckoutSession[] = []
  let truncated = false
  try {
    ;({ sessions, truncated } = await listPaidSessions(since))
    if (truncated) {
      log.warn(
        { sessionCount: sessions.length, maxSessions: MAX_SESSIONS },
        'reconciliation session cap reached — some sessions may not have been checked'
      )
    }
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
    // Hashed for PII reduction in Slack. Use Stripe dashboard with sessionId
    // to retrieve the plaintext email if needed.
    emailHash: string | null
    missingR2: boolean
    // missingDb is expected (not critical) when no email was available for DB
    // mapping. Flag it separately so alerts don't page on expected no-email cases.
    missingDb: boolean
    noEmailAvailable: boolean
    nullOwnership: boolean
    badStatus: boolean
    sessionMismatch: boolean
  }> = []

  for (const s of paid) {
    const reportId = s.metadata!.reportId as string
    const reportEmail = (s.metadata?.reportEmail as string) || null
    // Mirror the webhook's fallback logic: customer_details.email is the
    // Stripe-collected address, used when the buyer skipped the opt-in field.
    const mappingEmail = reportEmail || s.customer_details?.email || null

    let r2Result: Awaited<ReturnType<typeof getReportDetailed>>
    let dbRecord: {
      id: string
      userId: string | null
      status: string
      stripeSessionId: string | null
    } | null
    try {
      ;[r2Result, dbRecord] = await Promise.all([
        getReportDetailed(reportId),
        prisma.reportRecord.findUnique({
          where: { id: reportId },
          select: { id: true, userId: true, status: true, stripeSessionId: true },
        }),
      ])
    } catch (err) {
      log.warn(
        { reportId, err: err instanceof Error ? err.message : String(err) },
        'R2/DB check failed during reconcile — skipping session'
      )
      continue
    }

    if (r2Result.status === 'storage_error') {
      log.warn(
        { reportId, err: r2Result.error },
        'R2 storage error during reconcile — skipping session'
      )
      continue
    }

    const missingR2 = r2Result.status !== 'found'
    // missingDb is only unexpected when an email was available — without any
    // email the webhook can't create a User, so no DB record is expected.
    const missingDb = !dbRecord
    // Record exists but ownership was never mapped (webhook may have missed it).
    const nullOwnership = !!dbRecord && !dbRecord.userId && !!mappingEmail
    // Record exists in a terminal failure state despite a paid Stripe session.
    // Transitional statuses (GENERATING, CHECKOUT_STARTED, READY_FOR_PREVIEW) are
    // expected within the 24h lookback window and do not indicate a gap.
    const badStatus = !!dbRecord && dbRecord.status === 'FAILED'
    // Record references a different Stripe session — could indicate a replay or data corruption.
    const sessionMismatch =
      !!dbRecord && !!dbRecord.stripeSessionId && dbRecord.stripeSessionId !== s.id

    if (missingR2 || missingDb || nullOwnership || badStatus || sessionMismatch) {
      missing.push({
        sessionId: s.id,
        reportId,
        emailHash: mappingEmail ? hashEmail(mappingEmail) : null,
        missingR2,
        missingDb,
        noEmailAvailable: !mappingEmail,
        nullOwnership,
        badStatus,
        sessionMismatch,
      })
    }
  }

  // Split gaps by severity:
  //   critical — R2 missing (report lost), DB missing when email existed (recovery broken),
  //              null ownership when email is available, or session ID mismatch
  //   expected — DB missing but no email was available (no DB record is by design)
  const critical = missing.filter(
    (m) =>
      m.missingR2 || (m.missingDb && !m.noEmailAvailable) || m.nullOwnership || m.sessionMismatch
  )
  const expected = missing.filter((m) => !m.missingR2 && m.missingDb && m.noEmailAvailable)
  // FAILED-status records: report is in R2 (single-report session works), but the DB
  // record is in a terminal failure state despite a paid Stripe session. Not critical,
  // but surfaced for operator visibility.
  const badStatusCount = missing.filter((m) => m.badStatus && !critical.includes(m)).length

  const durationMs = Date.now() - startedAt
  log.info(
    {
      event: 'cron_reconcile',
      sessionsChecked: paid.length,
      critical: critical.length,
      expected: expected.length,
      badStatus: badStatusCount,
      truncated,
      durationMs,
    },
    'stripe reconciliation completed'
  )

  if (critical.length > 0 || truncated) {
    try {
      await notifySlack({
        severity: 'critical',
        title: `Stripe reconciliation: ${critical.length} critical gap(s)${truncated ? ' (results truncated)' : ''}`,
        details: {
          critical: critical.slice(0, 10),
          totalCritical: critical.length,
          expectedNoEmail: expected.length,
          badStatus: badStatusCount,
          truncated,
        },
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
    critical: critical.length,
    expectedNoEmail: expected.length,
    badStatus: badStatusCount,
    truncated,
    durationMs,
  })
}
