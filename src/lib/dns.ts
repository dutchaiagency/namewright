import { resolveSoa, resolveNs, resolve4 } from 'dns/promises'
import type { CandidateProposal, DomainAvailability, DomainSignals, DomainStatus } from './types'
import logger from './logger'

type DnsResult = 'taken' | 'enotfound' | 'error'
type LayerResult = 'taken' | 'available' | null

// Probes SOA, NS and A records in parallel. Any positive result → 'taken'.
// Only when all three return ENOTFOUND/ENODATA do we treat the domain as
// genuinely absent. The previous lookup()-based check only saw A/AAAA, which
// mis-reported registered-but-A-less domains (parked, email-only, NS-only)
// as ENOTFOUND — see vettaro.com regression in dns.test.ts.
async function probeRecord(fn: () => Promise<unknown>): Promise<'taken' | 'notfound' | 'error'> {
  try {
    const records = await fn()
    if (Array.isArray(records)) return records.length > 0 ? 'taken' : 'notfound'
    return records ? 'taken' : 'notfound'
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return code === 'ENOTFOUND' || code === 'ENODATA' ? 'notfound' : 'error'
  }
}

async function checkDns(hostname: string): Promise<DnsResult> {
  const [soa, ns, a] = await Promise.all([
    probeRecord(() => resolveSoa(hostname)),
    probeRecord(() => resolveNs(hostname)),
    probeRecord(() => resolve4(hostname)),
  ])
  if (soa === 'taken' || ns === 'taken' || a === 'taken') return 'taken'
  if (soa === 'notfound' && ns === 'notfound' && a === 'notfound') return 'enotfound'
  return 'error'
}

// Per-TLD RDAP endpoint routing. Registry-direct endpoints are dramatically
// more reliable than the rdap.org proxy, which silently 5xx'd or timed out
// for every candidate in the 2026-04-26 regression report. Verified against
// IANA's bootstrap registry on 2026-04-26 — refresh from
// https://data.iana.org/rdap/dns.json if a TLD owner changes.
const RDAP_ENDPOINTS: Record<string, string> = {
  com: 'https://rdap.verisign.com/com/v1/domain/',
  net: 'https://rdap.verisign.com/net/v1/domain/',
  io: 'https://rdap.identitydigital.services/rdap/domain/',
  co: 'https://rdap.nic.co/domain/',
}

function rdapUrlFor(hostname: string): string {
  const tld = hostname.split('.').pop()?.toLowerCase() ?? ''
  const base = RDAP_ENDPOINTS[tld] ?? 'https://rdap.org/domain/'
  return `${base}${hostname}`
}

async function checkRdap(hostname: string): Promise<LayerResult> {
  const url = rdapUrlFor(hostname)
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (res.status === 200) return 'taken'
    if (res.status === 404) return 'available'
    logger.warn(
      { domain: hostname, url, status: res.status, event: 'rdap_unexpected_status' },
      'RDAP returned a non-200/404 status — registry signal lost'
    )
    return null
  } catch (err) {
    logger.warn(
      {
        domain: hostname,
        url,
        err: err instanceof Error ? err.message : String(err),
        event: 'rdap_fetch_failed',
      },
      'RDAP fetch failed — registry signal lost'
    )
    return null
  }
}

async function checkWhoisJson(hostname: string): Promise<LayerResult> {
  const key = process.env.WHOISJSON_API_KEY
  if (!key) return null
  try {
    const url = `https://whoisjson.com/api/v1/domain-availability?domain=${hostname}`
    const res = await fetch(url, {
      headers: { Authorization: `TOKEN=${key}` },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return null
    // WhoisJSON's /domain-availability endpoint returns `{ available: bool }`
    // — NOT `registered`. Wrong field name silently broke this layer for all
    // domain checks until the 2026-04-24 accuracy audit.
    const data = (await res.json()) as { available?: boolean }
    if (data.available === true) return 'available'
    if (data.available === false) return 'taken'
    return null
  } catch {
    return null
  }
}

export function aggregateDomainStatus(
  dns: DnsResult,
  rdap: LayerResult,
  dd: LayerResult
): DomainStatus {
  // Strong taken: DNS active + at least one secondary confirms
  if (dns === 'taken' && (rdap === 'taken' || dd === 'taken')) return 'taken'
  // Both secondaries agree taken (covers parked domains with no DNS)
  if (rdap === 'taken' && dd === 'taken') return 'taken'

  // Wildcard DNS: DNS resolves but a secondary says available
  if (dns === 'taken' && (rdap === 'available' || dd === 'available')) return 'uncertain'

  // DNS taken with no secondary data to contradict
  if (dns === 'taken') return 'likely taken'

  // DNS not found: definitely available if at least one secondary confirms
  if (dns === 'enotfound' && (rdap === 'available' || dd === 'available')) return 'available'

  // DNS not found and secondaries are silent (e.g. timeout or no key):
  // we assume available as DNS enotfound is a very strong signal for availability.
  // This prevents the "uncertain" overload that was frustrating users.
  if (dns === 'enotfound' && rdap === null && dd === null) return 'available'

  // If one secondary says taken but DNS says enotfound, we are uncertain (could be a new registration)
  if (dns === 'enotfound' && (rdap === 'taken' || dd === 'taken')) return 'uncertain'

  return 'uncertain'
}

interface DomainCheck {
  status: DomainStatus
  signals: DomainSignals
}

export async function checkDomain(hostname: string): Promise<DomainCheck> {
  const [dnsResult, rdapResult, wjResult] = await Promise.allSettled([
    checkDns(hostname),
    checkRdap(hostname),
    checkWhoisJson(hostname),
  ])

  const dns = dnsResult.status === 'fulfilled' ? dnsResult.value : 'error'
  const rdap = rdapResult.status === 'fulfilled' ? rdapResult.value : null
  const dd = wjResult.status === 'fulfilled' ? wjResult.value : null

  const status = aggregateDomainStatus(dns, rdap, dd)
  logger.debug({ hostname, dns, rdap, dd, status }, 'domain check')
  return { status, signals: { dns, rdap, registrar: dd } }
}

export async function checkAllDomains(
  candidates: CandidateProposal[],
  tlds: string[]
): Promise<Map<string, DomainAvailability>> {
  const settled = await Promise.allSettled(
    candidates.map(async (c) => {
      const slug = c.name
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
      const checks = await Promise.all(tlds.map((tld) => checkDomain(`${slug}.${tld}`)))
      const availability: DomainAvailability = {
        tlds: Object.fromEntries(tlds.map((tld, i) => [tld, checks[i].status])),
        tldSignals: Object.fromEntries(tlds.map((tld, i) => [tld, checks[i].signals])),
        alternates: [],
      }
      return { name: c.name, availability }
    })
  )

  return new Map(
    settled.map((result, i) => {
      if (result.status === 'fulfilled') {
        return [result.value.name, result.value.availability]
      }
      const fallbackSignals: DomainSignals = { dns: null, rdap: null, registrar: null }
      const fallback: DomainAvailability = {
        tlds: Object.fromEntries(tlds.map((tld) => [tld, 'uncertain' as DomainStatus])),
        tldSignals: Object.fromEntries(tlds.map((tld) => [tld, fallbackSignals])),
        alternates: [],
      }
      return [candidates[i].name, fallback]
    })
  )
}
