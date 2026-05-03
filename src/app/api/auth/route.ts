import { type NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import stripe from '@/lib/stripe'
import { signSession, verifySession } from '@/lib/session'
import { validateAuthEnv } from '@/lib/env'
import { consumeAuthNonce, peekAuthNonce } from '@/lib/kv'
import { getReportDetailed } from '@/lib/r2'
import { notifySlack } from '@/lib/alerts'
import { isValidUUID } from '@/lib/validation'
import logger from '@/lib/logger'
import { prisma } from '@/lib/db'

export async function GET(request: NextRequest) {
  validateAuthEnv()
  const log = logger.child({ route: 'auth' })
  const sessionId = request.nextUrl.searchParams.get('session_id')
  const reportId = request.nextUrl.searchParams.get('report_id')
  const nonce = request.nextUrl.searchParams.get('nonce')

  if (!sessionId || !reportId || !isValidUUID(reportId)) {
    return NextResponse.redirect(new URL('/', request.url))
  }

  // CSRF guard: the nonce is server-issued at checkout creation and
  // single-use. Without it, SameSite=Lax would let a top-level GET set the
  // victim's session cookie to a Stripe session of the attacker's choosing.
  if (!nonce) {
    return NextResponse.json({ error: 'Invalid or expired auth link' }, { status: 403 })
  }

  const nonceValid = await peekAuthNonce(sessionId, nonce)
  if (!nonceValid) {
    return NextResponse.json({ error: 'Invalid or expired auth link' }, { status: 403 })
  }

  let stripeSession
  try {
    stripeSession = await stripe().checkout.sessions.retrieve(sessionId)
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    log.error({ err: errMsg, sessionId, reportId }, 'Stripe session retrieve failed after payment')
    await notifySlack({
      severity: 'critical',
      title: 'Paid auth: Stripe session retrieve failed',
      details: { sessionId, reportId, error: errMsg },
      requestId: sessionId,
    })
    return NextResponse.redirect(
      new URL(`/payment/recovery?report_id=${reportId}&reason=stripe-retrieve-failed`, request.url)
    )
  }

  if (stripeSession.payment_status !== 'paid' || stripeSession.metadata?.reportId !== reportId) {
    return NextResponse.redirect(new URL(`/preview?report_id=${reportId}`, request.url))
  }

  const r2Result = await getReportDetailed(reportId)
  if (r2Result.status === 'storage_error') {
    log.error(
      { sessionId, reportId, err: r2Result.error },
      'Paid session: R2 storage error after payment'
    )
    await notifySlack({
      severity: 'critical',
      title: 'Paid auth: R2 storage error',
      details: { sessionId, reportId, error: r2Result.error },
      requestId: sessionId,
    })
    return NextResponse.redirect(
      new URL(`/payment/recovery?report_id=${reportId}&reason=r2-storage-error`, request.url)
    )
  }
  if (r2Result.status !== 'found') {
    log.error({ sessionId, reportId }, 'Paid session: report missing from R2 after payment')
    await notifySlack({
      severity: 'critical',
      title: 'Paid auth: report missing from R2',
      details: { sessionId, reportId },
      requestId: sessionId,
    })
    return NextResponse.redirect(
      new URL(`/payment/recovery?report_id=${reportId}&reason=report-not-found`, request.url)
    )
  }

  // Atomic single-use after paid + R2 verification, before DB or cookie side effects,
  // so concurrent replay losers cannot mutate ReportRecord ownership. Stripe/R2 failures
  // above leave the nonce intact (success URL still retryable).
  const consumed = await consumeAuthNonce(sessionId, nonce)
  if (!consumed) {
    return NextResponse.json({ error: 'Invalid or expired auth link' }, { status: 403 })
  }

  const cookieStore = await cookies()
  const existingToken = cookieStore.get('session')?.value ?? ''
  const existingSession = await verifySession(existingToken)

  // If the buyer is already authenticated, synchronously map the ReportRecord to
  // their account before redirecting to /results. The webhook is async — without
  // this sync, the results page authorization check (record.userId === session.userId)
  // would fail if the browser redirect races ahead of webhook delivery.
  //
  // Status preservation: EMAIL_SENT is more advanced than PAID — if the webhook
  // won the race and already set EMAIL_SENT, we must not downgrade it. We advance
  // status to PAID only for records not yet in a terminal email-sent state.
  if (existingSession?.kind === 'user') {
    const reportEmail = stripeSession.metadata?.reportEmail || null
    const mappingEmail = (reportEmail ?? stripeSession.customer_details?.email) || null
    const ownershipFields = {
      userId: existingSession.userId,
      customerEmail: mappingEmail?.toLowerCase() ?? null,
      amountPaidCents: stripeSession.amount_total ?? null,
      currency: stripeSession.currency ?? null,
      paidAt: new Date(),
    }
    try {
      // Advance non-EMAIL_SENT records to PAID and set full ownership.
      await prisma.reportRecord.updateMany({
        where: { id: reportId, status: { not: 'EMAIL_SENT' } },
        data: { ...ownershipFields, status: 'PAID', stripeSessionId: stripeSession.id },
      })
      // For EMAIL_SENT records: set ownership only — preserve the terminal status.
      await prisma.reportRecord.updateMany({
        where: { id: reportId, status: 'EMAIL_SENT' },
        data: ownershipFields,
      })
      // Create if no record exists yet.
      await prisma.reportRecord.createMany({
        data: [
          {
            id: reportId,
            ...ownershipFields,
            status: 'PAID',
            stripeSessionId: stripeSession.id,
          },
        ],
        skipDuplicates: true,
      })
    } catch (dbErr: unknown) {
      const errMsg = dbErr instanceof Error ? dbErr.message : String(dbErr)
      log.error(
        { err: errMsg, reportId },
        'auth: failed to sync ownership mapping for signed-in buyer'
      )
      await notifySlack({
        severity: 'critical',
        title: 'Paid auth: DB ownership mapping failed for signed-in buyer',
        details: { reportId, sessionId, error: errMsg },
        requestId: sessionId,
      })
      return NextResponse.redirect(
        new URL(`/payment/recovery?report_id=${reportId}&reason=db-mapping-failed`, request.url)
      )
    }
  }

  const response = NextResponse.redirect(new URL(`/results?report_id=${reportId}`, request.url))

  // If the buyer is already authenticated as a user, their session remains
  // unchanged. Otherwise mint a single-report session scoped to this reportId.
  if (!existingSession || existingSession.kind !== 'user') {
    const token = await signSession(reportId)
    response.cookies.set({
      name: 'session',
      value: token,
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 604800,
    })
  }

  return response
}
