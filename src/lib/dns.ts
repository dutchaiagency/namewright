import { resolveSoa, resolveNs, resolve4 } from 'dns/promises'
import type {
  CandidateProposal,
  DomainAvailability,
  DomainConfidence,
  DomainSignals,
  DomainStatus,
} from './types'
import logger from './logger'

type DnsResult = 'taken' | 'enotfound' | 'error' | 'parked'
type LayerResult = 'taken' | 'available' | null

// NS suffixes used by the major domain marketplaces. Domains pointing
// here are typically registered-but-listed-for-sale — a different signal
// from "registered and actively in use", and one that is positively
// actionable for the customer (often buyable, sometimes cheap).
const PARKING_NS_PATTERNS = [
  /\.afternic\.com\.?$/i, // GoDaddy / Afternic marketplace
  /\.atom\.com\.?$/i, // atom.com marketplace
  /\.dan\.com\.?$/i, // Dan.com marketplace
  /\.undeveloped\.com\.?$/i, // Undeveloped (now Dan)
  /\.sedoparking\.com\.?$/i, // Sedo
  /\.parkingcrew\.net\.?$/i, // ParkingCrew
  /\.bodis\.com\.?$/i, // Bodis
  /\.uniregistrymarket\.link\.?$/i, // Uniregistry
]

function isParkingNs(records: string[]): boolean {
  return records.some((ns) => PARKING_NS_PATTERNS.some((p) => p.test(ns)))
}

// Probes SOA, NS and A records in parallel. Any positive result → 'taken'.
// Only when all three return ENOTFOUND/ENODATA do we treat the domain as
// genuinely absent. The previous lookup()-based check only saw A/AAAA, which
// mis-reported registered-but-A-less domains (parked, email-only, NS-only)
// as ENOTFOUND — see vettaro.com regression in dns.test.ts.
//
// NS records are inspected directly so a marketplace-parked NS suffix
// short-circuits to 'parked' before the generic taken check.
async function checkDns(hostname: string): Promise<DnsResult> {
  const [soa, ns, a] = await Promise.allSettled([
    resolveSoa(hostname),
    resolveNs(hostname),
    resolve4(hostname),
  ])

  const nsRecords = ns.status === 'fulfilled' ? ns.value : []
  if (nsRecords.length > 0 && isParkingNs(nsRecords)) return 'parked'

  const anyTaken =
    soa.status === 'fulfilled' ||
    nsRecords.length > 0 ||
    (a.status === 'fulfilled' && a.value.length > 0)
  if (anyTaken) return 'taken'

  const allNotFound = [soa, ns, a].every((r) => {
    if (r.status === 'fulfilled') return false
    const code = (r.reason as NodeJS.ErrnoException)?.code
    return code === 'ENOTFOUND' || code === 'ENODATA'
  })
  return allNotFound ? 'enotfound' : 'error'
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

const RDAP_FALLBACK_BASE = 'https://rdap.org/domain/'

async function tryRdap(url: string, hostname: string): Promise<LayerResult> {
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

// Probes RDAP, falling back from the registry-direct endpoint to rdap.org
// when the primary returns a non-definitive result (network error or
// non-200/404 status). The 2026-04-27 smoke showed rdap.nic.co consistently
// 'fetch failed' — without this fallback, .co traffic loses its registry
// signal entirely. Avoids re-trying when the primary IS already rdap.org.
async function checkRdap(hostname: string): Promise<LayerResult> {
  const primaryUrl = rdapUrlFor(hostname)
  const primary = await tryRdap(primaryUrl, hostname)
  if (primary !== null) return primary
  if (primaryUrl.startsWith(RDAP_FALLBACK_BASE)) return null
  return tryRdap(`${RDAP_FALLBACK_BASE}${hostname}`, hostname)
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
  // Marketplace NS is a high-confidence positive signal — bypass the
  // two-source aggregation rule below.
  if (dns === 'parked') return 'for_sale'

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

export function computeDomainConfidence(rdap: LayerResult, dd: LayerResult): DomainConfidence {
  const sourceCount = (rdap !== null ? 1 : 0) + (dd !== null ? 1 : 0)
  if (sourceCount >= 2) return 'multi-source'
  if (sourceCount === 1) return 'registry-confirmed'
  return 'dns-only'
}

interface DomainCheck {
  status: DomainStatus
  confidence: DomainConfidence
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
  const confidence = computeDomainConfidence(rdap, dd)
  logger.debug({ domain: hostname, dns, rdap, dd, status, confidence }, 'domain check')
  return { status, confidence, signals: { dns, rdap, registrar: dd } }
}

// Caps concurrent **hostname** checks (each hostname still fans out to DNS +
// RDAP + registrar in parallel). The previous candidate-level batching allowed
// 6 candidates × 5 TLDs = 30 concurrent hostnames (~90 outbound probes); this
// limits outbound fan-out to DOMAIN_CHECK_CONCURRENCY hostnames at a time.
export const DOMAIN_CHECK_CONCURRENCY = 6

/** Test-only: peak concurrent `checkDomain` calls inside `checkAllDomains`. */
let hostnameCheckDepthForTests = 0
let maxHostnameChecksConcurrentForTests = 0

export function getMaxHostnameChecksConcurrentForTests(): number {
  return maxHostnameChecksConcurrentForTests
}

export function resetHostnameConcurrencyMetricsForTests(): void {
  hostnameCheckDepthForTests = 0
  maxHostnameChecksConcurrentForTests = 0
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  limit: number
): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = new Array(tasks.length)
  let nextIndex = 0

  async function worker() {
    while (nextIndex < tasks.length) {
      const i = nextIndex++
      try {
        results[i] = { status: 'fulfilled', value: await tasks[i]() }
      } catch (reason) {
        results[i] = { status: 'rejected', reason }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
  return results
}

// Convert a brand name to a valid DNS label. Returns null if the name contains
// no usable ASCII characters after normalization (e.g. pure CJK or emoji).
export function toDomainSlug(name: string): string | null {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip combining diacritics (é → e)
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') // trim leading/trailing hyphens
    .replace(/-{2,}/g, '-') // collapse double hyphens
    .slice(0, 63) // DNS label limit (RFC 952/1035)
    .replace(/-+$/, '') // re-trim trailing hyphen after truncation
  return slug.length > 0 ? slug : null
}

function uncertainAvailabilityAllTlds(tlds: string[]): DomainAvailability {
  const fallbackSignals: DomainSignals = { dns: null, rdap: null, registrar: null }
  return {
    tlds: Object.fromEntries(tlds.map((tld) => [tld, 'uncertain' as DomainStatus])),
    tldSignals: Object.fromEntries(tlds.map((tld) => [tld, fallbackSignals])),
    alternates: [],
  }
}

export async function checkAllDomains(
  candidates: CandidateProposal[],
  tlds: string[]
): Promise<Map<string, DomainAvailability>> {
  const slugByName = new Map(candidates.map((c) => [c.name, toDomainSlug(c.name)] as const))

  type HostnameMeta = { name: string; tld: string }
  const hostnameMeta: HostnameMeta[] = []
  const hostnameTasks: Array<() => Promise<DomainCheck>> = []

  for (const c of candidates) {
    const slug = slugByName.get(c.name)
    if (!slug) continue

    for (const tld of tlds) {
      const hostname = `${slug}.${tld}`
      hostnameMeta.push({ name: c.name, tld })
      hostnameTasks.push(async () => {
        hostnameCheckDepthForTests++
        maxHostnameChecksConcurrentForTests = Math.max(
          maxHostnameChecksConcurrentForTests,
          hostnameCheckDepthForTests
        )
        try {
          return await checkDomain(hostname)
        } finally {
          hostnameCheckDepthForTests--
        }
      })
    }
  }

  const settled =
    hostnameTasks.length > 0
      ? await runWithConcurrency(hostnameTasks, DOMAIN_CHECK_CONCURRENCY)
      : []

  const nullSignals: DomainSignals = { dns: null, rdap: null, registrar: null }
  const checksByCandidate = new Map<string, Map<string, DomainCheck | null>>()

  for (let i = 0; i < hostnameMeta.length; i++) {
    const { name, tld } = hostnameMeta[i]
    const row = settled[i]
    if (!checksByCandidate.has(name)) checksByCandidate.set(name, new Map())
    const inner = checksByCandidate.get(name)!
    if (row.status === 'fulfilled') {
      inner.set(tld, row.value)
    } else {
      inner.set(tld, null)
    }
  }

  const out = new Map<string, DomainAvailability>()

  for (const c of candidates) {
    const slug = slugByName.get(c.name)
    if (!slug) {
      out.set(c.name, uncertainAvailabilityAllTlds(tlds))
      continue
    }

    const perTld = checksByCandidate.get(c.name) ?? new Map()
    const availability: DomainAvailability = {
      tlds: {},
      tldSignals: {},
      tldConfidence: {},
      alternates: [],
    }

    for (const tld of tlds) {
      const check = perTld.get(tld)
      if (check) {
        availability.tlds[tld] = check.status
        availability.tldSignals![tld] = check.signals
        availability.tldConfidence![tld] = check.confidence
      } else {
        availability.tlds[tld] = 'uncertain'
        availability.tldSignals![tld] = { ...nullSignals }
        availability.tldConfidence![tld] = computeDomainConfidence(null, null)
      }
    }

    out.set(c.name, availability)
  }

  return out
}
