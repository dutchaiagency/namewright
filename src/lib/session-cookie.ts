export const SESSION_COOKIE_NAME = 'session'
export const SINGLE_REPORT_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60
export const USER_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export function isProductionCookie(nodeEnv = process.env.NODE_ENV) {
  return nodeEnv === 'production'
}

export function sessionCookieOptions(maxAge: number, nodeEnv = process.env.NODE_ENV) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: isProductionCookie(nodeEnv),
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  }
}
