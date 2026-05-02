import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer'
import type { ReportData } from '@/lib/types'

// Render-side fallback for R2-stored pre-curation reports that don't carry
// the server-computed `usability` field. Same logic as FullReport.tsx.
function deriveUsability(c: ReportData['candidates'][number]): 'usable' | 'considered' {
  if (c.usability) return c.usability
  return Object.values(c.domains.tlds).some((s) => s === 'available' || s === 'for_sale')
    ? 'usable'
    : 'considered'
}

const DOMAIN_COLORS: Record<string, string> = {
  available: '#16a34a',
  taken: '#dc2626',
  'likely taken': '#dc2626',
  for_sale: '#d97706',
  uncertain: '#9ca3af',
}

const DOMAIN_LABELS: Record<string, string> = {
  for_sale: 'For sale',
}

const s = StyleSheet.create({
  page: {
    paddingTop: 48,
    paddingBottom: 48,
    paddingLeft: 52,
    paddingRight: 52,
    fontFamily: 'Helvetica',
    backgroundColor: '#ffffff',
    fontSize: 9,
    color: '#374151',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 28,
    paddingBottom: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: '#e5e7eb',
    borderBottomStyle: 'solid',
  },
  brand: { fontSize: 9, fontFamily: 'Helvetica-Bold', color: '#111827', letterSpacing: 1.5 },
  date: { fontSize: 8, color: '#9ca3af' },
  section: { marginBottom: 24 },
  sectionLabel: { fontSize: 7, color: '#9ca3af', letterSpacing: 1.5, marginBottom: 8 },
  divider: {
    borderBottomWidth: 0.5,
    borderBottomColor: '#e5e7eb',
    borderBottomStyle: 'solid',
    marginBottom: 12,
  },
  summary: { fontSize: 13, color: '#111827', lineHeight: 1.55, fontFamily: 'Helvetica-Bold' },
  candidateRow: {
    marginBottom: 14,
    paddingBottom: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: '#f3f4f6',
    borderBottomStyle: 'solid',
  },
  candidateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  candidateName: { fontSize: 11, fontFamily: 'Helvetica-Bold', color: '#111827' },
  candidateStyle: { fontSize: 7, color: '#9ca3af', letterSpacing: 1 },
  riskPill: {
    fontSize: 7,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.8,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  riskPillLow: { backgroundColor: '#dcfce7', color: '#166534' },
  riskPillModerate: { backgroundColor: '#fef3c7', color: '#92400e' },
  riskPillHigh: { backgroundColor: '#fee2e2', color: '#991b1b' },
  riskPillUncertain: { backgroundColor: '#f3f4f6', color: '#6b7280' },
  topPickBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  topPickBadge: {
    fontSize: 6,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.5,
    paddingHorizontal: 4,
    paddingVertical: 1,
    backgroundColor: '#FF4F00',
    color: '#ffffff',
    marginRight: 6,
  },
  triadBadge: {
    fontSize: 6,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.5,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  triadSafe: { backgroundColor: '#EAEAEA', color: '#111111' },
  triadBold: { backgroundColor: '#FF4F00', color: '#ffffff' },
  triadBest: { backgroundColor: '#111111', color: '#ffffff' },
  sourceBadge: {
    fontSize: 6,
    fontFamily: 'Helvetica',
    letterSpacing: 0.4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    backgroundColor: '#F5F5F5',
    color: '#787774',
    marginLeft: 4,
  },
  topPickReason: {
    fontSize: 8.5,
    color: '#374151',
    lineHeight: 1.55,
    marginTop: 6,
    fontFamily: 'Helvetica-Oblique',
  },
  topPickStepsLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1.2,
    marginTop: 6,
    marginBottom: 2,
  },
  candidateRationale: { fontSize: 8.5, color: '#6b7280', lineHeight: 1.55, marginBottom: 5 },
  mechanismBlock: {
    marginTop: 4,
    marginBottom: 6,
    paddingLeft: 8,
    borderLeftWidth: 2,
    borderLeftColor: '#FF4F00',
  },
  mechanismLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1.5,
    marginBottom: 2,
    fontFamily: 'Helvetica-Bold',
  },
  mechanismText: {
    fontSize: 8,
    color: '#6b7280',
    lineHeight: 1.5,
    fontFamily: 'Helvetica-Oblique',
  },
  trademarkRow: { flexDirection: 'row', marginBottom: 6 },
  trademarkLabel: { fontSize: 7, color: '#9ca3af', letterSpacing: 1, width: 22, paddingTop: 1 },
  trademarkText: { fontSize: 8, color: '#6b7280', lineHeight: 1.5, flex: 1 },
  domainsRow: { flexDirection: 'row', flexWrap: 'wrap' },
  domainItem: { flexDirection: 'row', marginRight: 14, marginBottom: 2 },
  domainTld: { fontSize: 8, fontFamily: 'Helvetica-Bold', color: '#374151', marginRight: 3 },
  domainStatus: { fontSize: 8 },
  recommendation: {
    fontSize: 10,
    color: '#111827',
    lineHeight: 1.6,
    fontFamily: 'Helvetica-Oblique',
  },
  providerCaveatBox: {
    marginBottom: 16,
    padding: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#9ca3af',
    backgroundColor: '#f3f4f6',
  },
  providerCaveatText: {
    fontSize: 9,
    color: '#374151',
    lineHeight: 1.5,
  },
  tightNamespaceBox: {
    marginBottom: 16,
    padding: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#d97706',
    backgroundColor: '#fef3c7',
  },
  tightNamespaceText: {
    fontSize: 9,
    color: '#5c4a36',
    lineHeight: 1.5,
  },
  ctaSection: {
    marginTop: 16,
    marginBottom: 24,
    padding: 12,
    borderWidth: 0.5,
    borderColor: '#e5e7eb',
    borderStyle: 'solid',
    backgroundColor: '#fafafa',
  },
  ctaLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1.5,
    marginBottom: 8,
    fontFamily: 'Helvetica-Bold',
  },
  ctaItem: {
    fontSize: 9,
    color: '#374151',
    lineHeight: 1.5,
    marginBottom: 4,
  },
  disclaimer: {
    fontSize: 7.5,
    color: '#9ca3af',
    lineHeight: 1.55,
    paddingTop: 16,
    borderTopWidth: 0.5,
    borderTopColor: '#e5e7eb',
    borderTopStyle: 'solid',
  },
  preliminaryFraming: {
    marginBottom: 18,
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 10,
    borderLeftWidth: 2,
    borderLeftColor: '#9ca3af',
    backgroundColor: '#f9fafb',
  },
  preliminaryFramingText: {
    fontSize: 8,
    color: '#374151',
    lineHeight: 1.5,
    fontFamily: 'Helvetica-Oblique',
  },
  scoresBlock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 6,
    marginBottom: 6,
  },
  scoreItem: {
    width: '33%',
    paddingRight: 8,
    marginBottom: 6,
  },
  scoreLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7,
  },
  scoreLabel: { color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 1 },
  scoreValue: { color: '#111827', fontFamily: 'Helvetica-Bold' },
  scoreBarTrack: { height: 2, backgroundColor: '#EAEAEA', marginTop: 2 },
  scoreBarFill: { height: 2, backgroundColor: '#FF4F00' },
  scoreLegend: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  execSummaryBox: {
    marginBottom: 20,
    padding: 12,
    borderWidth: 0.5,
    borderColor: '#e5e7eb',
    borderStyle: 'solid',
    backgroundColor: '#fafafa',
  },
  execSummaryLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1.5,
    marginBottom: 8,
    fontFamily: 'Helvetica-Bold',
  },
  execPickRow: {
    flexDirection: 'row' as const,
    alignItems: 'center',
    marginBottom: 4,
  },
  execPickRole: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1,
    width: 110,
  },
  execPickName: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: '#111827',
    marginRight: 6,
  },
  execPickReasoning: {
    fontSize: 8,
    color: '#6b7280',
    flex: 1,
    lineHeight: 1.4,
    fontFamily: 'Helvetica-Oblique',
  },
  execAvoidRow: {
    marginTop: 6,
    marginBottom: 6,
  },
  execAvoidText: {
    fontSize: 8,
    color: '#9ca3af',
  },
  execRecommendation: {
    marginTop: 8,
    fontSize: 8.5,
    color: '#374151',
    lineHeight: 1.5,
    fontFamily: 'Helvetica-Oblique',
  },
  alternatesBlock: { marginTop: 4 },
  alternatesLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 2,
  },
  alternatesText: { fontSize: 8, color: '#6b7280', lineHeight: 1.5 },
  rejectedRow: {
    flexDirection: 'row',
    marginBottom: 5,
  },
  rejectedName: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: '#9ca3af',
    width: 120,
  },
  rejectedReason: {
    fontSize: 8,
    color: '#9ca3af',
    flex: 1,
    lineHeight: 1.4,
  },
})

function formatScoreKey(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase()
    .trim()
}

// Score scales per the v2 type system:
// - brandPotential, commitmentReadiness: 0–100 (server-computed aggregates)
// - domainStrength, trademarkSignal: 1–5
// - all others (sub-dimensions): 1–10
const SCORE_100_KEYS = new Set(['brandPotential', 'commitmentReadiness'])
const SCORE_5_KEYS = new Set(['domainStrength', 'trademarkSignal'])

function scoreMax(key: string): number {
  if (SCORE_100_KEYS.has(key)) return 100
  if (SCORE_5_KEYS.has(key)) return 5
  return 10
}

function normalizeScorePercent(value: number, key: string): number {
  const max = scoreMax(key)
  return Math.min(100, Math.max(0, (value / max) * 100))
}

function CandidatePdfRow({
  c,
  rank,
  topPick,
}: {
  c: ReportData['candidates'][number]
  rank: number
  topPick?: { reasoning: string; nextSteps: string }
}) {
  return (
    <View key={c.name} style={s.candidateRow} wrap={false}>
      {topPick && (
        <View style={s.topPickBadgeRow}>
          <Text style={s.topPickBadge}>TOP PICK</Text>
          {c.triadLabel === 'safe' && (
            <Text style={[s.triadBadge, s.triadSafe]}>SAFEST CHOICE</Text>
          )}
          {c.triadLabel === 'bold' && (
            <Text style={[s.triadBadge, s.triadBold]}>BOLDEST CHOICE</Text>
          )}
          {c.triadLabel === 'best' && (
            <Text style={[s.triadBadge, s.triadBest]}>BEST BALANCED CHOICE</Text>
          )}
        </View>
      )}
      <View style={s.candidateHeader}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={s.candidateName}>
            {String(rank).padStart(2, '0')}. {c.name}
          </Text>
          {c.source && (
            <Text style={s.sourceBadge}>
              {c.source === 'user_provided' ? 'YOUR IDEA' : 'GENERATED'}
            </Text>
          )}
        </View>
        <Text
          style={[
            s.riskPill,
            c.trademarkRisk === 'low'
              ? s.riskPillLow
              : c.trademarkRisk === 'moderate'
                ? s.riskPillModerate
                : c.trademarkRisk === 'high'
                  ? s.riskPillHigh
                  : s.riskPillUncertain,
          ]}
        >
          {c.trademarkRisk.toUpperCase()}
        </Text>
      </View>
      <Text style={s.candidateRationale}>{c.rationale}</Text>
      {topPick && (
        <View>
          <Text style={s.topPickReason}>{topPick.reasoning}</Text>
          <Text style={s.topPickStepsLabel}>NEXT STEPS</Text>
          <Text style={s.topPickReason}>{topPick.nextSteps}</Text>
        </View>
      )}
      {c.mechanism && (
        <View style={s.mechanismBlock}>
          <Text style={s.mechanismLabel}>MECHANISM</Text>
          <Text style={s.mechanismText}>{c.mechanism}</Text>
        </View>
      )}
      {c.scores && (
        <View>
          <View style={s.scoresBlock}>
            {Object.entries(c.scores).map(([key, value]) => {
              const max = scoreMax(key)
              return (
                <View key={key} style={s.scoreItem}>
                  <View style={s.scoreLabelRow}>
                    <Text style={s.scoreLabel}>{formatScoreKey(key)}</Text>
                    <Text style={s.scoreValue}>
                      {value}/{max}
                    </Text>
                  </View>
                  <View style={s.scoreBarTrack}>
                    <View
                      style={[
                        s.scoreBarFill,
                        { width: `${normalizeScorePercent(value as number, key)}%` },
                      ]}
                    />
                  </View>
                </View>
              )
            })}
          </View>
        </View>
      )}
      <View style={s.trademarkRow}>
        <Text style={s.trademarkLabel}>TM</Text>
        <Text style={s.trademarkText}>{c.trademarkNotes}</Text>
      </View>
      <View style={s.domainsRow}>
        {Object.entries(c.domains.tlds).map(([tld, status]) => (
          <View key={tld} style={s.domainItem}>
            <Text style={s.domainTld}>.{tld}</Text>
            <Text style={[s.domainStatus, { color: DOMAIN_COLORS[status] ?? '#9ca3af' }]}>
              {DOMAIN_LABELS[status] ?? status}
            </Text>
          </View>
        ))}
      </View>
      {c.domains.alternates.length > 0 && (
        <View style={s.alternatesBlock}>
          <Text style={s.alternatesLabel}>ALTERNATES</Text>
          <Text style={s.alternatesText}>{c.domains.alternates.join(' · ')}</Text>
        </View>
      )}
    </View>
  )
}

const EXEC_ROLES: Array<{ label: string; key: 'best' | 'safe' | 'bold' }> = [
  { label: 'Best Balanced', key: 'best' },
  { label: 'Safest', key: 'safe' },
  { label: 'Boldest', key: 'bold' },
]

export function ReportPdfDocument({ report, today }: { report: ReportData; today: string }) {
  const rawUsable = report.candidates.filter((c) => deriveUsability(c) === 'usable')
  const considered = report.candidates.filter((c) => deriveUsability(c) === 'considered')
  // Float top-pick candidates to the top in the order topPicks gives us.
  // Validators only partition usable/unusable — they don't enforce that top
  // picks come first — so this guarantees the inline TOP-PICK badge and
  // reasoning are visible above the fold even if the LLM's ranking drifts.
  const topPickOrder = new Map(report.topPicks.map((p, i) => [p.name, i] as const))
  const usable = [...rawUsable].sort((a, b) => {
    const ai = topPickOrder.has(a.name) ? (topPickOrder.get(a.name) as number) : Infinity
    const bi = topPickOrder.has(b.name) ? (topPickOrder.get(b.name) as number) : Infinity
    if (ai !== bi) return ai - bi
    return rawUsable.indexOf(a) - rawUsable.indexOf(b)
  })

  const triadMap = new Map<string, ReportData['candidates'][number]>()
  for (const c of report.candidates) {
    if (c.triadLabel && c.triadLabel !== 'avoid') triadMap.set(c.triadLabel, c)
  }
  const avoidNames = report.candidates.filter((c) => c.triadLabel === 'avoid').map((c) => c.name)
  const topPickByName = new Map(report.topPicks.map((p) => [p.name, p] as const))

  return (
    <Document title="Namewright Naming Decision Report">
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <Text style={s.brand}>NAMEWRIGHT</Text>
          <Text style={s.date}>{today}</Text>
        </View>

        <View style={s.execSummaryBox} wrap={false}>
          <Text style={s.execSummaryLabel}>EXECUTIVE SUMMARY</Text>
          {EXEC_ROLES.map(({ label, key }) => {
            const candidate = triadMap.get(key)
            if (!candidate) return null
            const pick = topPickByName.get(candidate.name)
            return (
              <View key={key} style={s.execPickRow}>
                <Text style={s.execPickRole}>{label.toUpperCase()}</Text>
                <Text style={s.execPickName}>{candidate.name}</Text>
                {pick && <Text style={s.execPickReasoning}>{pick.reasoning}</Text>}
              </View>
            )
          })}
          {avoidNames.length > 0 && (
            <View style={s.execAvoidRow}>
              <Text style={s.execAvoidText}>Avoid: {avoidNames.join(', ')}</Text>
            </View>
          )}
          {report.recommendation && (
            <Text style={s.execRecommendation}>{report.recommendation}</Text>
          )}
        </View>

        <View style={s.section}>
          <Text style={s.sectionLabel}>BRIEF</Text>
          <View style={s.divider} />
          <Text style={s.summary}>{report.summary}</Text>
        </View>

        <View style={s.preliminaryFraming} wrap={false}>
          <Text style={s.preliminaryFramingText}>
            Preliminary research-grade screening — not a legal opinion. Verify with a domain
            registrar and a qualified IP attorney before filing or registering.
          </Text>
        </View>

        {report.providerCaveat && (
          <View style={s.providerCaveatBox} wrap={false}>
            <Text style={s.providerCaveatText}>{report.providerCaveat}</Text>
          </View>
        )}

        {report.tightNamespaceNote && (
          <View style={s.tightNamespaceBox} wrap={false}>
            <Text style={s.tightNamespaceText}>{report.tightNamespaceNote}</Text>
          </View>
        )}

        {usable.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionLabel}>RECOMMENDED CANDIDATES — {usable.length}</Text>
            <View style={s.divider} />
            {usable.map((c, i) => {
              const topPick = report.topPicks.find((p) => p.name === c.name)
              return <CandidatePdfRow key={c.name} c={c} rank={i + 1} topPick={topPick} />
            })}
          </View>
        )}

        {considered.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionLabel}>ALSO CONSIDERED — {considered.length}</Text>
            <View style={s.divider} />
            {considered.map((c, i) => (
              <CandidatePdfRow key={c.name} c={c} rank={usable.length + i + 1} />
            ))}
          </View>
        )}

        {report.rejectedCandidates && report.rejectedCandidates.length > 0 && (
          <View style={s.section}>
            <Text style={s.sectionLabel}>FILTERED — {report.rejectedCandidates.length}</Text>
            <View style={s.divider} />
            {report.rejectedCandidates.map((r, i) => (
              <View key={`${r.name}-${i}`} style={s.rejectedRow} wrap={false}>
                <Text style={s.rejectedName}>{r.name}</Text>
                <Text style={s.rejectedReason}>{r.reason}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={s.ctaSection} wrap={false}>
          <Text style={s.ctaLabel}>TAKE ACTION THIS WEEK</Text>
          <Text style={s.ctaItem}>
            1. Attempt to register the top-pick domain (
            {report.topPicks[0]?.name ?? 'your top pick'}) at a registrar — domain availability
            changes daily.
          </Text>
          <Text style={s.ctaItem}>
            2. Commission a formal trademark clearance search in your primary jurisdiction (USPTO,
            EUIPO, IP Australia, or equivalent) before filing.
          </Text>
          <Text style={s.ctaItem}>
            3. Take this report to a trademark attorney for a 30-min consult — they&apos;ll work
            from this rather than starting cold.
          </Text>
        </View>

        <View wrap={false}>
          <Text style={s.disclaimer}>
            Preliminary research, not legal clearance. This report screens candidates against
            trademark databases and domain registries. Verify with a domain registrar and a
            qualified IP attorney before filing or registering. Data as of {today}.
          </Text>
        </View>
      </Page>
    </Document>
  )
}
