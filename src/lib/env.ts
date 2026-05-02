function assertPresent(vars: readonly string[]): void {
  const missing = vars.filter((key) => !process.env[key])
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`)
  }
}

function assertR2(): void {
  if (!process.env.R2_ACCOUNT_ID && !process.env.R2_ENDPOINT_URL) {
    throw new Error(
      'Missing required environment variable: R2_ACCOUNT_ID or R2_ENDPOINT_URL (one required)'
    )
  }
}

export function validateGenerationEnv(): void {
  assertPresent([
    'ANTHROPIC_API_KEY',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'NEXT_PUBLIC_APP_URL',
    'DATABASE_URL',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ])
  assertR2()
}

export function validateCheckoutEnv(): void {
  assertPresent([
    'STRIPE_SECRET_KEY',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'NEXT_PUBLIC_APP_URL',
    'DATABASE_URL',
  ])
}

export function validateWebhookEnv(): void {
  assertPresent(['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'DATABASE_URL'])
}

export function validateAuthEnv(): void {
  assertPresent([
    'STRIPE_SECRET_KEY',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'SESSION_SECRET',
    'NEXT_PUBLIC_APP_URL',
    'DATABASE_URL',
  ])
}

export function validateStorageEnv(): void {
  assertPresent(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'])
  assertR2()
}

// Full validation — all vars required. Used by health check and startup assertions.
export function validateEnv(): void {
  assertPresent([
    'ANTHROPIC_API_KEY',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'SESSION_SECRET',
    'NEXT_PUBLIC_APP_URL',
    'DATABASE_URL',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ])
  assertR2()
}

/** Production-only operational vars (cron, Turnstile, Inngest signing). Shared with deep health. */
export const PRODUCTION_OPS_ENV_VARS = [
  'CRON_SECRET',
  'TURNSTILE_SECRET_KEY',
  'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
  'INNGEST_SIGNING_KEY',
] as const

/**
 * True when prod-ops vars must be present: `NODE_ENV === 'production'` and not a Vercel
 * preview/dev deploy (those also set `NODE_ENV=production` but `VERCEL_ENV=preview|development`).
 * Self-hosted / `next start` (no `VERCEL_ENV`) still enforces.
 */
export function shouldEnforceProductionOpsEnv(): boolean {
  if (process.env.NODE_ENV !== 'production') return false
  const vercelEnv = process.env.VERCEL_ENV
  if (vercelEnv === 'preview' || vercelEnv === 'development') return false
  return true
}

/**
 * Validates operational/security env that must be present in enforced production contexts.
 * No-op when `shouldEnforceProductionOpsEnv()` is false (dev, test, Vercel preview).
 * Used by `/api/inngest` (fail-fast) and `/api/health/deep` degradation logic.
 */
export function validateProductionOpsEnv(): void {
  if (!shouldEnforceProductionOpsEnv()) return
  assertPresent(PRODUCTION_OPS_ENV_VARS)
}
