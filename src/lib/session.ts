import { SignJWT, jwtVerify } from 'jose'
import type { SessionPayload } from './types'

function getSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error('SESSION_SECRET env var is required')
  if (secret.length < 32)
    throw new Error('SESSION_SECRET must be at least 32 characters (HS256 needs 256-bit key)')
  return new TextEncoder().encode(secret)
}

export async function signSession(reportId: string): Promise<string> {
  return new SignJWT({ kind: 'single_report', reportId } as Record<string, unknown>)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getSecret())
}

export async function signUserSession(userId: string): Promise<string> {
  return new SignJWT({ kind: 'user', userId } as Record<string, unknown>)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(getSecret())
}

export async function verifySession(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret())
    if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') {
      return null
    }
    if (payload.kind === 'single_report' && typeof payload.reportId === 'string') {
      return {
        kind: 'single_report',
        reportId: payload.reportId,
        iat: payload.iat,
        exp: payload.exp,
      }
    }
    if (payload.kind === 'user' && typeof payload.userId === 'string') {
      return { kind: 'user', userId: payload.userId, iat: payload.iat, exp: payload.exp }
    }
    return null
  } catch {
    return null
  }
}
