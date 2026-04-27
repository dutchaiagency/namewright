# Curated Report — Design Spec

**Date:** 2026-04-27
**Status:** Drafted; pending user review
**Replaces:** the deferred regeneration-loop work flagged in `docs/superpowers/plans/2026-04-26-report-quality-fixes.md` § Future Work, plus the earlier "broader candidate set" draft (which only covered the data layer).

## Problem

After the report-quality work (Phases 1 + 2, merged 2026-04-27), the pipeline produces confident verdicts (`taken` / `available` / `for_sale` / `uncertain`) instead of wishy-washy `likely taken`. But the report still feels like a **screening output** — 8-12 candidates ranked top-to-bottom, with unusable ones at the bottom and a `Domain unavailable — naming inspiration only` prefix. The $19 customer's job-to-be-done is _"pick a name I can register today and file trademark for"_, not _"see what was considered."_ The current shape forces the customer to triage.

## Decision

Reshape the report from **screening** (one ranked list, mixed availability) to **curation** (top section: actionable now; bottom section: also considered).

Three coupled changes:

1. **Data layer** — broaden generation 8-12 → 16-20 candidates; tag each candidate with a `usability: 'usable' | 'considered'` flag computed server-side after availability checks; surface a `tightNamespaceNote` field when usable count is low.
2. **Rendering layer** — render `usable` candidates as the primary list, `considered` as a collapsible "Also considered" section. Mirror in PDF (always visible since PDFs can't collapse) and in email (top section only, with a count of considered).
3. **Citation hygiene** — turn `validateGroundedMarks` from telemetry-only into a mutating step that strips sentences citing trademarks not in the input data. Folded in from review: today's smoke showed the LLM hallucinating registration-number citations like `WO1788611` in `trademarkNotes`, eroding customer trust. Detection already exists; this commits to acting on it.

`topPicks` still selects 3 editorial recommendations, but now strictly from the usable set.

## Why this works (product lens)

- **JTBD fit**: customer's success criterion is _"I picked one"_, not _"I considered many."_ The top section IS the answer; the considered set is preserved for transparency without dominating.
- **Pricing match**: $19 sits between free generators (50-name lists) and $1k consultants (1-3 names). Curation matches the price-point promise.
- **Marketing coherence**: the recent landing-page copy update (`1de6813`) sells "Phase 2 features" — scoring, decision triad, mechanism — all curation-shaped narrative. Curation reinforces that voice; flat-list screening contradicts it.
- **First-impression at launch**: pre-launch is the cheapest moment to commit to the right product. Bait-and-switch later (ship A, then change to B) gives early customers a fundamentally different experience than later cohorts.

## Definitions

- **Usable**: candidate has at least one TLD with status `'available'` OR `'for_sale'`. Both are _actionable today_ — `'available'` is free to register; `'for_sale'` is buyable from a marketplace (sometimes cheap, sometimes not, but acquirable).
- **Considered**: candidate has zero TLDs with status `'available'` or `'for_sale'`. All TLDs are some combination of `'taken'`, `'likely taken'`, or `'uncertain'`. Not actionable as a primary domain.
- **Tight namespace**: usable candidate count is below the `MIN_USABLE_FOR_HEALTHY_REPORT` threshold (proposed: 6).

## Scope

### Schema additions

`src/lib/types.ts` — add to the `Candidate` interface:

```ts
export interface Candidate {
  // ...existing fields...
  /** 'usable' if at least one TLD is 'available' or 'for_sale'; 'considered' otherwise.
   *  Computed server-side after the trust-but-verify loop. Drives the curated-report
   *  rendering split. Optional in the schema for backward compat with R2-stored
   *  pre-2026-04-27 reports — UI must compute the flag from `domains.tlds` when missing. */
  usability?: 'usable' | 'considered'
}
```

`src/lib/types.ts` — add to the `ReportData` interface:

```ts
export interface ReportData {
  // ...existing fields...
  /** Optional top-of-report note when the brief lands in a contested namespace
   *  (usable count < MIN_USABLE_FOR_HEALTHY_REPORT). Set server-side; rendered
   *  above `recommendation` in distinct visual treatment. Null when the report
   *  has a healthy usable count. */
  tightNamespaceNote?: string | null
}
```

Both fields are **optional** so the new code reads pre-2026-04-27 R2-stored reports without a migration. UI fallback rules in §Backward compatibility.

### Pipeline changes (`src/lib/anthropic.ts`)

| File / location                                                                       | Change                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GENERATE_CANDIDATES_PROMPT` (line 791)                                               | `Generate 8-12 brand name candidates` → `Generate 16-20 brand name candidates`. Update closing `Return 8-12 items` → `Return 16-20 items`. Bump LLM-side rejection-tracking range from `3-5` (line 824) → `5-8` so the rejected-to-final ratio stays meaningful.                                                                                                  |
| `record_candidates` tool schema (lines 889-890)                                       | `minItems: 8, maxItems: 12` → `minItems: 16, maxItems: 20`. Bump `filteredCandidates` (lines 906-907) `minItems: 3, maxItems: 5` → `minItems: 5, maxItems: 8`.                                                                                                                                                                                                    |
| `parseProposals` hard floor (currently `< 5`)                                         | Raise to `< 10`. A 9-candidate response when we asked for 16-20 is a meaningful LLM failure that should fail loud, not silently produce a degraded report. The 10-floor still gives ±37% headroom from the 16 minimum so a stochastic LLM returning 14 doesn't 502.                                                                                               |
| `synthesiseReport` `max_tokens` (line 1091)                                           | `12000` → `16000`. Sized for 20 candidates with Phase 2 fields.                                                                                                                                                                                                                                                                                                   |
| `synthesiseReport` `record_report` tool schema (around line 1135)                     | Add `usability: { type: 'string', enum: ['usable', 'considered'] }` to each candidate object. Add it to that object's `required` array. Add `tightNamespaceNote: { type: 'string', nullable: true }` to the report-level schema (NOT `required`).                                                                                                                 |
| `synthesiseReport` SYNTHESISE_REPORT_PROMPT (around line 982)                         | New rules: _(a)_ `Select 3 topPicks from candidates whose usability is 'usable'.` _(b)_ `If fewer than 3 candidates are usable, return only those that are — never include a 'considered' candidate as a topPick.` _(c)_ `Set 'usability' on every candidate based ONLY on the verified domain TLD statuses you receive in the input — do not override the rule.` |
| `synthesiseReport` after the trust-but-verify loop, before `validateReportInvariants` | Compute `c.usability` server-side based on the (now server-authoritative) `domains.tlds` — overwrite whatever the LLM emitted, the same trust-but-verify pattern as the existing risk and TLD clamps. Compute `report.tightNamespaceNote`. Emit `event: 'curation_computed'` log.                                                                                 |
| `validateReportInvariants` (lines ~533-597)                                           | Replace the existing `isUnusableCandidate` (every TLD in TAKEN_STATUSES) with the new wider `c.usability === 'considered'` check. The auto-fix paths (`auto_fix_unusable_prefix`, `auto_fix_ranking`, `auto_fix_toppicks`) keep firing under the new definition.                                                                                                  |

### Rendering changes

| File                                                                      | Change                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/components/FullReport.tsx` (or wherever the candidates list renders) | Split `report.candidates` by `usability` into two arrays. Render usable as the primary list under the existing topPicks. Render considered inside a `<details>` element (default closed) titled `Also considered (N names with no available domain at this time)`. Render `tightNamespaceNote` (when present) above `recommendation` with distinct visual treatment (border-left amber, smaller font). |
| `src/components/CandidateRow.tsx`                                         | When `usability === 'considered'`, soften the visual weight (lower opacity ~70%, no rank number badge, hover tooltip showing per-TLD status). When `usability === 'usable'` and any TLD status is `'for_sale'`, add a small "marketplace" badge so customers know it's acquirable but not free.                                                                                                        |
| `src/components/ReportPdfDocument.tsx`                                    | Two sections: "Available now" (usable candidates, full detail) and "Also considered" (considered candidates, abbreviated to name + reason). PDFs can't collapse, so always visible. `tightNamespaceNote` rendered as an alert box at the top before `recommendation`.                                                                                                                                  |
| `src/lib/email.ts`                                                        | Top section only — usable candidates with their TLDs. Show `tightNamespaceNote` (if present) at the top. Show count of considered candidates as a one-liner: `Plus N names we considered but couldn't register at this time. See the full report for details.` The full-report link still surfaces them.                                                                                               |
| `src/components/IntakeForm.tsx`                                           | Probably no change — the form already redirects to the full report page on success. Verify during implementation.                                                                                                                                                                                                                                                                                      |

### Tight-namespace note copy

Server-set, fixed string assigned to `report.tightNamespaceNote` when `usableCount < MIN_USABLE_FOR_HEALTHY_REPORT`:

> This category is in a contested namespace — most short, available `.com` domains in this space are already registered. The strongest candidates above are paired with `.io` / `.co` or with marketplace-listed `.com` options. If a clean `.com` is essential to your brand, the names in "Also considered" below show what we explored — slightly longer or less-common names tend to surface free `.com`s in tight spaces.

Reasons for fixed server-set copy rather than LLM-generated:

- Server has the verified availability data; the LLM doesn't have ground truth at synthesise time.
- Same wording every time builds customer trust ("when you see this banner, this is what it means").
- One string to translate when we localise.

### Curation rules (server-side)

After `synthesiseReport`'s trust-but-verify loop sets the final `domains.tlds[*]`, before `validateReportInvariants` runs:

```ts
const ACTIONABLE_TLD_STATUSES = new Set<DomainStatus>(['available', 'for_sale'])
const MIN_USABLE_FOR_HEALTHY_REPORT = 6

for (const c of report.candidates) {
  const hasActionableTld = Object.values(c.domains.tlds).some((s) => ACTIONABLE_TLD_STATUSES.has(s))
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

### Cost / latency impact

| Step                                | Today              | After change                     | Δ                                   |
| ----------------------------------- | ------------------ | -------------------------------- | ----------------------------------- |
| `generate-candidates` LLM call      | ~$0.030 (12 cands) | ~$0.045 (20 cands)               | +$0.015                             |
| Signa trademark searches            | 12 × per-call      | 20 × per-call                    | scales linearly with provider price |
| DNS+RDAP probes                     | 24 (12 × 2 TLDs)   | 40 (20 × 2 TLDs)                 | free, ~5s added                     |
| `synthesise-report` LLM call        | ~$0.130            | ~$0.190 (40% more output tokens) | +$0.060                             |
| **Total worst-case Anthropic cost** | ~$0.16             | ~$0.22                           | +$0.06                              |
| **Total wall-clock latency**        | ~80s               | ~95s                             | +~15s                               |

Cost-acceptable at the $19 price point. Latency stays well under the 90-second target advertised on the landing page (margin tightens but holds).

### Backward compatibility

- **Old R2-stored reports** lack `candidate.usability` and `report.tightNamespaceNote`. UI must compute usability fallback at render time when the field is missing:

  ```ts
  const usability =
    c.usability ??
    (Object.values(c.domains.tlds).some((s) => s === 'available' || s === 'for_sale')
      ? 'usable'
      : 'considered')
  ```

  No data migration needed.

- **`ReportData.candidates`** stays a single flat array — pre-existing consumers iterating it (filtering, sorting, length checks) keep working. The split is a render-side decision driven by the `usability` flag.
- **`topPicks`** array shape unchanged. Only the synthesise prompt + invariants enforce new content rules.
- **Test fixtures** that hand-build a `ReportData` need to include `usability` on each candidate going forward (since it's `required` in the new tool schema). Existing test helpers can default to `'usable'` for fixtures that don't care about the split.

### Citation hygiene (folded in from review)

Today's real-LLM smoke produced 12+ `ungrounded_citation` warns in one report — the LLM cited tokens like `WO1788611`, `WO1861510`, `IP`, `IPAU`, `GAMBRO'` in `trademarkNotes` as if they were marks in the input data when they weren't. `validateGroundedMarks` already detects these but is **telemetry-only**: it logs the warn and ships the bad citation. A customer who looks up `WO1788611` and finds nothing loses trust in the whole report.

This fix has three sub-parts:

| Sub-fix                                         | What                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Where                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **(1) Tighten the registration-number regex**   | `REG_NUMBER_RE` is currently `^[A-Z]?\d{5,}$` — matches one optional capital letter + digits. Misses two-letter prefixes like `WO1788611` (WIPO Madrid), `EM` (CTM), `GB`, etc. Change to `^[A-Z]{0,3}\d{5,}$` so multi-letter office prefixes are filtered out as registration numbers (not flagged as ungrounded marks).                                                                                                                              | `src/lib/anthropic.ts` (constant near line 390)                    |
| **(2) Expand stopwords**                        | Add `IP`, `IPAU`, `IPNZ`, `IPSG` to `MARK_CITATION_STOPWORDS`. These are abbreviations for trademark offices, not mark names. Current set has `USPTO`, `EUIPO`, `WIPO`, `IPO` but missed the IP-Australia / IP-NZ family.                                                                                                                                                                                                                               | `src/lib/anthropic.ts` `MARK_CITATION_STOPWORDS` (around line 320) |
| **(3) Sentence-level strip for residual cases** | `validateGroundedMarks` becomes mutating: when a candidate's `trademarkNotes` cites an ungrounded mark, drop the entire sentence containing it. If all sentences are stripped, replace `trademarkNotes` with a fallback string (`'Trademark search returned no live conflicts in queried offices.'` or similar — pick wording at implementation). Emit `event: 'auto_fix_strip_ungrounded'` log alongside the existing `ungrounded_citation` telemetry. | `src/lib/anthropic.ts` `validateGroundedMarks` (lines ~478-517)    |

Why sentence-level rather than token-level: stripping just `WO1788611` leaves `"Also potential issue with  in WIPO Madrid Protocol filings."` — a broken sentence the customer notices. Stripping the whole sentence cleanly removes the unverified claim while preserving surrounding well-grounded sentences.

This fix runs as part of the same trust-but-verify mutating pass that already handles risk-clamp, domain-status-overwrite, alternate-filtering, and curation-tagging — natural fit, no new pipeline phase.

#### Citation hygiene tests

| Test                                                                                   | Purpose                                       |
| -------------------------------------------------------------------------------------- | --------------------------------------------- |
| `extractCitedMarks ignores 2-3 letter prefix registration numbers (WO/EM/GB)`          | Lock the tightened regex.                     |
| `extractCitedMarks treats IP / IPAU / IPNZ as stopwords`                               | Lock the expanded stopword set.               |
| `validateGroundedMarks strips sentences containing ungrounded marks`                   | Behaviour change: telemetry → mutation.       |
| `validateGroundedMarks falls back to a generic string when ALL sentences are stripped` | Edge case: don't ship empty `trademarkNotes`. |
| `validateGroundedMarks leaves grounded sentences untouched`                            | No collateral damage.                         |

### Empirical basis

Today's smoke run (2026-04-27) generated 13 candidates for a serious/technical APAC brief:

- 6 of 13 (46%) had at least one TLD with `'available'` or `'for_sale'` → would be `'usable'` under this design.
- 7 of 13 (54%) had no actionable TLD → would be `'considered'`.

Going to 16-20 candidates lifts the expected usable count from ~6 to ~9-10, with low variance. The `tightNamespaceNote` (threshold: usable < 6) only fires for genuinely contested briefs.

## Testing

| Test                                                                                              | Purpose                                                                                                                                        |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseProposals accepts a 20-candidate response`                                                  | Lock the new upper bound — `parseProposals` does not truncate or reject.                                                                       |
| `parseProposals accepts a 16-candidate response`                                                  | Lock the new lower bound from the LLM's perspective (soft target enforced by tool schema).                                                     |
| `parseProposals rejects fewer than 10 candidates`                                                 | Lock the new hard floor (was 5).                                                                                                               |
| `synthesiseReport tags each candidate with usability`                                             | Trust-but-verify path computes the flag based on TLD statuses, regardless of what the LLM emitted.                                             |
| `synthesiseReport overwrites LLM-emitted usability when it disagrees with TLD status`             | Defence-in-depth: same pattern as the risk/TLD-status clamps already in place.                                                                 |
| `synthesiseReport sets tightNamespaceNote when usable count < 6`                                  | Trigger fires on engineered low-availability fixture.                                                                                          |
| `synthesiseReport sets tightNamespaceNote to null when usable count ≥ 6`                          | Trigger does NOT fire on a healthy report.                                                                                                     |
| `synthesiseReport excludes 'considered' candidates from topPicks`                                 | Auto-fix runs after the trust-but-verify loop with the new wider unusable definition.                                                          |
| `synthesiseReport returns fewer than 3 topPicks when fewer than 3 candidates are usable`          | Tight-namespace fallback.                                                                                                                      |
| `validateReportInvariants treats 'considered' (not just 'all TLDs taken') as the unusable bucket` | New wider definition; existing auto-fix logs (`auto_fix_unusable_prefix`, `auto_fix_ranking`, `auto_fix_toppicks`) continue to fire correctly. |
| `Candidate `usability` falls back from TLDs when missing` (UI rendering test)                     | Backward compat with R2-stored pre-curation reports.                                                                                           |
| `FullReport renders considered candidates inside a collapsible <details>`                         | UI integration test.                                                                                                                           |
| `ReportPdfDocument renders both sections always-visible`                                          | PDF doesn't collapse.                                                                                                                          |
| `email.ts renders only usable candidates with a count of considered ones`                         | Email body brevity.                                                                                                                            |

## Risks and mitigations

| Risk                                                                                                            | Mitigation                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer reads "Considered" as a weak section and discards what's there entirely, missing valid backup options  | Section header copy: `Also considered (N names with no available domain at this time)`. Explanatory not apologetic. Default closed but easily expandable.                    |
| Considered section grows so large in tight namespaces (e.g. 14 of 20) that the report feels mostly empty up top | The `tightNamespaceNote` explicitly addresses this and points at the considered set as the next-best path. UX copy is the lever.                                             |
| `MIN_USABLE_FOR_HEALTHY_REPORT = 6` is gut-set with no production data                                          | Add `event: 'curation_computed'` log; ship; observe the distribution of usable counts across real reports; tune. Treat 6 as a starting point, not a finalised value.         |
| Old R2-stored reports break the new UI when re-loaded                                                           | Render-side fallback computes `usability` from TLDs when the field is missing. Verified in tests.                                                                            |
| Schema additions break Inngest job replay if events have old shapes                                             | Both new fields are optional. Replays don't fail.                                                                                                                            |
| LLM concentrates on one style and produces 18 of 20 invented names                                              | `validateStyleDistribution` already warns on style-mix drift. No new mitigation needed.                                                                                      |
| `synthesise-report` exceeds 16000 max_tokens with 20 verbose rationales + new fields                            | Bump to 20000 if observed; same playbook as the 6000 → 12000 bump in the report-quality work.                                                                                |
| LLM-emitted `usability` disagrees with the server-computed value                                                | Server-side computation is authoritative — overwrites the LLM's output the same way the risk and TLD clamps do today. Logged via `auto_fix_usability_*` event for telemetry. |

## Out of scope (deferred)

- **Two-phase Double Diamond pipeline** (Discover → Define call, then Develop → Deliver call) — revisit when "explicit strategic directions" becomes a customer-facing surface.
- **Per-direction labelling** in the candidates output — orthogonal to the curation problem.
- **Adaptive candidate count** based on apparent namespace pressure — pre-judging a brief is hard; ship the fixed range first and tune later.
- **A/B testing curation vs screening** — interesting question but premature pre-launch.
- **Trademark-risk-driven curation** (e.g. promote `usable` only if low or moderate risk) — current proposal uses domain availability as the sole curation lever. Trademark risk is shown per-candidate; the customer factors it in.

## Implementation handoff

After user review of this spec, invoke the `superpowers:writing-plans` skill to produce the TDD-style implementation plan.
