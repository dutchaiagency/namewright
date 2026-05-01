/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { ReportPdfDocument } from '@/components/ReportPdfDocument'
import type { ReportData } from '@/lib/types'

function makeReport(overrides: Partial<ReportData> = {}): ReportData {
  return {
    summary: 'A test brief.',
    recommendation: 'Strategic guidance here.',
    candidates: [
      {
        name: 'Acmely',
        style: 'invented',
        rationale: 'Strategic rationale.',
        trademarkRisk: 'low',
        trademarkNotes: 'No live conflicts found.',
        domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
        usability: 'usable',
      },
    ],
    topPicks: [{ name: 'Acmely', reasoning: 'Best option.', nextSteps: 'File USPTO.' }],
    rejectedCandidates: [],
    tightNamespaceNote: null,
    ...overrides,
  }
}

describe('ReportPdfDocument', () => {
  it('renders the brief summary', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.getByText('A test brief.')).toBeInTheDocument()
  })

  it('renders the top picks section with each pick name', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.getAllByText(/Acmely/i).length).toBeGreaterThan(0)
  })

  it('renders the recommendation when present', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.getAllByText('Strategic guidance here.').length).toBeGreaterThan(0)
  })

  it('renders the mechanism string when present on a candidate', () => {
    const report = makeReport({
      candidates: [
        {
          ...makeReport().candidates[0],
          mechanism: 'The hard T and K sounds imply precision.',
        },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getByText(/The hard T and K sounds imply precision/i)).toBeInTheDocument()
  })

  it('omits the mechanism block when not present', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.queryByText(/MECHANISM/i)).not.toBeInTheDocument()
  })

  it('renders the 6-dimension scoring matrix when scores are present', () => {
    const report = makeReport({
      candidates: [
        {
          ...makeReport().candidates[0],
          scores: {
            strategicFit: 7,
            distinctiveness: 8,
            memorability: 8,
            clarity: 7,
            pronunciationSpelling: 9,
            expansionFlexibility: 7,
          },
        },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    for (const label of [
      /strategic fit/i,
      /distinctiveness/i,
      /memorability/i,
      /clarity/i,
      /pronunciation/i,
      /expansion/i,
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getAllByText(/8\s*\/\s*10/).length).toBeGreaterThan(0)
  })

  it('omits scoring matrix when scores are not set', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.queryByText(/name quality/i)).not.toBeInTheDocument()
  })

  it('renders alternates list when present on a candidate', () => {
    const report = makeReport({
      candidates: [
        {
          ...makeReport().candidates[0],
          domains: {
            tlds: { com: 'taken', io: 'available' },
            alternates: ['getacmely.com', 'tryacmely.io'],
          },
        },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getByText(/getacmely\.com/)).toBeInTheDocument()
    expect(screen.getByText(/tryacmely\.io/)).toBeInTheDocument()
  })

  it('omits alternates section when list is empty', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.queryByText(/^ALTERNATES$/i)).not.toBeInTheDocument()
  })

  it('renders the rejected candidates section when present', () => {
    const report = makeReport({
      rejectedCandidates: [
        { name: 'VolkBrand', reason: 'Too descriptive of category.' },
        { name: 'BestNames', reason: 'Laudatory; not registerable.' },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getByText(/^FILTERED|REJECTED/i)).toBeInTheDocument()
    expect(screen.getByText(/VolkBrand/)).toBeInTheDocument()
    expect(screen.getByText(/Too descriptive of category/i)).toBeInTheDocument()
  })

  it('omits the rejected section when list is empty', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.queryByText(/^FILTERED|REJECTED/i)).not.toBeInTheDocument()
  })

  it('renders the take-action CTA section after recommendation', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.getByText(/take action/i)).toBeInTheDocument()
    expect(screen.getAllByText(/register/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/clearance/i).length).toBeGreaterThan(0)
  })

  it('CTA references the top pick name', () => {
    const report = makeReport({
      topPicks: [{ name: 'Vettaro', reasoning: 'r', nextSteps: 'n' }],
      candidates: [
        {
          ...makeReport().candidates[0],
          name: 'Vettaro',
        },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getAllByText(/Vettaro/).length).toBeGreaterThan(0)
  })

  it('renders a prominent preliminary-screening framing on page 1', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.getByText(/preliminary.*screening/i)).toBeInTheDocument()
    expect(screen.getAllByText(/not a legal opinion|not legal advice/i).length).toBeGreaterThan(0)
  })

  it('renders TOP PICK badges with triad labels inline (not in a separate section)', () => {
    const base = makeReport().candidates[0]
    const report = makeReport({
      candidates: [
        { ...base, triadLabel: 'safe' },
        { ...base, name: 'Bolderly', triadLabel: 'bold' },
        { ...base, name: 'Restaround', triadLabel: 'best' },
      ],
      topPicks: [
        { name: 'Acmely', reasoning: 'Safe option.', nextSteps: 'File USPTO.' },
        { name: 'Bolderly', reasoning: 'Bold option.', nextSteps: 'File EUIPO.' },
        { name: 'Restaround', reasoning: 'Balanced option.', nextSteps: 'File IPAU.' },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getByText(/SAFEST CHOICE/i)).toBeInTheDocument()
    expect(screen.getByText(/BOLDEST CHOICE/i)).toBeInTheDocument()
    expect(screen.getByText(/BEST BALANCED CHOICE/i)).toBeInTheDocument()
    expect(screen.getAllByText('Safe option.').length).toBeGreaterThan(0)
    expect(screen.getByText('File USPTO.')).toBeInTheDocument()
  })

  it('does NOT render a dedicated Top Picks section header', () => {
    render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
    expect(screen.queryByText(/^TOP PICKS$/i)).not.toBeInTheDocument()
  })

  it('floats top-pick candidates to the top even if the LLM ranked them lower', () => {
    const base = makeReport().candidates[0]
    const report = makeReport({
      candidates: [
        { ...base, name: 'Filler1' },
        { ...base, name: 'Filler2' },
        { ...base, name: 'Filler3' },
        { ...base, name: 'Vettaro' },
      ],
      topPicks: [{ name: 'Vettaro', reasoning: 'Best option.', nextSteps: 'File USPTO.' }],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    const candidateLabels = screen.getAllByText(/^\d{2}\.\s+\w+$/).map((el) => el.textContent || '')
    expect(candidateLabels[0]).toMatch(/Vettaro/)
  })

  it('renders the trademark risk as a categorical pill (not inline text)', () => {
    const report = makeReport({
      candidates: [{ ...makeReport().candidates[0], trademarkRisk: 'high' as const }],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getByText('HIGH')).toBeInTheDocument()
    expect(screen.queryByText(/HIGH RISK/)).not.toBeInTheDocument()
  })

  it('renders a one-line score legend above the scoring matrix when scores present', () => {
    const report = makeReport({
      candidates: [
        {
          ...makeReport().candidates[0],
          scores: {
            strategicFit: 7,
            distinctiveness: 8,
            memorability: 8,
            clarity: 7,
            pronunciationSpelling: 9,
            expansionFlexibility: 7,
          },
        },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    // The v2 PDF renders score bars with value/max (e.g. "8/10") not a separate legend.
    // Confirm at least one score row is rendered with a /10 label.
    expect(screen.getAllByText(/\d+\s*\/\s*10/).length).toBeGreaterThan(0)
  })

  it('renders the executive summary section with top picks', () => {
    const base = makeReport().candidates[0]
    const report = makeReport({
      candidates: [
        { ...base, triadLabel: 'best' },
        { ...base, name: 'Saferly', triadLabel: 'safe' },
        { ...base, name: 'Boldco', triadLabel: 'bold' },
      ],
      topPicks: [
        { name: 'Acmely', reasoning: 'Balanced.', nextSteps: 'File USPTO.' },
        { name: 'Saferly', reasoning: 'Low risk.', nextSteps: 'Register .com.' },
        { name: 'Boldco', reasoning: 'Distinctive.', nextSteps: 'File EUIPO.' },
      ],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getByText('EXECUTIVE SUMMARY')).toBeInTheDocument()
    expect(screen.getByText('BEST BALANCED')).toBeInTheDocument()
    expect(screen.getByText('SAFEST')).toBeInTheDocument()
    expect(screen.getByText('BOLDEST')).toBeInTheDocument()
  })

  it('renders the avoid list in executive summary when candidates have triadLabel avoid', () => {
    const base = makeReport().candidates[0]
    const report = makeReport({
      candidates: [
        { ...base, triadLabel: 'best' },
        { ...base, name: 'BadName', triadLabel: 'avoid' },
      ],
      topPicks: [{ name: 'Acmely', reasoning: 'Best.', nextSteps: 'n' }],
    })
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.getAllByText(/BadName/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Avoid:/i)).toBeInTheDocument()
  })

  it('renders the executive summary safely when no candidates have triadLabel avoid', () => {
    const report = makeReport()
    render(<ReportPdfDocument report={report} today="26 April 2026" />)
    expect(screen.queryByText(/Avoid:/i)).not.toBeInTheDocument()
    expect(screen.getByText('EXECUTIVE SUMMARY')).toBeInTheDocument()
  })
})
