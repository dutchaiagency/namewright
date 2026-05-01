/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import '@testing-library/jest-dom'
import { render, screen, fireEvent } from '@testing-library/react'
import { IntakeForm } from '@/components/IntakeForm'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }),
}))

beforeAll(() => {
  Object.defineProperty(window, 'scrollTo', { value: jest.fn(), writable: true })
})

describe('IntakeForm — candidate names', () => {
  it('renders the candidate names textarea', () => {
    render(<IntakeForm />)
    expect(
      screen.getByRole('textbox', { name: /name ideas you're considering/i })
    ).toBeInTheDocument()
  })

  it('shows <3 names hint when fewer than 3 names are entered', () => {
    render(<IntakeForm />)
    const textarea = screen.getByRole('textbox', { name: /name ideas/i })
    fireEvent.change(textarea, { target: { value: 'Acmely' } })
    expect(screen.getByText(/3–5 names gives a stronger comparison/i)).toBeInTheDocument()
  })

  it('shows inline error for a domain-like candidate name', () => {
    render(<IntakeForm />)
    const textarea = screen.getByRole('textbox', { name: /name ideas/i })
    fireEvent.change(textarea, { target: { value: 'example.com' } })
    // Error message: "Candidate names should be names, not URLs or domains."
    expect(screen.getByText(/not URLs or domains/i)).toBeInTheDocument()
  })

  it('shows inline error for an unsupported-character candidate name', () => {
    render(<IntakeForm />)
    const textarea = screen.getByRole('textbox', { name: /name ideas/i })
    // # triggers the allowlist check (not the @ email check)
    fireEvent.change(textarea, { target: { value: 'Name#Corp' } })
    expect(screen.getByText(/unsupported characters/i)).toBeInTheDocument()
  })

  it('clears the error when textarea is emptied', () => {
    render(<IntakeForm />)
    const textarea = screen.getByRole('textbox', { name: /name ideas/i })
    fireEvent.change(textarea, { target: { value: 'Name#Corp' } })
    expect(screen.getByText(/unsupported characters/i)).toBeInTheDocument()
    fireEvent.change(textarea, { target: { value: '' } })
    expect(screen.queryByText(/unsupported characters/i)).not.toBeInTheDocument()
  })
})
