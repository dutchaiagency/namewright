import Link from 'next/link'
import type { ReportData } from '@/lib/types'
import { CandidateRow } from './CandidateRow'
import { PdfExportButton } from './PdfExportButton'
import { AffiliateLinks } from './AffiliateLinks'
import { RejectedNames } from './RejectedNames'

// Render-side fallback for R2-stored pre-curation reports that don't
// carry the server-computed `usability` field.
function deriveUsability(c: ReportData['candidates'][number]): 'usable' | 'considered' {
  if (c.usability) return c.usability
  return Object.values(c.domains.tlds).some((s) => s === 'available' || s === 'for_sale')
    ? 'usable'
    : 'considered'
}

const VERIFY_LINKS = [
  {
    label: 'USPTO TESS trademark search (US)',
    url: 'https://tmsearch.uspto.gov/search/search-information',
  },
  {
    label: 'IP Australia trademark search',
    url: 'https://search.ipaustralia.gov.au/trademarks/search/quick',
  },
  { label: 'EUIPO trademark search (EU)', url: 'https://www.tmdn.org/tmview/' },
  { label: 'WHOIS domain lookup', url: 'https://www.whois.com/whois/' },
]

export function FullReport({ report, reportId }: { report: ReportData; reportId?: string }) {
  const today = new Date().toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  return (
    <main className="max-w-3xl mx-auto px-6 md:px-12 py-10">
      <section
        className="mb-10 pb-8 reveal-item"
        style={{ borderBottom: '1px solid var(--color-border)', animationDelay: '100ms' }}
      >
        <p
          className="mono text-[10px] tracking-widest uppercase mb-3"
          style={{ color: 'var(--color-text-4)' }}
        >
          Brief
        </p>
        <p
          className="display text-xl md:text-2xl font-medium leading-snug"
          style={{ letterSpacing: '-0.02em', color: 'var(--color-text-1)' }}
        >
          {report.summary}
        </p>
      </section>

      <section className="mb-10 reveal-item" style={{ animationDelay: '150ms' }}>
        <aside
          className="border-l-2 px-4 py-3 italic"
          style={{
            borderLeftColor: 'var(--color-text-4)',
            color: 'var(--color-text-3)',
            fontSize: 13,
            lineHeight: 1.5,
            backgroundColor: 'var(--color-bg-soft, #f9fafb)',
          }}
        >
          Preliminary research-grade screening — not a legal opinion. Verify with a domain registrar
          and a qualified IP attorney before filing or registering.
        </aside>
      </section>

      {report.topPicks.length > 0 && (
        <section className="mb-14">
          <p
            className="mono text-[10px] tracking-widest uppercase mb-6"
            style={{ color: 'var(--color-text-4)' }}
          >
            Top picks
          </p>
          <div>
            {report.topPicks.map((pick, i) => {
              const candidate = report.candidates.find((c) => c.name === pick.name)
              const triadLabel = candidate?.triadLabel

              return (
                <div
                  key={pick.name}
                  className="py-5 flex gap-6 reveal-item"
                  style={{
                    borderBottom: '1px solid var(--color-border)',
                    animationDelay: `${(i + 2) * 100}ms`,
                  }}
                >
                  <span
                    className="mono text-xs font-bold shrink-0 w-6 pt-0.5"
                    style={{ color: 'var(--color-accent)' }}
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-2">
                      <h3
                        className="display text-2xl"
                        style={{
                          letterSpacing: '-0.025em',
                          color: 'var(--color-text-1)',
                          fontWeight: 700,
                        }}
                      >
                        {pick.name}
                      </h3>
                      {triadLabel === 'safe' && (
                        <span className="bg-[#EAEAEA] text-[#111111] px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
                          The Safe Bet
                        </span>
                      )}
                      {triadLabel === 'bold' && (
                        <span className="bg-[#FF4F00] text-white px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
                          The Bold Move
                        </span>
                      )}
                      {triadLabel === 'best' && (
                        <span className="bg-[#111111] text-white px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
                          Best All-Rounder
                        </span>
                      )}
                    </div>
                    <p
                      className="ink-soft leading-relaxed mb-3"
                      style={{ fontSize: 14, fontWeight: 300 }}
                    >
                      {pick.reasoning}
                    </p>
                    <p className="mono text-[10px] tracking-widest uppercase mb-1 ink-softer">
                      Next steps
                    </p>
                    <p
                      className="ink-soft leading-relaxed"
                      style={{ fontSize: 14, fontWeight: 300 }}
                    >
                      {pick.nextSteps}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {(() => {
        const usable = report.candidates.filter((c) => deriveUsability(c) === 'usable')
        const considered = report.candidates.filter((c) => deriveUsability(c) === 'considered')
        return (
          <>
            <section className="mb-14">
              <div
                className="flex items-baseline justify-between mb-3 pb-3"
                style={{ borderBottom: '1px solid var(--color-border)' }}
              >
                <p
                  className="mono text-[10px] tracking-widest uppercase"
                  style={{ color: 'var(--color-text-4)' }}
                >
                  Available now — ranked
                </p>
                <span className="mono text-[11px] ink-softer">
                  {usable.length} {usable.length === 1 ? 'candidate' : 'candidates'}
                </span>
              </div>
              <p
                className="mono text-[10px] leading-relaxed mb-6"
                style={{ color: 'var(--color-text-4)' }}
              >
                Each domain status is cross-checked across DNS, RDAP, and WhoisJSON when available.
                A dash (—) indicates the source returned no data.
              </p>
              {usable.map((c, i) => (
                <div
                  key={c.name}
                  className="reveal-item"
                  style={{ animationDelay: `${(report.topPicks.length + i + 2) * 100}ms` }}
                >
                  <CandidateRow c={c} index={i} />
                </div>
              ))}
              {usable.length === 0 && (
                <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
                  No candidates with a confidently-available domain in this run. See the &ldquo;Also
                  considered&rdquo; section below for what we explored.
                </p>
              )}
            </section>

            {considered.length > 0 && (
              <section className="mb-14">
                <details className="group">
                  <summary
                    className="cursor-pointer mono text-[10px] tracking-widest uppercase pb-3 hover:underline"
                    style={{
                      color: 'var(--color-text-4)',
                      borderBottom: '1px solid var(--color-border)',
                    }}
                  >
                    Also considered ({considered.length}{' '}
                    {considered.length === 1 ? 'name' : 'names'} with no available domain at this
                    time)
                  </summary>
                  <div className="mt-6">
                    {considered.map((c, i) => (
                      <div
                        key={c.name}
                        className="reveal-item opacity-70"
                        style={{
                          animationDelay: `${(report.topPicks.length + usable.length + i + 2) * 100}ms`,
                        }}
                      >
                        <CandidateRow c={c} index={usable.length + i} />
                      </div>
                    ))}
                  </div>
                </details>
              </section>
            )}
          </>
        )
      })()}

      {report.tightNamespaceNote && (
        <section
          className="mb-10 reveal-item"
          style={{
            animationDelay: `${(report.topPicks.length + report.candidates.length + 1) * 100}ms`,
          }}
        >
          <aside
            className="border-l-4 px-4 py-3 text-sm leading-relaxed"
            style={{
              borderLeftColor: '#d97706',
              backgroundColor: '#fef3c7',
              color: '#5c4a36',
            }}
          >
            {report.tightNamespaceNote}
          </aside>
        </section>
      )}

      {report.recommendation && (
        <section
          className="mb-14 pb-10 reveal-item"
          style={{
            borderBottom: '1px solid var(--color-border)',
            animationDelay: `${(report.topPicks.length + report.candidates.length + 2) * 100}ms`,
          }}
        >
          <p
            className="mono text-[10px] tracking-widest uppercase mb-3"
            style={{ color: 'var(--color-text-4)' }}
          >
            Recommendation
          </p>
          <p
            className="display text-xl font-normal leading-snug"
            style={{ color: 'var(--color-text-1)', letterSpacing: '-0.015em' }}
          >
            {report.recommendation}
          </p>
        </section>
      )}

      {report.rejectedCandidates && report.rejectedCandidates.length > 0 && (
        <RejectedNames candidates={report.rejectedCandidates} />
      )}

      <section
        className="mb-14 reveal-item"
        style={{
          animationDelay: `${(report.topPicks.length + report.candidates.length + 3) * 100}ms`,
        }}
      >
        <p
          className="mono text-[10px] tracking-widest uppercase mb-4"
          style={{ color: 'var(--color-text-4)' }}
        >
          Ready to act?
        </p>
        <AffiliateLinks />
      </section>

      <section className="mb-14">
        <p className="text-xs ink-softer leading-relaxed">
          <strong style={{ color: 'var(--color-text-3)' }}>
            A research short-list, not a legal opinion.
          </strong>{' '}
          This report cross-checks selected registry sources (USPTO + EUIPO via Signa, WIPO Madrid)
          against real domain availability (DNS + RDAP + WhoisJSON) and ranks candidates against
          unregisterability criteria. It is preliminary screening, not legal clearance — a name
          flagged as low-risk here may still conflict with marks not in our sources, and a name
          flagged high-risk may still be defensibly registrable. Take it to a trademark attorney for
          formal clearance; they&apos;ll work from this instead of starting cold, typically saving
          1–2 billable hours ($300–600 at standard rates). Registry data as of {today}.
        </p>
      </section>

      <section className="mb-14">
        <p
          className="mono text-[10px] tracking-widest uppercase mb-4"
          style={{ color: 'var(--color-text-4)' }}
        >
          Verify before you commit
        </p>
        <ul className="space-y-3">
          {VERIFY_LINKS.map((item) => (
            <li key={item.url}>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-sm pb-0.5"
                style={{
                  color: 'var(--color-accent)',
                  borderBottom: '1px solid var(--color-border)',
                }}
              >
                {item.label}
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                  <path
                    d="M2 10L10 2M10 2H4M10 2v6"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="mb-6">
        <p className="text-xs ink-softer leading-relaxed mb-2">
          <strong style={{ color: 'var(--color-text-3)' }}>
            This report expires 7 days after generation.
          </strong>{' '}
          Download a copy now — once expired, this link will no longer work. If you opted in to
          receive an email copy at checkout, your full report is in your inbox.
        </p>
        <p className="text-xs ink-softer leading-relaxed">
          Questions about anything in this report? Email{' '}
          <a href="mailto:support@namewright.co" style={{ color: 'var(--color-accent)' }}>
            support@namewright.co
          </a>{' '}
          and we&apos;ll help.
        </p>
      </section>

      <section
        className="pt-6 flex flex-wrap items-center justify-between gap-4"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <div className="flex gap-3">
          {reportId && <PdfExportButton reportId={reportId} />}
          <Link
            href="/"
            className="px-4 py-2 text-sm font-medium rounded-md inline-flex items-center gap-2"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-1)',
              transition: 'background 0.12s',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path
                d="M7 2v10M2 7l5-5 5 5"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Run another
          </Link>
        </div>
        <p className="mono text-[11px] ink-softer">Report generated {today}</p>
      </section>
    </main>
  )
}
