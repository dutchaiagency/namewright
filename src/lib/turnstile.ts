import logger from '@/lib/logger'

export async function verifyTurnstile(token: string, ip?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) {
    // Fail open in non-production so local dev works without Turnstile keys.
    // Fail closed in production so a misconfigured key doesn't silently bypass cost protection.
    return process.env.NODE_ENV !== 'production'
  }

  const form = new FormData()
  form.append('secret', secret)
  form.append('response', token)
  if (ip) form.append('remoteip', ip)

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(5000),
    })
    const data = (await res.json()) as { success?: boolean }
    return data.success === true
  } catch (err) {
    // Network error or timeout — fail closed in production so a Cloudflare outage
    // cannot be exploited to bypass bot protection on the expensive generation route.
    logger.warn(
      { event: 'turnstile_network_error', err: err instanceof Error ? err.message : String(err) },
      'Turnstile network error during verification'
    )
    return process.env.NODE_ENV !== 'production'
  }
}
