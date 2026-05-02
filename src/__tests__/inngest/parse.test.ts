import { DEFAULT_TLDS } from '@/lib/types'
import { parseGenerateEventData } from '@/inngest/parse'

const JOB_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
const REPORT_ID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901'

function baseBody(overrides: Record<string, unknown> = {}) {
  return {
    description: 'A note-taking app',
    personality: 'Playful / approachable',
    geography: 'US-first',
    tlds: ['com', 'io'],
    nameType: 'company',
    ...overrides,
  }
}

function baseEvent(overrides: Record<string, unknown> = {}) {
  return {
    body: baseBody(),
    requestId: 'req-abc',
    jobId: JOB_ID,
    reportId: REPORT_ID,
    ...overrides,
  }
}

describe('parseGenerateEventData', () => {
  it('accepts a minimal valid payload', () => {
    const r = parseGenerateEventData(baseEvent())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.requestId).toBe('req-abc')
    expect(r.data.jobId).toBe(JOB_ID)
    expect(r.data.reportId).toBe(REPORT_ID)
    expect(r.data.body.description).toBe('A note-taking app')
    expect(r.data.body.personality).toBe('Playful / approachable')
    expect(r.data.body.geography).toBe('US-first')
    expect(r.data.body.tlds).toEqual(['com', 'io'])
    expect(r.data.body.nameType).toBe('company')
  })

  it('accepts optional constraints, candidateNames, avoidNames, mockPipeline', () => {
    const r = parseGenerateEventData(
      baseEvent({
        mockPipeline: true,
        body: baseBody({
          constraints: 'short',
          candidateNames: ['Noteflow'],
          avoidNames: ['Acme'],
        }),
      })
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.mockPipeline).toBe(true)
    expect(r.data.body.constraints).toBe('short')
    expect(r.data.body.candidateNames).toEqual(['Noteflow'])
    expect(r.data.body.avoidNames).toEqual(['Acme'])
  })

  it('ignores extra top-level fields (forward compatible)', () => {
    const r = parseGenerateEventData(
      baseEvent({
        futureField: 123,
        body: baseBody({ extraBody: 'x' } as Record<string, unknown>),
      } as Record<string, unknown>)
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect('futureField' in r.data).toBe(false)
    expect('extraBody' in r.data.body).toBe(false)
  })

  it('rejects null, undefined, and non-object input', () => {
    expect(parseGenerateEventData(null).ok).toBe(false)
    expect(parseGenerateEventData(undefined).ok).toBe(false)
    expect(parseGenerateEventData([]).ok).toBe(false)
    expect(parseGenerateEventData('x').ok).toBe(false)
  })

  it('rejects empty or missing requestId', () => {
    expect(parseGenerateEventData(baseEvent({ requestId: '' })).ok).toBe(false)
    expect(parseGenerateEventData(baseEvent({ requestId: '   ' })).ok).toBe(false)
    expect(parseGenerateEventData({ ...baseEvent(), requestId: undefined }).ok).toBe(false)
  })

  it('rejects invalid jobId', () => {
    const r = parseGenerateEventData(baseEvent({ jobId: 'not-a-uuid' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.field).toBe('jobId')
  })

  it('rejects invalid reportId', () => {
    const r = parseGenerateEventData(baseEvent({ reportId: 'bad' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.field).toBe('reportId')
  })

  it('rejects non-boolean mockPipeline', () => {
    const r = parseGenerateEventData(baseEvent({ mockPipeline: '1' as unknown as boolean }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.field).toBe('mockPipeline')
  })

  it('rejects empty or too-long description', () => {
    expect(parseGenerateEventData(baseEvent({ body: baseBody({ description: '' }) })).ok).toBe(
      false
    )
    expect(
      parseGenerateEventData(baseEvent({ body: baseBody({ description: 'x'.repeat(1001) }) })).ok
    ).toBe(false)
  })

  it('rejects personality not in allowlist or too long', () => {
    expect(parseGenerateEventData(baseEvent({ body: baseBody({ personality: 'Weird' }) })).ok).toBe(
      false
    )
    expect(
      parseGenerateEventData(
        baseEvent({
          body: baseBody({ personality: `${'Serious / technical'}${'x'.repeat(90)}` }),
        })
      ).ok
    ).toBe(false)
  })

  it('rejects geography not in allowlist or too long', () => {
    expect(parseGenerateEventData(baseEvent({ body: baseBody({ geography: 'Mars' }) })).ok).toBe(
      false
    )
    expect(
      parseGenerateEventData(
        baseEvent({
          body: baseBody({ geography: `${'US-first'}${'x'.repeat(95)}` }),
        })
      ).ok
    ).toBe(false)
  })

  it('rejects constraints longer than 500 chars', () => {
    expect(
      parseGenerateEventData(baseEvent({ body: baseBody({ constraints: 'y'.repeat(501) }) })).ok
    ).toBe(false)
  })

  it('rejects non-string constraints', () => {
    expect(
      parseGenerateEventData(baseEvent({ body: baseBody({ constraints: 1 as unknown as string }) }))
        .ok
    ).toBe(false)
  })

  it('defaults tlds to DEFAULT_TLDS when missing, null, or empty array', () => {
    const missing = parseGenerateEventData(baseEvent({ body: baseBody({ tlds: undefined }) }))
    expect(missing.ok).toBe(true)
    if (!missing.ok) return
    expect(missing.data.body.tlds).toEqual(DEFAULT_TLDS)

    const empty = parseGenerateEventData(baseEvent({ body: baseBody({ tlds: [] }) }))
    expect(empty.ok).toBe(true)
    if (!empty.ok) return
    expect(empty.data.body.tlds).toEqual(DEFAULT_TLDS)
  })

  it('rejects tlds not an array, too many entries, or unknown TLD', () => {
    expect(
      parseGenerateEventData(baseEvent({ body: baseBody({ tlds: 'com' as unknown as string[] }) }))
        .ok
    ).toBe(false)
    expect(
      parseGenerateEventData(
        baseEvent({ body: baseBody({ tlds: ['com', 'io', 'co', 'net', 'org', 'app'] }) })
      ).ok
    ).toBe(false)
    expect(parseGenerateEventData(baseEvent({ body: baseBody({ tlds: ['invalid'] }) })).ok).toBe(
      false
    )
  })

  it('rejects invalid nameType', () => {
    expect(parseGenerateEventData(baseEvent({ body: baseBody({ nameType: 'brand' }) })).ok).toBe(
      false
    )
  })

  it('defaults nameType to company when omitted', () => {
    const { nameType, ...rest } = baseBody()
    const r = parseGenerateEventData(baseEvent({ body: rest }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.body.nameType).toBe('company')
  })

  it('rejects candidateNames too many, non-array, non-string entry, invalid name', () => {
    expect(
      parseGenerateEventData(
        baseEvent({
          body: baseBody({
            candidateNames: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'],
          }),
        })
      ).ok
    ).toBe(false)
    expect(
      parseGenerateEventData(
        baseEvent({ body: baseBody({ candidateNames: 'x' as unknown as string[] }) })
      ).ok
    ).toBe(false)
    expect(
      parseGenerateEventData(
        baseEvent({ body: baseBody({ candidateNames: ['Ok', 1 as unknown as string] }) })
      ).ok
    ).toBe(false)
    expect(
      parseGenerateEventData(baseEvent({ body: baseBody({ candidateNames: ['example.com'] }) })).ok
    ).toBe(false)
  })

  it('rejects avoidNames with same rules as candidateNames', () => {
    expect(
      parseGenerateEventData(baseEvent({ body: baseBody({ avoidNames: ['bad@corp'] }) })).ok
    ).toBe(false)
  })

  it('rejects null body', () => {
    expect(parseGenerateEventData(baseEvent({ body: null })).ok).toBe(false)
  })

  it('rejects null candidateNames', () => {
    expect(parseGenerateEventData(baseEvent({ body: baseBody({ candidateNames: null }) })).ok).toBe(
      false
    )
  })
})
