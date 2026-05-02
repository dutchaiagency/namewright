import { type NextRequest, NextResponse } from 'next/server'
import { getReport } from '@/lib/r2'
import { toPreviewCandidates } from '@/lib/types'
import { isValidUUID } from '@/lib/validation'

// Privacy model: this endpoint is intentionally unauthenticated.
// The preview is the pre-payment teaser shown to all visitors. Sensitive
// details (trademark notes, domain breakdown) are not exposed.
// teaserRationale (≤160 chars) is intentionally included for conversion;
// the full rationale requires a paid session.
// The reportId is a UUIDv4 (122 bits of entropy), making brute-force
// discovery infeasible. Rate limiting applies via the proxy middleware.
export async function GET(request: NextRequest) {
  const reportId = request.nextUrl.searchParams.get('report_id')

  if (!reportId || !isValidUUID(reportId)) {
    return NextResponse.json(
      { error: 'report_id is required and must be a valid UUID' },
      { status: 400 }
    )
  }

  const report = await getReport(reportId)

  if (!report) {
    return NextResponse.json({ error: 'Report not found or expired' }, { status: 404 })
  }

  return NextResponse.json({
    summary: report.summary,
    preview: toPreviewCandidates(report.candidates.slice(0, 3)),
    totalCount: report.candidates.length,
  })
}
