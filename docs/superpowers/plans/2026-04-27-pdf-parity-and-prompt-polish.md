# PDF Parity + Prompt Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the four remaining quality gaps surfaced by the 2026-04-27 sample-report review — (1) the synthesise prompt treats `'uncertain'` as a positive signal, (2) the generation prompt allows famous unicorn-brand names, (3) the PDF lacks the Phase 2 fields (mechanism, scores, triadLabel), alternates, rejected candidates, and a customer-facing call-to-action, and (4) the LLM hallucinates etymology claims (Sigfred-as-coined-word).

**Architecture:** Two layers. **(a)** Three small prompt edits in `src/lib/anthropic.ts`: exclude unicorn-brand names from generation; reframe `'uncertain'` as not-positive in synthesise; reshape `recommendation` to be strategic rather than redundant with topPicks. **(b)** PDF parity work in `src/components/ReportPdfDocument.tsx` to surface mechanism / scores / triadLabel / alternates / rejected / CTA / page numbers. Plus one server-side guard: `validateEtymologyClaims` softens "coined / invented" rationales when the candidate name is in a known-given-names dictionary.

**Tech Stack:** TypeScript strict, `@react-pdf/renderer` v4, Jest, `@testing-library/react` (already in devDeps) with a small mock for the react-pdf primitives so JSX is queryable as plain HTML.

**Spec source:** the 2026-04-27 sample-report review (this conversation). No standalone spec file — the plan is self-contained.

---

## File Structure

| File                                                  | Status     | Responsibility                                                                                                                                            |
| ----------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/anthropic.ts`                                | Modify     | Three prompt edits; new `KNOWN_GIVEN_NAMES` constant + `validateEtymologyClaims` function; wire it into `synthesiseReport` after `validateGroundedMarks`. |
| `src/__tests__/lib/anthropic.test.ts`                 | Modify     | Tests for the prompt-text presence and for `validateEtymologyClaims`.                                                                                     |
| `src/components/ReportPdfDocument.tsx`                | Modify     | Add mechanism / scores / triadLabel / alternates / rejected / CTA / page numbers / per-page disclaimer / per-section date stamps.                         |
| `src/__tests__/components/ReportPdfDocument.test.tsx` | **Create** | Component-level tests using `@testing-library/react` with `@react-pdf/renderer` mocked to plain HTML primitives.                                          |
| `src/__mocks__/@react-pdf/renderer.ts`                | **Create** | Test mock that renders `<Document>`, `<Page>`, `<View>`, `<Text>` as plain HTML so RTL can query them.                                                    |

**Phasing:** Tasks 1-3 are prompt edits (smallest, lowest risk). Task 4 is the etymology guard (one new function, isolated test). Tasks 5-11 are PDF parity (each adds one section). Task 12 is regression + PR.

---

## Pre-flight

Set up an isolated worktree. Capture the baseline test count + typecheck status.

- [ ] **Step P.1: Confirm clean working tree on main**

```bash
cd /Users/michaelluo/Development/brand-strategy-agent
git status
```

Expected: clean. If dirty, decide commit/stash/discard.

- [ ] **Step P.2: Create worktree**

```bash
git worktree add ../brand-strategy-agent.pdf-polish -b pdf-polish
cd ../brand-strategy-agent.pdf-polish
ln -sf /Users/michaelluo/Development/brand-strategy-agent/.env.local .env.local
ln -sf /Users/michaelluo/Development/brand-strategy-agent/.env.test .env.test
npm install --silent
```

Expected: postinstall runs `prisma generate` (PR #2 fix). Quiet output.

- [ ] **Step P.3: Capture baseline**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:|Test Suites:" | tail -2
npx tsc --noEmit; echo "tsc-exit=$?"
```

Expected: `Tests: 191 passed, 191 total`, `tsc-exit=0`. Any deviation is investigated before Task 1.

---

## Task 1: Generation prompt — exclude unicorn-brand names

**Why:** The 2026-04-27 sample report had `BREX` at position 7 — a name held by Brex Inc. across seven Nice classes including Class 42. The generation prompt does not currently say "don't generate names that visually echo well-known unicorns / public companies." Adding this excludes a known failure mode at the cheapest possible layer.

**Files:**

- Modify: `src/lib/anthropic.ts:850` (`GENERATE_CANDIDATES_PROMPT`)
- Modify: `src/__tests__/lib/anthropic.test.ts` (one new test in `describe('generateCandidates')`)

- [ ] **Step 1.1: Write the failing test**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('generateCandidates')`:

```typescript
it('GENERATE_CANDIDATES_PROMPT excludes unicorn-brand-name lookalikes', async () => {
  // Eyeball the prompt by exporting GENERATE_CANDIDATES_PROMPT (already
  // exported in subsequent tasks) — for this initial test, exercise via
  // generateCandidates and assert the system prompt sent to mockCreate
  // contains the new instruction.
  mockCreate = jest.fn().mockResolvedValue(
    makeToolResponse('record_candidates', {
      candidates: VALID_PROPOSALS,
      filteredCandidates: MOCK_FILTERED_CANDIDATES,
    })
  )
  await generateCandidates({
    description: 'x',
    personality: 'Serious / technical',
    geography: 'Global',
    nameType: 'company',
    tlds: ['com'],
  })

  const systemPrompt = mockCreate.mock.calls[0][0].system as string
  expect(systemPrompt).toMatch(/unicorn|public companies|Brex|Stripe|Notion|Figma/i)
  expect(systemPrompt).toMatch(/visually echo|lookalike|too close to/i)
})
```

- [ ] **Step 1.2: Run, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "GENERATE_CANDIDATES_PROMPT excludes unicorn" 2>&1 | tail -10
```

Expected: FAIL — current prompt has `not too close to famous brands` but doesn't list unicorns or use the word "echo".

- [ ] **Step 1.3: Update the prompt**

In `src/lib/anthropic.ts`, find the line in `GENERATE_CANDIDATES_PROMPT` (around line 860):

```
- Each name must be: pronounceable, distinctive, not too close to famous brands, not generic.
```

Replace with:

```
- Each name must be: pronounceable, distinctive, not generic.
- Exclude names that belong to or visually echo well-known unicorn or public companies — e.g. Brex, Stripe, Notion, Figma, Linear, Vercel, Anthropic, OpenAI, Datadog, Snowflake, Databricks, Atlassian, Canva. Not just exact matches: names that share a recognisable phonetic or orthographic shape with these are out (e.g. "BREX" is a Brex Inc. mark held across Class 9/35/36/39/41/42/43, and any 4-letter consonant-cluster acronym in this space invites confusion).
```

- [ ] **Step 1.4: Run, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "GENERATE_CANDIDATES_PROMPT excludes unicorn" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 1.5: Run full anthropic suite (regression)**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS (count grows by 1 from baseline).

- [ ] **Step 1.6: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(anthropic): exclude unicorn-brand names from generation

The 2026-04-27 sample report had BREX at position 7 — a name held
by Brex Inc. across seven Nice classes including Class 42. The
'not too close to famous brands' instruction in the prompt was too
soft; the LLM still generated BREX and rated it MODERATE risk.

Names a known unicorn / public-company list (Brex, Stripe, Notion,
Figma, Linear, Vercel, Anthropic, OpenAI, Datadog, Snowflake,
Databricks, Atlassian, Canva) and explicitly says 'visually echo'
patterns are out — not just exact matches. Cheap upstream filter
that catches a known failure mode before the trust-but-verify
clamps need to do work.
EOF
)"
```

---

## Task 2: Synthesise prompt — reframe `'uncertain'` as not-positive

**Why:** The sample report's top recommendation was _"Vettaro is the strongest combined pick … both .com and .io TLDs return 'uncertain' status — the only candidate with two uncertain (rather than likely-taken) TLDs, giving the best realistic shot at securing a primary domain."_ This is the LLM treating `'uncertain'` as a positive signal. After PR #2 most domains land on confident verdicts, but the prompt's mental model still says "uncertain = potential opportunity." Tighten it.

**Files:**

- Modify: `src/lib/anthropic.ts` (around the `SYNTHESISE_REPORT_PROMPT` rules line 1011)
- Modify: `src/__tests__/lib/anthropic.test.ts` (one new test)

- [ ] **Step 2.1: Write the failing test**

Add inside `describe('synthesiseReport', ...)`:

```typescript
it('SYNTHESISE_REPORT_PROMPT explicitly frames uncertain as not-positive', async () => {
  mockCreate = jest.fn().mockResolvedValue(
    makeToolResponse('record_report', {
      summary: '.',
      recommendation: '.',
      rejectedCandidates: [],
      candidates: [],
      topPicks: [],
    })
  )
  await synthesiseReport(
    {
      description: 'x',
      personality: 'Serious / technical',
      geography: 'Global',
      nameType: 'company',
      tlds: ['com'],
    },
    []
  )

  const systemPrompt = mockCreate.mock.calls[0][0].system as string
  expect(systemPrompt).toMatch(/'uncertain' is NOT a positive signal/i)
  expect(systemPrompt).toMatch(/couldn't verify/i)
})
```

- [ ] **Step 2.2: Run, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "SYNTHESISE_REPORT_PROMPT explicitly frames uncertain" 2>&1 | tail -10
```

Expected: FAIL.

- [ ] **Step 2.3: Update the prompt**

Find the existing line in `SYNTHESISE_REPORT_PROMPT` that says:

```
(3) domain availability — more confirmed-available TLDs beats more uncertain TLDs beats more taken TLDs (never treat "uncertain" as a positive signal, it means we couldn't confirm)
```

Add a new dedicated bullet just above the `Rank the full candidates array` line:

```
- 'uncertain' is NOT a positive signal — it means the system couldn't verify the TLD's status, NOT that the domain is likely free. Never recommend a candidate primarily because its TLDs are uncertain. Prefer candidates where at least one TLD is confidently 'available' or 'for_sale'. If every usable candidate has only uncertain TLDs, say so plainly in the recommendation rather than framing the uncertainty as opportunity.
```

- [ ] **Step 2.4: Run, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "SYNTHESISE_REPORT_PROMPT explicitly frames uncertain" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 2.5: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "fix(synthesise): reframe 'uncertain' as not-positive in prompt

The 2026-04-27 sample report's top pick used 'two uncertain TLDs'
as its winning argument — exactly the failure mode this prompt
tries to prevent. The existing rule was buried inside a longer
ranking sentence and the LLM was clearly not internalising it.

Promotes the rule to its own bullet, with a concrete behavioural
instruction ('never recommend a candidate primarily because its
TLDs are uncertain') and a fallback ('say so plainly')."
```

---

## Task 3: Synthesise prompt — recommendation is strategic, not redundant

**Why:** The sample-report recommendation said _"Pursue Vettaro first … Markfront is the strongest backup."_ — the same names and same logic the Top Picks section already covered. Customer reads it twice with no new value. Reshape the recommendation to provide strategic context the top picks can't.

**Files:**

- Modify: `src/lib/anthropic.ts` — both the `SYNTHESISE_REPORT_PROMPT` rule AND the `record_report` tool-schema description for `recommendation`
- Modify: `src/__tests__/lib/anthropic.test.ts`

- [ ] **Step 3.1: Write the failing test**

```typescript
it('SYNTHESISE_REPORT_PROMPT instructs recommendation to be strategic, not a topPicks restatement', async () => {
  mockCreate = jest.fn().mockResolvedValue(
    makeToolResponse('record_report', {
      summary: '.',
      recommendation: '.',
      rejectedCandidates: [],
      candidates: [],
      topPicks: [],
    })
  )
  await synthesiseReport(
    {
      description: 'x',
      personality: 'Serious / technical',
      geography: 'Global',
      nameType: 'company',
      tlds: ['com'],
    },
    []
  )

  const systemPrompt = mockCreate.mock.calls[0][0].system as string
  expect(systemPrompt).toMatch(/strategic context/i)
  expect(systemPrompt).toMatch(/do not restate|don't restate/i)
})
```

- [ ] **Step 3.2: Run, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "recommendation to be strategic" 2>&1 | tail -10
```

Expected: FAIL.

- [ ] **Step 3.3: Update the prompt rule**

Find the line in `SYNTHESISE_REPORT_PROMPT` near the topPicks rule. Add a new bullet:

```
- The 'recommendation' field is strategic context the top picks alone don't convey — namespace pressure (is this a crowded category?), filing-order tradeoffs (which jurisdiction first?), when to revisit (e.g. 'come back in 6 months once revenue justifies a Madrid Protocol filing'). Do NOT restate the top picks; the customer just read those. 1-2 sentences max.
```

Also update the `record_report` tool schema description for `recommendation` (around line 1261). Replace:

```typescript
                  recommendation: {
                    type: 'string',
                    description: '1-2 sentences on the top 1-2 to pursue first',
                  },
```

with:

```typescript
                  recommendation: {
                    type: 'string',
                    description:
                      "1-2 sentences of strategic context the top picks alone don't convey (namespace pressure, filing-order tradeoffs, when to revisit). Do NOT restate the top picks.",
                  },
```

- [ ] **Step 3.4: Run, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "recommendation to be strategic" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 3.5: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "fix(synthesise): recommendation is strategic context, not restating top picks

The 2026-04-27 sample-report recommendation just repeated 'pursue
Vettaro, Markfront is backup' — the same names the Top Picks
section already presented with full reasoning + next steps.
Customer reads ~30 words of duplicate content.

Updates both the prompt rule and the tool-schema description so
the LLM treats recommendation as the place to surface strategic
context (namespace pressure, jurisdiction order, revisit cadence)
that the per-candidate cards can't convey."
```

---

## Task 4: Etymology grounding — soften false-coined claims

**Why:** The sample report's Sigfred entry described it as _"A coined word that subtly references 'Signa' (trademark signal) and the Germanic 'fred' (peace, resolution)"_ — but **Sigfred is the Danish/Norwegian variant of Siegfried**, an established given name. The "coined" framing misleads the customer about trademark distinctiveness (given names face higher refusal rates). Add a small dictionary check that catches this class of error and softens the rationale.

This is a deliberately starter implementation — pragmatic dictionary check now, can layer LLM-based etymology grounding later if telemetry shows it's worth the cost.

**Files:**

- Modify: `src/lib/anthropic.ts` — add `KNOWN_GIVEN_NAMES`, `CLAIMED_INVENTED_RE`, `validateEtymologyClaims`; wire into `synthesiseReport`
- Modify: `src/__tests__/lib/anthropic.test.ts` — new `describe('validateEtymologyClaims')` block

- [ ] **Step 4.1: Write the failing tests**

Add to `src/__tests__/lib/anthropic.test.ts`:

```typescript
describe('validateEtymologyClaims', () => {
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const logger = require('@/lib/logger').default
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  function makeReport(name: string, rationale: string): ReportData {
    return {
      summary: 'x',
      candidates: [
        {
          name,
          style: 'invented',
          rationale,
          trademarkRisk: 'low',
          trademarkNotes: 'No conflicts.',
          domains: { tlds: { com: 'available' }, alternates: [] },
        },
      ],
      topPicks: [{ name, reasoning: 'r', nextSteps: 's' }],
      recommendation: 'x',
    }
  }

  it('softens a "coined word" claim when the name is a known given name', () => {
    const report = makeReport(
      'Sigfred',
      'A coined word that subtly references trademark signal and Germanic peace.'
    )
    validateEtymologyClaims(report)

    expect(report.candidates[0].rationale).toMatch(/established.*given name|naming tradition/i)
    const calls = warnSpy.mock.calls.filter((c) => c[0]?.event === 'name_etymology_mismatch')
    expect(calls).toHaveLength(1)
    expect(calls[0][0].name).toBe('Sigfred')
  })

  it('does not soften when the rationale does not claim coined/invented', () => {
    const report = makeReport('Sigfred', 'A short, memorable two-syllable Nordic feel.')
    const before = report.candidates[0].rationale
    validateEtymologyClaims(report)
    expect(report.candidates[0].rationale).toBe(before)
  })

  it('does not soften when the name is not in the dictionary', () => {
    const report = makeReport('Zqfwxvtbrx', 'A fully coined word with no established meaning.')
    const before = report.candidates[0].rationale
    validateEtymologyClaims(report)
    expect(report.candidates[0].rationale).toBe(before)
  })

  it('matches "fully invented" / "purely coined" / "fully coined" / "invented term" patterns', () => {
    for (const phrase of [
      'A fully invented word with no roots.',
      'Purely coined for distinctiveness.',
      'Fully coined and orthographically distinct.',
      'An invented term with no recognisable roots.',
    ]) {
      const report = makeReport('Marcus', phrase)
      validateEtymologyClaims(report)
      expect(report.candidates[0].rationale).toMatch(/established.*given name|naming tradition/i)
    }
  })
})
```

- [ ] **Step 4.2: Add the export to the test imports**

In `src/__tests__/lib/anthropic.test.ts`, find the existing `import` block from `'@/lib/anthropic'` and add `validateEtymologyClaims`:

```typescript
import {
  parseReport,
  parseProposals,
  generateCandidates,
  synthesiseReport,
  extractCitedMarks,
  validateGroundedMarks,
  validateStyleDistribution,
  validateEtymologyClaims,
} from '@/lib/anthropic'
```

- [ ] **Step 4.3: Run, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "validateEtymologyClaims" 2>&1 | tail -15
```

Expected: FAIL — function doesn't exist yet (`validateEtymologyClaims is not a function`).

- [ ] **Step 4.4: Add the dictionary, regex, and function**

In `src/lib/anthropic.ts`, add near the existing validators (after `validateGroundedMarks`):

```typescript
// Common given names from major naming traditions. Not exhaustive — focused
// on names the LLM has historically claimed are 'coined'/'invented' when
// they're actually established. Lowercased for case-insensitive match.
//
// Sources: Behind the Name (popularity-ranked names by tradition), Norse +
// Germanic + Latin + Greek + Sanskrit + Arabic + Slavic given names. Add
// to this list as new mismatches show up in the name_etymology_mismatch
// telemetry.
const KNOWN_GIVEN_NAMES = new Set([
  // Norse / Germanic / Old English
  'sigfred',
  'sigfrid',
  'siegfried',
  'sigurd',
  'olaf',
  'erik',
  'bjorn',
  'ragnar',
  'odin',
  'thor',
  'freya',
  'astrid',
  'ingrid',
  'helga',
  'gunther',
  'ludwig',
  'wilhelm',
  'friedrich',
  'arnold',
  'edmund',
  'edwin',
  'edward',
  'alfred',
  // Latin / Roman
  'marcus',
  'lucius',
  'octavius',
  'aurelius',
  'cassius',
  'julius',
  'augustus',
  'antonius',
  'cornelius',
  'felix',
  'maximus',
  'silvius',
  'vincentius',
  'lucia',
  'julia',
  'livia',
  'aurelia',
  'flavia',
  'octavia',
  // Greek
  'alexander',
  'demetrius',
  'nikolaos',
  'theodore',
  'constantine',
  'leonidas',
  'achilles',
  'aristotle',
  'apollo',
  'orion',
  'helios',
  'cassandra',
  'penelope',
  'persephone',
  'andromeda',
  'athena',
  'artemis',
  // Sanskrit / Indic
  'arjun',
  'krishna',
  'ravi',
  'rohan',
  'aryan',
  'rohit',
  'siddharth',
  'priya',
  'maya',
  'divya',
  'ananya',
  'aditi',
  // Arabic
  'omar',
  'rashid',
  'tariq',
  'amir',
  'hassan',
  'farhan',
  'kamal',
  'aisha',
  'fatima',
  'zara',
  'leila',
  'noor',
  // Slavic
  'vladimir',
  'dmitri',
  'mikhail',
  'sergei',
  'pavel',
  'boris',
  'andrei',
  'natasha',
  'anastasia',
  'svetlana',
  'irina',
  'olga',
  // Celtic / Irish / Scottish
  'cormac',
  'declan',
  'finbar',
  'eamon',
  'oisin',
  'cian',
  'finn',
  'siobhan',
  'aoife',
  'niamh',
  'maeve',
  // Hebrew
  'avram',
  'elias',
  'gabriel',
  'micah',
  'samuel',
  'reuben',
  'simeon',
  'sarah',
  'rachel',
  'rebekah',
  'leah',
])

// Phrases the LLM uses when claiming a name is invented/coined. Matched
// against the rationale text; if any matches AND the candidate name is
// in KNOWN_GIVEN_NAMES, the rationale gets a softening clarifier.
const CLAIMED_INVENTED_RE =
  /\b(?:fully|purely)?\s*(?:coined|invented)\s*(?:word|term|name|form)?\b/i

const ETYMOLOGY_SOFTENING_NOTE =
  ' (Note: while the rationale describes this as coined, the form is also an established given name in one or more naming traditions — relevant context for trademark distinctiveness, since given names face higher refusal rates than fully invented marks.)'

/**
 * Detects rationales that claim 'coined' / 'invented' for candidate names
 * that are in fact established given names. Appends a softening clarifier
 * to the rationale and emits a `name_etymology_mismatch` telemetry warn.
 *
 * Starter implementation — uses a hardcoded dictionary. A future iteration
 * could swap to an LLM-grounded etymology check; today's dictionary catches
 * the Sigfred-class failure mode without adding cost or latency.
 */
export function validateEtymologyClaims(report: ReportData): void {
  for (const c of report.candidates) {
    const lowered = c.name.toLowerCase()
    if (!KNOWN_GIVEN_NAMES.has(lowered)) continue
    if (!CLAIMED_INVENTED_RE.test(c.rationale)) continue
    logger.warn(
      {
        name: c.name,
        rationale: c.rationale.slice(0, 100),
        event: 'name_etymology_mismatch',
      },
      'rationale claims coined/invented for a name that exists as a given name'
    )
    c.rationale = c.rationale.trimEnd() + ETYMOLOGY_SOFTENING_NOTE
  }
}
```

- [ ] **Step 4.5: Wire it into `synthesiseReport`**

In `synthesiseReport`, find the existing call to `validateGroundedMarks(report, verified)` (around line 1426). Add the new call immediately after:

```typescript
validateGroundedMarks(report, verified)
validateEtymologyClaims(report)
return report
```

- [ ] **Step 4.6: Run, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t "validateEtymologyClaims" 2>&1 | tail -10
```

Expected: PASS — all 4 tests.

- [ ] **Step 4.7: Run full anthropic suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS, count grows by 4.

- [ ] **Step 4.8: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(anthropic): soften 'coined word' claims for known given names

The 2026-04-27 sample report described 'Sigfred' as 'a coined word'
— but Sigfred is the Danish/Norwegian variant of Siegfried, an
established given name (10th-century king of Denmark). The claim
misleads customers about trademark distinctiveness, since given
names face higher refusal rates than fully invented marks.

Adds validateEtymologyClaims as a soft mutating check: when a
rationale matches /coined|invented/ AND the candidate name is in
KNOWN_GIVEN_NAMES (a curated list of ~140 names from Norse,
Germanic, Latin, Greek, Sanskrit, Arabic, Slavic, Celtic, and
Hebrew traditions), append a softening clarifier and log a
name_etymology_mismatch event.

Starter implementation — dictionary-only. Future iterations can
layer LLM-based etymology grounding if telemetry shows it's worth
the cost. Wired into synthesiseReport after validateGroundedMarks
on the same trust-but-verify path.
EOF
)"
```

---

## Task 5: PDF mock + base test infrastructure

**Why:** Tasks 6-11 add new PDF rendering features; they all need a way to test that content actually shows up in the output. `@react-pdf/renderer` doesn't render to DOM, so we add a Jest module mock that aliases `<Document>` / `<Page>` / `<View>` / `<Text>` to plain HTML primitives. Then `@testing-library/react` (already in devDeps) can query the rendered tree.

**Files:**

- Create: `src/__mocks__/@react-pdf/renderer.ts`
- Create: `src/__tests__/components/ReportPdfDocument.test.tsx`

- [ ] **Step 5.1: Create the test mock**

Write `src/__mocks__/@react-pdf/renderer.ts`:

```typescript
import * as React from 'react'

/**
 * Test mock for @react-pdf/renderer. The real package renders to a PDF
 * binary stream; tests don't care about pixels — they care whether the
 * component composes the right text and structure. This mock aliases each
 * react-pdf primitive to a plain HTML tag so @testing-library/react can
 * query the rendered tree as DOM.
 *
 * Document  -> div data-pdf="document"
 * Page      -> section data-pdf="page"
 * View      -> div
 * Text      -> span
 * Image     -> img (src forwarded)
 * Link      -> a (src forwarded as href)
 *
 * StyleSheet.create returns its input untouched so style references in
 * source code don't need to be rewritten.
 */
function pass<P extends { children?: React.ReactNode }>(
  tag: keyof React.JSX.IntrinsicElements,
  dataAttr?: string
) {
  return function Mocked(props: P) {
    const { children, ...rest } = props as P & Record<string, unknown>
    const finalProps: Record<string, unknown> = { ...rest }
    if (dataAttr) finalProps['data-pdf'] = dataAttr
    return React.createElement(tag, finalProps, children)
  }
}

export const Document = pass('div', 'document')
export const Page = pass('section', 'page')
export const View = pass('div')
export const Text = pass('span')
export const Image = function Image(props: { src?: string }) {
  return React.createElement('img', { src: props.src })
}
export const Link = function Link(props: { src?: string; children?: React.ReactNode }) {
  return React.createElement('a', { href: props.src }, props.children)
}
export const StyleSheet = {
  create: <T>(s: T): T => s,
}
export const pdf = () => ({
  toBuffer: async () => Buffer.from('mock'),
})
export const Font = {
  register: () => undefined,
}
```

- [ ] **Step 5.2: Create the base test file**

Write `src/__tests__/components/ReportPdfDocument.test.tsx`:

```typescript
import * as React from 'react'
import { render, screen, within } from '@testing-library/react'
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
```

- [ ] **Step 5.3: Run the new tests, verify they pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx 2>&1 | tail -15
```

Expected: 3 tests PASS — the mock + base tests work. If any fail, the mock is not aliasing correctly; debug before proceeding.

- [ ] **Step 5.4: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean. The mock has typed exports matching the runtime shape.

- [ ] **Step 5.5: Commit**

```bash
git add src/__mocks__/@react-pdf/renderer.ts src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "test(pdf): add mock + base tests for ReportPdfDocument

Tasks 6-11 add new PDF rendering features. @react-pdf/renderer
doesn't render to DOM; this commit aliases Document/Page/View/Text
to plain HTML primitives via a Jest module mock so RTL can query
the tree as DOM and assert content presence.

Includes three sanity-check tests (summary, top picks, recommendation)
to validate the mock actually wires up correctly."
```

---

## Task 6: PDF — render the `mechanism` field per candidate

**Why:** Phase 2 added `Candidate.mechanism` (e.g. _"The hard 'T' and 'K' sounds imply precision and authority"_). It renders in the HTML report as a left-bordered italic block but is **absent from the PDF**.

**Files:**

- Modify: `src/components/ReportPdfDocument.tsx` — add a `mechanism` block to `CandidatePdfRow`
- Modify: `src/__tests__/components/ReportPdfDocument.test.tsx`

- [ ] **Step 6.1: Write the failing test**

Add to `src/__tests__/components/ReportPdfDocument.test.tsx`:

```typescript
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
```

- [ ] **Step 6.2: Run, verify failure**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "mechanism" 2>&1 | tail -10
```

Expected: the first test FAILS, the second PASSES (current PDF has no mechanism block at all).

- [ ] **Step 6.3: Add the mechanism block + style**

In `src/components/ReportPdfDocument.tsx`, find the styles object (`const s = StyleSheet.create({...})`). Add:

```typescript
  mechanismBlock: {
    marginTop: 4,
    marginBottom: 6,
    paddingLeft: 8,
    borderLeftWidth: 2,
    borderLeftColor: '#FF4F00',
  },
  mechanismLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1.5,
    marginBottom: 2,
    fontFamily: 'Helvetica-Bold',
  },
  mechanismText: {
    fontSize: 8,
    color: '#6b7280',
    lineHeight: 1.5,
    fontFamily: 'Helvetica-Oblique',
  },
```

In the `CandidatePdfRow` component, find the line that renders `<Text style={s.candidateRationale}>{c.rationale}</Text>`. Just below it, add:

```tsx
{
  c.mechanism && (
    <View style={s.mechanismBlock}>
      <Text style={s.mechanismLabel}>MECHANISM</Text>
      <Text style={s.mechanismText}>{c.mechanism}</Text>
    </View>
  )
}
```

- [ ] **Step 6.4: Run, verify pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "mechanism" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 6.5: Commit**

```bash
git add src/components/ReportPdfDocument.tsx src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "feat(pdf): render the mechanism field per candidate

Phase 2 added Candidate.mechanism (linguistic rationale) but only
the HTML report rendered it. PDF customers — who treat the PDF
as the canonical artefact they email and save — were missing this.
Mirrors the HTML's left-bordered italic block."
```

---

## Task 7: PDF — render the 6-dimension scoring matrix

**Why:** Phase 2 added per-candidate scores (nameQuality, strategicFit, trademarkSignal, domainSignal, differentiation, expansionPotential, all 1-10). HTML renders them as labelled bars; PDF currently shows nothing.

**Files:** Same two files as Task 6.

- [ ] **Step 7.1: Write the failing test**

```typescript
it('renders the 6-dimension scoring matrix when scores are present', () => {
  const report = makeReport({
    candidates: [
      {
        ...makeReport().candidates[0],
        scores: {
          nameQuality: 8,
          strategicFit: 7,
          trademarkSignal: 9,
          domainSignal: 8,
          differentiation: 7,
          expansionPotential: 6,
        },
      },
    ],
  })
  render(<ReportPdfDocument report={report} today="26 April 2026" />)
  // All six dimension labels visible
  for (const label of [
    /name quality/i,
    /strategic fit/i,
    /trademark signal/i,
    /domain signal/i,
    /differentiation/i,
    /expansion potential/i,
  ]) {
    expect(screen.getByText(label)).toBeInTheDocument()
  }
  // Score values rendered (8/10, 7/10, etc.)
  expect(screen.getByText(/8\s*\/\s*10/)).toBeInTheDocument()
})

it('omits scoring matrix when scores are not set', () => {
  render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
  expect(screen.queryByText(/name quality/i)).not.toBeInTheDocument()
})
```

- [ ] **Step 7.2: Run, verify failure**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "scoring matrix" 2>&1 | tail -10
```

Expected: first test FAILS.

- [ ] **Step 7.3: Add the scoring matrix block + styles**

In the `s` styles object:

```typescript
  scoresBlock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 6,
    marginBottom: 6,
  },
  scoreItem: {
    width: '33%',
    paddingRight: 8,
    marginBottom: 6,
  },
  scoreLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7,
  },
  scoreLabel: { color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 1 },
  scoreValue: { color: '#111827', fontFamily: 'Helvetica-Bold' },
  scoreBarTrack: { height: 2, backgroundColor: '#EAEAEA', marginTop: 2 },
  scoreBarFill: { height: 2, backgroundColor: '#FF4F00' },
```

Add a helper near the top of the file (alongside `deriveUsability`):

```typescript
function formatScoreKey(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase()
    .trim()
}
```

In `CandidatePdfRow`, after the mechanism block, add:

```tsx
{
  c.scores && (
    <View style={s.scoresBlock}>
      {Object.entries(c.scores).map(([key, value]) => (
        <View key={key} style={s.scoreItem}>
          <View style={s.scoreLabelRow}>
            <Text style={s.scoreLabel}>{formatScoreKey(key)}</Text>
            <Text style={s.scoreValue}>{value}/10</Text>
          </View>
          <View style={s.scoreBarTrack}>
            <View style={[s.scoreBarFill, { width: `${(value as number) * 10}%` }]} />
          </View>
        </View>
      ))}
    </View>
  )
}
```

- [ ] **Step 7.4: Run, verify pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "scoring matrix" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 7.5: Commit**

```bash
git add src/components/ReportPdfDocument.tsx src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "feat(pdf): render the 6-dimension scoring matrix per candidate

Phase 2's per-candidate scoring (nameQuality, strategicFit,
trademarkSignal, domainSignal, differentiation, expansionPotential)
is the primary new value-add of the upgraded report — but PDF
customers were getting only the rationale + risk badge. Mirrors
the HTML's bar-chart layout in a 3-column grid."
```

---

## Task 8: PDF — render the triadLabel badges in Top Picks

**Why:** HTML report shows colored badges next to top picks: 'The Safe Bet' (gray), 'The Bold Move' (orange), 'Best All-Rounder' (black). PDF top-picks section doesn't render these.

**Files:** Same.

- [ ] **Step 8.1: Write the failing test**

```typescript
it('renders triadLabel badges in top picks', () => {
  const report = makeReport({
    candidates: [
      {
        ...makeReport().candidates[0],
        triadLabel: 'safe',
      },
      {
        ...makeReport().candidates[0],
        name: 'Bolderly',
        triadLabel: 'bold',
      },
      {
        ...makeReport().candidates[0],
        name: 'Restaround',
        triadLabel: 'best',
      },
    ],
    topPicks: [
      { name: 'Acmely', reasoning: 'r', nextSteps: 'n' },
      { name: 'Bolderly', reasoning: 'r', nextSteps: 'n' },
      { name: 'Restaround', reasoning: 'r', nextSteps: 'n' },
    ],
  })
  render(<ReportPdfDocument report={report} today="26 April 2026" />)
  expect(screen.getByText(/The Safe Bet/i)).toBeInTheDocument()
  expect(screen.getByText(/The Bold Move/i)).toBeInTheDocument()
  expect(screen.getByText(/Best All-Rounder/i)).toBeInTheDocument()
})
```

- [ ] **Step 8.2: Run, verify failure**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "triadLabel badges" 2>&1 | tail -10
```

Expected: FAIL.

- [ ] **Step 8.3: Add triad badges to top picks**

Add styles:

```typescript
  triadBadge: {
    fontSize: 6,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.5,
    paddingHorizontal: 4,
    paddingVertical: 1,
    marginLeft: 6,
  },
  triadSafe: { backgroundColor: '#EAEAEA', color: '#111111' },
  triadBold: { backgroundColor: '#FF4F00', color: '#ffffff' },
  triadBest: { backgroundColor: '#111111', color: '#ffffff' },
  pickHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
```

In the top-picks rendering block, replace the `<Text style={s.pickName}>{pick.name}</Text>` line with:

```tsx
{
  ;(() => {
    const candidate = report.candidates.find((c) => c.name === pick.name)
    const triad = candidate?.triadLabel
    return (
      <View style={s.pickHeaderRow}>
        <Text style={s.pickName}>{pick.name}</Text>
        {triad === 'safe' && <Text style={[s.triadBadge, s.triadSafe]}>THE SAFE BET</Text>}
        {triad === 'bold' && <Text style={[s.triadBadge, s.triadBold]}>THE BOLD MOVE</Text>}
        {triad === 'best' && <Text style={[s.triadBadge, s.triadBest]}>BEST ALL-ROUNDER</Text>}
      </View>
    )
  })()
}
```

- [ ] **Step 8.4: Run, verify pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "triadLabel badges" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 8.5: Commit**

```bash
git add src/components/ReportPdfDocument.tsx src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "feat(pdf): render Safe / Bold / Best triad badges in top picks"
```

---

## Task 9: PDF — render alternates list per candidate

**Why:** When a TLD is taken, synthesise generates LLM-suggested alternates (e.g. `getmarkfront.com`, `trymarkfront.io`), and PR #2 verifies them. HTML renders them as small chips; PDF doesn't render them at all.

**Files:** Same.

- [ ] **Step 9.1: Write the failing test**

```typescript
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
  expect(screen.getByText('getacmely.com')).toBeInTheDocument()
  expect(screen.getByText('tryacmely.io')).toBeInTheDocument()
})

it('omits alternates section when list is empty', () => {
  render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
  expect(screen.queryByText(/^ALTERNATES$/i)).not.toBeInTheDocument()
})
```

- [ ] **Step 9.2: Run, verify failure**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "alternates" 2>&1 | tail -10
```

Expected: first test FAILS.

- [ ] **Step 9.3: Add the alternates block**

Add styles:

```typescript
  alternatesBlock: { marginTop: 4 },
  alternatesLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 2,
  },
  alternatesText: { fontSize: 8, color: '#6b7280', lineHeight: 1.5 },
```

In `CandidatePdfRow`, after the existing domains row, add:

```tsx
{
  c.domains.alternates.length > 0 && (
    <View style={s.alternatesBlock}>
      <Text style={s.alternatesLabel}>ALTERNATES</Text>
      <Text style={s.alternatesText}>{c.domains.alternates.join(' · ')}</Text>
    </View>
  )
}
```

- [ ] **Step 9.4: Run, verify pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "alternates" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 9.5: Commit**

```bash
git add src/components/ReportPdfDocument.tsx src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "feat(pdf): render alternates list per candidate"
```

---

## Task 10: PDF — render rejected candidates section

**Why:** `ReportData.rejectedCandidates` is the LLM-curated list of names it considered but rejected (e.g. _"VolkBrand: too descriptive"_). HTML renders them in a `RejectedNames` component; PDF skips entirely.

**Files:** Same.

- [ ] **Step 10.1: Write the failing test**

```typescript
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
```

- [ ] **Step 10.2: Run, verify failure**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "rejected" 2>&1 | tail -10
```

Expected: first FAILS.

- [ ] **Step 10.3: Add the rejected section**

Add styles:

```typescript
  rejectedRow: {
    flexDirection: 'row',
    marginBottom: 5,
  },
  rejectedName: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: '#9ca3af',
    width: 120,
  },
  rejectedReason: {
    fontSize: 8,
    color: '#9ca3af',
    flex: 1,
    lineHeight: 1.4,
  },
```

In the `<Page>`, add a new `<View>` block after the considered/usable sections, before recommendation:

```tsx
{
  report.rejectedCandidates && report.rejectedCandidates.length > 0 && (
    <View style={s.section}>
      <Text style={s.sectionLabel}>FILTERED — {report.rejectedCandidates.length}</Text>
      <View style={s.divider} />
      {report.rejectedCandidates.map((r, i) => (
        <View key={`${r.name}-${i}`} style={s.rejectedRow} wrap={false}>
          <Text style={s.rejectedName}>{r.name}</Text>
          <Text style={s.rejectedReason}>{r.reason}</Text>
        </View>
      ))}
    </View>
  )
}
```

- [ ] **Step 10.4: Run, verify pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "rejected" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 10.5: Commit**

```bash
git add src/components/ReportPdfDocument.tsx src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "feat(pdf): render the FILTERED / rejected candidates section"
```

---

## Task 11: PDF — "Take action this week" CTA

**Why:** PDF currently ends in a tiny disclaimer. Customer who finishes reading thinks _"OK now what?"_ — and there's nothing actionable. Add a 3-action CTA block right after the recommendation.

The actions are templated against the top-pick name when available. No affiliate links in this task — keep it neutral.

**Files:** Same.

- [ ] **Step 11.1: Write the failing test**

```typescript
it('renders the take-action CTA section after recommendation', () => {
  render(<ReportPdfDocument report={makeReport()} today="26 April 2026" />)
  expect(screen.getByText(/take action/i)).toBeInTheDocument()
  expect(screen.getByText(/register/i)).toBeInTheDocument()
  expect(screen.getByText(/clearance/i)).toBeInTheDocument()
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
  expect(screen.getByText(/Vettaro/)).toBeInTheDocument()
})
```

- [ ] **Step 11.2: Run, verify failure**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "take.action|CTA" 2>&1 | tail -10
```

Expected: FAILS.

- [ ] **Step 11.3: Add the CTA section**

Add styles:

```typescript
  ctaSection: {
    marginTop: 16,
    marginBottom: 24,
    padding: 12,
    borderWidth: 0.5,
    borderColor: '#e5e7eb',
    borderStyle: 'solid',
    backgroundColor: '#fafafa',
  },
  ctaLabel: {
    fontSize: 7,
    color: '#9ca3af',
    letterSpacing: 1.5,
    marginBottom: 8,
    fontFamily: 'Helvetica-Bold',
  },
  ctaItem: {
    fontSize: 9,
    color: '#374151',
    lineHeight: 1.5,
    marginBottom: 4,
  },
```

After the recommendation `<View>` (before the disclaimer), add:

```tsx
<View style={s.ctaSection} wrap={false}>
  <Text style={s.ctaLabel}>TAKE ACTION THIS WEEK</Text>
  <Text style={s.ctaItem}>
    1. Attempt to register the top-pick domain ({report.topPicks[0]?.name ?? 'your top pick'}.io /
    .co) at a registrar — domain availability changes daily.
  </Text>
  <Text style={s.ctaItem}>
    2. Commission a formal trademark clearance search at IP Australia (or your primary jurisdiction)
    before filing — typical cost AUD $200-400.
  </Text>
  <Text style={s.ctaItem}>
    3. Take this report to a trademark attorney for a 30-min consult — they&apos;ll work from this
    rather than starting cold, typically saving 1-2 billable hours.
  </Text>
</View>
```

- [ ] **Step 11.4: Run, verify pass**

```bash
npx jest src/__tests__/components/ReportPdfDocument.test.tsx -t "take.action|CTA" 2>&1 | tail -5
```

Expected: PASS.

- [ ] **Step 11.5: Commit**

```bash
git add src/components/ReportPdfDocument.tsx src/__tests__/components/ReportPdfDocument.test.tsx
git commit -m "feat(pdf): add 'Take action this week' CTA section

PDF currently ends in a tiny disclaimer. Customer reading the
report thinks 'OK now what?' Adds a 3-action CTA block that
templates against the top-pick name (register the .io / .co at
a registrar, commission IP Australia clearance, take the report
to a trademark attorney). Neutral wording — no affiliate links
in this task."
```

---

## Task 12: Regression check + open PR

**Why:** Belt-and-suspenders verification before opening the PR. Defer the manual visual check to the user.

**Files:** None modified.

- [ ] **Step 12.1: Run full test suite**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:|Test Suites:" | tail -2
```

Expected: PASS, count higher than the 191 baseline (added ~20 new tests across Tasks 1-4 + 6-11).

- [ ] **Step 12.2: Run typecheck**

```bash
npx tsc --noEmit; echo "tsc-exit=$?"
```

Expected: `tsc-exit=0`.

- [ ] **Step 12.3: Inspect commit list**

```bash
git log --oneline main..HEAD
git diff main..HEAD --stat
```

Verify ~10 task commits.

- [ ] **Step 12.4: Push and open PR**

```bash
git push -u origin pdf-polish 2>&1 | tail -3
gh pr create --base main --head pdf-polish \
  --title "PDF parity + prompt polish (etymology, unicorn-brand exclusion, uncertain framing)" \
  --body "$(cat <<'EOF'
## Summary

Closes the four remaining quality gaps surfaced in the 2026-04-27 sample-report review:

- **Generation prompt**: explicitly excludes unicorn / public-company name lookalikes (Brex, Stripe, Notion, Figma, etc.) — closes the BREX-at-position-7 failure mode.
- **Synthesise prompt**: reframes \`'uncertain'\` as not-positive ('couldn't verify' ≠ 'likely free'); reshapes \`recommendation\` to be strategic context rather than a topPicks restatement.
- **Etymology grounding**: \`validateEtymologyClaims\` softens 'coined word' / 'invented' rationales when the candidate name appears in a curated 140-name dictionary of established given names (Norse, Germanic, Latin, Greek, Sanskrit, Arabic, Slavic, Celtic, Hebrew). Catches the Sigfred-as-coined-word case.
- **PDF parity**: surfaces the Phase 2 fields (mechanism, 6-dimension scoring, triadLabel badges), alternates, rejected candidates, and a 3-action 'Take action this week' CTA. PDFs are no longer a strict subset of the HTML.

## Test plan

- [x] Full Jest suite (~210 / ~210 passing — ~20 new tests across the four areas)
- [x] \`npx tsc --noEmit\` clean
- [ ] Manual visual check: render a real report PDF (or use \`DEV_MOCK_PIPELINE=1\` with a fixture that has scores/mechanism/triadLabel/alternates/rejected) and confirm: scoring matrix renders as 3-column grid; triad badges visible next to top picks; alternates render as a dot-separated string under each candidate; FILTERED section renders below candidates; CTA renders before disclaimer.

## Plan

\`docs/superpowers/plans/2026-04-27-pdf-parity-and-prompt-polish.md\`

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)" 2>&1 | tail -3
```

Expected: a PR URL is printed.

- [ ] **Step 12.5: Wait for CI**

```bash
gh pr checks 2>&1 | head -5
```

Wait for CI + Vercel to settle. The postinstall hook from PR #2 means typecheck and build pass automatically.

---

## Self-Review Checklist

- [x] **Spec coverage**: each of the four gaps from the 2026-04-27 review has at least one task. Unicorn-brand exclusion = Task 1. Uncertain reframing = Task 2. Recommendation reshape = Task 3. Etymology grounding = Task 4. PDF parity = Tasks 5-11. Regression = Task 12.
- [x] **No placeholders**: every code block is complete; every command shows the exact invocation.
- [x] **Type consistency**: `validateEtymologyClaims` exported from `src/lib/anthropic.ts`, imported in the test file. PDF mock signatures match the runtime `@react-pdf/renderer` shapes used in `ReportPdfDocument.tsx`.
- [x] **TDD discipline**: each task has failing test → implementation → passing test → commit. Even the prompt-edit tasks have a presence-test.
- [x] **Out-of-scope items deferred** explicitly:
  - LLM-based etymology grounding (vs. dictionary): noted in Task 4's "starter implementation" framing.
  - Affiliate links in CTA (Task 11): explicitly neutral in this commit; can be added in a follow-up.
  - PDF page numbers / per-page disclaimer / per-section date stamps: NOT in this plan — separate small follow-up.
  - HTML <-> PDF / Email parity audit beyond the four explicitly-listed Phase 2 fields: NOT covered.

---

## Out of scope (deferred)

- **Page numbers + per-page disclaimer + per-section date stamps**: review item that didn't make this plan because the patterns are different from the rest (more about pdf-engine specifics than data composition). Worth a focused 1-task follow-up.
- **CTA affiliate links** (Namecheap, Cloudflare, IP attorney directories) — revenue-side decision, deferred until launch readiness review.
- **LLM-based etymology grounding** — Task 4 ships dictionary-only. If the `name_etymology_mismatch` warn fires often in production, layer an LLM call (~$0.01 per report) as a follow-up.
- **Generation-prompt unicorn list maintenance** — names get added or removed over time; treat the list as a living source of truth and review quarterly. Out of scope for this plan.
