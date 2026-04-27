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
    expect(screen.getByText('Strategic guidance here.')).toBeInTheDocument()
  })
})
