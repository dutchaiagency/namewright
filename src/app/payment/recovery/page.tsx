import Link from 'next/link'

export default async function PaymentRecoveryPage({
  searchParams,
}: {
  searchParams: Promise<{ report_id?: string; reason?: string }>
}) {
  const { report_id: reportId, reason } = await searchParams

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--color-bg)' }}>
      <header
        className="max-w-3xl mx-auto px-6 md:px-12 pt-8 pb-5 flex items-center"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center gap-2">
          <div
            style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-accent)' }}
          />
          <span
            className="display text-sm font-semibold"
            style={{ letterSpacing: '-0.01em', color: 'var(--color-text-1)', fontStyle: 'italic' }}
          >
            Namewright
          </span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 md:px-12 py-20">
        <p
          className="mono text-[10px] tracking-widest uppercase mb-3"
          style={{ color: 'var(--color-text-4)' }}
        >
          Payment received · report access issue
        </p>
        <p
          className="display font-normal leading-snug mb-5"
          style={{ fontSize: 24, letterSpacing: '-0.015em', color: 'var(--color-text-1)' }}
        >
          We couldn&apos;t load your report right now.
        </p>
        <p className="ink-soft mb-6" style={{ fontSize: 14, fontWeight: 300, lineHeight: 1.7 }}>
          Your payment went through. This is usually a transient issue — your report will be ready
          shortly. Email us and we&apos;ll get you access immediately.
        </p>

        <div
          className="p-5 mb-8 rounded-sm"
          style={{ background: 'var(--color-input-bg)', border: '1px solid var(--color-border)' }}
        >
          <p
            className="mono text-[10px] tracking-widest uppercase mb-3"
            style={{ color: 'var(--color-text-4)' }}
          >
            Contact support
          </p>
          <p className="text-sm mb-3" style={{ color: 'var(--color-text-2)', lineHeight: 1.7 }}>
            Email{' '}
            <a
              href={`mailto:support@namewright.co?subject=Report access issue${reportId ? `&body=Report ID: ${reportId}` : ''}`}
              style={{ color: 'var(--color-accent)' }}
            >
              support@namewright.co
            </a>{' '}
            with your purchase email address and we&apos;ll send your report directly.
          </p>
          {reportId && (
            <p className="mono text-xs" style={{ color: 'var(--color-text-4)' }}>
              Report ID: {reportId}
            </p>
          )}
          {reason && (
            <p className="mono text-xs mt-1" style={{ color: 'var(--color-text-4)' }}>
              Reason: {reason}
            </p>
          )}
        </div>

        <Link href="/" className="mono text-xs ink-softer hover:ink-soft transition-colors">
          ← Back to home
        </Link>
      </main>
    </div>
  )
}
