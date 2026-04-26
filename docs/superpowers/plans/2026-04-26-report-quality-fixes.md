# Report Quality Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate three correctness bugs in the report-generation pipeline and add programmatic trust-but-verify guards so the LLM cannot silently produce wrong domain or trademark verdicts.

**Architecture:** Two layers of fix. (1) Server-side: broaden the DNS resolver beyond A-records and tighten the availability aggregator so registered-but-A-less domains (e.g. `vettaro.com`) stop being mis-reported. (2) Validator-side: in `synthesiseReport`, after `parseReport`, clamp `trademarkRisk` and overwrite `domains.tlds[*]` to the verified server-computed values, so LLM downgrades and edits are caught and reversed with a `warn` log. RDAP gets structured logging so its silent failures stop being invisible.

**Tech Stack:** Node.js `dns/promises` (`resolveSoa` / `resolveNs` / `resolve4`), Jest, TypeScript strict, existing pino logger.

---

## File Structure

| File                                  | Status | Responsibility                                                                                                                                                                               |
| ------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/dns.ts`                      | Modify | Replace `lookup()`-based DNS check with a multi-record resolver; route RDAP per-TLD to registry-direct endpoints; detect marketplace/parking NS; add structured logging on RDAP failure      |
| `src/__tests__/lib/dns.test.ts`       | Modify | Migrate mocks from `lookup` to `resolveSoa` / `resolveNs` / `resolve4`; add SOA-only / NS-only / mixed-error / parking / per-TLD-RDAP coverage                                               |
| `src/lib/types.ts`                    | Modify | Extend `DomainStatus` union with `'for_sale'` for marketplace-parked domains                                                                                                                 |
| `src/lib/anthropic.ts`                | Modify | (a) Trust-but-verify clamps in `synthesiseReport`. (b) Add `'for_sale'` to `VALID_DOMAIN_STATUS` and the `record_report` tool schema enum. (c) Filter unverified alternates after synthesise |
| `src/__tests__/lib/anthropic.test.ts` | Modify | Add tests for trust-but-verify clamps, alternate filtering, and `'for_sale'` acceptance                                                                                                      |
| `CLAUDE.md`                           | Modify | Clarify UNUSABLE_PREFIX is a _rationale_ prefix, not a name prefix                                                                                                                           |

**Two phases:** Tasks 1-7 are correctness fixes (kill bugs, add trust-but-verify). Tasks 8-10 are confidence-lift fixes (move "likely taken" / "uncertain" outputs into confident answers by improving signal quality). Phase 1 must land before Phase 2 — Phase 2 builds on the resolver from Task 1 and the validator from Tasks 3-4.

**Out of scope (deferred to follow-up plans):**

- **Regeneration loop** — when the first batch produces too many all-taken candidates, generate a second batch biased toward less-common patterns and re-check. Touches the candidate-generation prompt and needs a brainstorming session before becoming a TDD plan. See `docs/superpowers/plans/2026-04-XX-regeneration-loop.md` (to be written).
- **Name-etymology grounding** — Sigfred-style false-coined claims; needs a design decision on whether to lookup-via-LLM or via dictionary.

---

## Pre-flight

- [ ] **Step 0.1: Stash current modifications**

The working tree has uncommitted changes in `src/lib/dns.ts`, `src/lib/euipo.ts`, `src/lib/signa.ts`, `src/lib/anthropic.ts`, and their tests. Decide first whether they are work-in-progress that must be committed or stashed before this plan, or whether they are unrelated and can be discarded. Do not start Task 1 with a dirty working tree.

```bash
git status
git diff --stat
```

If they are ongoing work: commit on a feature branch and rebase this plan on top. If unrelated: stash with `git stash push -m "pre-quality-fixes"`.

- [ ] **Step 0.2: Run baseline test suite**

```bash
cd /Users/michaelluo/Development/brand-strategy-agent
npm run test -- --silent
```

Expected: all tests currently pass. Capture the count (the recent commit log mentions 163 tests). The plan adds 7 new tests and updates 1 existing assertion — final count should rise.

- [ ] **Step 0.3: Run typecheck baseline**

```bash
npx tsc --noEmit
```

Expected: clean.

---

## Task 1: Broaden DNS resolver beyond A/AAAA

**Why:** `dns/promises.lookup()` calls `getaddrinfo(3)`, which only checks A/AAAA. A domain like `vettaro.com` (registered, NS pointing to `locaweb.com.br`, SOA present, but no A record) throws ENOTFOUND — and the pipeline reports it as if the domain were available. Verified live with `dig +short SOA vettaro.com` returning `ns1.locaweb.com.br. postmaster.locaweb.com.br...` while `dig +short A vettaro.com` returns nothing.

**Files:**

- Modify: `src/lib/dns.ts:1-16`
- Modify: `src/__tests__/lib/dns.test.ts` (mocks throughout)

- [ ] **Step 1.1: Write the failing test for SOA-only domain**

Add to `src/__tests__/lib/dns.test.ts` inside the `describe('checkAllDomains', ...)` block, after the existing "lowercases and strips spaces" test:

```typescript
it('returns taken when domain has only SOA records (no A)', async () => {
  // Regression: vettaro.com case — registered domain with NS/SOA but no A record.
  // The old lookup()-based check returned ENOTFOUND for this and the pipeline
  // mis-reported the domain as potentially available.
  mockResolveSoa.mockResolvedValue({ nsname: 'ns1.example.com', hostmaster: 'a.b' })
  mockResolveNs.mockResolvedValue([])
  mockResolve4.mockRejectedValue(Object.assign(new Error('ENODATA'), { code: 'ENODATA' }))
  mockFetchByUrl({ 'rdap.org': { status: 200 } })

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
```

The mock identifiers `mockResolveSoa` / `mockResolveNs` / `mockResolve4` will be wired in the next step.

- [ ] **Step 1.2: Update the test file's `jest.mock` and imports**

Replace lines 1-7 of `src/__tests__/lib/dns.test.ts`:

```typescript
jest.mock('dns/promises', () => ({
  resolveSoa: jest.fn(),
  resolveNs: jest.fn(),
  resolve4: jest.fn(),
}))

import { resolveSoa, resolveNs, resolve4 } from 'dns/promises'
import { checkAllDomains, aggregateDomainStatus } from '@/lib/dns'
import type { CandidateProposal } from '@/lib/types'

const mockResolveSoa = resolveSoa as jest.Mock
const mockResolveNs = resolveNs as jest.Mock
const mockResolve4 = resolve4 as jest.Mock
```

Then update the `beforeEach` in `describe('checkAllDomains', ...)` from `mockLookup.mockReset()` to:

```typescript
beforeEach(() => {
  mockResolveSoa.mockReset()
  mockResolveNs.mockReset()
  mockResolve4.mockReset()
  delete process.env.WHOISJSON_API_KEY
  mockFetchByUrl({ 'rdap.org': { status: 500 } })
})
```

For each existing test that uses `mockLookup.mockResolvedValue({ address: '1.2.3.4', family: 4 })`, replace with the three-mock equivalent of "domain has A records":

```typescript
mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
mockResolveNs.mockResolvedValue(['ns1.example.com'])
mockResolve4.mockResolvedValue(['1.2.3.4'])
```

For each existing test that uses `mockLookup.mockRejectedValue(...ENOTFOUND...)`, replace with the three-mock equivalent of "no records":

```typescript
mockResolveSoa.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
mockResolveNs.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
mockResolve4.mockRejectedValue(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))
```

For the `it('returns uncertain on unexpected DNS error', ...)` test, only `resolve4` rejecting with ETIMEOUT isn't enough — all three must error to surface 'error':

```typescript
mockResolveSoa.mockRejectedValue(Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' }))
mockResolveNs.mockRejectedValue(Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' }))
mockResolve4.mockRejectedValue(Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' }))
```

For `it('lowercases and strips spaces from name for DNS lookup', ...)` — assert against `mockResolveSoa` instead of `mockLookup`:

```typescript
mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
mockResolveNs.mockResolvedValue([])
mockResolve4.mockResolvedValue([])

await checkAllDomains(spaced, ['com'])
expect(mockResolveSoa).toHaveBeenCalledWith('my-brand.com')
```

For `it('returns results for all candidates even if one fails entirely', ...)` — set up `mockResolveSoa` with the `mockResolvedValueOnce` chain (Acmely .com / .io / .co return success, then everything else ENOTFOUND).

For `it('captures null signals when sources return no usable data', ...)` — keep the assertion structure but use the three-mock setup for "has records".

- [ ] **Step 1.3: Run new tests, verify they fail against current dns.ts**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'SOA-only|NS-only|enotfound only when SOA' 2>&1 | tail -30
```

Expected: all three new tests fail because `dns.ts` still imports `lookup` (the mock for `lookup` no longer exists, so it's undefined). Other existing tests in the file will also fail for the same reason — that is expected at this stage.

- [ ] **Step 1.4: Replace `checkDns` implementation in `src/lib/dns.ts`**

Replace lines 1-16:

```typescript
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
```

- [ ] **Step 1.5: Run the full dns test file, verify all pass**

```bash
npx jest src/__tests__/lib/dns.test.ts 2>&1 | tail -40
```

Expected: PASS for every test, including the three new ones.

- [ ] **Step 1.6: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 1.7: Commit**

```bash
git add src/lib/dns.ts src/__tests__/lib/dns.test.ts
git commit -m "$(cat <<'EOF'
fix(dns): probe SOA/NS/A records, not just A

lookup() only checks A/AAAA, so domains with only SOA/NS records
(parked, email-only, registered-but-A-less) were mis-reported as
ENOTFOUND. Replaced with parallel resolveSoa/resolveNs/resolve4
probes — taken if any has records, enotfound only if all three
return ENOTFOUND/ENODATA.

Regression: vettaro.com had SOA + NS but no A, was being shown to
users as a potentially available domain in generated reports.
EOF
)"
```

---

## Task 2: Make RDAP failures observable

**Why:** Every candidate in production reports has `tldSignals.*.rdap: null`. The current `catch {}` (`src/lib/dns.ts:26-28`) and the `return null` on non-200/404 (`line 25`) silently hide whatever is wrong. We can't fix RDAP reliability without first knowing what's failing — geo-blocking, timeouts, rate limits, or something else.

**Files:**

- Modify: `src/lib/dns.ts:18-29`
- Modify: `src/__tests__/lib/dns.test.ts` (one new test)

- [ ] **Step 2.1: Write the failing test**

Add to `describe('checkAllDomains', ...)` block:

```typescript
it('logs a warn with status when RDAP returns non-200/404', async () => {
  const warnSpy = jest.spyOn(require('@/lib/logger').default, 'warn').mockImplementation(() => {})
  mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
  mockResolveNs.mockResolvedValue([])
  mockResolve4.mockResolvedValue([])
  mockFetchByUrl({ 'rdap.org': { status: 503 } })

  await checkAllDomains([CANDIDATES[0]], ['com'])

  expect(warnSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      hostname: 'acmely.com',
      status: 503,
      event: 'rdap_unexpected_status',
    }),
    expect.any(String)
  )
  warnSpy.mockRestore()
})
```

- [ ] **Step 2.2: Run test, verify failure**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'logs a warn with status' 2>&1 | tail -10
```

Expected: FAIL.

- [ ] **Step 2.3: Modify `checkRdap` in `src/lib/dns.ts:18-29`**

Replace with:

```typescript
async function checkRdap(hostname: string): Promise<LayerResult> {
  try {
    const res = await fetch(`https://rdap.org/domain/${hostname}`, {
      signal: AbortSignal.timeout(5000),
    })
    if (res.status === 200) return 'taken'
    if (res.status === 404) return 'available'
    logger.warn(
      { hostname, status: res.status, event: 'rdap_unexpected_status' },
      'RDAP returned a non-200/404 status — registry signal lost'
    )
    return null
  } catch (err) {
    logger.warn(
      {
        hostname,
        err: err instanceof Error ? err.message : String(err),
        event: 'rdap_fetch_failed',
      },
      'RDAP fetch failed — registry signal lost'
    )
    return null
  }
}
```

- [ ] **Step 2.4: Run test, verify pass**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'logs a warn with status' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 2.5: Run full dns suite**

```bash
npx jest src/__tests__/lib/dns.test.ts 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 2.6: Commit**

```bash
git add src/lib/dns.ts src/__tests__/lib/dns.test.ts
git commit -m "fix(dns): emit structured warn logs on RDAP failure

Silent catch {} hid every RDAP failure in production — all candidates
showed rdap: null with no signal as to why. Adds rdap_unexpected_status
and rdap_fetch_failed events with hostname + status/error so we can
investigate what's actually failing in the runtime."
```

---

## Task 3: Trust-but-verify trademark risk in synthesiseReport

**Why:** `signa.ts:77` correctly assigns `'high'` to exact-match live marks. The merged risk fed into the synthesise prompt for BREX would have been `'high'`. The synthesise prompt instructs the LLM to "use the provided trademarkRisk as the base" and to upgrade to `'high'` on exact-match — but **does not forbid downgrading**, and no validator clamps the LLM's output against the precomputed value. The downloaded report shows BREX as `'moderate'` despite the conflict notes citing three live exact-match registrations by Brex Inc. We need a programmatic floor.

**Files:**

- Modify: `src/lib/anthropic.ts:1241-1252` (the post-`parseReport` block in `synthesiseReport`)
- Modify: `src/__tests__/lib/anthropic.test.ts` (add test in `describe('synthesiseReport', ...)`)

- [ ] **Step 3.1: Write the failing test**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('synthesiseReport', ...)`. Reuse the existing module-level `mockCreate` pattern. The test checks that when the LLM returns `trademarkRisk: 'moderate'` for a candidate whose verified risk is `'high'`, the output report shows `'high'` and a warn is logged:

```typescript
it('clamps LLM trademarkRisk up to verified server-side floor', async () => {
  const warnSpy = jest.spyOn(require('@/lib/logger').default, 'warn').mockImplementation(() => {})
  const verified = [
    {
      name: 'BREX',
      style: 'acronym' as const,
      rationale: 'Acronym candidate.',
      trademark: {
        candidateName: 'BREX',
        risk: 'high' as const,
        notes: 'Active conflicts: BREX, #7145951 USPTO.',
        sources: ['Signa (USPTO)'],
        conflicts: [
          {
            markText: 'BREX',
            office: 'uspto',
            jurisdiction: 'us',
            niceClasses: [42],
            registrationNumber: '7145951',
            ownerName: 'Brex Inc.',
            isLive: true,
            relevanceScore: 100,
          },
        ],
      },
      domains: {
        tlds: { com: 'likely taken' as const, io: 'likely taken' as const },
        alternates: [],
      },
    },
  ]

  mockCreate.mockResolvedValue({
    content: [
      {
        type: 'tool_use',
        name: 'record_report',
        input: {
          summary: 'BREX test.',
          recommendation: 'BREX.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'BREX',
              style: 'acronym',
              rationale: 'Acronym candidate.',
              trademarkRisk: 'moderate', // ← LLM downgraded
              trademarkNotes: 'BREX is held by Brex Inc.',
              domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
            },
          ],
          topPicks: [],
        },
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1 },
  })

  const report = await synthesiseReport(
    {
      description: 'x',
      personality: 'Serious / technical',
      geography: 'Australia / APAC',
      nameType: 'company',
      tlds: ['com', 'io'],
    },
    verified
  )

  expect(report.candidates[0].trademarkRisk).toBe('high')
  expect(warnSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      candidate: 'BREX',
      llm: 'moderate',
      verified: 'high',
      event: 'auto_fix_risk_clamp',
    }),
    expect.any(String)
  )
  warnSpy.mockRestore()
})
```

- [ ] **Step 3.2: Run test, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'clamps LLM trademarkRisk' 2>&1 | tail -15
```

Expected: FAIL — output is `'moderate'`, not `'high'`.

- [ ] **Step 3.3: Add the clamp in `synthesiseReport`**

In `src/lib/anthropic.ts`, find the block at lines 1241-1247 (the existing `tldSignals` merge after `parseReport`). Replace with:

```typescript
// Merge server-side per-source domain signals into the LLM-produced
// candidates. The synthesise prompt deliberately doesn't surface
// signals to the LLM (that would invite hallucinated RDAP/DNS values);
// instead we re-attach the verified evidence here so the UI can render
// the confidence matrix and the user sees why each status is what it
// is. LLM controls narrative; server controls facts.
const verifiedByName = new Map(verified.map((v) => [v.name, v]))
for (const c of report.candidates) {
  const v = verifiedByName.get(c.name)
  if (!v) continue

  // Trust-but-verify (1): clamp trademarkRisk to the verified floor.
  // The LLM is instructed to escalate to 'high' on exact matches but is
  // not forbidden from downgrading — empirically it does, e.g. rating
  // BREX as 'moderate' despite three live exact-match Brex Inc. regs.
  if (RISK_RANK[c.trademarkRisk] < RISK_RANK[v.trademark.risk]) {
    logger.warn(
      {
        candidate: c.name,
        llm: c.trademarkRisk,
        verified: v.trademark.risk,
        event: 'auto_fix_risk_clamp',
      },
      'LLM downgraded trademark risk below verified — clamping to verified floor'
    )
    c.trademarkRisk = v.trademark.risk
  }

  if (v.domains.tldSignals) {
    c.domains.tldSignals = v.domains.tldSignals
  }
}
```

- [ ] **Step 3.4: Run test, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'clamps LLM trademarkRisk' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 3.5: Run full anthropic suite to ensure no regression**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 3.6: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "fix(synthesise): clamp LLM trademarkRisk to verified floor

The synthesise prompt told the LLM to use the precomputed risk as
base and escalate to 'high' on exact match, but had no rule against
downgrading. The LLM was rating BREX as 'moderate' despite the
conflict data citing live exact-match Brex Inc. regs in Class 42.

Adds an 'auto_fix_risk_clamp' invariant in synthesiseReport that
overwrites c.trademarkRisk with the verified server-side risk
whenever the LLM emits a lower bucket."
```

---

## Task 4: Trust-but-verify domain status in synthesiseReport

**Why:** The synthesise prompt at line 988 says "Copy domain status values exactly as provided — do not alter them." But there is no validator that compares the LLM-output `c.domains.tlds[*]` to the server-side `verified.domains.tlds[*]`. The downloaded report's Vettaro entry shows `tlds.com: "uncertain"` while the server-side aggregator with the (still-buggy at that time) inputs of `dns: enotfound, rdap: null, registrar: null` would have returned `'available'`. Both are wrong relative to ground truth, but the LLM tampering is masked. Once Task 1 lands, this guard ensures the LLM cannot overwrite correct server-side answers.

**Files:**

- Modify: `src/lib/anthropic.ts` (extend the same block from Task 3)
- Modify: `src/__tests__/lib/anthropic.test.ts` (add one test)

- [ ] **Step 4.1: Write the failing test**

Add inside `describe('synthesiseReport', ...)`:

```typescript
it('overwrites LLM domain status with server-side aggregated value when they differ', async () => {
  const warnSpy = jest.spyOn(require('@/lib/logger').default, 'warn').mockImplementation(() => {})
  const verified = [
    {
      name: 'Vettaro',
      style: 'invented' as const,
      rationale: 'Coined.',
      trademark: {
        candidateName: 'Vettaro',
        risk: 'low' as const,
        notes: 'No conflicts.',
        sources: ['Signa'],
        conflicts: [],
      },
      domains: {
        tlds: { com: 'taken' as const, io: 'available' as const }, // server says taken
        alternates: [],
      },
    },
  ]

  mockCreate.mockResolvedValue({
    content: [
      {
        type: 'tool_use',
        name: 'record_report',
        input: {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'Vettaro',
              style: 'invented',
              rationale: 'Coined.',
              trademarkRisk: 'low',
              trademarkNotes: 'No conflicts.',
              domains: {
                tlds: { com: 'uncertain', io: 'available' }, // ← LLM altered .com
                alternates: [],
              },
            },
          ],
          topPicks: [],
        },
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1 },
  })

  const report = await synthesiseReport(
    {
      description: 'x',
      personality: 'Serious / technical',
      geography: 'Australia / APAC',
      nameType: 'company',
      tlds: ['com', 'io'],
    },
    verified
  )

  expect(report.candidates[0].domains.tlds.com).toBe('taken')
  expect(report.candidates[0].domains.tlds.io).toBe('available')
  expect(warnSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      candidate: 'Vettaro',
      tld: 'com',
      llm: 'uncertain',
      server: 'taken',
      event: 'auto_fix_domain_status',
    }),
    expect.any(String)
  )
  warnSpy.mockRestore()
})
```

- [ ] **Step 4.2: Run test, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'overwrites LLM domain status' 2>&1 | tail -15
```

Expected: FAIL — output `.com` is still `'uncertain'`.

- [ ] **Step 4.3: Extend the trust-but-verify block in `synthesiseReport`**

In `src/lib/anthropic.ts`, inside the same `for (const c of report.candidates)` loop introduced in Task 3, add the domain overwrite **above** the `tldSignals` merge:

```typescript
// Trust-but-verify (2): overwrite domain status with server-side
// aggregated value when the LLM altered it. The synthesise prompt
// says "copy verbatim" but provides no programmatic enforcement;
// empirically the LLM rewrites these (e.g. server: 'available' ->
// LLM: 'uncertain'). Server controls facts.
for (const [tld, llmStatus] of Object.entries(c.domains.tlds)) {
  const serverStatus = v.domains.tlds[tld]
  if (serverStatus && llmStatus !== serverStatus) {
    logger.warn(
      {
        candidate: c.name,
        tld,
        llm: llmStatus,
        server: serverStatus,
        event: 'auto_fix_domain_status',
      },
      'LLM altered domain status from server-side value — overwriting'
    )
    c.domains.tlds[tld] = serverStatus
  }
}

if (v.domains.tldSignals) {
  c.domains.tldSignals = v.domains.tldSignals
}
```

(The `tldSignals` merge from Task 3 stays where it is — just keep the structure consistent.)

- [ ] **Step 4.4: Run test, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'overwrites LLM domain status' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 4.5: Run full anthropic suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 4.6: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "fix(synthesise): overwrite LLM-altered domain status with server-side

The synthesise prompt instructed the LLM to copy domain status
verbatim from the verified input, but there was no validator
enforcing it. Empirically the LLM rewrites these fields (the
2026-04-26 vettaro.com regression report had .com altered from
the server-side aggregated value to a different bucket).

Adds an 'auto_fix_domain_status' invariant that overwrites
c.domains.tlds[tld] with the verified value whenever they differ."
```

---

## Task 5: Re-validate the unusable-prefix path against the live pipeline

**Why:** The downloaded report has BREX with `tlds: {com: "likely taken", io: "likely taken"}` — fully unusable per `isUnusableCandidate` — yet its rationale lacks the prefix and it sits at position 7 instead of below the other unusable candidates. The most likely cause is that the report was generated by an older revision of `anthropic.ts` (before `validateReportInvariants` ran consistently, before `scores`/`mechanism`/`triadLabel` were required). We need a regression test that locks in the current behavior so it cannot silently break again.

**Files:**

- Modify: `src/__tests__/lib/anthropic.test.ts` (add tests in `describe('parseReport', ...)`)

- [ ] **Step 5.1: Write the regression tests**

Add inside `describe('parseReport', ...)`:

```typescript
it('auto-fixes missing UNUSABLE_PREFIX on a candidate whose every TLD is taken', () => {
  const input = {
    summary: 's',
    recommendation: 'r',
    rejectedCandidates: [],
    candidates: [
      {
        name: 'Vettaro',
        style: 'invented',
        rationale: 'Usable.',
        trademarkRisk: 'low',
        trademarkNotes: 'ok',
        domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
      },
      {
        name: 'BREX',
        style: 'acronym',
        rationale: 'Acronym pick.', // ← missing the prefix
        trademarkRisk: 'high',
        trademarkNotes: 'BREX taken.',
        domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
      },
    ],
    topPicks: [{ name: 'Vettaro', reasoning: 'r', nextSteps: 'n' }],
  }

  const report = parseReport(input)
  expect(report.candidates[1].name).toBe('BREX')
  expect(report.candidates[1].rationale).toMatch(/^Domain unavailable — naming inspiration only\. /)
})

it('moves an unusable candidate to the bottom of the candidates list', () => {
  const input = {
    summary: 's',
    recommendation: 'r',
    rejectedCandidates: [],
    candidates: [
      {
        name: 'BREX',
        style: 'acronym',
        rationale: 'Domain unavailable — naming inspiration only. Acronym pick.',
        trademarkRisk: 'high',
        trademarkNotes: '.',
        domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
      },
      {
        name: 'Vettaro',
        style: 'invented',
        rationale: 'Usable.',
        trademarkRisk: 'low',
        trademarkNotes: '.',
        domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
      },
    ],
    topPicks: [{ name: 'Vettaro', reasoning: 'r', nextSteps: 'n' }],
  }

  const report = parseReport(input)
  expect(report.candidates.map((c) => c.name)).toEqual(['Vettaro', 'BREX'])
})

it('removes an unusable candidate from topPicks', () => {
  const input = {
    summary: 's',
    recommendation: 'r',
    rejectedCandidates: [],
    candidates: [
      {
        name: 'Vettaro',
        style: 'invented',
        rationale: 'Usable.',
        trademarkRisk: 'low',
        trademarkNotes: '.',
        domains: { tlds: { com: 'available', io: 'available' }, alternates: [] },
      },
      {
        name: 'BREX',
        style: 'acronym',
        rationale: 'Domain unavailable — naming inspiration only. Acronym.',
        trademarkRisk: 'high',
        trademarkNotes: '.',
        domains: { tlds: { com: 'likely taken', io: 'likely taken' }, alternates: [] },
      },
    ],
    topPicks: [
      { name: 'Vettaro', reasoning: 'r', nextSteps: 'n' },
      { name: 'BREX', reasoning: 'r', nextSteps: 'n' },
    ],
  }

  const report = parseReport(input)
  expect(report.topPicks.map((p) => p.name)).toEqual(['Vettaro'])
})
```

- [ ] **Step 5.2: Run tests, verify they pass against current code**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'auto-fixes missing UNUSABLE_PREFIX|moves an unusable candidate|removes an unusable candidate' 2>&1 | tail -15
```

Expected: PASS — these are regression locks for behavior that already works in the current code. (If any fails, that is itself the bug — investigate before continuing.)

- [ ] **Step 5.3: Commit**

```bash
git add src/__tests__/lib/anthropic.test.ts
git commit -m "test(parseReport): lock unusable-candidate auto-fix behavior

The downloaded report from 2026-04-26 had BREX at position 7 with
no UNUSABLE_PREFIX despite both .com and .io being likely taken,
suggesting the report predated the current validateReportInvariants
logic. Adds three regression tests so this behavior cannot silently
break again."
```

---

## Task 6: Fix CLAUDE.md UNUSABLE_PREFIX wording

**Why:** `CLAUDE.md` line under "Accuracy guardrails" reads as if `UNUSABLE_PREFIX` is on the candidate `name`, but in code (`anthropic.ts:314`) it is on the `rationale`. Misleading docs caused a wrong claim during this very review.

**Files:**

- Modify: `CLAUDE.md`

- [ ] **Step 6.1: Find the misleading line**

```bash
grep -n "UNUSABLE_PREFIX" /Users/michaelluo/Development/brand-strategy-agent/CLAUDE.md
```

- [ ] **Step 6.2: Replace the line**

The current text says:

> Enforces cross-cutting invariants (topPicks name references a real candidate, unusable candidates have UNUSABLE_PREFIX + bottom-rank + not in topPicks)

Change to:

> Enforces cross-cutting invariants (topPicks name references a real candidate, unusable candidates have their _rationale_ prefixed with `UNUSABLE_PREFIX` and are bottom-ranked + not in topPicks)

- [ ] **Step 6.3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): clarify UNUSABLE_PREFIX is a rationale prefix"
```

---

## Task 7: Regression check against the bad report

**Why:** Verify the end-to-end pipeline now produces a correct verdict for the input that originally generated the broken report (`18f81a31-74a0-466e-b508-85195b697c74.json` — Australia/APAC, serious/technical, "$19 self-serve brand-naming tool for solo founders").

**Files:** None modified.

- [ ] **Step 7.1: Run the full test suite end-to-end**

```bash
npm run test -- --silent
```

Expected: all tests pass — at least 7 more than the baseline captured in Step 0.2.

- [ ] **Step 7.2: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 7.3: Re-generate a report locally for the same brief**

This is a manual smoke test — the goal is to confirm vettaro.com no longer shows as `'uncertain'` / `'available'`, RDAP failures emit warns, and exact-match LIVE marks are no longer being downgraded.

```bash
npm run dev
```

Then in a second terminal, hit `/api/generate` with `DEV_MOCK_PIPELINE` unset, or use the IntakeForm at `http://localhost:3000` with the same brief. Watch the dev server logs — confirm:

- `dns: 'taken'` for any candidate whose `.com` is actually registered (try `vettaro` as a candidate hint via constraints, or add it to `src/lib/__fixtures__/dev-report.ts` for a deterministic check)
- `auto_fix_risk_clamp` warn only fires when the LLM legitimately disagrees with the verified risk
- `auto_fix_domain_status` warn only fires when the LLM legitimately disagrees with the server status
- `rdap_unexpected_status` or `rdap_fetch_failed` warns expose any RDAP issue we couldn't see before

Document anything unexpected as a follow-up issue. Do not extend this plan in flight — file a new spec.

---

# Phase 2 — Customer Confidence

The Phase 1 tasks make the pipeline correct. They do not, by themselves, eliminate the "everything is hedged" customer-confidence problem — that comes from the aggregator needing two corroborating signals to emit `'taken'` or `'available'`, and from `rdap.org` being too flaky to be one of them. Phase 2 fixes the signal-quality root cause and closes two credibility holes (unverified alternates, undifferentiated parking).

## Task 8: Route RDAP to per-TLD registry-direct endpoints

**Why:** `rdap.org` proxies many TLDs and is the layer that returned `null` for every candidate × TLD in the bad report. Registry-direct endpoints (Verisign for `.com`/`.net`, Identity Digital for `.io`, .CO Internet for `.co`) are dramatically more reliable. Hitting them directly removes the single biggest source of `'likely taken'` outputs.

**Files:**

- Modify: `src/lib/dns.ts:18-29` (the `checkRdap` function)
- Modify: `src/__tests__/lib/dns.test.ts`

- [ ] **Step 8.1: Verify the chosen RDAP endpoints**

Before coding, confirm against IANA's RDAP bootstrap registry. Run from your terminal:

```bash
curl -s https://data.iana.org/rdap/dns.json | jq '.services[] | select(.[0] | contains(["com"]) or contains(["net"]) or contains(["io"]) or contains(["co"]))'
```

Expected — registry-direct base URLs you should see in the output:

- `.com`, `.net` → `https://rdap.verisign.com/com/v1/` (and `/net/v1/`)
- `.io` → `https://rdap.identitydigital.services/rdap/`
- `.co` → `https://rdap.nic.co/`

If any has changed, use what IANA reports. The plan code below assumes the URLs above.

- [ ] **Step 8.2: Write the failing test**

Add inside `describe('checkAllDomains', ...)` in `src/__tests__/lib/dns.test.ts`:

```typescript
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
  expect(seen.some((u) => u.startsWith('https://rdap.verisign.com/com/v1/domain/acmely.com'))).toBe(
    true
  )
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
```

- [ ] **Step 8.3: Run, verify failures**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'routes RDAP|falls back to rdap.org' 2>&1 | tail -15
```

Expected: FAIL — current code only hits `rdap.org`.

- [ ] **Step 8.4: Implement per-TLD routing**

In `src/lib/dns.ts`, add above `checkRdap`:

```typescript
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
```

Then update `checkRdap` to use it:

```typescript
async function checkRdap(hostname: string): Promise<LayerResult> {
  const url = rdapUrlFor(hostname)
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (res.status === 200) return 'taken'
    if (res.status === 404) return 'available'
    logger.warn(
      { hostname, url, status: res.status, event: 'rdap_unexpected_status' },
      'RDAP returned a non-200/404 status — registry signal lost'
    )
    return null
  } catch (err) {
    logger.warn(
      {
        hostname,
        url,
        err: err instanceof Error ? err.message : String(err),
        event: 'rdap_fetch_failed',
      },
      'RDAP fetch failed — registry signal lost'
    )
    return null
  }
}
```

- [ ] **Step 8.5: Run new tests, verify pass**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'routes RDAP|falls back to rdap.org' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 8.6: Run full dns suite**

```bash
npx jest src/__tests__/lib/dns.test.ts 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 8.7: Commit**

```bash
git add src/lib/dns.ts src/__tests__/lib/dns.test.ts
git commit -m "$(cat <<'EOF'
fix(dns): route RDAP to registry-direct endpoints per TLD

rdap.org proxies many TLDs and was the silently-failing layer in the
2026-04-26 regression report (all candidates × TLDs returned rdap:null).
Routing .com/.net to rdap.verisign.com, .io to rdap.identitydigital.services,
.co to rdap.nic.co restores the second corroborating signal the aggregator
needs to emit confident 'taken' / 'available' verdicts.

rdap.org remains the fallback for unrouted TLDs (.app, .dev, .ai, .xyz, .org).
EOF
)"
```

---

## Task 9: Verify alternates against the live pipeline

**Why:** When a candidate's `.com` is taken, the LLM emits suggestions like `getmarkfront.com`, `trymarkfront.io`. These are LLM-fabricated strings — `checkAllDomains` only probes the bare candidate name. The customer reads the alternates as verified fallbacks; they aren't. Many of them are also taken. Closing this hole removes a credibility risk that costs almost nothing to fix.

**Files:**

- Modify: `src/lib/dns.ts` — export a `checkSingleHostname` helper that wraps the existing private `checkDomain`
- Modify: `src/lib/anthropic.ts` — add a post-synthesise alternate-filter step inside `synthesiseReport`
- Modify: `src/__tests__/lib/anthropic.test.ts` — add a test

- [ ] **Step 9.1: Export the single-hostname helper**

In `src/lib/dns.ts`, change the existing private `checkDomain` from `async function` to `export async function`. Keep the signature (`hostname: string` → `Promise<DomainCheck>`).

- [ ] **Step 9.2: Write the failing test for synthesise filtering**

Add inside `describe('synthesiseReport', ...)` in `src/__tests__/lib/anthropic.test.ts`:

```typescript
it('drops alternates that come back as taken or likely taken', async () => {
  // Spy on dns.checkDomain so we control alternate-availability outcomes.
  const dnsModule = require('@/lib/dns')
  const spy = jest.spyOn(dnsModule, 'checkDomain').mockImplementation(async (hostname: string) => {
    // getmarkfront.com taken, trymarkfront.io available, markfront.io uncertain
    if (hostname === 'getmarkfront.com')
      return { status: 'taken', signals: { dns: 'taken', rdap: 'taken', registrar: null } }
    if (hostname === 'trymarkfront.io')
      return {
        status: 'available',
        signals: { dns: 'enotfound', rdap: 'available', registrar: null },
      }
    return { status: 'uncertain', signals: { dns: 'enotfound', rdap: null, registrar: null } }
  })

  const verified = [
    {
      name: 'Markfront',
      style: 'compound' as const,
      rationale: 'r.',
      trademark: {
        candidateName: 'Markfront',
        risk: 'low' as const,
        notes: '.',
        sources: [],
        conflicts: [],
      },
      domains: { tlds: { com: 'taken' as const, io: 'available' as const }, alternates: [] },
    },
  ]

  mockCreate.mockResolvedValue({
    content: [
      {
        type: 'tool_use',
        name: 'record_report',
        input: {
          summary: '.',
          recommendation: '.',
          rejectedCandidates: [],
          candidates: [
            {
              name: 'Markfront',
              style: 'compound',
              rationale: 'r.',
              trademarkRisk: 'low',
              trademarkNotes: '.',
              domains: {
                tlds: { com: 'taken', io: 'available' },
                alternates: ['getmarkfront.com', 'trymarkfront.io', 'markfront.io'],
              },
            },
          ],
          topPicks: [],
        },
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1 },
  })

  const report = await synthesiseReport(
    {
      description: 'x',
      personality: 'Serious / technical',
      geography: 'Australia / APAC',
      nameType: 'company',
      tlds: ['com', 'io'],
    },
    verified
  )

  expect(report.candidates[0].domains.alternates).toEqual(['trymarkfront.io', 'markfront.io'])
  spy.mockRestore()
})
```

- [ ] **Step 9.3: Run, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'drops alternates' 2>&1 | tail -15
```

Expected: FAIL — current code passes alternates through unchecked.

- [ ] **Step 9.4: Implement post-synthesise alternate filter**

In `src/lib/anthropic.ts`, change the import line near the top:

```typescript
import { checkAllDomains, checkDomain } from './dns'
```

Then in `synthesiseReport`, inside the existing `for (const c of report.candidates)` loop (the one introduced in Tasks 3 + 4), append after the `tldSignals` merge:

```typescript
// Verify alternates. The synthesise prompt asks the LLM to invent
// creative fallback strings (getName.com, tryName.io) when a TLD is
// taken. These are LLM strings, NOT verified domains. Run them through
// the live availability pipeline and drop any that came back as
// confidently taken — the customer should never see an unverified
// "fallback" that is itself unavailable.
if (c.domains.alternates.length > 0) {
  const altResults = await Promise.all(
    c.domains.alternates.map(async (alt) => {
      try {
        const result = await checkDomain(alt)
        return { alt, status: result.status }
      } catch {
        return { alt, status: 'uncertain' as const }
      }
    })
  )
  const filtered = altResults
    .filter((r) => r.status !== 'taken' && r.status !== 'likely taken')
    .map((r) => r.alt)
  const dropped = altResults
    .filter((r) => r.status === 'taken' || r.status === 'likely taken')
    .map((r) => r.alt)
  if (dropped.length > 0) {
    logger.warn(
      { candidate: c.name, dropped, kept: filtered, event: 'alternates_filtered' },
      'dropped LLM-suggested alternates that came back as taken'
    )
  }
  c.domains.alternates = filtered
}
```

- [ ] **Step 9.5: Run, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'drops alternates' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 9.6: Run full anthropic suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 9.7: Commit**

```bash
git add src/lib/dns.ts src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
fix(synthesise): verify LLM-suggested alternates against live availability

Alternate domain strings (getName.com, tryName.io) are LLM-fabricated and
were never probed. Customers reading the bad-report alternates would be
sent to domains that were themselves taken. Adds a post-synthesise step
that runs each alternate through checkDomain and drops any that came back
'taken' or 'likely taken', logging the drops via 'alternates_filtered'.
EOF
)"
```

---

## Task 10: Distinguish parked / for-sale domains from registered-and-in-use

**Why:** "Likely taken" reads like "definitely taken" to a non-technical buyer. But registered-but-parked domains (NS pointing to afternic.com / atom.com / dan.com / sedoparking.com) are commonly listed for sale — sometimes for $20, sometimes for $20k, but they are _acquirable_. The current pipeline lumps them into `'likely taken'` alongside actively-used domains. Adding a `'for_sale'` status and detecting the marketplace NS patterns lets us surface this as a positive signal: "registered, parked on Afternic — likely buyable on marketplace."

**Files:**

- Modify: `src/lib/types.ts:5` (extend the `DomainStatus` union)
- Modify: `src/lib/dns.ts` (parking detection + aggregator update)
- Modify: `src/lib/anthropic.ts:62` (`VALID_DOMAIN_STATUS`) and the `record_report` tool schema enum at line 1121
- Modify: `src/__tests__/lib/dns.test.ts` (parking detection)
- Modify: `src/__tests__/lib/anthropic.test.ts` (validator accepts `'for_sale'`)

- [ ] **Step 10.1: Write the failing test for parking detection**

Add inside `describe('checkAllDomains', ...)` in `src/__tests__/lib/dns.test.ts`:

```typescript
it('returns for_sale when NS records match a marketplace pattern', async () => {
  // Real-world signature: markfront.com NS = ns1.afternic.com / ns2.afternic.com
  mockResolveSoa.mockResolvedValue({ nsname: 'ns1', hostmaster: 'a.b' })
  mockResolveNs.mockResolvedValue(['ns1.afternic.com', 'ns2.afternic.com'])
  mockResolve4.mockResolvedValue([])
  mockFetchByUrl({ 'rdap.verisign': { status: 200 } })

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
    mockFetchByUrl({ 'rdap.verisign': { status: 200 } })

    const result = await checkAllDomains([CANDIDATES[0]], ['com'])
    expect(result.get('Acmely')?.tlds.com).toBe('for_sale')
  }
})
```

- [ ] **Step 10.2: Run, verify failure**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'for_sale' 2>&1 | tail -15
```

Expected: FAIL — `'for_sale'` isn't in `DomainStatus` yet.

- [ ] **Step 10.3: Extend `DomainStatus` in `src/lib/types.ts:5`**

Replace:

```typescript
export type DomainStatus = 'available' | 'taken' | 'likely taken' | 'uncertain'
```

with:

```typescript
export type DomainStatus = 'available' | 'taken' | 'likely taken' | 'for_sale' | 'uncertain'
```

- [ ] **Step 10.4: Add parking detection in `src/lib/dns.ts`**

Add the constant near the top (after imports):

```typescript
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
```

Update `DnsResult` type to include `'parked'`:

```typescript
type DnsResult = 'taken' | 'enotfound' | 'error' | 'parked'
```

Replace `checkDns` to use `Promise.allSettled` so it can inspect NS records directly:

```typescript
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
```

Update `aggregateDomainStatus` to map `'parked'` directly to `'for_sale'`:

```typescript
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

  // ...rest unchanged
```

(Keep the rest of the aggregator body identical to current — only the `'parked'` case is added at the top.)

- [ ] **Step 10.5: Update validator in `src/lib/anthropic.ts:62`**

```typescript
const VALID_DOMAIN_STATUS = new Set(['available', 'taken', 'likely taken', 'for_sale', 'uncertain'])
```

And update the tool schema enum at line 1121 (inside `record_report`'s `additionalProperties` for `domains.tlds`):

```typescript
additionalProperties: {
  type: 'string',
  enum: ['available', 'taken', 'likely taken', 'for_sale', 'uncertain'],
},
```

Also update the matching enum at the bottom of `SYNTHESISE_REPORT_PROMPT` (line 1005):

```typescript
Valid values for domain TLDs: "available", "taken", "likely taken", "for_sale", "uncertain".`
```

And add a sentence to the prompt body — find the line `- Copy domain status values exactly as provided — do not alter them.` (line 988) and append:

```
A status of "for_sale" means the domain is registered but listed on a domain marketplace (Afternic, Dan.com, Sedo, etc.). Surface this in alternates and nextSteps as a positive signal — these are commonly buyable, sometimes inexpensive. Phrase customer-facing copy as "registered, listed for sale on marketplace" rather than "taken".
```

- [ ] **Step 10.6: Run dns tests, verify pass**

```bash
npx jest src/__tests__/lib/dns.test.ts -t 'for_sale' 2>&1 | tail -15
```

Expected: PASS.

- [ ] **Step 10.7: Run full dns + anthropic suites**

```bash
npx jest src/__tests__/lib/dns.test.ts src/__tests__/lib/anthropic.test.ts 2>&1 | tail -15
```

Expected: PASS.

- [ ] **Step 10.8: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean. If any UI component switch-statements on `DomainStatus`, the TS strict check will catch the missing `'for_sale'` case — handle each in turn (this is intentional; better to fail at typecheck than silently render the wrong copy).

- [ ] **Step 10.9: Commit**

```bash
git add src/lib/types.ts src/lib/dns.ts src/lib/anthropic.ts src/__tests__/lib/dns.test.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(dns): detect marketplace-parked domains as for_sale

Domains pointing at afternic.com / atom.com / dan.com / sedoparking.com
NS are typically registered-but-listed-for-sale — a categorically
different signal from "registered and in use", and one that is positively
actionable. Adds a 'for_sale' bucket to DomainStatus and surfaces it
through the aggregator and the synthesise prompt.

Customer-facing impact: domains like markfront.com (currently 'likely
taken' / Afternic) and fondra.com (currently 'likely taken' / atom.com)
will read as "registered, listed for sale on marketplace" rather than
the dead-end "likely taken".
EOF
)"
```

---

## Self-Review Checklist

- [x] Phase 1 spec coverage: every correctness bug from the review (DNS A-only, RDAP silent, risk downgrade, domain status mutation, CLAUDE.md misleading) maps to a task.
- [x] Phase 2 spec coverage: every customer-confidence root cause (rdap.org unreliability, unverified alternates, undifferentiated parking) maps to a task.
- [x] No placeholders: every code block is complete; every command shows the exact invocation.
- [x] Type consistency: `RISK_RANK` imported once in Task 3; `DnsResult` extended with `'parked'` in Task 10 — every aggregator branch is updated; `DomainStatus` extended with `'for_sale'` in `types.ts`, `VALID_DOMAIN_STATUS`, the tool schema enum, and the synthesise prompt enum — all in the same task.
- [x] Regression locks (Task 5) protect the auto-fix path that we suspect was version-skewed when the bad report was generated.
- [x] Phase 1 → Phase 2 dependency is explicit: Tasks 8 and 10 build on the resolver from Task 1; Task 9 builds on the trust-but-verify loop from Tasks 3-4.
- [x] Out-of-scope items (regeneration loop, etymology grounding) are explicitly deferred — not silently dropped.

---

## Future Work (separate plans)

- **Regeneration loop** — when the first availability pass leaves >50% of candidates with all-taken TLDs, generate a second batch with a stricter availability bias (longer names, more invented, less common patterns) and re-check before synthesise. Touches `GENERATE_CANDIDATES_PROMPT`, the orchestrator in `generateReport`, and probably wants a brainstorming session first to decide on the trigger threshold and the prompt-mutation strategy. Target plan filename: `docs/superpowers/plans/2026-04-XX-regeneration-loop.md`.
- **Etymology grounding** — for invented/coined-style candidates, post-validate the rationale's "coined word" claim against a small dictionary or LLM grounding call. Today the model can claim "Sigfred" is coined when it's a Danish given name. Needs a design decision on grounding source before becoming a TDD plan.
- **WhoisJSON activation** — drop `WHOISJSON_API_KEY` into `.env.local` for development re-runs only after Phase 1 + 2 are landed and signal quality is verified. Keep WhoisJSON as a _third_ corroborating signal, never as load-bearing infrastructure (1000/month free tier exhausts quickly under load).
