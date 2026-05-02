import { NextResponse } from 'next/server'

// Shallow public health check for uptime monitors.
// Detailed dependency status lives at /api/health/deep (requires CRON_SECRET).
export async function GET() {
  return NextResponse.json({ status: 'ok' })
}
