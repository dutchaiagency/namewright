import {
  SESSION_COOKIE_NAME,
  SINGLE_REPORT_SESSION_MAX_AGE_SECONDS,
  USER_SESSION_MAX_AGE_SECONDS,
  sessionCookieOptions,
} from '@/lib/session-cookie'

describe('sessionCookieOptions', () => {
  it('uses a shared session cookie shape for auth routes', () => {
    expect(sessionCookieOptions(SINGLE_REPORT_SESSION_MAX_AGE_SECONDS, 'test')).toEqual({
      name: SESSION_COOKIE_NAME,
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 604800,
    })
  })

  it('sets Secure only in production', () => {
    expect(sessionCookieOptions(USER_SESSION_MAX_AGE_SECONDS, 'development').secure).toBe(false)
    expect(sessionCookieOptions(USER_SESSION_MAX_AGE_SECONDS, 'production').secure).toBe(true)
  })

  it('supports clearing the same cookie with maxAge zero', () => {
    expect(sessionCookieOptions(0, 'test')).toEqual({
      name: SESSION_COOKIE_NAME,
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    })
  })
})
