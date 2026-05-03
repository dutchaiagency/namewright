jest.mock('dns/promises', () => ({
  resolveSoa: jest.fn(),
  resolveNs: jest.fn(),
  resolve4: jest.fn(),
}))

import { resolveSoa, resolveNs, resolve4 } from 'dns/promises'
import * as dns from '@/lib/dns'

const {
  checkAllDomains,
  aggregateDomainStatus,
  toDomainSlug,
  DOMAIN_CHECK_CONCURRENCY,
  resetHostnameConcurrencyMetricsForTests,
  getMaxHostnameChecksConcurrentForTests,
} = dns
import logger from '@/lib/logger'
import type { CandidateProposal } from '@/lib/types'

const mockResolveSoa = resolveSoa as jest.Mock
const mockResolveNs = resolveNs as jest.Mock
const mockResolve4 = resolve4 as jest.Mock

const CANDIDATES: CandidateProposal[] = [
  { name: 'Acmely', style: 'invented', rationale: 'Good.' },
  { name: 'Buildify', style: 'compound', rationale: 'Good.' },
]

const DEFAULT_TLDS = ['com', 'io', 'co']

function mockFetchByUrl(handlers: Record<string, { status: number; body?: unknown }>): void {
  global.fetch = jest.fn().mockImplementation((url: string) => {
    for (const [pattern, resp] of Object.entries(handlers)) {
      if (url.includes(pattern)) {
        return Promise.resolve({
          ok: resp.status >= 200 && resp.status < 300,
          status: resp.status,
          json: async () => resp.body ?? {},
        })
      }
    }
    return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
  })
}

function mockDnsHasRecords(): void {
  mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
  mockResolveNs.mockResolvedValue(['ns1.example.com'])
  mockResolve4.mockResolvedValue(['1.2.3.4'])
}

function mockDnsEnotfound(): void {
  mockResolveSoa.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
  mockResolveNs.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
  mockResolve4.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
}

describe('aggregateDomainStatus', () => {
  it('returns taken when DNS active and RDAP confirms', () => {
    expect(aggregateDomainStatus('taken', 'taken', null)).toBe('taken')
  })

  it('returns taken when DNS active and DomainDuck confirms', () => {
    expect(aggregateDomainStatus('taken', null, 'taken')).toBe('taken')
  })

  it('returns taken when both secondaries confirm with no DNS', () => {
    expect(aggregateDomainStatus('enotfound', 'taken', 'taken')).toBe('taken')
  })

  it('returns uncertain for wildcard DNS when RDAP says available', () => {
    expect(aggregateDomainStatus('taken', 'available', null)).toBe('uncertain')
  })

  it('returns uncertain for wildcard DNS when DomainDuck says available', () => {
    expect(aggregateDomainStatus('taken', null, 'available')).toBe('uncertain')
  })

  it('returns likely taken when DNS active with no secondary data', () => {
    expect(aggregateDomainStatus('taken', null, null)).toBe('likely taken')
  })

  it('returns available when DNS ENOTFOUND and RDAP confirms', () => {
    expect(aggregateDomainStatus('enotfound', 'available', null)).toBe('available')
  })

  it('returns available when DNS ENOTFOUND and DomainDuck confirms', () => {
    expect(aggregateDomainStatus('enotfound', null, 'available')).toBe('available')
  })

  it('returns available when DNS ENOTFOUND and secondaries are silent', () => {
    expect(aggregateDomainStatus('enotfound', null, null)).toBe('available')
  })

  it('returns uncertain on DNS error with no secondary data', () => {
    expect(aggregateDomainStatus('error', null, null)).toBe('uncertain')
  })

  it('returns available when all three layers confirm', () => {
    expect(aggregateDomainStatus('enotfound', 'available', 'available')).toBe('available')
  })
})

describe('checkAllDomains', () => {
  beforeEach(() => {
    mockResolveSoa.mockReset()
    mockResolveNs.mockReset()
    mockResolve4.mockReset()
    delete process.env.WHOISJSON_API_KEY
    mockFetchByUrl({ 'rdap.org': { status: 500 } })
  })

  it('returns taken when DNS resolves and RDAP confirms registration', async () => {
    mockDnsHasRecords()
    mockFetchByUrl({ 'rdap.verisign.com': { status: 200 } })

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.get('Acmely')?.tlds.com).toBe('taken')
  })

  it('returns likely taken when DNS resolves but RDAP fails', async () => {
    mockDnsHasRecords()
    mockFetchByUrl({ 'rdap.org': { status: 500 } })

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.get('Acmely')?.tlds.com).toBe('likely taken')
  })

  it('returns available when DNS ENOTFOUND and RDAP returns 404', async () => {
    mockDnsEnotfound()
    mockFetchByUrl({ 'rdap.org': { status: 404 } })

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.get('Acmely')?.tlds.com).toBe('available')
  })

  it('returns available when DNS ENOTFOUND and RDAP fails', async () => {
    mockDnsEnotfound()
    mockFetchByUrl({ 'rdap.org': { status: 500 } })

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.get('Acmely')?.tlds.com).toBe('available')
  })

  it('returns available via WhoisJSON when WHOISJSON_API_KEY is set and RDAP fails', async () => {
    process.env.WHOISJSON_API_KEY = 'test-key'
    mockDnsEnotfound()
    mockFetchByUrl({
      'rdap.org': { status: 500 },
      'whoisjson.com': { status: 200, body: { available: true } },
    })

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.get('Acmely')?.tlds.com).toBe('available')
  })

  it('populates tldSignals with the raw per-source values captured during checking', async () => {
    process.env.WHOISJSON_API_KEY = 'test-key'
    mockDnsEnotfound()
    mockFetchByUrl({
      'rdap.verisign.com': { status: 404 },
      'whoisjson.com': { status: 200, body: { available: true } },
    })

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    const signals = result.get('Acmely')?.tldSignals?.com
    expect(signals).toEqual({ dns: 'enotfound', rdap: 'available', registrar: 'available' })
  })

  it('captures null signals when sources return no usable data', async () => {
    mockDnsHasRecords()
    mockFetchByUrl({ 'rdap.org': { status: 500 } })
    // WHOISJSON_API_KEY unset → registrar returns null

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    const signals = result.get('Acmely')?.tldSignals?.com
    expect(signals).toEqual({ dns: 'taken', rdap: null, registrar: null })
  })

  it('returns taken via WhoisJSON when API reports available=false', async () => {
    process.env.WHOISJSON_API_KEY = 'test-key'
    mockDnsHasRecords()
    mockFetchByUrl({
      'rdap.org': { status: 500 },
      'whoisjson.com': { status: 200, body: { available: false } },
    })

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    // DNS taken + WhoisJSON taken = strong taken
    expect(result.get('Acmely')?.tlds.com).toBe('taken')
  })

  it('returns uncertain on unexpected DNS error', async () => {
    mockResolveSoa.mockRejectedValue(Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' }))
    mockResolveNs.mockRejectedValue(Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' }))
    mockResolve4.mockRejectedValue(Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' }))

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.get('Acmely')?.tlds.com).toBe('uncertain')
  })

  it('only checks the requested TLDs', async () => {
    mockDnsHasRecords()

    const result = await checkAllDomains([CANDIDATES[0]], ['com', 'net'])
    expect(Object.keys(result.get('Acmely')?.tlds ?? {})).toEqual(['com', 'net'])
    expect(result.get('Acmely')?.tlds.io).toBeUndefined()
  })

  it('returns results for all candidates even if one fails entirely', async () => {
    mockResolveSoa
      .mockResolvedValueOnce({ nsname: 'ns1', hostmaster: 'a.b' }) // Acmely .com
      .mockResolvedValueOnce({ nsname: 'ns1', hostmaster: 'a.b' }) // Acmely .io
      .mockResolvedValueOnce({ nsname: 'ns1', hostmaster: 'a.b' }) // Acmely .co
      .mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    mockResolveNs.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    mockResolve4.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))

    const result = await checkAllDomains(CANDIDATES, DEFAULT_TLDS)
    expect(result.has('Acmely')).toBe(true)
    expect(result.has('Buildify')).toBe(true)
  })

  it('lowercases and strips spaces from name for DNS lookup', async () => {
    const spaced: CandidateProposal[] = [{ name: 'My Brand', style: 'compound', rationale: 'x.' }]
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockResolvedValue([])

    await checkAllDomains(spaced, ['com'])
    expect(mockResolveSoa).toHaveBeenCalledWith('my-brand.com')
  })

  it('returns taken when domain has only SOA records (no A)', async () => {
    // Regression: vettaro.com case — registered domain with NS/SOA but no A record.
    // The old lookup()-based check returned ENOTFOUND for this and the pipeline
    // mis-reported the domain as potentially available.
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1.example.com', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockRejectedValue(Object.assign(new Error('ENODATA'), { code: 'ENODATA' }))
    mockFetchByUrl({ 'rdap.verisign.com': { status: 200 } })

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    expect(result.get('Acmely')?.tlds.com).toBe('taken')
    expect(result.get('Acmely')?.tldSignals?.com.dns).toBe('taken')
  })

  it('returns taken when domain has only NS records (no SOA, no A)', async () => {
    mockResolveSoa.mockRejectedValue(Object.assign(new Error('ENODATA'), { code: 'ENODATA' }))
    mockResolveNs.mockResolvedValue(['ns1.example.com'])
    mockResolve4.mockRejectedValue(Object.assign(new Error('ENODATA'), { code: 'ENODATA' }))
    mockFetchByUrl({ 'rdap.org': { status: 500 } })

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    expect(result.get('Acmely')?.tlds.com).toBe('likely taken')
  })

  it('returns enotfound only when SOA, NS and A all return notfound', async () => {
    mockResolveSoa.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    mockResolveNs.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    mockResolve4.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    mockFetchByUrl({ 'rdap.org': { status: 404 } })

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    expect(result.get('Acmely')?.tldSignals?.com.dns).toBe('enotfound')
    expect(result.get('Acmely')?.tlds.com).toBe('available')
  })

  it('logs a warn with status when RDAP returns non-200/404', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => logger)
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockResolvedValue([])
    mockFetchByUrl({ 'rdap.org': { status: 503 } })

    await checkAllDomains([CANDIDATES[0]], ['xyz'])

    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: 'acmely.xyz',
        status: 503,
        event: 'rdap_unexpected_status',
      }),
      expect.any(String)
    )
    warnSpy.mockRestore()
  })

  it('routes RDAP to registry-direct endpoints by TLD', async () => {
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockResolvedValue([])

    const seen: string[] = []
    global.fetch = jest.fn().mockImplementation((url: string) => {
      seen.push(url)
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })

    await checkAllDomains([CANDIDATES[0]], ['com', 'io', 'co'])
    expect(
      seen.some((u) => u.startsWith('https://rdap.verisign.com/com/v1/domain/acmely.com'))
    ).toBe(true)
    expect(
      seen.some((u) => u.startsWith('https://rdap.identitydigital.services/rdap/domain/acmely.io'))
    ).toBe(true)
    expect(seen.some((u) => u.startsWith('https://rdap.nic.co/domain/acmely.co'))).toBe(true)
  })

  it('falls back to rdap.org for TLDs without a registry-direct mapping', async () => {
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockResolvedValue([])

    const seen: string[] = []
    global.fetch = jest.fn().mockImplementation((url: string) => {
      seen.push(url)
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })

    await checkAllDomains([CANDIDATES[0]], ['xyz'])
    expect(seen.some((u) => u.startsWith('https://rdap.org/domain/acmely.xyz'))).toBe(true)
  })

  it('falls back to rdap.org when the registry-direct endpoint fails', async () => {
    // Real-world: 2026-04-27 smoke showed every .co lookup against rdap.nic.co
    // returned 'fetch failed' — the registry-direct endpoint is itself unreliable.
    // Before this fallback, .co traffic degraded to DNS-only.
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => logger)
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockResolvedValue([])

    const seen: string[] = []
    global.fetch = jest.fn().mockImplementation((url: string) => {
      seen.push(url)
      // Primary registry-direct (rdap.nic.co) fails with 503
      if (url.includes('rdap.nic.co')) {
        return Promise.resolve({ ok: false, status: 503, json: async () => ({}) })
      }
      // Fallback (rdap.org) succeeds
      if (url.includes('rdap.org')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })

    const result = await checkAllDomains([CANDIDATES[0]], ['co'])

    // Both endpoints should have been hit
    expect(seen.some((u) => u.startsWith('https://rdap.nic.co/domain/acmely.co'))).toBe(true)
    expect(seen.some((u) => u.startsWith('https://rdap.org/domain/acmely.co'))).toBe(true)
    // Final RDAP signal is the fallback's 200 → taken
    expect(result.get('Acmely')?.tldSignals?.co.rdap).toBe('taken')
    // Primary failure is still observable via warn
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: 'acmely.co',
        url: expect.stringContaining('rdap.nic.co'),
        status: 503,
        event: 'rdap_unexpected_status',
      }),
      expect.any(String)
    )
    warnSpy.mockRestore()
  })

  it('does not double-fall-back when the primary endpoint IS rdap.org', async () => {
    // For TLDs without a registry-direct mapping (e.g. .xyz), the primary IS
    // rdap.org. If it fails, we shouldn't retry the same URL.
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue([])
    mockResolve4.mockResolvedValue([])

    let rdapOrgHits = 0
    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes('rdap.org')) rdapOrgHits++
      return Promise.resolve({ ok: false, status: 503, json: async () => ({}) })
    })

    await checkAllDomains([CANDIDATES[0]], ['xyz'])
    expect(rdapOrgHits).toBe(1)
  })

  it('returns for_sale when NS records match a marketplace pattern', async () => {
    // Real-world signature: markfront.com NS = ns1.afternic.com / ns2.afternic.com
    mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
    mockResolveNs.mockResolvedValue(['ns1.afternic.com', 'ns2.afternic.com'])
    mockResolve4.mockResolvedValue([])
    mockFetchByUrl({ 'rdap.verisign.com': { status: 200 } })

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    expect(result.get('Acmely')?.tlds.com).toBe('for_sale')
  })

  it('returns for_sale for atom.com / dan.com / sedoparking patterns', async () => {
    for (const ns of ['ns1.atom.com', 'ns1.dan.com', 'ns1.sedoparking.com', 'ns1.bodis.com']) {
      mockResolveSoa.mockReset()
      mockResolveNs.mockReset()
      mockResolve4.mockReset()
      mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
      mockResolveNs.mockResolvedValue([ns, ns.replace('ns1', 'ns2')])
      mockResolve4.mockResolvedValue([])
      mockFetchByUrl({ 'rdap.verisign.com': { status: 200 } })

      const result = await checkAllDomains([CANDIDATES[0]], ['com'])
      expect(result.get('Acmely')?.tlds.com).toBe('for_sale')
    }
  })

  it('limits concurrent hostname checks to DOMAIN_CHECK_CONCURRENCY', async () => {
    resetHostnameConcurrencyMetricsForTests()
    const six: CandidateProposal[] = Array.from({ length: 6 }, (_, i) => ({
      name: `Brand${i}`,
      style: 'invented' as const,
      rationale: 'x',
    }))
    const fiveTlds = ['com', 'io', 'co', 'net', 'xyz']
    // Small delay so overlapping hostname tasks are observable (fast mocks otherwise
    // complete before a second wave starts).
    const delay = () => new Promise<void>((r) => setTimeout(r, 12))
    mockResolveSoa.mockImplementation(async () => {
      await delay()
      return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    })
    mockResolveNs.mockImplementation(async () => {
      await delay()
      return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    })
    mockResolve4.mockImplementation(async () => {
      await delay()
      return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
    })
    mockFetchByUrl({ 'rdap.org': { status: 404 } })

    await checkAllDomains(six, fiveTlds)

    expect(getMaxHostnameChecksConcurrentForTests()).toBeLessThanOrEqual(DOMAIN_CHECK_CONCURRENCY)
    expect(getMaxHostnameChecksConcurrentForTests()).toBeGreaterThanOrEqual(2)
    resetHostnameConcurrencyMetricsForTests()
  })

  it('does not call DNS for a non-sluggable name when paired with sluggable candidates', async () => {
    const mixed: CandidateProposal[] = [
      { name: '★☆', style: 'invented', rationale: 'x' },
      CANDIDATES[0],
    ]
    mockDnsEnotfound()
    mockFetchByUrl({ 'rdap.org': { status: 404 } })
    mockResolveSoa.mockClear()

    const result = await checkAllDomains(mixed, ['com'])

    expect(mockResolveSoa).toHaveBeenCalledTimes(1)
    expect(mockResolveSoa).toHaveBeenCalledWith('acmely.com')
    expect(result.get('★☆')?.tlds.com).toBe('uncertain')
    expect(result.get('Acmely')?.tlds.com).toBe('available')
  })

  it('isolates per-TLD DNS errors so other TLDs for the same candidate still resolve', async () => {
    const timeout = Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' })
    const enotfound = Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    mockResolveSoa.mockImplementation((host: string) =>
      host === 'acmely.io' ? Promise.reject(timeout) : Promise.reject(enotfound)
    )
    mockResolveNs.mockImplementation((host: string) =>
      host === 'acmely.io' ? Promise.reject(timeout) : Promise.reject(enotfound)
    )
    mockResolve4.mockImplementation((host: string) =>
      host === 'acmely.io' ? Promise.reject(timeout) : Promise.reject(enotfound)
    )
    mockFetchByUrl({ 'rdap.org': { status: 404 } })

    const result = await checkAllDomains([CANDIDATES[0]], ['com', 'io'])

    expect(result.get('Acmely')?.tlds.io).toBe('uncertain')
    expect(result.get('Acmely')?.tlds.com).toBe('available')
  })
})

describe('toDomainSlug', () => {
  it('lowercases and returns a simple ASCII name unchanged', () => {
    expect(toDomainSlug('Acmely')).toBe('acmely')
  })

  it('strips diacritics from accented characters', () => {
    expect(toDomainSlug('Café')).toBe('cafe')
  })

  it('replaces & with and', () => {
    expect(toDomainSlug('Salt & Stone')).toBe('salt-and-stone')
  })

  it('collapses whitespace and special chars into single hyphens', () => {
    expect(toDomainSlug('Hello  World!')).toBe('hello-world')
  })

  it('trims leading and trailing hyphens', () => {
    expect(toDomainSlug('--foo--')).toBe('foo')
  })

  it('returns null for a name with no usable ASCII characters', () => {
    expect(toDomainSlug('★☆')).toBeNull()
  })

  it('returns null for an empty string', () => {
    expect(toDomainSlug('')).toBeNull()
  })

  it('truncates to 63 characters and strips trailing hyphen', () => {
    const long = 'a'.repeat(70)
    const slug = toDomainSlug(long)
    expect(slug).not.toBeNull()
    expect(slug!.length).toBeLessThanOrEqual(63)
    expect(slug).not.toMatch(/-$/)
  })
})
