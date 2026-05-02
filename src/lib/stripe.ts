import Stripe from 'stripe'

// InstanceType<typeof Stripe> extracts the instance type from the callable
// constructor — required under moduleResolution:node where the CJS re-export
// wraps Stripe as a namespace (StripeConstructor), not a plain class.
let _stripe: InstanceType<typeof Stripe> | null = null

export default function stripe(): InstanceType<typeof Stripe> {
  if (!_stripe) {
    const key = process.env.STRIPE_SECRET_KEY
    if (!key) throw new Error('STRIPE_SECRET_KEY env var is required')
    _stripe = new Stripe(key, {
      apiVersion: '2026-03-25.dahlia',
    })
  }
  return _stripe
}
