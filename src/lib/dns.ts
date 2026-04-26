import { lookup } from 'dns/promises'
import type { CandidateProposal, DomainAvailability, DomainSignals, DomainStatus } from './types'
import logger from './logger'

type DnsResult = 'taken' | 'enotfound' | 'error'
type LayerResult = 'taken' | 'available' | null

async function checkDns(hostname: string): Promise<DnsResult> {
  try {
    await lookup(hostname)
    return 'taken'
  } catch (err) {
    const e = err as NodeJS.ErrnoException
    return e.code === 'ENOTFOUND' ? 'enotfound' : 'error'
  }
}

async function checkRdap(hostname: string): Promise<LayerResult> {
  try {
    const res = await fetch(`https://rdap.org/domain/${hostname}`, {
      signal: AbortSignal.timeout(5000),
    })
    if (res.status === 200) return 'taken'
    if (res.status === 404) return 'available'
    return null
  } catch {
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

async function checkDomain(hostname: string): Promise<DomainCheck> {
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
