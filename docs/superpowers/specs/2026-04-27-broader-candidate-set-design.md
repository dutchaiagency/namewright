# Broader Candidate Set — Design Spec

**Date:** 2026-04-27
**Status:** Drafted; pending user review
**Replaces:** the deferred regeneration-loop work flagged in `docs/superpowers/plans/2026-04-26-report-quality-fixes.md` § Future Work.

## Problem

After the report-quality work (Phases 1 + 2, merged 2026-04-27), the pipeline now produces confident verdicts (`taken` / `available` / `for_sale`) instead of wishy-washy `likely taken` / `uncertain`. But a deeper customer-confidence issue remains: when the LLM generates 8-12 candidates for a contested namespace (e.g. brand-naming tools, AI products), often only 3-6 land on confidently-available `.com` domains. The customer pays $19, sees 6+ candidates with all TLDs taken, and feels the report is weak — even though the data is now correct.

## Goal

Increase the expected number of candidates with at least one confidently-available TLD in every report, without adding new pipeline phases or customer-visible complexity.

## Decision

**Bump the candidate generation range from 8-12 to 16-20.** Add a one-liner check after synthesise: if fewer than 30% of final candidates have any TLD with status `'available'`, prepend a candid "tight namespace" note to the report's `recommendation` field.

Explicitly **not** doing:

- Two-round regeneration loop (considered, rejected as more complex and slower than upfront breadth)
- Double Diamond two-phase pipeline (Discover→Define call, then Develop→Deliver call) — overkill for the problem size; revisit later if "diversity of strategic directions" becomes a customer-facing feature
- Changes to Inngest steps, SSE phase events, or UI rendering — none required by this design

## Why this works

Empirically (2026-04-27 smoke), about 50% of LLM-generated candidates in a typical brief have an available `.com` after Phase 1 + 2 fixes are in place. Going from 12 generated to 20 generated lifts the expected count of `.com`-available candidates from ~6 to ~10, with low variance. The customer goes from "6 strong options" to "10 strong options" without any structural pipeline change.

For the tail case (genuinely tight namespace where even 20 yields fewer than 6 available), the customer gets a candid product note rather than a silent weak report. That's better customer experience than rolling further LLM calls without telling them why.

## Scope

### Code changes

| File                                                                      | Change                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/anthropic.ts:791-818` `GENERATE_CANDIDATES_PROMPT`               | Replace `Generate 8-12 brand name candidates` with `Generate 16-20 brand name candidates`. Update the closing line `Return 8-12 items` to `Return 16-20 items`.                                                                                                                                                                    |
| `src/lib/anthropic.ts:889-890` `record_candidates` tool schema            | Replace `minItems: 8, maxItems: 12` with `minItems: 16, maxItems: 20`.                                                                                                                                                                                                                                                             |
| `src/lib/anthropic.ts:1091` `synthesiseReport` `max_tokens`               | Bump from `12000` to `16000`. With 20 candidates and Phase 2 fields (scores, mechanism, triadLabel) the output tokens scale roughly 1.6×; current `12000` could clip at the upper end.                                                                                                                                             |
| `src/lib/anthropic.ts` end of `generateReport` (after synthesise returns) | Compute `usableCount = report.candidates.filter(c => Object.values(c.domains.tlds).includes('available')).length`. If `usableCount / report.candidates.length < 0.3`, prepend a fixed "tight namespace" note to `report.recommendation`. Emit `logger.info({ usableCount, total, event: 'tight_namespace_note_prepended' }, ...)`. |
| `src/lib/anthropic.ts:1023` `validateStyleDistribution`                   | No change required — the 25% style-floor scales with candidate count automatically.                                                                                                                                                                                                                                                |
| Tests in `src/__tests__/lib/anthropic.test.ts` that assume 8-12 range     | Update fixtures to provide 16-20 candidate counts.                                                                                                                                                                                                                                                                                 |

### The "tight namespace" note

Fixed copy, prepended to `report.recommendation`:

> This category is crowded — most short, available .com domains in this space are already registered. The strongest candidates below pair with .io / .co or with marketplace-listed .com options. Consider broadening your constraints (longer names, less-common phonetics) or accepting an alternate TLD for your primary domain.

Reasons for fixed copy rather than LLM-generated:

- The LLM doesn't know its own context-pressure honestly; the _server_ knows because it has the verified statuses.
- Single, well-tested string is easier to validate and translate later.
- Customer trust: same wording every time the trigger fires, predictable.

### Cost / latency impact

| Step                                | Today              | After change              | Δ                                   |
| ----------------------------------- | ------------------ | ------------------------- | ----------------------------------- |
| `generate-candidates` LLM call      | ~$0.030 (12 cands) | ~$0.045 (20 cands)        | +$0.015                             |
| Signa trademark searches            | 12 × per-call      | 20 × per-call             | scales linearly with provider price |
| DNS+RDAP probes                     | 24 (12 × 2 TLDs)   | 40 (20 × 2 TLDs)          | free, ~5s added                     |
| `synthesise-report` LLM call        | ~$0.130            | ~$0.190 (40% more tokens) | +$0.060                             |
| **Total worst-case Anthropic cost** | ~$0.16             | ~$0.22                    | +$0.06                              |
| **Total wall-clock latency**        | ~80s               | ~95s                      | +~15s                               |

Cost-acceptable at the $19 price point. Latency stays well under the 90-second target advertised in the marketing copy (`README.md` and the landing page).

### Backward compatibility

- `ReportData.candidates` is already `Array<...>` with no fixed-length consumer; UI components iterate, no count assumption.
- `validateReportData` doesn't enforce a candidate-count range.
- Persisted reports in R2 stay valid — no schema migration.
- `parseProposals` already validates `parsed.length < 5` minimum; 16+ comfortably exceeds it.

## Testing

| Test                                                                                              | Purpose                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseProposals accepts a 20-candidate response`                                                  | Lock the new upper bound — `parseProposals` does not truncate or reject.                                                                                         |
| `parseProposals accepts a 16-candidate response`                                                  | Lock the new lower bound from the LLM's perspective — soft target, the tool schema's `minItems: 16` enforces it.                                                 |
| `parseProposals existing 5-floor still rejects fewer than 5`                                      | Hard-floor stays unchanged so a stochastic LLM returning 6-10 doesn't 502 the user mid-pipeline. The tool-schema `minItems: 16` carries the soft target instead. |
| `synthesiseReport prepends tight namespace note when <30% usable`                                 | Trigger fires with engineered low-availability fixture.                                                                                                          |
| `synthesiseReport leaves recommendation untouched when ≥30% usable`                               | Trigger does NOT fire on a healthy report.                                                                                                                       |
| `synthesiseReport prepends note exactly once even if recommendation already starts with the note` | Idempotency on re-runs (e.g. cached + reprocessed).                                                                                                              |
| Existing `validateStyleDistribution` test for "Serious / technical"                               | Verify it still functions with 16-20 candidates (no change expected, but covered).                                                                               |

## Risks and mitigations

| Risk                                                                                  | Mitigation                                                                                                                                                           |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LLM ignores the new `minItems: 16` and returns fewer candidates                       | `parseProposals` already throws on `parsed.length < 5`; will throw with a clearer error if fewer than 16 land. Synthesise will fail loud, not silent.                |
| 20 candidates × Signa = quota pressure on the optional Signa API                      | Signa is gracefully optional (no key → `risk: 'uncertain'`). The Phase 1 trust-but-verify clamps still keep the per-candidate output sane even if Signa rate-limits. |
| `synthesise-report` output exceeds new 16000 max_tokens with 20 verbose rationales    | If observed in production, bump again. The current 12000 was set after the same kind of hands-on observation; same playbook applies.                                 |
| The LLM concentrates on one style and produces 18 of 20 invented names                | `validateStyleDistribution` already warns when style mix departs from the personality's preferred set; that telemetry stays in place.                                |
| Customer perceives "tight namespace" note as the report being weak rather than candid | Copy is constructive — points at concrete actions (broaden constraints, alternate TLDs, marketplaces). Tested wording will be reviewed at implementation time.       |

## Out of scope (deferred)

- Two-phase Double Diamond pipeline (Discover→Define + Develop→Deliver) — revisit if and when "explicit strategic directions" becomes a product surface customers see.
- Regeneration loop with feedback-as-context — the original idea, now superseded by upfront breadth.
- Per-direction labelling in the candidates output — would unlock customer-facing "We considered N directions" feature; orthogonal to availability problem.
- Adaptive candidate count based on the brief's apparent namespace pressure — pre-judging a brief's space is hard and probably premature optimization.

## Implementation handoff

After user review of this spec, invoke the `superpowers:writing-plans` skill to produce the TDD-style implementation plan.
