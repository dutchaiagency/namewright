import { kv } from '@vercel/kv'
import type { PreviewCandidate } from './types'

// Nonce is single-use (atomic getdel below) — 24h is plenty for the
// post-checkout redirect window. Deliberately shorter than report TTL.
const NONCE_TTL_SECONDS = 24 * 60 * 60

export async function setAuthNonce(stripeSessionId: string, nonce: string): Promise<void> {
  await kv.set(`auth-nonce:${stripeSessionId}`, nonce, { ex: NONCE_TTL_SECONDS })
}

// Reads the nonce without deleting. Returns true only when the stored value matches.
// Used by `/api/auth` to validate the CSRF/session-fixation guard before Stripe/R2;
// single-use is enforced by `consumeAuthNonce` (atomic `getdel`) after paid+R2, before DB/cookie.
export async function peekAuthNonce(
  stripeSessionId: string,
  providedNonce: string
): Promise<boolean> {
  const stored = await kv.get<string>(`auth-nonce:${stripeSessionId}`)
  return stored !== null && stored === providedNonce
}

// Returns true if the nonce matched and was consumed; false if missing or mismatched.
// Atomic via DEL (kv.getdel) so a nonce can only be consumed once.
export async function consumeAuthNonce(
  stripeSessionId: string,
  providedNonce: string
): Promise<boolean> {
  const stored = await kv.getdel<string>(`auth-nonce:${stripeSessionId}`)
  return stored !== null && stored === providedNonce
}

export async function setMagicLink(token: string, email: string): Promise<void> {
  const key = `magic_link:${token}`
  await kv.set(key, email, { ex: 900 }) // 15 mins
}

export async function consumeMagicLink(token: string): Promise<string | null> {
  return await kv.getdel<string>(`magic_link:${token}`)
}

const DEFAULT_JOB_TIMEOUT_MS = 10 * 60 * 1000

export function isJobTimedOut(
  payload: JobStatusPayload,
  now: number,
  timeoutMs: number = DEFAULT_JOB_TIMEOUT_MS
): boolean {
  if (payload.status !== 'pending' || payload.startedAt === undefined) return false
  return now - payload.startedAt > timeoutMs
}

export type JobStatusPayload =
  | { status: 'pending'; startedAt?: number }
  | {
      status: 'completed'
      reportId: string
      preview: PreviewCandidate[]
      summary: string
      totalCount: number
    }
  | { status: 'failed'; error: string }

export async function setJobStatus(jobId: string, payload: JobStatusPayload): Promise<void> {
  // Keep the status for 24 hours
  await kv.set(`job:${jobId}`, payload, { ex: 24 * 60 * 60 })
}

export async function getJobStatus(jobId: string): Promise<JobStatusPayload | null> {
  return await kv.get<JobStatusPayload>(`job:${jobId}`)
}

const DEFAULT_DAILY_QUOTA = 20

export async function checkAndIncrementDailyQuota(ip: string): Promise<boolean> {
  const max = Number(process.env.GENERATE_DAILY_QUOTA ?? DEFAULT_DAILY_QUOTA)
  const date = new Date().toISOString().slice(0, 10)
  const key = `quota:generate:daily:${ip}:${date}`
  const count = await kv.incr(key)
  // Set TTL on low counts to tolerate the incr+expire race window: if the process
  // dies between incr and expire on count=1 the key would persist forever. Extending
  // to count<=2 means a second request will always re-apply the TTL.
  if (count <= 2) {
    await kv.expire(key, 86400)
  }
  return count <= max
}
