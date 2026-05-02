import Link from 'next/link'
import type { ReportData, Candidate } from '@/lib/types'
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

const TRIAD_LABELS: Record<string, string> = {
  best: 'Best Balanced Choice',
  safe: 'Safest Choice',
  bold: 'Boldest Choice',
}

function tradeoffLine(c: Candidate): string {
  // Priority 1: Trademark is the hardest blocker
  if (c.trademarkRisk === 'high') return 'High trademark risk'
  if (c.trademarkRisk === 'moderate') return 'Moderate trademark risk'

  // Priority 2: Domain availability
  const domainStatuses = Object.values(c.domains.tlds)
  if (
    domainStatuses.length > 0 &&
    domainStatuses.every((s) => s === 'taken' || s === 'likely taken')
  )
    return 'No domains available'

  // Priority 3: Surface the weakest scoring dimension
  if (c.scores) {
    const dims: Array<{ label: string; value: number; max: number }> = []
    if (c.scores.distinctiveness != null)
      dims.push({ label: 'Distinctiveness', value: c.scores.distinctiveness, max: 10 })
    if (c.scores.clarity != null) dims.push({ label: 'Clarity', value: c.scores.clarity, max: 10 })
    if (c.scores.pronunciationSpelling != null)
      dims.push({ label: 'Pronunciation', value: c.scores.pronunciationSpelling, max: 10 })
    if (c.scores.competitorSimilarity != null)
      dims.push({ label: 'Competitor overlap', value: c.scores.competitorSimilarity, max: 10 })
    if (c.scores.domainStrength != null)
      dims.push({ label: 'Domain Strength', value: c.scores.domainStrength, max: 5 })

    const weakest = dims.reduce<{ label: string; value: number; max: number } | null>(
      (worst, d) => {
        const norm = d.value / d.max
        if (!worst || norm < worst.value / worst.max) return d
        return worst
      },
      null
    )
    if (weakest && weakest.value / weakest.max < 0.5) {
      return `${weakest.label} ${weakest.value}/${weakest.max}`
    }
  }

  return 'Strong overall'
}

function sourceBadgeLabel(source?: Candidate['source']): string {
  if (source === 'user_provided') return 'Your idea'
  if (source === 'generated') return 'Generated'
  return 'Candidate'
}

function ExecRecommendation({ report }: { report: ReportData }) {
  const byTriad = new Map<string, Candidate>()
  for (const c of report.candidates) {
    if (c.triadLabel && c.triadLabel !== 'avoid') byTriad.set(c.triadLabel, c)
  }
  const avoidNames = report.candidates.filter((c) => c.triadLabel === 'avoid').map((c) => c.name)

  const topPickByName = new Map(report.topPicks.map((p) => [p.name, p] as const))

  return (
    <section
      className="mb-10 reveal-item"
      style={{
        animationDelay: '160ms',
        border: '1px solid var(--color-border)',
        borderRadius: 8,
        padding: '20px 24px',
        backgroundColor: 'var(--color-bg-soft, #f9fafb)',
      }}
    >
      <p
        className="mono text-[10px] tracking-widest uppercase mb-4"
        style={{ color: 'var(--color-text-4)' }}
      >
        Executive Recommendation
      </p>

      <div className="flex flex-col gap-3 mb-5">
        {(['best', 'safe', 'bold'] as const).map((label) => {
          const candidate = byTriad.get(label)
          if (!candidate) return null
          const pick = topPickByName.get(candidate.name)
          return (
            <div key={label} className="flex items-baseline gap-3">
              <span
                className="mono text-[10px] tracking-widest uppercase shrink-0"
                style={{ color: 'var(--color-text-4)', width: 140 }}
              >
                {TRIAD_LABELS[label]}
              </span>
              <span
                className="display font-semibold"
                style={{ color: 'var(--color-text-1)', fontSize: 15 }}
              >
                {candidate.name}
              </span>
              {pick && (
                <span
                  className="mono text-[11px] leading-relaxed"
                  style={{ color: 'var(--color-text-3)' }}
                >
                  — {pick.reasoning}
                </span>
              )}
            </div>
          )
        })}
      </div>

      {avoidNames.length > 0 && (
        <p className="mono text-[11px] mb-4" style={{ color: 'var(--color-text-4)' }}>
          <span className="uppercase tracking-widest" style={{ marginRight: 6 }}>
            Avoid:
          </span>
          {avoidNames.join(', ')}
        </p>
      )}

      {report.recommendation && (
        <p
          className="text-sm leading-relaxed mb-4"
          style={{ color: 'var(--color-text-2)', fontStyle: 'italic' }}
        >
          {report.recommendation}
        </p>
      )}

      <p className="mono text-[11px]" style={{ color: 'var(--color-text-4)' }}>
        Recommended next action: Shortlist top picks, verify domains with your registrar, and run a
        professional trademark review before public launch.
      </p>
    </section>
  )
}

function verdictLabel(c: Candidate): string {
  if (c.triadLabel === 'avoid') return 'Avoid'
  if (c.triadLabel === 'best' || c.triadLabel === 'safe') return 'Proceed'
  if (c.triadLabel === 'bold') return 'Shortlist'
  return 'Review'
}

function verdictColor(c: Candidate): string {
  if (c.triadLabel === 'avoid') return 'var(--color-error, #dc2626)'
  if (c.triadLabel === 'best' || c.triadLabel === 'safe') return 'var(--color-success, #16a34a)'
  return 'var(--color-text-3)'
}

function DecisionMatrix({ candidates }: { candidates: Candidate[] }) {
  if (candidates.length === 0) return null
  return (
    <section className="mb-10 reveal-item" style={{ animationDelay: '170ms' }}>
      <div
        className="flex items-baseline justify-between mb-3 pb-3"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <p
          className="mono text-[10px] tracking-widest uppercase"
          style={{ color: 'var(--color-text-4)' }}
        >
          Decision Matrix
        </p>
      </div>

      {/* Desktop table — hidden on mobile */}
      <div className="hidden lg:block overflow-x-auto">
        <table className="w-full" style={{ borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr>
              {[
                'Name',
                'Source',
                'Role',
                'Brand Potential',
                'Commitment Readiness',
                'Domain',
                'TM Signal',
                'Main trade-off',
                'Verdict',
              ].map((h) => (
                <th
                  key={h}
                  className="mono text-left text-[10px] tracking-widest uppercase pb-2 pr-4"
                  style={{ color: 'var(--color-text-4)', fontWeight: 400 }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <tr key={c.name} style={{ borderTop: '1px solid var(--color-border)' }}>
                <td
                  className="py-2 pr-4 display font-semibold"
                  style={{ color: 'var(--color-text-1)', fontSize: 13 }}
                >
                  {c.name}
                </td>
                <td className="py-2 pr-4">
                  <span
                    className="mono text-[10px] tracking-wide uppercase px-2 py-0.5 rounded"
                    style={{
                      color: 'var(--color-text-3)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    {sourceBadgeLabel(c.source)}
                  </span>
                </td>
                <td className="py-2 pr-4">
                  {c.triadLabel ? (
                    <span
                      className="mono text-[10px] tracking-wide uppercase px-2 py-0.5 rounded"
                      style={{
                        color: 'var(--color-text-3)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      {c.triadLabel === 'best'
                        ? 'Best balanced'
                        : c.triadLabel === 'safe'
                          ? 'Safest'
                          : c.triadLabel === 'bold'
                            ? 'Boldest'
                            : 'Avoid'}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--color-text-4)' }}>—</span>
                  )}
                </td>
                <td className="py-2 pr-4 mono text-[11px]" style={{ color: 'var(--color-text-2)' }}>
                  {c.scores?.brandPotential != null ? c.scores.brandPotential : '—'}
                </td>
                <td className="py-2 pr-4 mono text-[11px]" style={{ color: 'var(--color-text-2)' }}>
                  {c.scores?.commitmentReadiness != null ? c.scores.commitmentReadiness : '—'}
                </td>
                <td className="py-2 pr-4 mono text-[11px]" style={{ color: 'var(--color-text-2)' }}>
                  {c.scores?.domainStrength != null ? `${c.scores.domainStrength}/5` : '—'}
                </td>
                <td className="py-2 pr-4 mono text-[11px]" style={{ color: 'var(--color-text-2)' }}>
                  {c.scores?.trademarkSignal != null ? `${c.scores.trademarkSignal}/5` : '—'}
                </td>
                <td className="py-2 pr-4 mono text-[11px]" style={{ color: 'var(--color-text-3)' }}>
                  {tradeoffLine(c)}
                </td>
                <td
                  className="py-2 mono text-[10px] font-bold uppercase tracking-wide"
                  style={{ color: verdictColor(c) }}
                >
                  {verdictLabel(c)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile — compact decision cards */}
      <div className="lg:hidden space-y-3">
        {candidates.map((c) => (
          <div
            key={c.name}
            className="px-4 py-3 rounded-sm"
            style={{ border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-baseline justify-between gap-2 mb-1">
              <span
                className="display font-semibold"
                style={{ color: 'var(--color-text-1)', fontSize: 15 }}
              >
                {c.name}
              </span>
              <span
                className="mono text-[10px] font-bold uppercase tracking-wide shrink-0"
                style={{ color: verdictColor(c) }}
              >
                {verdictLabel(c)}
              </span>
            </div>
            <p className="mono text-[10px] mb-2" style={{ color: 'var(--color-text-4)' }}>
              {sourceBadgeLabel(c.source)}
              {c.triadLabel && c.triadLabel !== 'avoid'
                ? ` · ${c.triadLabel === 'best' ? 'Best Balanced' : c.triadLabel === 'safe' ? 'Safest' : 'Boldest'}`
                : ''}
            </p>
            <div
              className="flex flex-wrap gap-x-4 gap-y-1 mono text-[10px] mb-2"
              style={{ color: 'var(--color-text-3)' }}
            >
              {c.scores?.brandPotential != null && <span>Brand {c.scores.brandPotential}/100</span>}
              {c.scores?.commitmentReadiness != null && (
                <span>Readiness {c.scores.commitmentReadiness}/100</span>
              )}
              {c.scores?.domainStrength != null && <span>Domain {c.scores.domainStrength}/5</span>}
              {c.scores?.trademarkSignal != null && <span>TM {c.scores.trademarkSignal}/5</span>}
            </div>
            <p className="mono text-[10px] italic" style={{ color: 'var(--color-text-4)' }}>
              {tradeoffLine(c)}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}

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

      <ExecRecommendation report={report} />

      <DecisionMatrix candidates={report.candidates} />

      {(() => {
        const rawUsable = report.candidates.filter((c) => deriveUsability(c) === 'usable')
        const considered = report.candidates.filter((c) => deriveUsability(c) === 'considered')
        const topPickByName = new Map(report.topPicks.map((p) => [p.name, p] as const))
        // Float top-pick candidates to the top in the order topPicks gives us.
        // Validators only partition usable/unusable — they don't enforce that
        // top picks come first — so this guarantees the inline TOP-PICK badge
        // and reasoning are visible above the fold even if the LLM's ranking
        // drifts.
        const topPickOrder = new Map(report.topPicks.map((p, i) => [p.name, i] as const))
        const usable = [...rawUsable].sort((a, b) => {
          const ai = topPickOrder.has(a.name) ? (topPickOrder.get(a.name) as number) : Infinity
          const bi = topPickOrder.has(b.name) ? (topPickOrder.get(b.name) as number) : Infinity
          if (ai !== bi) return ai - bi
          return rawUsable.indexOf(a) - rawUsable.indexOf(b)
        })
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
                  Recommended candidates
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
                  style={{ animationDelay: `${(i + 2) * 100}ms` }}
                >
                  <CandidateRow c={c} index={i} topPick={topPickByName.get(c.name)} />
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

      {report.providerCaveat && (
        <section
          className="mb-10 reveal-item"
          style={{
            animationDelay: `${(report.topPicks.length + report.candidates.length + 0.5) * 100}ms`,
          }}
        >
          <aside
            className="border-l-4 px-4 py-3 text-sm leading-relaxed"
            style={{
              borderLeftColor: '#9ca3af',
              backgroundColor: '#f3f4f6',
              color: '#374151',
            }}
          >
            {report.providerCaveat}
          </aside>
        </section>
      )}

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
            Preliminary research, not legal clearance.
          </strong>{' '}
          This report combines preliminary domain and trademark-risk signals to help you decide
          which names are worth further review. Registry coverage is limited, and domain
          availability can change. Before registering a business, buying a domain, or filing a
          trademark, verify independently and consult a qualified professional. Registry data as of{' '}
          {today}.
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
