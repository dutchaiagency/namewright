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
  } catch {
    // Network error or timeout — fail open so Cloudflare outages don't block real users.
    // The quota guard and Inngest idempotency still limit abuse.
    return true
  }
}
