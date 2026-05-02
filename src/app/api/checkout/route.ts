import { randomUUID } from 'crypto'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import stripe from '@/lib/stripe'
import { validateCheckoutEnv } from '@/lib/env'
import { setAuthNonce } from '@/lib/kv'
import { getReport } from '@/lib/r2'
import { verifySession } from '@/lib/session'
import { isValidUUID } from '@/lib/validation'
import logger from '@/lib/logger'
import { prisma } from '@/lib/db'

// Light server-side email check. Stripe's own validation runs again at
// checkout time; we just want to reject obvious garbage before storing it
// in session metadata.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Extracts the account ID from a Stripe secret key. Stripe keys have the
// stable format `sk_(test|live)_51{ACCOUNT_SUFFIX}{...}` where the 14-16
// char ACCOUNT_SUFFIX matches the suffix of the account ID `acct_1{SUFFIX}`.
// This encoding is undocumented but has been stable since 2016+.
//
// Used only for observability — we log this alongside the session ID on
// every checkout so a mismatch between STRIPE_SECRET_KEY's account and
// the local `stripe listen` CLI's authenticated account becomes visible
// in the dev log within seconds, instead of silently hanging until the
// daily stripe-reconcile cron alerts. Catches the class of bug where
// `.env.local` and local CLI auth diverge into different sandbox accounts.
//
// Fragile: if Stripe changes the key format, this falls back to null and
// we just log `stripeAccount: null`. Non-fatal.
function accountIdFromKey(key: string | undefined): string | null {
  if (!key) return null
  // Modern Stripe keys embed a 15-character account suffix after `sk_*_51`.
  // If Stripe changes this format the regex simply fails to match and we
  // log `stripeAccount: null` — diagnostic, not business-critical.
  const m = key.match(/^sk_(?:test|live)_51([A-Za-z0-9]{15})/)
  return m ? `acct_1${m[1]}` : null
}

export async function POST(req: Request) {
  validateCheckoutEnv()
  let body: { reportId?: unknown; reportEmail?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const reportId = body.reportId
  const rawEmail = body.reportEmail

  if (!reportId) {
    return NextResponse.json({ error: 'reportId is required' }, { status: 400 })
  }

  if (typeof reportId !== 'string' || !isValidUUID(reportId)) {
    return NextResponse.json({ error: 'Invalid reportId' }, { status: 400 })
  }

  const existing = await prisma.reportRecord
    .findUnique({ where: { id: reportId } })
    .catch((err: unknown) => {
      logger.warn(
        {
          route: 'checkout',
          reportId,
          err: err instanceof Error ? err.message : String(err),
        },
        'failed to look up ReportRecord; proceeding with checkout'
      )
      return null
    })

  if (existing && (existing.status === 'PAID' || existing.status === 'EMAIL_SENT')) {
    const cookieStore = await cookies()
    const token = cookieStore.get('session')?.value ?? ''
    const session = await verifySession(token)

    const isAuthorized =
      (session?.kind === 'single_report' && session.reportId === reportId) ||
      (session?.kind === 'user' && existing.userId !== null && existing.userId === session.userId)

    const appUrl = process.env.NEXT_PUBLIC_APP_URL
    if (isAuthorized) {
      logger.info(
        {
          route: 'checkout',
          reportId,
          sessionKind: session?.kind,
          event: 'already_unlocked_redirect',
        },
        'report already unlocked; redirecting to results'
      )
      return NextResponse.json({ url: `${appUrl}/results?report_id=${reportId}` })
    }

    logger.warn(
      {
        route: 'checkout',
        reportId,
        hasSession: !!session,
        event: 'already_unlocked_unauthorized',
      },
      'report already unlocked but caller is not authorized'
    )
    return NextResponse.json(
      {
        error:
          'This report has already been unlocked. Please sign in or use your original access link to view it.',
      },
      { status: 409 }
    )
  }

  const report = await getReport(reportId)
  if (!report) {
    return NextResponse.json(
      { error: 'Report not found or expired. Please generate a new report.' },
      { status: 404 }
    )
  }

  // Email is optional. Reject any non-string/non-null value so we don't put
  // arbitrary data into metadata. Empty/null = no email send on payment.
  let reportEmail: string | null = null
  if (rawEmail !== undefined && rawEmail !== null && rawEmail !== '') {
    if (typeof rawEmail !== 'string' || rawEmail.length > 254 || !EMAIL_RE.test(rawEmail.trim())) {
      return NextResponse.json({ error: 'Invalid email' }, { status: 400 })
    }
    reportEmail = rawEmail.trim().toLowerCase()
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL

  // Stripe metadata values must be strings. Use empty string as the absent
  // sentinel so the webhook can detect "no email requested" without an extra
  // shape variant.
  const metadata: Record<string, string> = { reportId, reportEmail: reportEmail ?? '' }

  // CSRF guard: bind the cookie-setting GET /api/auth call to a server-issued
  // single-use nonce, so an attacker can't craft a top-level navigation that
  // sets the victim's session cookie to a Stripe session they control.
  const nonce = randomUUID()

  let session
  try {
    session = await stripe().checkout.sessions.create({
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: 'usd',
            unit_amount: 1900,
            product_data: {
              name: 'Namewright Naming Decision Report',
              description:
                'Founder naming decision report with candidate comparison, Brand Potential, Commitment Readiness, domain strength, and preliminary trademark-risk signals',
            },
          },
          quantity: 1,
        },
      ],
      metadata,
      // Pre-fill Stripe's own email field so the user doesn't retype.
      ...(reportEmail ? { customer_email: reportEmail } : {}),
      success_url: `${appUrl}/api/auth?report_id=${reportId}&session_id={CHECKOUT_SESSION_ID}&nonce=${nonce}`,
      cancel_url: `${appUrl}/preview?report_id=${reportId}`,
    })
  } catch (err) {
    if (err instanceof Stripe.errors.StripeError) {
      logger.error({ route: 'checkout', err: err.message }, 'Stripe session create failed')
      return NextResponse.json(
        { error: 'Payment setup failed. Please try again.' },
        { status: 502 }
      )
    }
    throw err
  }

  await setAuthNonce(session.id, nonce)

  // Update non-terminal records to CHECKOUT_STARTED; create new records if none exist.
  // Terminal paid states (PAID, EMAIL_SENT) are never downgraded — a second checkout
  // attempt on an already-paid report must not corrupt the payment lineage.
  await prisma.reportRecord
    .updateMany({
      where: { id: reportId, status: { notIn: ['PAID', 'EMAIL_SENT'] } },
      data: { status: 'CHECKOUT_STARTED', stripeSessionId: session.id, customerEmail: reportEmail },
    })
    .then(() =>
      prisma.reportRecord.createMany({
        data: [
          {
            id: reportId,
            status: 'CHECKOUT_STARTED',
            stripeSessionId: session.id,
            customerEmail: reportEmail,
          },
        ],
        skipDuplicates: true,
      })
    )
    .catch((dbErr: unknown) => {
      logger.warn(
        {
          route: 'checkout',
          reportId,
          err: dbErr instanceof Error ? dbErr.message : String(dbErr),
        },
        'failed to mark CHECKOUT_STARTED in DB'
      )
    })

  // Log the Stripe account the session was created under. Derived from the
  // key's encoded account suffix — see accountIdFromKey above for the
  // rationale. Makes a .env.local ↔ `stripe listen` account mismatch
  // (the bug that silently breaks local webhook delivery) obvious on the
  // first checkout: grep the log for `stripeAccount` and compare against
  // the CLI's `stripe config --list` output.
  const stripeAccount = accountIdFromKey(process.env.STRIPE_SECRET_KEY)
  logger.info(
    {
      route: 'checkout',
      sessionId: session.id,
      stripeAccount,
      reportId,
      hasEmail: !!reportEmail,
      event: 'checkout_session_created',
    },
    'Stripe checkout session created'
  )

  return NextResponse.json({ url: session.url })
}
