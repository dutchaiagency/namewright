import { type NextRequest, NextResponse } from 'next/server'
import { consumeMagicLink } from '@/lib/kv'
import { prisma } from '@/lib/db'
import { signUserSession } from '@/lib/session'
import { sessionCookieOptions, USER_SESSION_MAX_AGE_SECONDS } from '@/lib/session-cookie'

// base64url 32 bytes = 43 chars
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token')

  if (!token || !TOKEN_RE.test(token)) {
    return NextResponse.redirect(new URL('/my-reports?error=invalid_token', request.url))
  }

  const email = await consumeMagicLink(token)

  if (!email) {
    return NextResponse.redirect(new URL('/my-reports?error=expired', request.url))
  }

  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) {
    return NextResponse.redirect(new URL('/my-reports?error=user_not_found', request.url))
  }

  const sessionToken = await signUserSession(user.id)
  const response = NextResponse.redirect(new URL('/my-reports', request.url))

  response.cookies.set({
    ...sessionCookieOptions(USER_SESSION_MAX_AGE_SECONDS),
    value: sessionToken,
  })

  return response
}
