import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import stripe from '@/lib/stripe'
import { validateWebhookEnv } from '@/lib/env'
import { notifySlack } from '@/lib/alerts'
import { getReportDetailed } from '@/lib/r2'
import { sendReportEmail } from '@/lib/email'
import logger from '@/lib/logger'
import { prisma } from '@/lib/db'

export async function POST(req: Request) {
  validateWebhookEnv()
  const requestId = randomUUID()
  const log = logger.child({ requestId, route: 'webhook' })
  const body = await req.text()
  const sig = req.headers.get('stripe-signature')

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET

  let event
  try {
    if (!webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not set')
    if (!sig) throw new Error('Missing stripe-signature header')
    event = stripe().webhooks.constructEvent(body, sig, webhookSecret)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid signature'
    // Signature failures could mean misconfiguration or active tampering;
    // either way someone needs to look at it.
    log.error({ err: message, hasSignature: !!sig }, 'Stripe webhook signature verification failed')
    await notifySlack({
      severity: 'critical',
      title: 'Stripe webhook signature verification failed',
      details: { error: message, hasSignature: !!sig },
      requestId,
    })
    return NextResponse.json({ error: message }, { status: 400 })
  }

  log.info({ stripeEventId: event.id, eventType: event.type }, 'webhook event received')

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as {
      payment_status: string | null
      metadata: Record<string, string> | null
      id: string
      customer_email: string | null
      customer_details: { email: string | null } | null
      amount_total: number | null
      currency: string | null
    }

    if (session.payment_status !== 'paid') {
      return NextResponse.json({ received: true })
    }

    const reportId = session.metadata?.reportId
    if (!reportId) {
      log.error(
        { stripeEventId: event.id, sessionId: session.id },
        'Missing reportId in session metadata'
      )
      // A paid session without a reportId is a data loss event — the customer
      // paid but cannot reach their report.
      await notifySlack({
        severity: 'critical',
        title: 'Paid Stripe session missing reportId metadata',
        details: {
          stripeEventId: event.id,
          sessionId: session.id,
          customerEmail: session.customer_email,
        },
        requestId,
      })
      return NextResponse.json({ received: true })
    }

    // Send the email-me-a-copy if the user opted in at the paywall. Empty
    // string in metadata = explicit opt-out (no email entered). Failures
    // here must NOT 5xx the webhook — Stripe will retry which would queue
    // duplicate sends. Log + Slack-alert and acknowledge instead.
    const reportEmail = session.metadata?.reportEmail
    let emailSent = false
    let emailReason: string | undefined
    if (reportEmail) {
      const r2Result = await getReportDetailed(reportId)
      if (r2Result.status === 'storage_error') {
        log.warn(
          { stripeEventId: event.id, sessionId: session.id, reportId, err: r2Result.error },
          'R2 storage error when sending email'
        )
        await notifySlack({
          severity: 'critical',
          title: 'Email opt-in failed: R2 storage error',
          details: {
            stripeEventId: event.id,
            sessionId: session.id,
            reportId,
            error: r2Result.error,
          },
          requestId,
        })
        emailReason = 'r2-storage-error'
      } else if (r2Result.status !== 'found') {
        log.warn(
          { stripeEventId: event.id, sessionId: session.id, reportId },
          'Report not found in R2 when sending email — likely TTL race or write failure'
        )
        await notifySlack({
          severity: 'critical',
          title: 'Email opt-in failed: report missing from R2',
          details: { stripeEventId: event.id, sessionId: session.id, reportId },
          requestId,
        })
        emailReason = 'report-missing-from-r2'
      } else {
        const result = await sendReportEmail({ to: reportEmail, reportId, report: r2Result.report })
        if (result.ok) {
          emailSent = true
        } else {
          log.warn(
            { stripeEventId: event.id, sessionId: session.id, reportId, reason: result.reason },
            'Report email send failed'
          )
          await notifySlack({
            severity: 'warning',
            title: 'Report email send failed',
            details: {
              stripeEventId: event.id,
              sessionId: session.id,
              reportId,
              reason: result.reason,
            },
            requestId,
          })
          emailReason = result.reason
        }
      }
    }

    // Map ReportRecord to User for all paid buyers, not just email opt-ins.
    // reportEmail = explicit opt-in address; fall back to session.customer_details.email
    // (the address Stripe collected at checkout) for buyers who skipped the opt-in.
    // This ensures every paid report has an account-level recovery path.
    // Email delivery is still gated on reportEmail above; mappingEmail is only
    // used for DB association and is never emailed here.
    const mappingEmail = reportEmail || session.customer_details?.email || null
    const finalStatus = emailSent ? 'EMAIL_SENT' : 'PAID'
    if (mappingEmail) {
      // Two-step so Stripe retries are idempotent. Upsert user first, then
      // upsert the report record — safe to replay on Stripe webhook retries.
      try {
        const user = await prisma.user.upsert({
          where: { email: mappingEmail.toLowerCase() },
          update: {},
          create: { email: mappingEmail.toLowerCase() },
        })

        const existingReport = await prisma.reportRecord.findUnique({ where: { id: reportId } })
        if (existingReport?.userId && existingReport.userId !== user.id) {
          // Authenticated app ownership wins over Stripe billing email. The signed-in
          // buyer was mapped synchronously in /api/auth; the Stripe email here is
          // billing/recovery metadata only. Record payment fields, leave userId alone.
          await prisma.reportRecord.update({
            where: { id: reportId },
            data: {
              status: finalStatus,
              stripeSessionId: session.id,
              customerEmail: mappingEmail.toLowerCase(),
              amountPaidCents: session.amount_total ?? null,
              currency: session.currency ?? null,
              paidAt: new Date(),
            },
          })

          log.warn(
            {
              reportId,
              existingUserId: existingReport.userId,
              stripeDerivedUserId: user.id,
              mappingEmail: mappingEmail.toLowerCase(),
              event: 'ownership_divergence_preserved',
            },
            'Stripe billing email resolved to a different user than authenticated owner; preserved existing owner'
          )
        } else {
          await prisma.reportRecord.upsert({
            where: { id: reportId },
            update: {
              userId: user.id,
              status: finalStatus,
              stripeSessionId: session.id,
              customerEmail: mappingEmail.toLowerCase(),
              amountPaidCents: session.amount_total ?? null,
              currency: session.currency ?? null,
              paidAt: new Date(),
            },
            create: {
              id: reportId,
              userId: user.id,
              status: finalStatus,
              stripeSessionId: session.id,
              customerEmail: mappingEmail.toLowerCase(),
              amountPaidCents: session.amount_total ?? null,
              currency: session.currency ?? null,
              paidAt: new Date(),
            },
          })
          log.info({ reportId }, 'Successfully mapped report to user in DB')
        }
      } catch (dbErr) {
        log.error(
          { err: dbErr instanceof Error ? dbErr.message : String(dbErr), reportId },
          'Failed to map report to user in DB'
        )
      }
    } else {
      log.warn(
        { stripeEventId: event.id, sessionId: session.id, reportId },
        'No email available for DB mapping — report will be inaccessible via account recovery'
      )
    }

    // Audit trail so support can reconstruct `stripe session → reportId` from
    // a customer-supplied receipt alone (grep by sessionId or stripeEventId).
    log.info(
      {
        stripeEventId: event.id,
        sessionId: session.id,
        reportId,
        reportEmail: reportEmail || null,
        emailSent,
        emailReason: emailReason ?? null,
      },
      'paid session processed'
    )
  }

  return NextResponse.json({ received: true })
}
