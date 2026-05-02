import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { kv } from '@vercel/kv'
import logger from '@/lib/logger'

type RouteLimit = {
  // KV key prefix; counters are per-route so limits don't share buckets.
  bucket: string
  windowSeconds: number
  max: number
}

// Per-route rate limits. Keep this list small and the matcher in sync below.
// Static routes use exact-match; prefix entries (ending in '/') match any sub-path.
const ROUTE_LIMITS: Record<string, RouteLimit> = {
  '/api/generate': { bucket: 'generate', windowSeconds: 60, max: 5 },
  '/api/checkout': { bucket: 'checkout', windowSeconds: 60, max: 10 },
  '/api/preview': { bucket: 'preview', windowSeconds: 60, max: 30 },
  // Status SSE is polled frequently during generation; 120/min allows ~2 req/s
  // per IP while still blocking runaway scrapers.
  '/api/status/': { bucket: 'status', windowSeconds: 60, max: 120 },
  '/api/auth/magic-link': { bucket: 'magic-link', windowSeconds: 60, max: 5 },
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  const limit =
    ROUTE_LIMITS[path] ??
    Object.entries(ROUTE_LIMITS).find(([k]) => k.endsWith('/') && path.startsWith(k))?.[1]
  if (!limit) {
    return NextResponse.next()
  }

  const ip =
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    'unknown'

  const key = `rl:${limit.bucket}:${ip}`

  try {
    const count = await kv.incr(key)
    // NX: set TTL only if none exists — no-op on normal requests, recovers
    // the window if a previous expire call was lost (process crash, KV blip).
    await kv.expire(key, limit.windowSeconds, 'NX')

    if (count > limit.max) {
      const ttl = await kv.ttl(key)
      return new NextResponse('Too Many Requests', {
        status: 429,
        headers: {
          'Retry-After': String(Math.max(ttl, 1)),
        },
      })
    }
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'KV rate limit check failed — failing open'
    )
    // Fail closed for the expensive generation route so a KV outage cannot be
    // exploited to bypass cost protection.
    if (path === '/api/generate') {
      return new NextResponse('Rate limit unavailable', { status: 503 })
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    '/api/generate',
    '/api/checkout',
    '/api/preview',
    '/api/status/:path*',
    '/api/auth/magic-link',
  ],
}
