'use client'
import { useState } from 'react'
import type { Candidate, PreviewCandidate } from '@/lib/types'

// Helper for formatting keys
const formatScoreKey = (key: string) => {
  return key.replace(/([A-Z])/g, ' $1').toLowerCase()
}

const getSignalColor = (status: string | null) => {
  if (status === 'available' || status === 'enotfound') return 'bg-emerald-500'
  if (status === 'parked') return 'bg-amber-500'
  if (status === 'taken') return 'bg-red-500'
  return 'bg-gray-300'
}

const formatDomainStatus = (status: string) => {
  if (status === 'for_sale') return 'For sale'
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export function CandidateRow({
  c,
  previewLocked = false,
  topPick,
}: {
  c: Candidate | PreviewCandidate
  previewLocked?: boolean
  topPick?: { reasoning: string; nextSteps: string }
}) {
  const isTopPick = !!topPick
  const domainTlds = 'domains' in c ? c.domains.tlds : {}
  const isConsidered =
    (c.usability ??
      (Object.values(domainTlds).some((s) => s === 'available' || s === 'for_sale')
        ? 'usable'
        : 'considered')) === 'considered'
  const hasMarketplaceTld =
    'domains' in c ? Object.values(c.domains.tlds).includes('for_sale') : c.hasMarketplaceTld
  const [detailsOpen, setDetailsOpen] = useState(false)

  return (
    <div
      className={`card-container candidate-card-hover p-8 space-y-6 mb-6 ${
        isConsidered ? 'opacity-70' : ''
      }`}
    >
      <div className="flex justify-between items-start gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h3 className="serif text-4xl font-medium text-[#111111]">{c.name}</h3>
          {c.source && (
            <span className="inline-block rounded-sm bg-[#F5F5F5] px-1.5 py-0.5 mono text-[10px] uppercase tracking-wider text-[#787774]">
              {c.source === 'user_provided' ? 'Your idea' : 'Generated alternative'}
            </span>
          )}
          {hasMarketplaceTld && !isConsidered && (
            <span
              className="inline-block rounded-sm bg-amber-100 px-1.5 py-0.5 mono text-[10px] uppercase tracking-wider text-amber-800"
              title="At least one TLD is registered and listed for sale on a marketplace"
            >
              Marketplace
            </span>
          )}
        </div>
        {c.triadLabel === 'avoid' && (
          <span className="bg-red-100 text-red-700 px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
            Avoid
          </span>
        )}
        {isTopPick && !isConsidered && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="bg-[#FF4F00] text-white px-3 py-1 text-[10px] mono font-bold uppercase tracking-tighter">
              Top Pick
            </span>
            {c.triadLabel === 'safe' && (
              <span className="bg-[#EAEAEA] text-[#111111] px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
                Safest Choice
              </span>
            )}
            {c.triadLabel === 'bold' && (
              <span className="bg-[#FF4F00] text-white px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
                Boldest Choice
              </span>
            )}
            {c.triadLabel === 'best' && (
              <span className="bg-[#111111] text-white px-2 py-0.5 text-[9px] mono font-bold uppercase tracking-tighter">
                Best Balanced Choice
              </span>
            )}
          </div>
        )}
      </div>

      {/* Default visible: rationale + headline scores + trademark risk */}
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-[#787774]">
          {'teaserRationale' in c ? c.teaserRationale : c.rationale}
        </p>

        {topPick && (
          <div
            className="space-y-3 mt-4 pt-4"
            style={{ borderTop: '1px solid var(--color-border)' }}
          >
            <div>
              <span className="mono text-[10px] tracking-widest uppercase text-[#111111] mb-1 block">
                Why this pick
              </span>
              <p className="text-sm leading-relaxed text-[#787774]">{topPick.reasoning}</p>
            </div>
            <div>
              <span className="mono text-[10px] tracking-widest uppercase text-[#111111] mb-1 block">
                Next steps
              </span>
              <p className="text-sm leading-relaxed text-[#787774]">{topPick.nextSteps}</p>
            </div>
          </div>
        )}
      </div>

      {/* Headline scores — always visible */}
      {c.scores &&
        (c.scores.brandPotential !== undefined || c.scores.commitmentReadiness !== undefined) && (
          <div className="flex gap-6 pt-4 border-t border-[#EAEAEA]">
            {c.scores.brandPotential !== undefined && (
              <div className="space-y-0.5">
                <p className="text-[9px] mono uppercase text-[#787774] tracking-widest">
                  Brand Potential
                </p>
                <p className="text-2xl font-bold text-[#111111] mono">
                  {c.scores.brandPotential}
                  <span className="text-xs text-[#787774] font-normal">/100</span>
                </p>
              </div>
            )}
            {c.scores.commitmentReadiness !== undefined && (
              <div className="space-y-0.5">
                <p className="text-[9px] mono uppercase text-[#787774] tracking-widest">
                  Commitment Readiness
                </p>
                <p className="text-2xl font-bold text-[#111111] mono">
                  {c.scores.commitmentReadiness}
                  <span className="text-xs text-[#787774] font-normal">/100</span>
                </p>
              </div>
            )}
          </div>
        )}

      {/* Trademark risk — always visible */}
      <div className="flex items-center justify-between text-[10px] mono uppercase tracking-widest pt-2">
        <span className="text-[#787774]">Trademark risk</span>
        <span
          className={`inline-block px-2 py-0.5 rounded-sm font-bold ${
            c.trademarkRisk === 'high'
              ? 'bg-red-100 text-red-700'
              : c.trademarkRisk === 'moderate'
                ? 'bg-amber-100 text-amber-800'
                : c.trademarkRisk === 'low'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-gray-100 text-gray-600'
          }`}
        >
          {c.trademarkRisk}
        </span>
      </div>

      {/* Show / hide details toggle */}
      {!previewLocked && (
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          className="mono text-[10px] uppercase tracking-widest text-[#787774] hover:text-[#111111] transition-colors flex items-center gap-1"
          aria-expanded={detailsOpen}
        >
          <span>{detailsOpen ? '− Hide details' : '+ Show details'}</span>
        </button>
      )}

      {/* Secondary details — mechanism, dim scores, TM notes, alternates, domain signals */}
      {'domains' in c && !previewLocked && detailsOpen && (
        <div className="space-y-6 pt-2">
          {c.mechanism && (
            <p className="text-xs italic text-[#787774] border-l-2 border-[#FF4F00] pl-3">
              <span className="mono text-[9px] font-bold uppercase not-italic block mb-1">
                Mechanism
              </span>
              {c.mechanism}
            </p>
          )}

          {(() => {
            const AGGREGATE_KEYS = new Set([
              'brandPotential',
              'commitmentReadiness',
              'domainStrength',
              'trademarkSignal',
            ])
            const dimEntries = c.scores
              ? (Object.entries(c.scores).filter(
                  ([k, v]) => !AGGREGATE_KEYS.has(k) && typeof v === 'number'
                ) as [string, number][])
              : []
            if (dimEntries.length === 0) return null
            return (
              <div className="space-y-3">
                <p className="text-[9px] mono uppercase text-[#787774] tracking-widest">
                  Scores 1–10 · 1 = poor · 5 = neutral · 10 = exceptional
                </p>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
                  {dimEntries.map(([key, value]) => (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-[9px] mono uppercase text-[#787774]">
                        <span>{formatScoreKey(key)}</span>
                        <span className="font-bold text-[#111111]">{value}/10</span>
                      </div>
                      <div className="h-1 bg-[#EAEAEA] w-full">
                        <div className="h-full bg-[#FF4F00]" style={{ width: `${value * 10}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

          {c.trademarkNotes && (
            <div>
              <span className="mono text-[10px] tracking-widest uppercase text-[#111111] mb-1 block">
                Trademark Notes
              </span>
              <p className="text-sm leading-relaxed text-[#787774]">{c.trademarkNotes}</p>
            </div>
          )}

          {c.domains.alternates.length > 0 && (
            <div>
              <span className="mono text-[10px] tracking-widest uppercase text-[#111111] mb-1 block">
                Alternates
              </span>
              <div className="flex gap-2 flex-wrap">
                {c.domains.alternates.map((alt) => (
                  <span key={alt} className="text-xs bg-[#EAEAEA] px-2 py-1 text-[#787774]">
                    {alt}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Domain signals */}
          <div>
            <div className="flex justify-between items-center text-[10px] mono uppercase tracking-widest mb-2">
              <span className="text-[#787774]">Domains Checked</span>
            </div>
            <div className="flex gap-1.5">
              {Object.entries(c.domains.tlds).map(([tld, status]) => {
                const signals = c.domains.tldSignals?.[tld]
                const confidence = c.domains.tldConfidence?.[tld]
                const displayLabel =
                  status === 'available' && confidence === 'dns-only'
                    ? 'Likely available'
                    : formatDomainStatus(status)
                if (signals) {
                  return (
                    <div key={tld} className="flex-1 relative group">
                      <div className="flex gap-[1px] h-2">
                        <div className={`flex-1 ${getSignalColor(signals.dns)}`} />
                        <div className={`flex-1 ${getSignalColor(signals.rdap)}`} />
                        <div className={`flex-1 ${getSignalColor(signals.registrar)}`} />
                      </div>
                      <div className="mt-1 mono text-[8px] text-[#787774] text-center truncate">
                        .{tld}
                      </div>
                      <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 hidden group-hover:block bg-[#111111] text-white text-[9px] mono px-2 py-1 rounded-sm whitespace-nowrap z-10">
                        .{tld}: {displayLabel}
                      </div>
                    </div>
                  )
                }
                return (
                  <div key={tld} className="flex-1 relative group">
                    <div className="h-1.5 bg-[#EAEAEA] rounded-full overflow-hidden">
                      <div
                        className={`h-full w-full ${
                          status === 'available'
                            ? 'bg-emerald-500'
                            : status === 'for_sale'
                              ? 'bg-amber-500'
                              : status === 'uncertain'
                                ? 'bg-gray-400'
                                : 'bg-red-500'
                        }`}
                      />
                    </div>
                    <div className="mt-1 mono text-[8px] text-[#787774] text-center truncate">
                      .{tld}
                    </div>
                    <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 hidden group-hover:block bg-[#111111] text-white text-[9px] mono px-2 py-1 rounded-sm whitespace-nowrap z-10">
                      .{tld}: {displayLabel}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[9px] mono text-[#787774]">
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-emerald-500" /> Available
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-red-500" /> Taken
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-amber-500" /> Parked / for sale
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-sm bg-gray-300" /> Uncertain
              </span>
            </div>
            {c.domains.tldSignals && (
              <div className="mt-1 flex items-center gap-1 text-[8px] mono text-[#787774] uppercase">
                <div className="w-1 h-2 bg-gray-300" />
                <span>Source Layers: DNS, RDAP, Registrar</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
