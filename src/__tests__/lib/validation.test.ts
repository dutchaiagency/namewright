import { isValidUUID } from '@/lib/validation'

describe('isValidUUID', () => {
  it('returns true for a valid lowercase UUID', () => {
    expect(isValidUUID('a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true)
  })

  it('returns true for a valid uppercase UUID', () => {
    expect(isValidUUID('A1B2C3D4-E5F6-7890-ABCD-EF1234567890')).toBe(true)
  })

  it('returns false for an empty string', () => {
    expect(isValidUUID('')).toBe(false)
  })

  it('returns false for a plain string', () => {
    expect(isValidUUID('not-a-uuid')).toBe(false)
  })

  it('returns false for a UUID missing a segment', () => {
    expect(isValidUUID('a1b2c3d4-e5f6-7890-abcd')).toBe(false)
  })

  it('returns false for a UUID with wrong segment lengths', () => {
    expect(isValidUUID('a1b2c3d4-e5f6-7890-abcd-ef123456789')).toBe(false)
  })

  it('returns false for a UUID with non-hex characters', () => {
    expect(isValidUUID('g1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(false)
  })

  it('returns false for SQL injection attempt', () => {
    expect(isValidUUID("'; DROP TABLE reports; --")).toBe(false)
  })
})
