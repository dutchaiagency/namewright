import {
  validateAuthEnv,
  validateCheckoutEnv,
  validateEnv,
  validateGenerationEnv,
  validateProductionOpsEnv,
} from '@/lib/env'

const BASE_ENV: Record<string, string> = {
  ANTHROPIC_API_KEY: 'sk-test',
  STRIPE_SECRET_KEY: 'sk_test',
  STRIPE_WEBHOOK_SECRET: 'whsec_test',
  KV_REST_API_URL: 'https://kv.example.com',
  KV_REST_API_TOKEN: 'kv_token',
  SESSION_SECRET: 'super-secret-at-least-32-chars!!',
  NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://localhost/test',
  R2_ACCESS_KEY_ID: 'r2_key',
  R2_SECRET_ACCESS_KEY: 'r2_secret',
  R2_BUCKET_NAME: 'test-bucket',
  R2_ENDPOINT_URL: 'http://localhost:9000',
}

function withEnv(overrides: Record<string, string | undefined>, fn: () => void) {
  const saved: Record<string, string | undefined> = {}
  for (const key of Object.keys({ ...BASE_ENV, ...overrides })) {
    saved[key] = process.env[key]
  }
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  try {
    fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
}

describe('validateEnv', () => {
  it('passes when all required vars are set with R2_ENDPOINT_URL', () => {
    withEnv({}, () => {
      expect(() => validateEnv()).not.toThrow()
    })
  })

  it('passes when R2_ACCOUNT_ID is set instead of R2_ENDPOINT_URL', () => {
    withEnv({ R2_ENDPOINT_URL: undefined, R2_ACCOUNT_ID: 'abc123' }, () => {
      expect(() => validateEnv()).not.toThrow()
    })
  })

  it('throws when DATABASE_URL is missing', () => {
    withEnv({ DATABASE_URL: undefined }, () => {
      expect(() => validateEnv()).toThrow(/DATABASE_URL/)
    })
  })

  it('throws when R2_ACCESS_KEY_ID is missing', () => {
    withEnv({ R2_ACCESS_KEY_ID: undefined }, () => {
      expect(() => validateEnv()).toThrow(/R2_ACCESS_KEY_ID/)
    })
  })

  it('throws when both R2_ACCOUNT_ID and R2_ENDPOINT_URL are absent', () => {
    withEnv({ R2_ENDPOINT_URL: undefined, R2_ACCOUNT_ID: undefined }, () => {
      expect(() => validateEnv()).toThrow(/R2_ACCOUNT_ID or R2_ENDPOINT_URL/)
    })
  })

  it('throws when ANTHROPIC_API_KEY is missing', () => {
    withEnv({ ANTHROPIC_API_KEY: undefined }, () => {
      expect(() => validateEnv()).toThrow(/ANTHROPIC_API_KEY/)
    })
  })
})

describe('validateGenerationEnv', () => {
  it('passes when required vars including DATABASE_URL are set', () => {
    withEnv({}, () => {
      expect(() => validateGenerationEnv()).not.toThrow()
    })
  })

  it('throws when DATABASE_URL is missing', () => {
    withEnv({ DATABASE_URL: undefined }, () => {
      expect(() => validateGenerationEnv()).toThrow(/DATABASE_URL/)
    })
  })
})

describe('validateCheckoutEnv', () => {
  it('passes when required vars including DATABASE_URL are set', () => {
    withEnv({}, () => {
      expect(() => validateCheckoutEnv()).not.toThrow()
    })
  })

  it('throws when DATABASE_URL is missing', () => {
    withEnv({ DATABASE_URL: undefined }, () => {
      expect(() => validateCheckoutEnv()).toThrow(/DATABASE_URL/)
    })
  })
})

describe('validateAuthEnv', () => {
  it('passes when required vars including DATABASE_URL are set', () => {
    withEnv({}, () => {
      expect(() => validateAuthEnv()).not.toThrow()
    })
  })

  it('throws when DATABASE_URL is missing', () => {
    withEnv({ DATABASE_URL: undefined }, () => {
      expect(() => validateAuthEnv()).toThrow(/DATABASE_URL/)
    })
  })
})

const PROD_OPS_BASE: Record<string, string> = {
  CRON_SECRET: 'cron-secret',
  TURNSTILE_SECRET_KEY: 'turnstile-secret',
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'turnstile-site',
  INNGEST_SIGNING_KEY: 'signkey-test',
}

describe('validateProductionOpsEnv', () => {
  it('no-ops when NODE_ENV is not production', () => {
    withEnv(
      {
        NODE_ENV: 'test',
        CRON_SECRET: undefined,
        TURNSTILE_SECRET_KEY: undefined,
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        INNGEST_SIGNING_KEY: undefined,
      },
      () => {
        expect(() => validateProductionOpsEnv()).not.toThrow()
      }
    )
  })

  it.each([
    ['CRON_SECRET', { CRON_SECRET: undefined }],
    ['TURNSTILE_SECRET_KEY', { TURNSTILE_SECRET_KEY: undefined }],
    ['NEXT_PUBLIC_TURNSTILE_SITE_KEY', { NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined }],
    ['INNGEST_SIGNING_KEY', { INNGEST_SIGNING_KEY: undefined }],
  ] as const)('throws when enforced production and %s is missing', (_label, unset) => {
    withEnv(
      { NODE_ENV: 'production', VERCEL_ENV: 'production', ...PROD_OPS_BASE, ...unset },
      () => {
        expect(() => validateProductionOpsEnv()).toThrow(new RegExp(Object.keys(unset)[0]))
      }
    )
  })

  it('passes in enforced production when all prod ops vars are set', () => {
    withEnv({ NODE_ENV: 'production', VERCEL_ENV: 'production', ...PROD_OPS_BASE }, () => {
      expect(() => validateProductionOpsEnv()).not.toThrow()
    })
  })

  it('no-ops on Vercel preview even when NODE_ENV is production and vars are unset', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        VERCEL_ENV: 'preview',
        CRON_SECRET: undefined,
        TURNSTILE_SECRET_KEY: undefined,
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
        INNGEST_SIGNING_KEY: undefined,
      },
      () => {
        expect(() => validateProductionOpsEnv()).not.toThrow()
      }
    )
  })

  it('throws when NODE_ENV is production, VERCEL_ENV unset, and a prod ops var is missing', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        VERCEL_ENV: undefined,
        ...PROD_OPS_BASE,
        INNGEST_SIGNING_KEY: undefined,
      },
      () => {
        expect(() => validateProductionOpsEnv()).toThrow(/INNGEST_SIGNING_KEY/)
      }
    )
  })
})
