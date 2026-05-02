import { type NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import stripe from '@/lib/stripe'
import { signSession, verifySession } from '@/lib/session'
import { validateAuthEnv } from '@/lib/env'
import { consumeAuthNonce } from '@/lib/kv'
import { getReport } from '@/lib/r2'
import { notifySlack } from '@/lib/alerts'
import { isValidUUID } from '@/lib/validation'
import logger from '@/lib/logger'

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

  const nonceOk = await consumeAuthNonce(sessionId, nonce)
  if (!nonceOk) {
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

  const report = await getReport(reportId)
  if (!report) {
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

  const cookieStore = await cookies()
  const existingToken = cookieStore.get('session')?.value ?? ''
  const existingSession = await verifySession(existingToken)

  const response = NextResponse.redirect(new URL(`/results?report_id=${reportId}`, request.url))

  // If the buyer is already authenticated as a user, their session remains
  // unchanged — the webhook already mapped the ReportRecord to their account.
  // Otherwise mint a single-report session scoped to this reportId.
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
