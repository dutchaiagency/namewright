# Curated Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reshape the report from screening (one ranked list with mixed availability) to curation (top section: actionable now; collapsed bottom: also considered) and fix the only remaining LLM trust-eroder (hallucinated trademark citations shipped to customers).

**Architecture:** Three coupled layers. (1) **Data**: broaden generation 8-12 → 16-20, tag each candidate with `usability: 'usable' | 'considered'` server-side, set `tightNamespaceNote` when the brief is in a contested space. (2) **Rendering**: `FullReport` / `ReportPdfDocument` / `email.ts` split usable from considered, with a collapsible "Also considered" section in HTML, always-visible split in PDF, and top-only in email. (3) **Citation hygiene**: turn `validateGroundedMarks` from telemetry-only into a mutating step that strips sentences citing trademarks not in the input data, with a tightened registration-number regex and expanded stopwords.

**Tech Stack:** TypeScript strict, Next.js 16 App Router, Jest, Anthropic SDK (tool-calling), pino logger, `@react-pdf/renderer`, Resend (email).

**Spec:** `docs/superpowers/specs/2026-04-27-curated-report-design.md`

---

## File Structure

| File                                   | Status | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/types.ts`                     | Modify | Add `Candidate.usability?` and `ReportData.tightNamespaceNote?` (both optional for back-compat).                                                                                                                                                                                                                                                                                                                                                                           |
| `src/lib/anthropic.ts`                 | Modify | (a) Tighten `REG_NUMBER_RE` and expand `MARK_CITATION_STOPWORDS`. (b) Make `validateGroundedMarks` mutate `trademarkNotes`. (c) Bump candidate count, `parseProposals` floor, `max_tokens`. (d) Add `usability` + `tightNamespaceNote` to the `record_report` tool schema. (e) Update `SYNTHESISE_REPORT_PROMPT` for top-pick rules. (f) Add server-side curation tagging in `synthesiseReport`. (g) Update `validateReportInvariants` with the wider unusable definition. |
| `src/__tests__/lib/anthropic.test.ts`  | Modify | Tests for every behaviour change above.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/components/FullReport.tsx`        | Modify | Split candidates by `usability`; render usable as primary; render considered inside `<details>` collapse; render `tightNamespaceNote` above `recommendation`.                                                                                                                                                                                                                                                                                                              |
| `src/components/CandidateRow.tsx`      | Modify | Soften `usability === 'considered'` rows (lower opacity, hide rank); add "marketplace" badge when any TLD is `'for_sale'`.                                                                                                                                                                                                                                                                                                                                                 |
| `src/components/ReportPdfDocument.tsx` | Modify | Two sections (Available now / Also considered) always-visible; render `tightNamespaceNote` at the top.                                                                                                                                                                                                                                                                                                                                                                     |
| `src/lib/email.ts`                     | Modify | Top section only with usable candidates; render `tightNamespaceNote`; one-line count of considered candidates.                                                                                                                                                                                                                                                                                                                                                             |

**Phasing:** Tasks 1–10 are pipeline/data layer (no UI work, all testable in Jest). Tasks 11–14 are rendering. Task 15 is the regression check + PR.

---

## Pre-flight

Set up an isolated worktree and capture baseline test count + typecheck status before changes.

- [ ] **Step P.1: Confirm working tree state**

Run:

```bash
cd /Users/michaelluo/Development/brand-strategy-agent
git status
```

Expected: clean (`nothing to commit, working tree clean`). If dirty, decide commit/stash/discard before proceeding.

- [ ] **Step P.2: Create worktree on a new feature branch**

```bash
git worktree add ../brand-strategy-agent.curated-report -b curated-report
cd ../brand-strategy-agent.curated-report
ln -sf /Users/michaelluo/Development/brand-strategy-agent/.env.local .env.local
ln -sf /Users/michaelluo/Development/brand-strategy-agent/.env.test .env.test
npm install --silent
```

Expected: postinstall runs `prisma generate` automatically (added in PR #2). Typecheck-required types are populated.

- [ ] **Step P.3: Capture baseline test count and typecheck**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:|Test Suites:" | tail -2
npx tsc --noEmit; echo "tsc-exit=$?"
```

Expected: `Tests: 178 passed, 178 total`. `tsc-exit=0`. Any deviation must be investigated before starting Task 1.

---

## Task 1: Schema additions to types.ts

**Why:** All downstream tasks (curation tagging, UI render, tests) reference `usability` and `tightNamespaceNote`. Land the type shape first so subsequent steps compile against a consistent contract.

**Files:**

- Modify: `src/lib/types.ts:37-58` (`Candidate` interface)
- Modify: `src/lib/types.ts:60-78` (`ReportData` interface)

- [ ] **Step 1.1: Read the current `Candidate` and `ReportData` interfaces**

Run:

```bash
sed -n '37,80p' src/lib/types.ts
```

Confirm shape before editing — check that the optional fields you'll add don't already exist.

- [ ] **Step 1.2: Add `usability` to the `Candidate` interface**

In `src/lib/types.ts`, inside the `Candidate` interface (around line 37-58), add a new optional field after the existing fields:

```typescript
  /**
   * 'usable' if at least one TLD is 'available' or 'for_sale'; 'considered' otherwise.
   * Computed server-side after the trust-but-verify loop. Drives the curated-report
   * rendering split. Optional for backward compat with R2-stored pre-2026-04-27
   * reports — UI must compute the flag from `domains.tlds` when missing.
   */
  usability?: 'usable' | 'considered'
```

- [ ] **Step 1.3: Add `tightNamespaceNote` to the `ReportData` interface**

In `src/lib/types.ts`, inside the `ReportData` interface (around line 60-78), add:

```typescript
  /**
   * Optional top-of-report note when the brief lands in a contested namespace
   * (usable count < MIN_USABLE_FOR_HEALTHY_REPORT). Set server-side; rendered
   * above `recommendation` in distinct visual treatment. Null when the report
   * has a healthy usable count.
   */
  tightNamespaceNote?: string | null
```

- [ ] **Step 1.4: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean. New optional fields don't break any existing consumers.

- [ ] **Step 1.5: Run full test suite**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: still `178 passed, 178 total`. Type-only addition doesn't affect runtime tests.

- [ ] **Step 1.6: Commit**

```bash
git add src/lib/types.ts
git commit -m "$(cat <<'EOF'
feat(types): add Candidate.usability and ReportData.tightNamespaceNote

Both fields are optional for backward compat with R2-stored reports
generated before the curated-report design landed. Subsequent tasks
in this plan compute and consume them server-side; UI tasks add a
fallback that derives usability from domains.tlds when the field is
absent.
EOF
)"
```

---

## Task 2: Citation hygiene — tighten regex and expand stopwords

**Why:** The current `REG_NUMBER_RE = /^[A-Z]?\d{5,}$/` only matches single-letter prefixes. Two-letter office codes like `WO1788611` (WIPO Madrid Protocol), `EM` (CTM), `GB` slip through and get logged as ungrounded mark citations. Also, `IP` and `IPAU` are abbreviations for IP Australia (an office, not a mark) but aren't in the stopword list.

**Files:**

- Modify: `src/lib/anthropic.ts:320-385` (`MARK_CITATION_STOPWORDS`)
- Modify: `src/lib/anthropic.ts:390` (`REG_NUMBER_RE`)
- Modify: `src/__tests__/lib/anthropic.test.ts` (add tests in `describe('extractCitedMarks')`)

- [ ] **Step 2.1: Write failing tests**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('extractCitedMarks')`:

```typescript
it('ignores 2-letter prefix registration numbers (WO Madrid)', () => {
  const result = extractCitedMarks('Conflict with WO1788611 in WIPO records.')
  expect(result).not.toContain('WO1788611')
})

it('ignores 3-letter prefix registration numbers (EUTM, BX)', () => {
  const result = extractCitedMarks('Nearby EUTM01876543 and BX9876543 found.')
  expect(result).not.toContain('EUTM01876543')
  expect(result).not.toContain('BX9876543')
})

it('treats IP / IPAU / IPNZ / IPSG as stopwords (office abbreviations)', () => {
  const result = extractCitedMarks('Filing in IP Australia (IPAU) and IP New Zealand (IPNZ).')
  expect(result).not.toContain('IP')
  expect(result).not.toContain('IPAU')
  expect(result).not.toContain('IPNZ')
})
```

- [ ] **Step 2.2: Run tests, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t '2-letter prefix|3-letter prefix|IP / IPAU' 2>&1 | tail -20
```

Expected: at least 2 of 3 fail. The 2-letter prefix test fails because `WO1788611` doesn't match `^[A-Z]?\d{5,}$`. The IP/IPAU test fails because `IP` and `IPAU` aren't in `MARK_CITATION_STOPWORDS`.

- [ ] **Step 2.3: Tighten `REG_NUMBER_RE`**

In `src/lib/anthropic.ts:390`, replace:

```typescript
const REG_NUMBER_RE = /^[A-Z]?\d{5,}$/
```

with:

```typescript
// Matches tokens that look like trademark registration numbers, not mark
// names. Examples: USPTO "3474135"; EUIPO "W01234567" / "019187046";
// WIPO Madrid "WO1788611"; CTM "EM12345"; UK "UK00003456789".
// Up to 3-letter office prefix + 5+ digits — covers all major-jurisdiction
// formats observed during the 2026-04-27 LLM smoke run. Citations to these
// are references to record IDs, not brand names.
const REG_NUMBER_RE = /^[A-Z]{0,3}\d{5,}$/
```

- [ ] **Step 2.4: Expand `MARK_CITATION_STOPWORDS`**

In `src/lib/anthropic.ts`, find the `MARK_CITATION_STOPWORDS` Set (around line 320). Locate the cluster of office-name stopwords (`USPTO`, `EUIPO`, `WIPO`, `IPO`) and append the IP-Australia family:

```typescript
  'USPTO',
  'EUIPO',
  'WIPO',
  'IPO',
  'IP',
  'IPAU',
  'IPNZ',
  'IPSG',
```

(The existing entries stay; only the four new entries get added — `IP`, `IPAU`, `IPNZ`, `IPSG`.)

- [ ] **Step 2.5: Run new tests, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t '2-letter prefix|3-letter prefix|IP / IPAU' 2>&1 | tail -10
```

Expected: all three PASS.

- [ ] **Step 2.6: Run full anthropic test file (regression check)**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS, count grows by 3.

- [ ] **Step 2.7: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
fix(anthropic): tighten reg-number regex; expand mark stopwords

The 2026-04-27 real-LLM smoke produced 12+ ungrounded_citation warns
in one report. Two root causes:

1. REG_NUMBER_RE only matched single-letter prefixes (^[A-Z]?\d{5,}$),
   so two-letter office codes like WO1788611 (WIPO Madrid) and three-
   letter ones like EUTM01876543 slipped through and got flagged as
   mark citations.
2. MARK_CITATION_STOPWORDS had USPTO/EUIPO/WIPO/IPO but missed the
   IP-Australia family (IP, IPAU, IPNZ, IPSG), which the synthesise
   prompt explicitly tells the LLM to mention for APAC briefs.

Widens REG_NUMBER_RE to ^[A-Z]{0,3}\d{5,}$ and adds the four IP-AU
abbreviations. Reduces telemetry noise without yet changing user-
visible behaviour — that comes in Task 3 when validateGroundedMarks
becomes mutating.
EOF
)"
```

---

## Task 3: Citation hygiene — make `validateGroundedMarks` mutating

**Why:** The detection works (Task 2 reduced the noise; this task acts on what remains). Today the function logs `ungrounded_citation` warns and ships the bad citations. Customers reading hallucinated marks lose trust. Fix: drop sentences that mention ungrounded marks; if all sentences are stripped, replace with a fallback string.

**Files:**

- Modify: `src/lib/anthropic.ts:478-517` (`validateGroundedMarks`)
- Modify: `src/__tests__/lib/anthropic.test.ts` (extend `describe('validateGroundedMarks')`)

- [ ] **Step 3.1: Write failing tests**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('validateGroundedMarks')`:

```typescript
it('strips a sentence containing an ungrounded mark citation', () => {
  const report = {
    candidates: [
      {
        name: 'Vantile',
        trademarkNotes:
          'No live conflicts found in queried offices. Also potential issue with WO1788611 in WIPO Madrid.',
      },
    ],
  } as ReportData
  const verified = [
    {
      name: 'Vantile',
      trademark: { conflicts: [] },
    },
  ]

  validateGroundedMarks(report, verified)

  expect(report.candidates[0].trademarkNotes).toBe('No live conflicts found in queried offices.')
})

it('replaces fully-stripped trademarkNotes with a fallback string', () => {
  const report = {
    candidates: [
      {
        name: 'Axonym',
        trademarkNotes:
          'Conflict with WO1861510. Nearby AB-N-12345 also flagged. A-X-test pattern detected.',
      },
    ],
  } as ReportData
  const verified = [
    {
      name: 'Axonym',
      trademark: { conflicts: [] },
    },
  ]

  validateGroundedMarks(report, verified)

  expect(report.candidates[0].trademarkNotes).toBe(
    'Trademark search returned no live conflicts in queried offices.'
  )
})

it('leaves grounded sentences untouched', () => {
  const report = {
    candidates: [
      {
        name: 'Sample',
        trademarkNotes: 'Active conflicts: BREX, #7145951 USPTO. No other live marks.',
      },
    ],
  } as ReportData
  const verified = [
    {
      name: 'Sample',
      trademark: {
        conflicts: [{ markText: 'BREX', ownerName: 'Brex Inc.' }],
      },
    },
  ]

  validateGroundedMarks(report, verified)

  expect(report.candidates[0].trademarkNotes).toBe(
    'Active conflicts: BREX, #7145951 USPTO. No other live marks.'
  )
})
```

- [ ] **Step 3.2: Run tests, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'strips a sentence|fully-stripped|leaves grounded' 2>&1 | tail -25
```

Expected: the first two FAIL (function doesn't mutate). The third PASSES (no mutation needed — grounded notes unchanged regardless).

- [ ] **Step 3.3: Add the fallback constant and helper**

In `src/lib/anthropic.ts`, just above the `validateGroundedMarks` function definition (around line 478), add:

```typescript
// Replacement for trademarkNotes when every sentence cited an ungrounded
// mark and got stripped. Conservative phrasing that doesn't claim
// 'definitely safe' — just states what the search returned.
const TRADEMARK_NOTES_FALLBACK = 'Trademark search returned no live conflicts in queried offices.'

// Splits text into sentences on terminal punctuation followed by whitespace,
// keeping the punctuation attached to the preceding sentence. Lookbehind
// matches `.`, `!`, or `?` followed by a whitespace boundary.
function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/)
}

function stripUngroundedSentences(notes: string, ungrounded: Set<string>): string {
  if (ungrounded.size === 0) return notes
  const upper = (s: string) => s.toUpperCase()
  const sentences = splitSentences(notes)
  const kept = sentences.filter((sentence) => {
    const upperSentence = upper(sentence)
    return ![...ungrounded].some((mark) => upperSentence.includes(upper(mark)))
  })
  if (kept.length === 0) return TRADEMARK_NOTES_FALLBACK
  return kept.join(' ').trim()
}
```

- [ ] **Step 3.4: Make `validateGroundedMarks` mutating**

Replace the body of `validateGroundedMarks` (around line 478-517). The full new function:

```typescript
export function validateGroundedMarks(
  report: ReportData,
  verified: Array<{
    name: string
    trademark: { conflicts: Array<{ markText: string; ownerName?: string }> }
  }>
): void {
  // Build per-candidate ground-truth set: mark texts AND owner names appear
  // in the LLM's input, so citing either is grounded. We also allow the
  // candidate's own name (the LLM commonly echoes it: "CADENCE has no conflicts").
  const groundTruthByName = new Map<string, string[]>(
    verified.map((v) => {
      const set: string[] = [v.name.toUpperCase()]
      for (const c of v.trademark.conflicts) {
        if (c.markText) set.push(c.markText.toUpperCase())
        if (c.ownerName) set.push(c.ownerName.toUpperCase())
      }
      return [v.name, set]
    })
  )

  for (const c of report.candidates) {
    const ground = groundTruthByName.get(c.name) ?? [c.name.toUpperCase()]
    const cited = extractCitedMarks(c.trademarkNotes)
    const ungrounded = new Set<string>()
    for (const mark of cited) {
      const grounded = ground.some((g) => g.includes(mark) || mark.includes(g))
      if (!grounded) {
        ungrounded.add(mark)
        logger.warn(
          {
            candidate: c.name,
            cited: mark,
            groundTruthSize: ground.length,
            event: 'ungrounded_citation',
          },
          'trademarkNotes cites text not found in input conflicts, owner names, or candidate name — possible hallucination'
        )
      }
    }
    if (ungrounded.size > 0) {
      const before = c.trademarkNotes
      c.trademarkNotes = stripUngroundedSentences(c.trademarkNotes, ungrounded)
      logger.warn(
        {
          candidate: c.name,
          ungroundedCount: ungrounded.size,
          beforeLength: before.length,
          afterLength: c.trademarkNotes.length,
          event: 'auto_fix_strip_ungrounded',
        },
        'stripped sentences citing ungrounded marks from trademarkNotes'
      )
    }
  }
}
```

- [ ] **Step 3.5: Run tests, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'strips a sentence|fully-stripped|leaves grounded' 2>&1 | tail -10
```

Expected: all 3 PASS.

- [ ] **Step 3.6: Run full anthropic test file**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS. Test count grows by 3.

- [ ] **Step 3.7: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
fix(anthropic): strip sentences citing ungrounded marks (was telemetry-only)

validateGroundedMarks already detected when the LLM cited trademarks
not in the input data, but it shipped the bad citations to the
customer alongside a warn log. The 2026-04-27 smoke produced 12+
such hallucinations in one report — registration numbers like
WO1788611 that don't exist in our search results. A customer who
looks up the cited mark and finds nothing loses trust in the entire
report.

Function now mutates: when a candidate's trademarkNotes cites an
ungrounded mark, the entire sentence containing it is dropped.
If every sentence is stripped, trademarkNotes is replaced with a
conservative fallback ('Trademark search returned no live conflicts
in queried offices.'). Telemetry preserved (ungrounded_citation
warns still fire) plus a new auto_fix_strip_ungrounded event.
EOF
)"
```

---

## Task 4: Bump candidate generation to 16-20

**Why:** With Phase 1 + 2 fixes the pipeline now produces confident verdicts, but in a typical brief only ~46% of candidates have any actionable TLD. Going from 12 to 20 candidates lifts the expected usable count from ~6 to ~9-10, with no new pipeline phases.

**Files:**

- Modify: `src/lib/anthropic.ts:803` (`GENERATE_CANDIDATES_PROMPT`)
- Modify: `src/lib/anthropic.ts:889-890` (`record_candidates` `minItems`/`maxItems`)
- Modify: `src/lib/anthropic.ts:906-907` (`filteredCandidates` `minItems`/`maxItems`)

- [ ] **Step 4.1: Update `GENERATE_CANDIDATES_PROMPT`**

In `src/lib/anthropic.ts`, find the `GENERATE_CANDIDATES_PROMPT` constant (line 803). Replace the opening line:

```typescript
const GENERATE_CANDIDATES_PROMPT = `You are a brand naming specialist. Generate 8-12 brand name candidates for the product described.
```

with:

```typescript
const GENERATE_CANDIDATES_PROMPT = `You are a brand naming specialist. Generate 16-20 brand name candidates for the product described.
```

Then find the line near the end of the prompt that says:

```
- TRACK REJECTIONS: Keep track of 3-5 names that you generated but rejected (e.g. too descriptive, too generic, or high trademark risk in your internal model). You will return these separately as "filteredCandidates".
```

Replace with:

```
- TRACK REJECTIONS: Keep track of 5-8 names that you generated but rejected (e.g. too descriptive, too generic, or high trademark risk in your internal model). You will return these separately as "filteredCandidates".
```

Then find the closing line `Return 8-12 items.` and replace with `Return 16-20 items.`

- [ ] **Step 4.2: Update tool schema `minItems`/`maxItems`**

In `src/lib/anthropic.ts:889-890` (the `record_candidates` tool's `candidates` schema), replace:

```typescript
                  minItems: 8,
                  maxItems: 12,
```

with:

```typescript
                  minItems: 16,
                  maxItems: 20,
```

In `src/lib/anthropic.ts:906-907` (the `filteredCandidates` schema), replace:

```typescript
                  minItems: 3,
                  maxItems: 5,
```

with:

```typescript
                  minItems: 5,
                  maxItems: 8,
```

- [ ] **Step 4.3: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 4.4: Run anthropic test suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS — existing tests don't assert on the prompt text or the schema's exact min/max.

- [ ] **Step 4.5: Commit**

```bash
git add src/lib/anthropic.ts
git commit -m "$(cat <<'EOF'
feat(anthropic): bump candidate generation 8-12 -> 16-20

The post-Phase-1+2 pipeline produces confident verdicts but ~54% of
candidates in a contested brief have no actionable TLD. Going from
12 to 20 generated candidates lifts the expected count of usable
ones from ~6 to ~9-10 with no new pipeline phases.

Also bumps filteredCandidates from 3-5 to 5-8 so the rejection-to-
final ratio stays meaningful for the customer-facing 'Filtered'
section.

Schema and prompt aligned to the new range. Hard floor and
max_tokens are tuned in subsequent commits.
EOF
)"
```

---

## Task 5: Raise `parseProposals` hard floor 5 → 10

**Why:** A 7-candidate response when we asked for 16-20 is a meaningful LLM failure that should fail loud, not silently produce a degraded report. The 10-floor still gives ±37% headroom from the new 16-minimum, so a stochastic LLM returning 14 doesn't 502.

**Files:**

- Modify: `src/lib/anthropic.ts:727-735` (`parseProposals`)
- Modify: `src/__tests__/lib/anthropic.test.ts` (extend `describe('parseProposals')`)

- [ ] **Step 5.1: Write failing tests**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('parseProposals')`:

```typescript
it('rejects fewer than 10 candidates with a clear error', () => {
  const nineCandidates = Array.from({ length: 9 }, (_, i) => ({
    name: `Cand${i}`,
    style: 'invented' as const,
    rationale: 'r.',
  }))
  expect(() => parseProposals(nineCandidates)).toThrow(/Too few candidates/)
})

it('accepts exactly 10 candidates', () => {
  const tenCandidates = Array.from({ length: 10 }, (_, i) => ({
    name: `Cand${i}`,
    style: 'invented' as const,
    rationale: 'r.',
  }))
  expect(() => parseProposals(tenCandidates)).not.toThrow()
})
```

- [ ] **Step 5.2: Run tests, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'rejects fewer than 10|accepts exactly 10' 2>&1 | tail -15
```

Expected: the "rejects fewer than 10" test FAILS (current floor is 5, so 9 candidates pass). The "accepts exactly 10" test PASSES already.

- [ ] **Step 5.3: Raise the floor**

In `src/lib/anthropic.ts:729`, replace:

```typescript
if (parsed.length < 5) throw new Error(`Too few candidates: ${parsed.length}`)
```

with:

```typescript
if (parsed.length < 10) throw new Error(`Too few candidates: ${parsed.length}`)
```

- [ ] **Step 5.4: Run tests, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'rejects fewer than 10|accepts exactly 10' 2>&1 | tail -10
```

Expected: both PASS.

- [ ] **Step 5.5: Run full anthropic test file**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS. If any pre-existing test built a fixture with 5-9 candidates and called `parseProposals`, it will now fail — fix those fixtures by padding to 10+ in the same commit.

- [ ] **Step 5.6: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
fix(anthropic): raise parseProposals hard floor from 5 to 10

With the bumped 16-20 generation target, a 7-candidate response is a
meaningful LLM failure that should fail loud, not silently produce a
degraded report. The 10-floor still gives ±37% headroom from the new
16 minItems target, so a stochastic LLM returning 14 doesn't 502.
EOF
)"
```

---

## Task 6: Bump `synthesiseReport` `max_tokens` 12000 → 16000

**Why:** With 20 candidates and Phase 2 fields (scores, mechanism, triadLabel) per candidate, output tokens scale roughly 1.6× from the 12-candidate baseline. The 12000 ceiling could clip mid-tool-call. No test (it's a single-number knob; behaviour test would require engineering an output that exceeds 16000, which is out of scope).

**Files:**

- Modify: `src/lib/anthropic.ts:1096`

- [ ] **Step 6.1: Update `max_tokens`**

In `src/lib/anthropic.ts:1096`, replace:

```typescript
          max_tokens: 12000,
```

with:

```typescript
          // Sized for 20 candidates × Phase 2 fields (scores, mechanism,
          // triadLabel) + Task 7's new usability field + tightNamespaceNote.
          // 12000 worked for 12 candidates after the 6000->12000 bump in
          // PR #2; 16000 leaves comparable headroom at the new candidate count.
          max_tokens: 16000,
```

- [ ] **Step 6.2: Run typecheck and full test suite**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: clean typecheck; PASS test count.

- [ ] **Step 6.3: Commit**

```bash
git add src/lib/anthropic.ts
git commit -m "feat(anthropic): bump synthesise max_tokens 12000 -> 16000 for 20-candidate output"
```

---

## Task 7: Add `usability` + `tightNamespaceNote` to `record_report` tool schema

**Why:** The synthesise tool schema must declare the new fields before Task 8 can compute and assign them. Tool schemas are partial (the LLM still emits each candidate's domain.tlds/etc.), but adding `usability` to the required field list ensures the LLM populates it (we'll then overwrite server-side in Task 8).

**Files:**

- Modify: `src/lib/anthropic.ts` (`record_report` tool schema, around lines 1135-1240)

- [ ] **Step 7.1: Locate the tool schema**

Run:

```bash
grep -n "record_report\|usability\|tightNamespaceNote" src/lib/anthropic.ts | head -20
```

Confirm the line of the `record_report` tool definition. Open the file at that line.

- [ ] **Step 7.2: Add `usability` to the per-candidate object**

Inside the `candidates` array's item-`properties` object in the `record_report` tool schema (around line 1140-1200), add a new property after the existing `triadLabel`:

```typescript
                        usability: {
                          type: 'string',
                          enum: ['usable', 'considered'],
                          description:
                            "'usable' if at least one TLD is 'available' or 'for_sale'. Set strictly from the verified TLD statuses you receive in the input.",
                        },
```

In the `required` array of that same object (around line 1163-1172), add `'usability'`:

```typescript
                      required: [
                        'name',
                        'style',
                        'rationale',
                        'trademarkRisk',
                        'trademarkNotes',
                        'domains',
                        'scores',
                        'mechanism',
                        'usability',
                      ],
```

- [ ] **Step 7.3: Add `tightNamespaceNote` to the report-level schema**

In the top-level `record_report` `properties` object (around line 1175-1200), add a new property after `recommendation`:

```typescript
                  tightNamespaceNote: {
                    type: 'string',
                    nullable: true,
                    description:
                      'OPTIONAL: leave null. The server overwrites this based on the actual usable count.',
                  },
```

Do NOT add it to the report-level `required` array — leave it optional.

- [ ] **Step 7.4: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 7.5: Run anthropic test suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS. Any fixture that builds a `mockCreate.mockResolvedValue(makeToolResponse('record_report', { ... candidates: [{ ... }] }))` may now need `usability: 'usable'` on each candidate. If tests fail with `parseReport` schema errors, add `usability: 'usable'` to each candidate in the failing fixtures.

- [ ] **Step 7.6: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(anthropic): add usability + tightNamespaceNote to record_report schema

Schema-level prep for the curation logic in Task 8. Each candidate
now declares 'usability: usable | considered'; the report-level
'tightNamespaceNote' is optional and string-or-null. The LLM is
instructed to set 'usability' from the verified TLD statuses, but
Task 8 will overwrite it server-side regardless — same trust-but-
verify pattern as the existing risk and TLD-status clamps.

Test fixtures updated to include usability on each candidate.
EOF
)"
```

---

## Task 8: Server-side curation tagging + `tightNamespaceNote`

**Why:** This is the heart of the curation contract. After the trust-but-verify loop has settled the final per-TLD statuses, compute each candidate's `usability` and the report's `tightNamespaceNote` from server-authoritative data. Overwrite whatever the LLM emitted — same pattern as the risk and TLD clamps already in place.

**Files:**

- Modify: `src/lib/anthropic.ts` (`synthesiseReport` body, after the `Promise.all` over candidates)
- Modify: `src/__tests__/lib/anthropic.test.ts` (extend `describe('synthesiseReport')`)

- [ ] **Step 8.1: Write failing tests**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('synthesiseReport')`:

```typescript
it('tags each candidate with usability based on verified TLD statuses', async () => {
  const verified = [
    {
      name: 'Alpha',
      style: 'invented' as const,
      rationale: 'r.',
      trademark: {
        candidateName: 'Alpha',
        risk: 'low' as const,
        notes: '.',
        sources: [],
        conflicts: [],
      },
      domains: { tlds: { com: 'available' as const, io: 'taken' as const }, alternates: [] },
    },
    {
      name: 'Beta',
      style: 'invented' as const,
      rationale: 'r.',
      trademark: {
        candidateName: 'Beta',
        risk: 'low' as const,
        notes: '.',
        sources: [],
        conflicts: [],
      },
      domains: { tlds: { com: 'taken' as const, io: 'taken' as const }, alternates: [] },
    },
  ]
  mockCreate.mockResolvedValue(
    makeToolResponse('record_report', {
      summary: '.',
      recommendation: '.',
      rejectedCandidates: [],
      candidates: [
        {
          name: 'Alpha',
          style: 'invented',
          rationale: 'r.',
          trademarkRisk: 'low',
          trademarkNotes: '.',
          domains: { tlds: { com: 'available', io: 'taken' }, alternates: [] },
          usability: 'considered',
        },
        {
          name: 'Beta',
          style: 'invented',
          rationale: 'r.',
          trademarkRisk: 'low',
          trademarkNotes: '.',
          domains: { tlds: { com: 'taken', io: 'taken' }, alternates: [] },
          usability: 'usable',
        },
      ],
      topPicks: [],
    })
  )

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

  // Server overwrites whatever the LLM emitted, based on the verified TLDs:
  expect(report.candidates.find((c) => c.name === 'Alpha')?.usability).toBe('usable') // .com is 'available'
  expect(report.candidates.find((c) => c.name === 'Beta')?.usability).toBe('considered') // both taken
})

it('treats for_sale as usable', async () => {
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
      domains: { tlds: { com: 'for_sale' as const, io: 'taken' as const }, alternates: [] },
    },
  ]
  mockCreate.mockResolvedValue(
    makeToolResponse('record_report', {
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
          domains: { tlds: { com: 'for_sale', io: 'taken' }, alternates: [] },
          usability: 'usable',
        },
      ],
      topPicks: [],
    })
  )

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

  expect(report.candidates[0].usability).toBe('usable')
})

it('sets tightNamespaceNote when fewer than 6 candidates are usable', async () => {
  const verified = Array.from({ length: 12 }, (_, i) => ({
    name: `C${i}`,
    style: 'invented' as const,
    rationale: 'r.',
    trademark: {
      candidateName: `C${i}`,
      risk: 'low' as const,
      notes: '.',
      sources: [],
      conflicts: [],
    },
    domains: {
      // Only first 5 candidates have any 'available' TLD — should trip the threshold (< 6 usable)
      tlds:
        i < 5
          ? { com: 'available' as const, io: 'taken' as const }
          : { com: 'taken' as const, io: 'taken' as const },
      alternates: [],
    },
  }))
  mockCreate.mockResolvedValue(
    makeToolResponse('record_report', {
      summary: '.',
      recommendation: '.',
      rejectedCandidates: [],
      candidates: verified.map((v) => ({
        name: v.name,
        style: 'invented',
        rationale: 'r.',
        trademarkRisk: 'low',
        trademarkNotes: '.',
        domains: v.domains,
        usability: 'usable',
      })),
      topPicks: [],
    })
  )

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

  expect(report.tightNamespaceNote).toMatch(/contested namespace/)
})

it('sets tightNamespaceNote to null when 6 or more candidates are usable', async () => {
  const verified = Array.from({ length: 12 }, (_, i) => ({
    name: `C${i}`,
    style: 'invented' as const,
    rationale: 'r.',
    trademark: {
      candidateName: `C${i}`,
      risk: 'low' as const,
      notes: '.',
      sources: [],
      conflicts: [],
    },
    domains: {
      tlds:
        i < 6
          ? { com: 'available' as const, io: 'taken' as const }
          : { com: 'taken' as const, io: 'taken' as const },
      alternates: [],
    },
  }))
  mockCreate.mockResolvedValue(
    makeToolResponse('record_report', {
      summary: '.',
      recommendation: '.',
      rejectedCandidates: [],
      candidates: verified.map((v) => ({
        name: v.name,
        style: 'invented',
        rationale: 'r.',
        trademarkRisk: 'low',
        trademarkNotes: '.',
        domains: v.domains,
        usability: 'usable',
      })),
      topPicks: [],
    })
  )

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

  expect(report.tightNamespaceNote).toBeNull()
})
```

- [ ] **Step 8.2: Run tests, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'tags each candidate with usability|treats for_sale|tightNamespaceNote when fewer|tightNamespaceNote to null' 2>&1 | tail -20
```

Expected: all 4 FAIL — server doesn't compute these yet.

- [ ] **Step 8.3: Add the curation constants and copy**

In `src/lib/anthropic.ts`, near the top of the file (after the existing constants like `UNUSABLE_PREFIX`, `TAKEN_STATUSES`), add:

```typescript
const ACTIONABLE_TLD_STATUSES = new Set<DomainStatus>(['available', 'for_sale'])
const MIN_USABLE_FOR_HEALTHY_REPORT = 6

// Server-set, fixed copy. Why fixed (not LLM-generated): the server has the
// verified availability data; the LLM doesn't have ground truth at synthesise
// time. Same wording every time builds customer trust ('when you see this
// banner, this is what it means'). One string to translate when we localise.
const TIGHT_NAMESPACE_NOTE_COPY =
  'This category is in a contested namespace — most short, available .com domains in this space are already registered. The strongest candidates above are paired with .io / .co or with marketplace-listed .com options. If a clean .com is essential to your brand, the names in "Also considered" below show what we explored — slightly longer or less-common names tend to surface free .coms in tight spaces.'
```

You'll need to import `DomainStatus`:

```bash
grep -n "import.*DomainStatus\|from './types'" src/lib/anthropic.ts | head -5
```

Add `DomainStatus` to the existing `from './types'` import line if not already there.

- [ ] **Step 8.4: Add the curation tagging step inside `synthesiseReport`**

Find the trust-but-verify loop in `synthesiseReport` (the `await Promise.all(report.candidates.map(async (c) => { ... }))` block from PR #2). Just AFTER that loop closes and BEFORE the existing `validateReportInvariants(report)` call, add:

```typescript
// Server-side curation: classify each candidate based on the now-
// server-authoritative TLD statuses. Overwrites whatever the LLM emitted
// for `usability` (defence-in-depth, same pattern as the risk and
// TLD-status clamps above). Sets `tightNamespaceNote` based on the
// resulting usable count.
for (const c of report.candidates) {
  const hasActionableTld = Object.values(c.domains.tlds).some((s) =>
    ACTIONABLE_TLD_STATUSES.has(s as DomainStatus)
  )
  c.usability = hasActionableTld ? 'usable' : 'considered'
}
const usableCount = report.candidates.filter((c) => c.usability === 'usable').length
report.tightNamespaceNote =
  usableCount < MIN_USABLE_FOR_HEALTHY_REPORT ? TIGHT_NAMESPACE_NOTE_COPY : null
logger.info(
  {
    requestId,
    total: report.candidates.length,
    usable: usableCount,
    considered: report.candidates.length - usableCount,
    tightNamespace: report.tightNamespaceNote !== null,
    event: 'curation_computed',
  },
  'curated report split: usable vs considered'
)
```

- [ ] **Step 8.5: Run tests, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'tags each candidate with usability|treats for_sale|tightNamespaceNote when fewer|tightNamespaceNote to null' 2>&1 | tail -10
```

Expected: all 4 PASS.

- [ ] **Step 8.6: Run full anthropic test suite (regression)**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS, count grows by 4.

- [ ] **Step 8.7: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(synthesise): server-side curation tagging + tightNamespaceNote

After the trust-but-verify loop has settled the final per-TLD
statuses, classify each candidate as 'usable' (any TLD 'available'
or 'for_sale') or 'considered' (otherwise). Overwrites whatever the
LLM emitted for usability — same defence-in-depth pattern as the
existing risk and domain-status clamps.

Sets report.tightNamespaceNote to a fixed customer-facing string
when usable count < 6 (MIN_USABLE_FOR_HEALTHY_REPORT). Server-set
copy ensures consistent wording when the trigger fires.

Adds curation_computed log so we can observe the distribution of
usable counts across real reports and tune the threshold.
EOF
)"
```

---

## Task 9: Update `SYNTHESISE_REPORT_PROMPT` for top-pick rules

**Why:** Tell the LLM that topPicks must come from the usable subset. Without this, the LLM might still pick a `'considered'` candidate, which `validateReportInvariants` would then strip — but it's cleaner to push the rule upstream.

**Files:**

- Modify: `src/lib/anthropic.ts` (`SYNTHESISE_REPORT_PROMPT`, around line 990)

- [ ] **Step 9.1: Locate the SYNTHESISE_REPORT_PROMPT topPicks rule**

Run:

```bash
grep -n "Select the 3 candidates\|topPicks\|usability" src/lib/anthropic.ts | head -10
```

Find the existing prompt rule about topPicks selection.

- [ ] **Step 9.2: Replace the topPicks rule**

In `src/lib/anthropic.ts`, find the line in `SYNTHESISE_REPORT_PROMPT` that currently reads:

```
- Select the 3 candidates with the best combined trademark safety and domain availability as topPicks. If fewer than 3 candidates are clearly defensible, include only those that are and explain the constraint in "reasoning".
```

Replace with:

```
- Select up to 3 topPicks ONLY from candidates whose `usability` is `'usable'`. If fewer than 3 candidates are usable, return only those that are — do NOT pad with 'considered' candidates. Pick on combined trademark safety and domain availability. Explain in `reasoning` what makes each pick safer than its alternatives.
- Set `usability` on every candidate based ONLY on the verified TLD statuses you receive in the input: 'usable' if any TLD is 'available' or 'for_sale'; 'considered' otherwise. Do not override this rule.
```

- [ ] **Step 9.3: Run anthropic suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS. The tests in Task 8 confirm the server overwrites usability — this prompt update is belt-and-suspenders for the LLM.

- [ ] **Step 9.4: Commit**

```bash
git add src/lib/anthropic.ts
git commit -m "$(cat <<'EOF'
feat(synthesise): prompt-side rules for topPicks ⊆ usable

Belt-and-suspenders guidance for the LLM: select topPicks ONLY from
candidates whose usability is 'usable'; never pad with 'considered'
candidates. Set usability strictly from verified TLD statuses.

Server-side enforcement (Task 8 + the upcoming validateReportInvariants
update in Task 10) catches violations regardless, but pushing the rule
upstream means the LLM produces the right output the first time.
EOF
)"
```

---

## Task 10: Update `validateReportInvariants` with the wider unusable definition

**Why:** Today `isUnusableCandidate` is "every TLD is 'taken' or 'likely taken'". The new `'considered'` bucket is wider (any TLD that isn't 'available' or 'for_sale' qualifies, including 'uncertain'). The auto-fix paths (`auto_fix_unusable_prefix`, `auto_fix_ranking`, `auto_fix_toppicks`) should fire under the new definition.

**Files:**

- Modify: `src/lib/anthropic.ts:519-523` (`isUnusableCandidate`)
- Modify: `src/__tests__/lib/anthropic.test.ts` (extend `describe('parseReport')`)

- [ ] **Step 10.1: Write failing tests**

Add to `src/__tests__/lib/anthropic.test.ts` inside `describe('parseReport')`:

```typescript
it('treats a candidate with mixed taken/uncertain TLDs as considered (not just all-taken)', () => {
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
        usability: 'usable',
      },
      {
        name: 'Mixed',
        style: 'invented',
        rationale: 'Mixed status.', // would NOT be flagged by old TAKEN_STATUSES check
        trademarkRisk: 'low',
        trademarkNotes: 'ok',
        domains: { tlds: { com: 'taken', io: 'uncertain' }, alternates: [] },
        usability: 'considered',
      },
    ],
    topPicks: [
      { name: 'Vettaro', reasoning: 'r', nextSteps: 'n' },
      { name: 'Mixed', reasoning: 'r', nextSteps: 'n' },
    ],
  }

  const report = parseReport(input)
  // 'Mixed' (taken+uncertain) is now considered → should be at the bottom
  expect(report.candidates.map((c) => c.name)).toEqual(['Vettaro', 'Mixed'])
  // 'Mixed' should not be a topPick
  expect(report.topPicks.map((p) => p.name)).toEqual(['Vettaro'])
  // Rationale should get the prefix
  expect(report.candidates[1].rationale).toMatch(/^Domain unavailable/)
})
```

- [ ] **Step 10.2: Run test, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'treats a candidate with mixed taken/uncertain' 2>&1 | tail -15
```

Expected: FAIL — current `isUnusableCandidate` only fires when every TLD is in `TAKEN_STATUSES`. 'uncertain' isn't in that set, so 'Mixed' isn't flagged.

- [ ] **Step 10.3: Update `isUnusableCandidate`**

In `src/lib/anthropic.ts:519-523`, replace:

```typescript
function isUnusableCandidate(c: { domains: { tlds: Record<string, string> } }): boolean {
  const statuses = Object.values(c.domains.tlds)
  if (statuses.length === 0) return false
  return statuses.every((s) => TAKEN_STATUSES.has(s))
}
```

with:

```typescript
function isUnusableCandidate(c: {
  domains: { tlds: Record<string, string> }
  usability?: 'usable' | 'considered'
}): boolean {
  // Prefer the server-computed `usability` when present (set by Task 8 in
  // synthesiseReport, after the trust-but-verify loop). Fall back to the
  // structural check for callers that don't have usability set yet (e.g.
  // R2-stored pre-curation reports re-loaded into validateReportInvariants).
  if (c.usability !== undefined) return c.usability === 'considered'
  const statuses = Object.values(c.domains.tlds)
  if (statuses.length === 0) return false
  // Wider rule: 'considered' = no TLD is actionable (no 'available' / 'for_sale').
  return !statuses.some((s) => s === 'available' || s === 'for_sale')
}
```

- [ ] **Step 10.4: Run tests, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'treats a candidate with mixed taken/uncertain' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 10.5: Run full anthropic test suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS. Existing regression tests for the unusable auto-fix path (Task 5 of PR #2) still hold because their fixtures use `tlds: { com: 'likely taken', io: 'likely taken' }` — both fail the actionable check, still considered unusable.

- [ ] **Step 10.6: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
fix(invariants): widen unusable to match curation 'considered' bucket

isUnusableCandidate now reads c.usability when present (set by the
server-side curation step) and falls back to a wider structural check
(no TLD is 'available' or 'for_sale') for callers without the flag.

Old rule: every TLD is in TAKEN_STATUSES. New rule includes mixes
of taken+uncertain as unusable, since 'uncertain' isn't actionable.
This is the validateReportInvariants side of the same curation
contract Task 8 sets up at synthesise time.
EOF
)"
```

---

## Task 11: UI rendering — `FullReport` split usable / considered

**Why:** Customer sees the curated split. Top section shows usable candidates as the primary list; "Also considered" lives inside a `<details>` collapse so it's available without dominating. `tightNamespaceNote` rendered above `recommendation` with distinct visual treatment.

**Files:**

- Modify: `src/components/FullReport.tsx`

- [ ] **Step 11.1: Read the current FullReport candidates render**

Run:

```bash
sed -n '40,180p' src/components/FullReport.tsx
```

Identify the existing `report.candidates.map((c, i) => ...)` block (around line 147).

- [ ] **Step 11.2: Add a usability-fallback helper at the top of the file**

In `src/components/FullReport.tsx`, near the top imports / before the component, add:

```typescript
function deriveUsability(c: ReportData['candidates'][number]): 'usable' | 'considered' {
  if (c.usability) return c.usability
  // Fallback for R2-stored pre-curation reports
  return Object.values(c.domains.tlds).some((s) => s === 'available' || s === 'for_sale')
    ? 'usable'
    : 'considered'
}
```

- [ ] **Step 11.3: Split the candidates render and add the considered collapse**

Replace the `{report.candidates.map((c, i) => (...))}` block with a split render. Roughly:

```tsx
{
  ;(() => {
    const usable = report.candidates.filter((c) => deriveUsability(c) === 'usable')
    const considered = report.candidates.filter((c) => deriveUsability(c) === 'considered')
    return (
      <>
        {usable.map((c, i) => (
          <CandidateRow
            key={c.name}
            candidate={c}
            rank={i + 1}
            style={{ animationDelay: `${(report.topPicks.length + i + 2) * 100}ms` }}
          />
        ))}
        {considered.length > 0 && (
          <details className="mt-8 group">
            <summary className="cursor-pointer mono text-[11px] ink-softer uppercase tracking-wider hover:underline">
              Also considered ({considered.length} {considered.length === 1 ? 'name' : 'names'} with
              no available domain at this time)
            </summary>
            <div className="mt-4 space-y-2">
              {considered.map((c, i) => (
                <CandidateRow
                  key={c.name}
                  candidate={c}
                  rank={null}
                  style={{
                    animationDelay: `${(report.topPicks.length + usable.length + i + 2) * 100}ms`,
                  }}
                />
              ))}
            </div>
          </details>
        )}
      </>
    )
  })()
}
```

- [ ] **Step 11.4: Render `tightNamespaceNote` above the recommendation**

Just before the existing `{report.recommendation && (...)}` block (line 158), add:

```tsx
{
  report.tightNamespaceNote && (
    <aside
      className="mt-12 border-l-4 border-amber-600 bg-amber-50 px-4 py-3 text-sm text-[#5c4a36]"
      style={{
        animationDelay: `${(report.topPicks.length + report.candidates.length + 1) * 100}ms`,
      }}
    >
      {report.tightNamespaceNote}
    </aside>
  )
}
```

- [ ] **Step 11.5: Update `CandidateRow`'s `rank` prop signature if needed**

If `CandidateRow.tsx` doesn't accept `rank: number | null` today (e.g. if rank is required), add the union. Read the current shape:

```bash
grep -n "rank\|interface.*Props\|type.*Props" src/components/CandidateRow.tsx | head -10
```

If `rank: number` is required, change to `rank: number | null`. Inside the component, hide the rank badge when `rank === null`.

- [ ] **Step 11.6: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean. (Type fallback added in Step 11.2 + `rank` union widening in Step 11.5 cover the new shapes.)

- [ ] **Step 11.7: Run full test suite**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS. UI tests (if any exist for FullReport) don't currently assert on usability splits.

- [ ] **Step 11.8: Manual visual smoke (defer to user, document the steps)**

Document for the user (do NOT block on this in the plan):

```bash
# 1. Run the dev server in the worktree
cd /Users/michaelluo/Development/brand-strategy-agent.curated-report
npm run dev

# 2. Hit the form at http://localhost:3000 with a real brief, OR use DEV_MOCK_PIPELINE
# 3. Check the report renders with:
#    - Usable candidates at the top (real cards)
#    - "Also considered (N names...)" collapsible at the bottom
#    - tightNamespaceNote (if usable count < 6) above the recommendation
```

- [ ] **Step 11.9: Commit**

```bash
git add src/components/FullReport.tsx src/components/CandidateRow.tsx
git commit -m "$(cat <<'EOF'
feat(ui): split FullReport into usable + 'Also considered' collapse

Renders candidates whose usability is 'usable' as the primary ranked
list. Considered candidates live inside a <details> collapse, default
closed, with a count in the summary. Falls back to a render-side
derivation from domains.tlds when c.usability is missing — keeps
R2-stored pre-curation reports rendering correctly.

tightNamespaceNote, when present, surfaces above the recommendation
in an amber-bordered aside to flag the contested-namespace context
to the customer.
EOF
)"
```

---

## Task 12: UI rendering — `CandidateRow` polish

**Why:** Soften the visual weight of `'considered'` rows so they read as secondary; add a "marketplace" badge for `'usable'` rows whose top TLD is `'for_sale'` so the customer doesn't think it's free.

**Files:**

- Modify: `src/components/CandidateRow.tsx`

- [ ] **Step 12.1: Read the current CandidateRow shape**

```bash
sed -n '1,50p' src/components/CandidateRow.tsx
sed -n '150,180p' src/components/CandidateRow.tsx
```

Confirm the prop interface and the existing TLD-status rendering (the amber `for_sale` color / "For sale" label landed in PR #2).

- [ ] **Step 12.2: Soften considered rows**

In `CandidateRow.tsx`'s root `<article>` or `<div>`, conditionally apply opacity + tighter padding when the candidate's effective usability is 'considered':

```tsx
const isConsidered =
  (candidate.usability ??
    (Object.values(candidate.domains.tlds).some(
      (s) => s === 'available' || s === 'for_sale',
    )
      ? 'usable'
      : 'considered')) === 'considered'

return (
  <article
    className={`...existing classes... ${isConsidered ? 'opacity-70' : ''}`}
    ...
  >
    ...
  </article>
)
```

- [ ] **Step 12.3: Add a marketplace badge when any TLD is `for_sale`**

Inside the candidate-row body, near the top metadata (above the rationale), add:

```tsx
{
  Object.values(candidate.domains.tlds).includes('for_sale') && (
    <span
      className="inline-block rounded-sm bg-amber-100 px-1.5 py-0.5 mono text-[10px] uppercase tracking-wider text-amber-800"
      title="At least one TLD is registered and listed for sale on a marketplace"
    >
      Marketplace
    </span>
  )
}
```

(Position it next to the existing rank badge or style label — pick whichever reads cleanest in the existing layout.)

- [ ] **Step 12.4: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: clean typecheck. Tests pass — no test file currently asserts on opacity classes or badge presence (visual regressions caught by the manual smoke).

- [ ] **Step 12.5: Commit**

```bash
git add src/components/CandidateRow.tsx
git commit -m "$(cat <<'EOF'
feat(ui): soften considered rows + marketplace badge for for_sale

Considered candidates render at 70% opacity with a slightly less
prominent layout, signalling 'secondary option' without hiding them.

When any TLD is 'for_sale', a small Marketplace badge surfaces at
the top of the card. Customers can see the for_sale amber color in
the TLD list (added in PR #2) but the badge makes the marketplace-
listed status legible at a glance — avoids the customer assuming
'available' when they see the candidate in the usable section.
EOF
)"
```

---

## Task 13: PDF rendering — split usable / considered

**Why:** PDFs can't collapse, so both sections render visible. The customer reading the PDF in their email sees the curated answer up top, considered set below — same narrative as the HTML, no interactive collapse.

**Files:**

- Modify: `src/components/ReportPdfDocument.tsx`

- [ ] **Step 13.1: Read the current candidates render in the PDF**

```bash
sed -n '120,180p' src/components/ReportPdfDocument.tsx
```

- [ ] **Step 13.2: Split the candidates render**

Replace the existing `{report.candidates.map((c, i) => (...))}` block (around line 142) with a split render:

```tsx
{
  ;(() => {
    const isUsable = (c: ReportData['candidates'][number]) =>
      (c.usability ??
        (Object.values(c.domains.tlds).some((s) => s === 'available' || s === 'for_sale')
          ? 'usable'
          : 'considered')) === 'usable'
    const usable = report.candidates.filter(isUsable)
    const considered = report.candidates.filter((c) => !isUsable(c))
    return (
      <>
        {usable.length > 0 && (
          <View>
            <Text style={s.sectionLabel}>Available now ({usable.length})</Text>
            {usable.map((c, i) => (
              <CandidatePdfRow key={c.name} candidate={c} rank={i + 1} />
            ))}
          </View>
        )}
        {considered.length > 0 && (
          <View>
            <Text style={s.sectionLabel}>Also considered ({considered.length})</Text>
            {considered.map((c, i) => (
              <CandidatePdfRow key={c.name} candidate={c} rank={null} />
            ))}
          </View>
        )}
      </>
    )
  })()
}
```

(The `CandidatePdfRow` is the existing per-candidate render component in this file. If the existing render is inline, extract it into a small helper component first to keep the JSX readable. Don't refactor anything else.)

- [ ] **Step 13.3: Render `tightNamespaceNote` at the top of the PDF**

Just inside the PDF page, before the existing topPicks section (around line 121), add:

```tsx
{
  report.tightNamespaceNote && (
    <View style={s.tightNamespaceBox}>
      <Text style={s.tightNamespaceText}>{report.tightNamespaceNote}</Text>
    </View>
  )
}
```

In the styles block, add:

```typescript
tightNamespaceBox: {
  marginBottom: 16,
  padding: 12,
  borderLeftWidth: 4,
  borderLeftColor: '#d97706',
  backgroundColor: '#fef3c7',
},
tightNamespaceText: {
  fontSize: 10,
  color: '#5c4a36',
  lineHeight: 1.5,
},
sectionLabel: {
  fontSize: 9,
  letterSpacing: 1.8,
  textTransform: 'uppercase',
  color: '#9c8a76',
  marginTop: 16,
  marginBottom: 8,
},
```

- [ ] **Step 13.4: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 13.5: Run tests**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS.

- [ ] **Step 13.6: Commit**

```bash
git add src/components/ReportPdfDocument.tsx
git commit -m "$(cat <<'EOF'
feat(pdf): split candidates into Available now + Also considered

PDFs don't collapse, so both sections render side-by-side. Mirrors the
HTML curation but always-visible. Tight-namespace note renders as an
amber-bordered box above the topPicks. Same fallback (compute usability
from domains.tlds when c.usability missing) as FullReport.tsx.
EOF
)"
```

---

## Task 14: Email rendering — top section + count of considered

**Why:** Email body is brief by construction. Show only usable candidates with their TLD breakdown; surface tightNamespaceNote at the top; one-line count of considered candidates pointing at the full report link.

**Files:**

- Modify: `src/lib/email.ts`

- [ ] **Step 14.1: Read the current email assembly**

```bash
sed -n '110,160p' src/lib/email.ts
sed -n '195,250p' src/lib/email.ts
```

Identify `renderAllCandidatesHtml` (around line 201) — currently renders all candidates indiscriminately.

- [ ] **Step 14.2: Add a usability-aware filter helper**

Near the top of `email.ts` (after imports), add:

```typescript
function isCandidateUsable(c: ReportData['candidates'][number]): boolean {
  if (c.usability) return c.usability === 'usable'
  return Object.values(c.domains.tlds).some((s) => s === 'available' || s === 'for_sale')
}
```

- [ ] **Step 14.3: Replace `renderAllCandidatesHtml` to render usable only + count line**

Replace the existing `renderAllCandidatesHtml` body:

```typescript
function renderAllCandidatesHtml(candidates: ReportData['candidates']): string {
  const usable = candidates.filter(isCandidateUsable)
  const consideredCount = candidates.length - usable.length
  const blocks = usable.map((c, i) => renderCandidateDetailHtml(c, i)).join('')
  const consideredLine =
    consideredCount > 0
      ? `<p style="font-family:'DM Mono',Menlo,monospace;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#9c8a76;margin:24px 0 0;">Plus ${consideredCount} ${consideredCount === 1 ? 'name' : 'names'} we considered but couldn't register at this time. See the full report for details.</p>`
      : ''
  return `
    <p style="font-family:'DM Mono',Menlo,monospace;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#9c8a76;margin:0 0 16px;">${usable.length} available ${usable.length === 1 ? 'candidate' : 'candidates'}</p>
    ${blocks}
    ${consideredLine}
  `
}
```

- [ ] **Step 14.4: Render `tightNamespaceNote` above the recommendation**

Find the line that renders the recommendation (around line 137-140) — the `<p style="...">${escapeHtml(report.recommendation)}</p>` block. Just before it, add:

```typescript
${
  report.tightNamespaceNote
    ? `<aside style="font-family:Georgia,'Source Serif 4',serif;font-size:14px;line-height:1.5;margin:0 0 16px;padding:12px 16px;border-left:4px solid #d97706;background:#fef3c7;color:#5c4a36;">${escapeHtml(report.tightNamespaceNote)}</aside>`
    : ''
}
```

(Slot it into the existing template literal so the aside lives between the topPicks and the recommendation.)

- [ ] **Step 14.5: Update plain-text email body too if present**

Search for the plain-text email assembly (look for a function that returns plain text):

```bash
grep -n "domainLine\|plain.*text\|renderPlain\|^function " src/lib/email.ts | head -15
```

If a plain-text path exists, mirror the changes: filter to usable candidates only, add a count line for considered, prepend `tightNamespaceNote` if present. Keep the structure parallel to the HTML version.

- [ ] **Step 14.6: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: clean. Existing email tests (if any) may need fixtures updated — `usability: 'usable'` on candidates that should be rendered, `usability: 'considered'` on ones that shouldn't.

- [ ] **Step 14.7: Commit**

```bash
git add src/lib/email.ts
git commit -m "$(cat <<'EOF'
feat(email): render only usable candidates + count of considered

Customer's email body now shows usable candidates with their TLD
breakdown (the actionable answers), then a one-line summary of
considered candidates pointing them at the full-report link.
Tight-namespace note (when set) surfaces above the recommendation
in the same amber-bordered styling used in HTML and PDF.

Same fallback pattern as FullReport.tsx and ReportPdfDocument.tsx:
compute usability from domains.tlds when c.usability is missing,
so old reports still render correctly when re-emailed.
EOF
)"
```

---

## Task 15: Regression check + open PR

**Why:** Belt-and-suspenders verification before opening the PR. Full Jest suite + typecheck + a manual end-to-end smoke (defer the real-LLM smoke to the user since it costs ~$0.20 and requires real API keys).

**Files:** None modified.

- [ ] **Step 15.1: Run full test suite**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:|Test Suites:" | tail -2
```

Expected: PASS, count higher than the 178 baseline (added ~12 new tests across Tasks 2, 3, 5, 8, 10).

- [ ] **Step 15.2: Run typecheck**

```bash
npx tsc --noEmit; echo "tsc-exit=$?"
```

Expected: `tsc-exit=0`.

- [ ] **Step 15.3: Inspect the diff against main**

```bash
git log --oneline main..HEAD
git diff main..HEAD --stat
```

Verify the commit list matches the 14 task commits (plus any review fixups).

- [ ] **Step 15.4: Push the branch**

```bash
git push -u origin curated-report 2>&1 | tail -5
```

Expected: branch published; remote URL printed.

- [ ] **Step 15.5: Open the PR**

```bash
gh pr create --base main --head curated-report \
  --title "Curated report: usable / considered split + citation hygiene" \
  --body "$(cat <<'EOF'
## Summary

Reshapes the report from screening (one ranked list, mixed availability) to curation (top section: actionable now; collapsed bottom: also considered). Three coupled layers:

- **Data**: bumps candidate generation 8-12 → 16-20; tags each candidate with `usability: 'usable' | 'considered'` server-side; sets `tightNamespaceNote` when usable count < 6.
- **Rendering**: HTML splits candidates into a usable primary list + collapsible "Also considered" section. PDF mirrors the split always-visible. Email shows only usable candidates with a one-line count of considered.
- **Citation hygiene**: `validateGroundedMarks` now strips sentences citing trademarks not in the input data (was telemetry-only). Tightens the registration-number regex (1- → 3-letter office prefix) and adds IP / IPAU / IPNZ / IPSG to the stopword set.

## Test plan

- [x] Full Jest suite passing (~190 / ~190)
- [x] `npx tsc --noEmit` clean
- [ ] Manual real-LLM smoke (~$0.20): run `npm run dev` against a real brief in `Australia / APAC` + `Serious / technical`. Confirm: report has Available-now + Also-considered sections; tightNamespaceNote surfaces only when usable count < 6; ungrounded citations no longer leak into trademarkNotes.
- [ ] Manual UI check on a tight-namespace brief to confirm the amber tightNamespaceNote box and 70%-opacity considered rows render correctly.

## Plan

`docs/superpowers/plans/2026-04-27-curated-report.md`

## Spec

`docs/superpowers/specs/2026-04-27-curated-report-design.md`

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)" 2>&1 | tail -3
```

Expected: a PR URL is printed.

- [ ] **Step 15.6: Confirm CI green before merging**

```bash
gh pr view --json mergeable,mergeStateStatus,statusCheckRollup 2>&1 | head -10
```

Wait for CI + Vercel to settle. The postinstall hook from PR #2 means typecheck and build should pass automatically. If anything fails, investigate before merging.

---

## Self-Review Checklist

- [x] **Spec coverage**: Each `## Scope` subsection in the spec maps to at least one task. Schema additions = Task 1. Citation hygiene = Tasks 2 + 3. Generation count = Task 4. parseProposals floor = Task 5. max_tokens = Task 6. Tool schema = Task 7. Curation tagging = Task 8. Synthesise prompt = Task 9. validateReportInvariants = Task 10. UI = Tasks 11 + 12. PDF = Task 13. Email = Task 14. Regression check = Task 15.
- [x] **No placeholders**: every code block is complete; every command shows the exact invocation; no "TBD" / "TODO" / "similar to Task N" patterns.
- [x] **Type consistency**: `usability` typed identically in `Candidate`, the `record_report` schema, `isUnusableCandidate` parameter, and the UI fallback helpers (`'usable' | 'considered'` everywhere). `tightNamespaceNote` consistent as `string | null`.
- [x] **Backward compat**: every renderer (FullReport, CandidateRow, ReportPdfDocument, email) has a fallback that derives usability from `domains.tlds` when `c.usability` is missing. Tested implicitly by passing pre-curation R2 reports through the new code paths.
- [x] **Out-of-scope items deferred** explicitly in the spec: Double Diamond pipeline, per-direction labelling, adaptive count, A/B test of curation vs screening, trademark-risk-driven curation. Not silently dropped.

---

## Future work (separate plans)

- **Production end-to-end canary** beyond the DNS-only routine scheduled for 2026-04-29. Once `curation_computed` and `auto_fix_strip_ungrounded` events are in production logs for ~1 week, the data shape lets you tune `MIN_USABLE_FOR_HEALTHY_REPORT` from gut-set 6 to a real percentile.
- **Premium-domain pricing visibility** for `for_sale` candidates — show "$200 on Afternic" / "$8,500 on Dan.com" so the marketplace badge has real signal beyond just "buyable".
- **EUIPO cross-check default-on for EU/UK geographies** — currently behind the `euipo-direct-cross-check` LD flag; flipping the default would lift trademark coverage at no per-call cost.
- **A/B test curation vs screening** post-launch once you have customer data to measure.
