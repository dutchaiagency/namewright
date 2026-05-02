import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { setMagicLink } from '@/lib/kv'
import { prisma } from '@/lib/db'
import { sendMagicLinkEmail } from '@/lib/email'
import logger from '@/lib/logger'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(req: Request) {
  try {
    const { email } = await req.json()

    const normalizedEmail = typeof email === 'string' ? email.toLowerCase().trim() : ''

    if (!normalizedEmail || !EMAIL_RE.test(normalizedEmail)) {
      return NextResponse.json({ error: 'Invalid email' }, { status: 400 })
    }

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } })

    if (user) {
      const token = randomBytes(32).toString('base64url')
      await setMagicLink(token, normalizedEmail)

      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
      const magicLinkUrl = `${appUrl}/api/auth/verify?token=${token}`

      await sendMagicLinkEmail(normalizedEmail, magicLinkUrl)
    }

    // Always return success even if user doesn't exist, to prevent email enumeration
    return NextResponse.json({ success: true })
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), route: 'magic-link' },
      'magic-link request failed'
    )
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}
