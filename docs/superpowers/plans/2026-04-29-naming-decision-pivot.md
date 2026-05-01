# Naming Decision Pivot — Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reposition Namewright from "AI name generator" to "naming decision report." The core functional change is accepting user-provided candidate names as primary input and evaluating them alongside generated alternatives. Secondary changes restructure the scoring model and update all user-facing copy.

**Architecture:** Four layers in priority order.

- **(P0) Copy-only changes** — homepage hero, intake form framing, report header labels. Zero backend work.
- **(P0) User-provided candidate names** — new intake field, prompt restructure, `source` field on candidates.
- **(P1) Two-layer scoring model** — Brand Potential Score + Commitment Readiness Score, replacing the current 6-dimension flat scores.
- **(P2) Decision matrix UI** — comparison table and report section reorganisation.

**Tech Stack:** TypeScript strict, Next.js 16 App Router, Tailwind CSS v4, Anthropic SDK (tool-calling), Jest, `@react-pdf/renderer` v4.

**Spec:** `docs/PRD.md` §5.2 (pivot targets), §8 (scoring model), `docs/ROADMAP.md` (Phase 3 pivot items).

**Dependencies:** The report quality fixes plan (`2026-04-26-report-quality-fixes.md`) and curated report plan (`2026-04-27-curated-report.md`) must land before P1/P2 tasks here — they establish `usability`, `tightNamespaceNote`, `for_sale` status, and the trust-but-verify framework that the new scoring model builds on.

---

## File Structure

| File                                   | Status | Responsibility                                                                                                           |
| -------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `src/components/IntakeForm.tsx`        | Modify | Add candidate names textarea field; update copy                                                                          |
| `src/app/api/generate/route.ts`        | Modify | Accept and validate `candidateNames` in request body                                                                     |
| `src/lib/types.ts`                     | Modify | Add `source`, `brandPotentialScore`, `commitmentReadinessScore` to `Candidate`; add `candidateNames` to intake type      |
| `src/lib/anthropic.ts`                 | Modify | Restructure `generateCandidates` prompt to evaluate user-provided names; update `synthesiseReport` for two-layer scoring |
| `src/__tests__/lib/anthropic.test.ts`  | Modify | Tests for provenance tracking and two-layer scoring                                                                      |
| `src/components/FullReport.tsx`        | Modify | Render `source` badge, new composite scores                                                                              |
| `src/components/ReportPdfDocument.tsx` | Modify | Same                                                                                                                     |
| `src/app/page.tsx` (or homepage)       | Modify | Update hero copy                                                                                                         |

**Phasing:** Tasks 1–3 are copy-only (P0, no backend, safe to ship immediately). Tasks 4–7 add user-provided names (P0, backend). Tasks 8–11 restructure scoring (P1). Tasks 12–14 add the decision matrix UI (P2).

---

## Pre-flight

- [ ] **Step 0.1: Confirm baseline**

```bash
cd /home/user/namewright
git status
npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
npx tsc --noEmit; echo "tsc-exit=$?"
```

Expected: clean working tree, all tests pass, typecheck clean.

---

## Task 1 (P0): Update report decision-role labels

**Why:** Current labels ("Safe Bet", "Bold Move", "Best All-Rounder") frame output as bets and moves — not decisions. Rename to "Safest Choice", "Boldest Choice", "Best Balanced Choice" throughout.

**Files:**

- Modify: `src/lib/types.ts` (`triadLabel` enum / union)
- Modify: `src/lib/anthropic.ts` (`SYNTHESISE_REPORT_PROMPT` label definitions)
- Modify: `src/components/FullReport.tsx` (display labels)
- Modify: `src/components/ReportPdfDocument.tsx` (display labels)

- [ ] **Step 1.1: Find all current label strings**

```bash
grep -rn "Safe Bet\|Bold Move\|Best All-Rounder\|safeBet\|boldMove\|bestAllRounder\|triadLabel" src/ --include="*.ts" --include="*.tsx" | grep -v node_modules
```

- [ ] **Step 1.2: Update the `triadLabel` type**

In `src/lib/types.ts`, find the `triadLabel` field on `TopPick` or `Candidate` and update the union:

```typescript
// Before
triadLabel?: 'Safe Bet' | 'Bold Move' | 'Best All-Rounder'

// After
triadLabel?: 'Safest Choice' | 'Boldest Choice' | 'Best Balanced Choice'
```

- [ ] **Step 1.3: Update the synthesise prompt label definitions**

In `src/lib/anthropic.ts`, find the `SYNTHESISE_REPORT_PROMPT` section describing triad labels and replace "Safe Bet" → "Safest Choice", "Bold Move" → "Boldest Choice", "Best All-Rounder" → "Best Balanced Choice" in the prompt text and enum definition.

- [ ] **Step 1.4: Update display labels in FullReport.tsx and ReportPdfDocument.tsx**

Replace all display occurrences of the old labels with the new ones. Also update any colour/icon mapping keyed on label string.

- [ ] **Step 1.5: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

Expected: clean.

- [ ] **Step 1.6: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat(labels): rename decision triad labels to decision-report framing

Safe Bet → Safest Choice
Bold Move → Boldest Choice
Best All-Rounder → Best Balanced Choice

Aligns with v2 positioning: these are decision recommendations,
not bets. Type, prompt, and all display surfaces updated.
EOF
)"
```

---

## Task 2 (P0): Update intake form copy

**Why:** Current form says "What are you building?" with no affordance for candidate names. The v2 framing leads with "Share your name ideas" before asking for the brief context.

**Files:**

- Modify: `src/components/IntakeForm.tsx` (copy only — labels, placeholders, helper text)

- [ ] **Step 2.1: Read the current form labels**

```bash
grep -n "placeholder\|label\|aria-label\|helper\|What are you building\|description" src/components/IntakeForm.tsx | head -30
```

- [ ] **Step 2.2: Update the description field copy**

Change:

- Main label/heading: something that leads with decision-making, e.g. "Get your naming report"
- Description field label: from "What are you building? Who is it for?" to "Describe your product and target customer"
- Add helper text beneath the description field: "Already have name ideas? You'll add them in the next field."

- [ ] **Step 2.3: Run typecheck**

```bash
npx tsc --noEmit
```

- [ ] **Step 2.4: Commit**

```bash
git add src/components/IntakeForm.tsx
git commit -m "copy(intake): update form copy to decision-report framing"
```

---

## Task 3 (P0): Update homepage hero copy

**Why:** Current hero is "Name your brand. Before you commit." V2 tagline is "Choose the right name before you commit." and the hero should lead with the decision problem.

**Files:**

- Modify: Homepage component (find via grep)

- [ ] **Step 3.1: Find the homepage hero**

```bash
grep -rn "Name your brand\|Before you commit\|hero\|tagline\|H1\|<h1" src/app/ --include="*.tsx" | head -20
```

- [ ] **Step 3.2: Update hero copy**

Replace:

- H1 / hero headline → "Choose the right name before you commit."
- Subheading → "Namewright compares, screens, and ranks your startup name ideas — combining name quality, domain strength, and preliminary trademark signals into a decision-ready report."
- CTA button → "Get my naming report"

Keep the "Not legal advice. Not a brand agency." trust line.

- [ ] **Step 3.3: Commit**

```bash
git add -A
git commit -m "copy(homepage): update hero to v2 decision-report positioning"
```

---

## Task 4 (P0): Add `candidateNames` to intake types and API

**Why:** The intake form currently has no field for user-provided names. Before building the UI, land the type and API plumbing so the backend is ready.

**Files:**

- Modify: `src/lib/types.ts` (intake/brief type)
- Modify: `src/app/api/generate/route.ts` (accept and pass through)

- [ ] **Step 4.1: Read the current intake type**

```bash
grep -n "interface.*Brief\|type.*Brief\|interface.*Intake\|description.*string\|personality\|geography\|nameType\|tlds\|constraints" src/lib/types.ts | head -20
```

- [ ] **Step 4.2: Add `candidateNames` to the brief type**

In `src/lib/types.ts`, find the brief/intake interface and add:

```typescript
/**
 * Optional list of founder-provided candidate names to evaluate.
 * When present, the pipeline evaluates these first and generates
 * alternatives around them. Max 10 entries; each max 40 chars.
 */
candidateNames?: string[]
```

- [ ] **Step 4.3: Update `/api/generate` to accept and pass `candidateNames`**

In `src/app/api/generate/route.ts`, find where the request body is parsed and destructured. Add `candidateNames` to the destructuring and pass it through to the Inngest event payload. Add basic validation: if present, must be an array, max 10 items, each a non-empty string under 40 chars.

```typescript
const candidateNames = (body.candidateNames ?? [])
  .slice(0, 10)
  .map((n: unknown) => String(n).trim())
  .filter((n: string) => n.length > 0 && n.length <= 40)
```

- [ ] **Step 4.4: Run typecheck**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 4.5: Commit**

```bash
git add src/lib/types.ts src/app/api/generate/route.ts
git commit -m "feat(intake): add candidateNames field to brief type and generate API"
```

---

## Task 5 (P0): Add `source` field to `Candidate` type

**Why:** The report must distinguish user-provided names from generated ones so the UI can surface "your name, evaluated" vs "generated alternative."

**Files:**

- Modify: `src/lib/types.ts`

- [ ] **Step 5.1: Add `source` to the `Candidate` interface**

```typescript
/**
 * Whether this candidate came from the founder's input or was generated
 * by the pipeline. Set server-side in generateCandidates; never LLM-trusted.
 */
source?: 'user_provided' | 'generated'
```

- [ ] **Step 5.2: Run typecheck**

```bash
npx tsc --noEmit
```

- [ ] **Step 5.3: Commit**

```bash
git add src/lib/types.ts
git commit -m "feat(types): add Candidate.source (user_provided | generated)"
```

---

## Task 6 (P0): Update `generateCandidates` to evaluate user-provided names

**Why:** This is the core flow change. When `candidateNames` is present, the prompt must evaluate those names first and generate alternatives to fill the rest of the 16–20 count. User-provided names are tagged `source: 'user_provided'`; generated ones get `source: 'generated'`.

**Files:**

- Modify: `src/lib/anthropic.ts` (`GENERATE_CANDIDATES_PROMPT`, `generateCandidates` function)
- Modify: `src/__tests__/lib/anthropic.test.ts`

- [ ] **Step 6.1: Write the failing test**

Add inside `describe('generateCandidates', ...)`:

```typescript
it('passes user-provided candidate names into the prompt and tags them', async () => {
  mockCreate = jest.fn().mockResolvedValue(
    makeToolResponse('record_candidates', {
      candidates: [
        { name: 'Deltaframe', style: 'compound', rationale: 'User provided.' },
        { name: 'ArchPilot', style: 'compound', rationale: 'User provided.' },
        ...Array.from({ length: 14 }, (_, i) => ({
          name: `GenName${i}`,
          style: 'invented' as const,
          rationale: 'Generated.',
        })),
      ],
      filteredCandidates: [],
    })
  )

  const result = await generateCandidates({
    description: 'x',
    personality: 'Serious / technical',
    geography: 'Global',
    nameType: 'company',
    tlds: ['com'],
    candidateNames: ['Deltaframe', 'ArchPilot'],
  })

  const systemPrompt = mockCreate.mock.calls[0][0].system as string
  expect(systemPrompt).toMatch(/Deltaframe/)
  expect(systemPrompt).toMatch(/ArchPilot/)
  expect(systemPrompt).toMatch(/evaluate.*founder|founder.*provided|user.*provided/i)

  // User-provided names should be tagged
  const deltaframe = result.find((c) => c.name === 'Deltaframe')
  expect(deltaframe?.source).toBe('user_provided')

  // Generated names should be tagged
  const generated = result.find((c) => c.name === 'GenName0')
  expect(generated?.source).toBe('generated')
})
```

- [ ] **Step 6.2: Run test, verify failure**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'passes user-provided candidate names' 2>&1 | tail -15
```

Expected: FAIL — current prompt doesn't accept candidateNames, no source tagging.

- [ ] **Step 6.3: Update `GENERATE_CANDIDATES_PROMPT` to handle user-provided names**

In `src/lib/anthropic.ts`, find `GENERATE_CANDIDATES_PROMPT`. Change the opening to a function that accepts optional `candidateNames`:

```typescript
function buildGenerateCandidatesPrompt(candidateNames?: string[]): string {
  const userNamesBlock =
    candidateNames && candidateNames.length > 0
      ? `\n\nThe founder has provided the following candidate names they are already considering. EVALUATE THESE FIRST — include all of them in your output with honest assessment, even if some have weaknesses:\n${candidateNames.map((n) => `- ${n}`).join('\n')}\n\nThen generate additional alternatives to reach 16-20 total candidates. Generated alternatives should complement (not duplicate) the founder's names.\n`
      : '\n'
  return `You are a brand naming specialist. Generate 16-20 brand name candidates for the product described.${userNamesBlock}...` // rest of existing prompt unchanged
}
```

Replace the `GENERATE_CANDIDATES_PROMPT` constant reference in the `generateCandidates` call with `buildGenerateCandidatesPrompt(brief.candidateNames)`.

- [ ] **Step 6.4: Tag candidates by source in `generateCandidates`**

After `parseProposals`, add server-side source tagging:

```typescript
const userNameSet = new Set((brief.candidateNames ?? []).map((n) => n.toLowerCase().trim()))
for (const c of candidates) {
  c.source = userNameSet.has(c.name.toLowerCase().trim()) ? 'user_provided' : 'generated'
}
```

- [ ] **Step 6.5: Update `generateCandidates` signature to accept `candidateNames`**

The brief parameter already has `candidateNames?: string[]` from Task 4 — confirm it flows through.

- [ ] **Step 6.6: Run test, verify pass**

```bash
npx jest src/__tests__/lib/anthropic.test.ts -t 'passes user-provided candidate names' 2>&1 | tail -10
```

Expected: PASS.

- [ ] **Step 6.7: Run full anthropic suite**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
```

Expected: PASS.

- [ ] **Step 6.8: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(pipeline): evaluate user-provided candidate names first

When candidateNames is present in the brief, the generation prompt
evaluates those names first then generates alternatives to reach
16-20 total. Candidates are tagged source: 'user_provided' |
'generated' server-side — never LLM-trusted. This is the core
flow change for the naming decision pivot.
EOF
)"
```

---

## Task 7 (P0): Add candidate names field to `IntakeForm`

**Why:** Without the UI field, the backend change from Task 6 is unreachable by customers.

**Files:**

- Modify: `src/components/IntakeForm.tsx`

- [ ] **Step 7.1: Read the current form structure**

```bash
sed -n '1,80p' src/components/IntakeForm.tsx
```

- [ ] **Step 7.2: Add the candidate names textarea**

Add a new field between the description field and the personality chips. The field:

- Label: "Your name ideas (optional)"
- Helper text: "Enter names you're already considering, one per line. We'll evaluate these alongside generated alternatives."
- Textarea, `name="candidateNames"`, rows=4
- Placeholder: "e.g.\nDeltaframe\nArchPilot\nSystemForge"
- Note beneath: "No ideas yet? Leave blank — we'll generate starting candidates for you."

Parse the textarea in the form submit handler: `value.split('\n').map(s => s.trim()).filter(Boolean)` → `candidateNames` array in the request body.

- [ ] **Step 7.3: Run typecheck**

```bash
npx tsc --noEmit
```

- [ ] **Step 7.4: Commit**

```bash
git add src/components/IntakeForm.tsx
git commit -m "feat(intake): add candidate names textarea field"
```

---

## Task 8 (P1): Add `brandPotentialScore` and `commitmentReadinessScore` to types

**Why:** The two-layer scoring model replaces the 6 flat scores. Both composite scores are 1–10 with named component breakdowns.

**Files:**

- Modify: `src/lib/types.ts`

- [ ] **Step 8.1: Add the new score types**

In `src/lib/types.ts`, add:

```typescript
export interface BrandPotentialScore {
  total: number // 1–10 weighted composite
  strategicFit: number // 1–10, weight 25%
  distinctiveness: number // 1–10, weight 20%
  memorability: number // 1–10, weight 20%
  clarity: number // 1–10, weight 15%
  pronunciation: number // 1–10, weight 10%
  expansionFlex: number // 1–10, weight 10%
}

export interface CommitmentReadinessScore {
  total: number // 1–10 weighted composite
  domainStrength: number // 1–5 (capped by rules), weight 30%
  trademarkSignal: number // 1–5, weight 30%
  competitorSimilarity: number // 1–10 (inverted: 10 = no similarity), weight 15%
  categoryConfusion: number // 1–10 (inverted: 10 = no confusion), weight 10%
  nextStepConfidence: number // 1–10, weight 15%
}
```

Then add optional fields to `Candidate`:

```typescript
brandPotentialScore?: BrandPotentialScore
commitmentReadinessScore?: CommitmentReadinessScore
```

Keep the existing `scores` field optional for backward compat with R2-stored pre-pivot reports.

- [ ] **Step 8.2: Run typecheck**

```bash
npx tsc --noEmit
```

- [ ] **Step 8.3: Commit**

```bash
git add src/lib/types.ts
git commit -m "feat(types): add BrandPotentialScore and CommitmentReadinessScore interfaces"
```

---

## Task 9 (P1): Add two-layer scoring to `record_report` tool schema

**Why:** The LLM must output the new score dimensions. The tool schema declares them; the server enforces cap rules and computes totals post-synthesis.

**Files:**

- Modify: `src/lib/anthropic.ts` (`record_report` tool schema)

- [ ] **Step 9.1: Add score sub-objects to the per-candidate schema**

Inside the `candidates` array item's `properties` in the `record_report` tool schema, add:

```typescript
brandPotentialScore: {
  type: 'object',
  properties: {
    strategicFit:    { type: 'number', description: '1-10. How well does this name fit the product, category, and target customer?' },
    distinctiveness: { type: 'number', description: '1-10. How well does it stand apart from generic or category names?' },
    memorability:    { type: 'number', description: '1-10. Ease of recall after a single exposure.' },
    clarity:         { type: 'number', description: '1-10. Does it signal the right thing without confusion?' },
    pronunciation:   { type: 'number', description: '1-10. Ease of saying, typing, and sharing aloud.' },
    expansionFlex:   { type: 'number', description: '1-10. Can this name grow beyond the initial use case?' },
  },
  required: ['strategicFit', 'distinctiveness', 'memorability', 'clarity', 'pronunciation', 'expansionFlex'],
},
commitmentReadinessScore: {
  type: 'object',
  properties: {
    domainStrength:       { type: 'number', description: '1-5. Credible, low-confusion domain path. 5=exact primary TLD available; 1=no credible path.' },
    trademarkSignal:      { type: 'number', description: '1-5. 5=no obvious conflict found; 1=strong conflict, seek legal review.' },
    competitorSimilarity: { type: 'number', description: '1-10 inverted. 10=no similarity to known players; 1=highly similar.' },
    categoryConfusion:    { type: 'number', description: '1-10 inverted. 10=no risk of misunderstanding; 1=strong category confusion.' },
    nextStepConfidence:   { type: 'number', description: '1-10. How clear is the path forward for this name?' },
  },
  required: ['domainStrength', 'trademarkSignal', 'competitorSimilarity', 'categoryConfusion', 'nextStepConfidence'],
},
```

Add both to `required`.

- [ ] **Step 9.2: Update `SYNTHESISE_REPORT_PROMPT` with scoring instructions**

Add a scoring section to the prompt:

```
SCORING:
For each candidate, output brandPotentialScore and commitmentReadinessScore.

brandPotentialScore dimensions (all 1-10):
- strategicFit (25%): Fit with product, category, customer, ambition
- distinctiveness (20%): Ability to stand apart from generic/category names
- memorability (20%): Ease of recall
- clarity (15%): Correct signal without confusion
- pronunciation (10%): Ease of saying, typing, sharing
- expansionFlex (10%): Ability to grow beyond initial use case

commitmentReadinessScore dimensions:
- domainStrength (1-5, 30%): 5=exact primary TLD available at normal price; 4=strong TLD available; 3=credible workaround; 2=only weak alternatives; 1=no credible path
- trademarkSignal (1-5, 30%): 5=no obvious conflict; 4=low concern; 3=some similarity; 2=concerning overlap; 1=strong conflict
- competitorSimilarity (1-10 inverted, 15%): 10=no similarity to known players
- categoryConfusion (1-10 inverted, 10%): 10=no risk of category misunderstanding
- nextStepConfidence (1-10, 15%): How clear is the path forward

Score honestly. A name with a known .com competitor should score domainStrength 2 or lower.
```

- [ ] **Step 9.3: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

- [ ] **Step 9.4: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "feat(synthesise): add two-layer scoring to record_report schema and prompt"
```

---

## Task 10 (P1): Server-side score computation and cap rules

**Why:** Domain Strength cap rules (direct competitor owns .com → cap at 2) must be enforced server-side, not LLM-trusted. Composite totals must be computed server-side from component scores using fixed weights.

**Files:**

- Modify: `src/lib/anthropic.ts` (trust-but-verify loop in `synthesiseReport`)
- Modify: `src/__tests__/lib/anthropic.test.ts`

- [ ] **Step 10.1: Write failing tests**

Add inside `describe('synthesiseReport', ...)`:

```typescript
it('caps domainStrength at 2 when .com is taken by a competitor', async () => {
  // verified data: .com taken, .io available — but LLM emitted domainStrength: 4
  // Expected: server overwrites to 2 (direct competitor cap rule)
  // ... (build fixture, mock LLM response with domainStrength:4, assert result is ≤2)
})

it('computes brandPotentialScore.total from weighted components', async () => {
  // LLM emits all components; server must compute total using fixed weights
  // strategicFit:8, distinctiveness:7, memorability:9, clarity:8, pronunciation:9, expansionFlex:6
  // expected total = round(8*0.25 + 7*0.20 + 9*0.20 + 8*0.15 + 9*0.10 + 6*0.10) = round(2+1.4+1.8+1.2+0.9+0.6) = round(7.9) = 8
})
```

- [ ] **Step 10.2: Implement in the trust-but-verify loop**

After the existing clamps (risk, domain status, usability), add:

```typescript
// Compute composite totals from component scores (server-side, fixed weights).
if (c.brandPotentialScore) {
  const b = c.brandPotentialScore
  b.total = Math.round(
    b.strategicFit * 0.25 +
      b.distinctiveness * 0.2 +
      b.memorability * 0.2 +
      b.clarity * 0.15 +
      b.pronunciation * 0.1 +
      b.expansionFlex * 0.1
  )
}

if (c.commitmentReadinessScore) {
  const r = c.commitmentReadinessScore

  // Cap domainStrength based on verified domain signals.
  // Rule: if .com is taken by a direct competitor (taken status), cap at 2.
  const comStatus = v?.domains.tlds['com']
  if (comStatus === 'taken' && r.domainStrength > 2) {
    logger.warn(
      { candidate: c.name, original: r.domainStrength, event: 'auto_fix_domain_strength_cap' },
      'domainStrength capped to 2: .com taken by competitor'
    )
    r.domainStrength = 2
  }
  // Cap at 3 if only 'uncertain' or 'for_sale' for primary TLD.
  const primaryStatus = comStatus ?? Object.values(v?.domains.tlds ?? {})[0]
  if ((primaryStatus === 'uncertain' || primaryStatus === 'for_sale') && r.domainStrength > 3) {
    r.domainStrength = 3
  }

  // Cap trademarkSignal to match verified risk floor (1=high risk, 5=low risk).
  const riskToSignal: Record<string, number> = { high: 1, moderate: 2, uncertain: 3, low: 5 }
  const verifiedSignal = riskToSignal[v?.trademark.risk ?? 'uncertain'] ?? 3
  if (r.trademarkSignal > verifiedSignal) {
    logger.warn(
      {
        candidate: c.name,
        llm: r.trademarkSignal,
        verified: verifiedSignal,
        event: 'auto_fix_trademark_signal_cap',
      },
      'trademarkSignal capped to verified floor'
    )
    r.trademarkSignal = verifiedSignal
  }

  // Compute total.
  r.total = Math.round(
    (r.domainStrength / 5) * 10 * 0.3 +
      (r.trademarkSignal / 5) * 10 * 0.3 +
      r.competitorSimilarity * 0.15 +
      r.categoryConfusion * 0.1 +
      r.nextStepConfidence * 0.15
  )
}
```

- [ ] **Step 10.3: Run tests and typecheck**

```bash
npx jest src/__tests__/lib/anthropic.test.ts 2>&1 | grep -E "Tests:" | tail -1
npx tsc --noEmit
```

- [ ] **Step 10.4: Commit**

```bash
git add src/lib/anthropic.ts src/__tests__/lib/anthropic.test.ts
git commit -m "$(cat <<'EOF'
feat(synthesise): server-side scoring totals + domain/trademark cap rules

Composite totals for BrandPotentialScore and CommitmentReadinessScore
computed server-side from fixed weights — LLM provides components,
server owns the math. Cap rules enforce:
- domainStrength ≤ 2 when .com is taken
- domainStrength ≤ 3 when primary TLD is uncertain/for_sale
- trademarkSignal capped to verified risk floor (same direction as
  the existing auto_fix_risk_clamp)
EOF
)"
```

---

## Task 11 (P1): Render new scores and source badge in FullReport

**Why:** The UI must surface the two composite scores and distinguish user-provided from generated candidates.

**Files:**

- Modify: `src/components/FullReport.tsx`
- Modify: `src/components/CandidateRow.tsx`

- [ ] **Step 11.1: Add source badge to CandidateRow**

In `CandidateRow.tsx`, near the name/style metadata, add:

```tsx
{
  candidate.source === 'user_provided' && (
    <span className="inline-block rounded-sm bg-sky-100 px-1.5 py-0.5 mono text-[10px] uppercase tracking-wider text-sky-800">
      Your name
    </span>
  )
}
```

- [ ] **Step 11.2: Replace/extend the score display**

In `CandidateRow.tsx`, add a two-column composite score display above the existing 6-dimension grid:

```tsx
{
  ;(candidate.brandPotentialScore || candidate.commitmentReadinessScore) && (
    <div className="flex gap-4 mb-3">
      {candidate.brandPotentialScore && (
        <div>
          <div className="mono text-[10px] uppercase tracking-wider ink-softer mb-1">
            Brand Potential
          </div>
          <div className="text-2xl font-bold">
            {candidate.brandPotentialScore.total}
            <span className="text-sm font-normal ink-softer">/10</span>
          </div>
        </div>
      )}
      {candidate.commitmentReadinessScore && (
        <div>
          <div className="mono text-[10px] uppercase tracking-wider ink-softer mb-1">
            Commitment Readiness
          </div>
          <div className="text-2xl font-bold">
            {candidate.commitmentReadinessScore.total}
            <span className="text-sm font-normal ink-softer">/10</span>
          </div>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 11.3: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

- [ ] **Step 11.4: Commit**

```bash
git add src/components/FullReport.tsx src/components/CandidateRow.tsx
git commit -m "feat(ui): render source badge and two-layer composite scores"
```

---

## Task 12 (P2): Decision matrix comparison table

**Why:** The report currently shows candidates as individual cards with no cross-comparison. The decision matrix is a table showing all candidates across key dimensions — the core decision-support artifact.

**Files:**

- Create: `src/components/DecisionMatrix.tsx`
- Modify: `src/components/FullReport.tsx`

- [ ] **Step 12.1: Create DecisionMatrix component**

```tsx
// src/components/DecisionMatrix.tsx
'use client'
import type { ReportData } from '@/lib/types'

interface Props {
  report: ReportData
}

export function DecisionMatrix({ report }: Props) {
  const candidates = report.candidates

  return (
    <section className="mt-12">
      <h2 className="mono text-[11px] uppercase tracking-wider ink-softer mb-4">Decision Matrix</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th className="text-left py-2 pr-4 font-normal ink-softer mono text-[10px] uppercase tracking-wider">
                Name
              </th>
              <th className="text-left py-2 pr-4 font-normal ink-softer mono text-[10px] uppercase tracking-wider">
                Role
              </th>
              <th className="text-right py-2 pr-4 font-normal ink-softer mono text-[10px] uppercase tracking-wider">
                Brand Potential
              </th>
              <th className="text-right py-2 pr-4 font-normal ink-softer mono text-[10px] uppercase tracking-wider">
                Commitment Readiness
              </th>
              <th className="text-right py-2 pr-4 font-normal ink-softer mono text-[10px] uppercase tracking-wider">
                Domain Strength
              </th>
              <th className="text-right py-2 font-normal ink-softer mono text-[10px] uppercase tracking-wider">
                TM Signal
              </th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => {
              const topPick = report.topPicks.find((p) => p.name === c.name)
              const isUsable = c.usability !== 'considered'
              return (
                <tr
                  key={c.name}
                  className={`border-b border-[var(--color-border)] ${!isUsable ? 'opacity-60' : ''}`}
                >
                  <td className="py-2 pr-4">
                    <span className="font-medium">{c.name}</span>
                    {c.source === 'user_provided' && (
                      <span className="ml-2 mono text-[9px] uppercase tracking-wider text-sky-600">
                        yours
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-4 mono text-[10px]">
                    {topPick?.triadLabel ?? (isUsable ? '—' : 'Avoid')}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {c.brandPotentialScore?.total ?? '—'}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {c.commitmentReadinessScore?.total ?? '—'}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {c.commitmentReadinessScore?.domainStrength ?? '—'}/5
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {c.commitmentReadinessScore?.trademarkSignal ?? '—'}/5
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
```

- [ ] **Step 12.2: Insert DecisionMatrix into FullReport above the candidate list**

In `src/components/FullReport.tsx`, import and render `<DecisionMatrix report={report} />` after the top picks section and before the individual candidate cards.

- [ ] **Step 12.3: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

- [ ] **Step 12.4: Commit**

```bash
git add src/components/DecisionMatrix.tsx src/components/FullReport.tsx
git commit -m "feat(ui): add DecisionMatrix comparison table to report"
```

---

## Task 13 (P2): Update executive recommendation section

**Why:** The report currently opens with a `recommendation` field (a paragraph). The v2 report should open with a clear Best Balanced / Safest / Boldest recommendation pulled from `topPicks`, before the matrix and candidate cards.

**Files:**

- Modify: `src/components/FullReport.tsx`

- [ ] **Step 13.1: Add executive recommendation above the decision matrix**

Before `<DecisionMatrix />`, render a structured executive summary:

```tsx
<section className="mb-12">
  <h2 className="mono text-[11px] uppercase tracking-wider ink-softer mb-6">Recommendation</h2>
  <div className="grid gap-4 sm:grid-cols-3">
    {(['Best Balanced Choice', 'Safest Choice', 'Boldest Choice'] as const).map((role) => {
      const pick = report.topPicks.find((p) => p.triadLabel === role)
      if (!pick) return null
      return (
        <div key={role} className="border border-[var(--color-border)] p-4">
          <div className="mono text-[9px] uppercase tracking-wider ink-softer mb-1">{role}</div>
          <div className="text-lg font-semibold mb-2">{pick.name}</div>
          <div className="text-sm ink-softer">{pick.reasoning}</div>
        </div>
      )
    })}
  </div>
  {report.recommendation && (
    <p className="mt-6 text-sm ink-softer leading-relaxed">{report.recommendation}</p>
  )}
</section>
```

- [ ] **Step 13.2: Run typecheck and tests**

```bash
npx tsc --noEmit && npm run test -- --silent 2>&1 | grep -E "Tests:" | tail -1
```

- [ ] **Step 13.3: Commit**

```bash
git add src/components/FullReport.tsx
git commit -m "feat(ui): add executive recommendation section above decision matrix"
```

---

## Task 14 (P2): Regression check + full suite

- [ ] **Step 14.1: Run full test suite**

```bash
npm run test -- --silent 2>&1 | grep -E "Tests:|Test Suites:" | tail -2
```

Expected: PASS.

- [ ] **Step 14.2: Run typecheck**

```bash
npx tsc --noEmit; echo "tsc-exit=$?"
```

Expected: `tsc-exit=0`.

- [ ] **Step 14.3: Run build**

```bash
npm run build 2>&1 | tail -20
```

Expected: clean build, no type errors in Next.js compilation.

- [ ] **Step 14.4: Commit and push**

```bash
git add -A
git push -u origin claude/review-naming-pivot-prd-hcITi
```

---

## Self-Review Checklist

- [x] **P0 items first**: Copy tasks (1-3) have zero backend risk; candidate names (4-7) are additive and backward-compatible.
- [x] **Backward compat**: `brandPotentialScore`, `commitmentReadinessScore`, `source` all optional on `Candidate`; existing R2-stored reports still render correctly.
- [x] **Server owns facts**: Score totals computed server-side; cap rules enforced in `validateReportData` extension, not LLM-trusted.
- [x] **Trust-but-verify pattern**: `auto_fix_domain_strength_cap` and `auto_fix_trademark_signal_cap` events follow the same warn-log pattern as existing clamps.
- [x] **UI fallbacks**: `DecisionMatrix` and score display gracefully handle `undefined` scores (existing reports without new fields still render).
- [x] **Non-goals respected**: No logo generation, brand positioning, tagline generation, or subscription model introduced.

---

## Future work (separate plans)

- **Free preview update**: Show top 3 with decision roles + partial matrix (PRD §17 open question — A/B test first).
- **Post-report survey**: One-click "Did this report help you identify at least one name you'd seriously consider?" (PRD §19 decision-usefulness rate).
- **Public sample report rebuild**: Rebuild `/sample` to demonstrate decision-report framing (decision matrix, avoid list, trade-off explanations) rather than old "12 generated names" framing.
- **`candidateNames` in dev fixture**: Add example user-provided names to `src/lib/__fixtures__/dev-report.ts` so the mock pipeline shows the new flow.
