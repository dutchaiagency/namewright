# Namewright — Product Requirements Document

**Status:** Strategic Repositioning (v2) — 2026-04-28
**Last updated:** 2026-04-28
**Owner:** Michael (solo founder)
**Source of truth for:** product scope, target user, success criteria, what we will and won't build

This PRD reflects the v2 strategic repositioning of Namewright from "AI name generator" to "naming decision report." For implementation sequencing, see `docs/ROADMAP.md`. For system internals, see `docs/ARCHITECTURE.md`. For engineering conventions, see `CLAUDE.md` and `AGENTS.md`.

---

## 1. One-liner

A $19 naming decision report for solo founders pre-incorporation. Bring your name candidates — or start from scratch — and get a structured comparison report with Brand Potential scoring, Commitment Readiness scoring, and clear Best Balanced / Safest / Boldest / Avoid recommendations, combining preliminary trademark signals and domain strength analysis, in under 90 seconds. **Preliminary screening — not legal clearance.**

**Product category:** Naming decision report. Not an AI name generator, not a domain checker, not brand strategy.

**Tagline (v2):** _"Choose the right name before you commit."_

Previous tagline _"Name your brand. Before you commit."_ was retired 2026-04-25 for the overclaim fix; the v2 tagline foregrounds the decision, not just the timing.

---

## 2. Problem

### V1 framing (still accurate, now incomplete)

Solo founders picking a name before incorporation were doing a manual "4-tab shuffle" — ChatGPT for ideas → Google to sanity check → USPTO TESS for trademark conflicts → WHOIS for domain availability. Slow, repetitive, and unreliable. Namewright collapsed this into one 90-second flow.

### V2 framing — why the pivot

AI made name generation abundant. Founders rarely struggle because they have no name ideas. They struggle because they have too many uncertain options and no structured way to compare them.

The real question has shifted:

> **Old question:** "What are some names for my product?"
> **Real question:** "Which of these names is actually worth committing to — and which ones should I avoid?"

The typical founder arrives with:

- Names from ChatGPT
- Names from friends
- Names from browsing competitors
- Available domains that still feel weak
- Good-sounding names that might be generic or risky
- Several "almost good" names with no clear winner

The current workflow is fragmented: ChatGPT for ideas, Google for sanity checks, domain checker for availability, trademark search for risk, spreadsheet for comparison, gut feel for the final decision. This creates decision fatigue and false confidence.

A domain checker says a name is available. A name generator gives fifty more options. Neither tells the founder which name to choose.

Namewright v2 closes this gap: structured comparison of the founder's existing name candidates, enriched with generated alternatives, screened against domain and preliminary trademark signals, and delivered as a ranked decision report with clear trade-off explanations.

---

## 3. Target user

**Primary ICP:** Technical solo founders, indie hackers, micro-SaaS builders, AI-tool builders, and developer-tool founders who are **choosing between name candidates** before incorporation, domain purchase, or public launch.

This ICP is attractive because they:

- Already use ChatGPT and domain checkers but still feel uncertain
- Understand domains, TLDs, and naming constraints
- Move quickly and want to avoid spending days on naming
- Often have 2–5 rough name ideas but cannot decide which to pursue
- Are comfortable paying $19–$49 for a useful one-shot decision tool
- Do not yet need a full branding agency or trademark attorney
- Prefer structured, analytical output over vague branding advice

**Secondary ICP:** Repeat builders, startup studio operators, side-project founders, and early-stage PMs naming internal tools, MVPs, or new ventures.

**Not targeting:**

- Founders who have zero name ideas (they can still use Namewright — the product will generate starting candidates — but the primary value prop is decision-making, not generation)
- Restaurants, cafes, clinics, salons, or local businesses requiring local-market brand strategy
- Founders who need logos, visual identity, positioning, messaging, or brand guidelines
- Enterprises or legal teams needing formal trademark clearance
- Post-incorporation businesses needing rebranding strategy

---

## 4. Jobs to be done

**Primary JTBD:**

> When I am close to launching a product or company but feel uncertain about the name, I want a structured decision report that compares my options, screens obvious risks, and recommends which names are worth pursuing — so I can confidently buy a domain, incorporate, or continue building without second-guessing myself.

**Supporting JTBDs:**

| Label                | When                                                             | I want                                               | So I can                                                     |
| -------------------- | ---------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| Stuck founder        | I've spent hours on ChatGPT and still feel uncertain             | An independent structured comparison                 | Stop circling and make a decision                            |
| Too many options     | I have several possible names but can't tell which is strongest  | A ranked decision matrix with trade-off explanations | Choose based on analysis, not gut feel                       |
| Risk-aware           | I like a name but worry it may be unavailable, generic, or risky | A preliminary screening report                       | Know whether to proceed, reject, or seek professional review |
| Fast-moving builder  | I'm ready to build but naming is blocking me                     | A decision-ready shortlist                           | Buy a domain and move forward today                          |
| Serious solo founder | I can't justify a branding agency or trademark attorney yet      | A practical first-pass decision report               | Narrow my options before spending serious money              |

**Anti-jobs (we are not these):**

- Help me figure out what to build
- Help me articulate my positioning or target customer
- Tell me which name is legally cleared to use
- Generate my logo, brand identity, or messaging
- File my trademark for me

---

## 5. Functional scope

### 5.1 Current state (Phase 1 & 2a — shipped)

| Surface             | Behaviour                                                                                                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Intake form**     | Description (free-text), personality (5 chips), geography (5 chips), constraints (free-text), TLD selection, Company vs Product context toggle                                                                                                                          |
| **Free preview**    | 3 candidates, no trademark notes, no domain status — designed for trust + FOMO before paywall                                                                                                                                                                           |
| **Paid report**     | 8–12 candidates with: style, rationale, linguistic mechanism, 6-dimension scoring matrix, trademark risk + notes, granular domain confidence matrix (DNS/RDAP/Registrar), Decision Triad (Safe Bet / Bold Move / Best All-Rounder), Filtered candidates (Proof of Work) |
| **PDF export**      | Server-side render via `@react-pdf/renderer` inside Inngest job, stored in R2; auth-gated download at `/api/report/[id]/pdf`                                                                                                                                            |
| **Email-me-a-copy** | Optional at paywall via Resend                                                                                                                                                                                                                                          |
| **Pricing**         | $19 one-shot, Stripe Checkout, JWT-cookie auth post-payment, permanent R2 storage (JSON + PDF), magic-link `/my-reports` history                                                                                                                                        |

**Critical gap vs v2 positioning:** The intake form has no field for user-provided candidate names. The entire flow generates names from scratch. This is the single most important functional gap to close.

### 5.2 Pivot targets (Phase 3 — next work)

| Change                            | Description                                                                                                                                                                                                                                                                                                                                                         | Priority        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **User-provided candidate names** | Add candidate name input to intake form (encourage ≥3, but optional); update generation prompt to evaluate founder-provided names first, then generate alternatives                                                                                                                                                                                                 | P0              |
| **Candidate provenance**          | Add `source: 'user_provided' \| 'generated'` field to candidate schema; surface in report so founders can see their own names evaluated                                                                                                                                                                                                                             | P0              |
| **Copy/positioning changes**      | Homepage hero, CTA copy, intake form framing, report header labels (rename "Safe Bet/Bold Move/Best All-Rounder" to "Safest/Boldest/Best Balanced")                                                                                                                                                                                                                 | P0 — no backend |
| **Two-layer scoring model**       | Restructure 6 flat scores into Brand Potential Score (Strategic Fit 25%, Distinctiveness 20%, Memorability 20%, Clarity 15%, Pronunciation & Spelling 10%, Expansion Flexibility 10%) and Commitment Readiness Score (Domain Strength 30%, Preliminary Trademark Signal 30%, Competitor Similarity 15%, Category Confusion 10%, Practical Next-Step Confidence 15%) | P1              |
| **Domain Strength 1–5 scale**     | Implement explicit 1–5 scale with cap rules (e.g. direct competitor owns .com → cap at 2; only obscure TLDs available → cap at 2) in `validateReportData`, not LLM-trusted                                                                                                                                                                                          | P1              |
| **Trademark Signal 1–5 scale**    | Implement explicit 1–5 scale (5 = no obvious conflict, 1 = strong conflict signal) in report output                                                                                                                                                                                                                                                                 | P1              |
| **Red flag overrides**            | Extend `validateReportData`: a name cannot be Best Balanced Choice if trademark risk is high, domain strength is poor, or strategic fit is weak — regardless of composite score                                                                                                                                                                                     | P1              |
| **Decision matrix UI**            | New comparison table showing all candidates across both composite scores and key dimensions                                                                                                                                                                                                                                                                         | P2              |
| **Report structure overhaul**     | Executive recommendation → Decision matrix → Candidate deep dives → Avoid list → Domain matrix → Risk notes → Next steps                                                                                                                                                                                                                                            | P2              |

### 5.3 Quality guardrails (unchanged, still apply)

See `CLAUDE.md` "Accuracy guardrails":

- `validateReportData` — field-level shape + cross-cutting invariants + auto-fix ranking violations
- `validateGroundedMarks` — detects LLM hallucinating trademark citations
- Homoglyph rejection (Cyrillic / Greek / full-width) with single retry
- Cross-source coverage notes when a check is unavailable
- `callWithRateLimitRetry` — single retry on Anthropic 429

---

## 6. Non-goals (out of scope by design, not deferred)

These remain permanently out of scope — not gated on signal, not a future tier, not a "Brand Kit":

- Brand positioning statement generation
- Target audience persona creation
- Messaging pillars / tone-of-voice framework
- Taglines / slogans / copywriting
- Visual identity (colors, typography, logo)
- Go-to-market strategy
- Logo design / brand guidelines PDF
- Trademark registration or legal filing
- Subscription model

The wedge is **pre-commitment decision support**: compare name candidates, screen obvious domain and trademark concerns, recommend. Not **post-commitment brand building** (positioning + messaging + identity), not legal clearance, and not name generation as a standalone value.

If customer signal overwhelms this boundary, build a **separate product** with its own positioning — not a feature expansion under the Namewright brand.

---

## 7. Pricing

| Tier                           | Price | Status               | Includes                                                                                                                                                                                                          |
| ------------------------------ | ----- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Free preview                   | $0    | Shipped              | Top 3 candidates, basic decision roles, one-line reasons, partial matrix teaser                                                                                                                                   |
| Standard                       | $19   | Shipped              | Full decision report: evaluated candidates (including founder-provided), decision matrix, Brand Potential + Commitment Readiness scores, domain matrix, preliminary trademark signals, PDF, email copy            |
| Premium "Deeper Due Diligence" | $49   | Gated on signal only | Standard + more jurisdictions, deeper domain alternatives, more competitor checks. Build only if ≥30 paid reports AND (≥30% of paid users at week 4 explicitly request it OR ≥5 explicit $49 willingness-to-pay). |

No subscription. No logo/brand kit add-on.

---

## 8. Decision framework

### Brand Potential Score

Measures whether the name is strong as a brand.

| Dimension                | Weight | Description                                        |
| ------------------------ | ------ | -------------------------------------------------- |
| Strategic Fit            | 25%    | Fit with product, category, customer, ambition     |
| Distinctiveness          | 20%    | Ability to stand apart from generic/category names |
| Memorability             | 20%    | Ease of recall                                     |
| Clarity                  | 15%    | Correct signal without confusion                   |
| Pronunciation & Spelling | 10%    | Ease of saying, typing, sharing                    |
| Expansion Flexibility    | 10%    | Ability to grow beyond initial use case            |

### Commitment Readiness Score

Measures whether the founder can responsibly move forward.

| Dimension                      | Weight | Description                                               |
| ------------------------------ | ------ | --------------------------------------------------------- |
| Domain Strength                | 30%    | Credible, low-confusion domain path (1–5 scale, see §8.1) |
| Preliminary Trademark Signal   | 30%    | Obvious risk or conflict indicators (1–5 scale, see §8.2) |
| Competitor Similarity          | 15%    | Similarity to known players or category names             |
| Category Confusion             | 10%    | Risk that users misunderstand what the product is         |
| Practical Next-Step Confidence | 15%    | Whether the path forward is clear                         |

### Decision roles

Each report assigns names into roles:

| Role                 | Meaning                                                         |
| -------------------- | --------------------------------------------------------------- |
| Best Balanced Choice | Best trade-off between brand potential and commitment readiness |
| Safest Choice        | Lower-risk, clearer, more practical option                      |
| Boldest Choice       | Most memorable/distinctive, with trade-offs explicitly stated   |
| Avoid                | Too weak, risky, generic, or confusing to pursue                |

### Red flag overrides

Numerical scoring is not sufficient — some issues override the composite score. A name **cannot** be Best Balanced Choice if any of:

- Preliminary Trademark Signal is high-risk
- Domain Strength is poor (1–2)
- Strategic Fit is weak
- Pronunciation/Spelling is weak
- It is highly similar to a direct competitor
- It contains a famous mark or protected term
- It creates strong category confusion

These overrides are enforced in `validateReportData`, not trusted from LLM output.

### 8.1 Domain Strength scale

| Score | Meaning                                                               |
| ----- | --------------------------------------------------------------------- |
| 5     | Exact primary TLD available at normal price, with strong alternatives |
| 4     | Strong TLD available; primary unavailable but not concerning          |
| 3     | Credible workaround exists, some leakage/confusion risk               |
| 2     | Only weak alternatives available or primary TLD creates concern       |
| 1     | No credible domain path or direct competitor owns the primary domain  |

Cap rules (enforced in `validateReportData`):

- Exact .com taken by a direct competitor → cap at 2
- Only obscure TLDs available → cap at 2
- Primary TLD premium-priced beyond early-founder budget → cap at 3
- Sources disagree → reduce confidence score

### 8.2 Preliminary Trademark Signal scale

| Score | Meaning                                                        |
| ----- | -------------------------------------------------------------- |
| 5     | No obvious conflicting signal found in checked sources         |
| 4     | Low concern; manual review still recommended                   |
| 3     | Some similarity or weak signal; proceed cautiously             |
| 2     | Concerning similarity or category overlap                      |
| 1     | Strong conflict signal; avoid or seek legal review immediately |

Language the report **can** use: "preliminary risk appears low", "possible similarity found", "requires manual review", "search coverage was limited", "review with a trademark professional before use."

Language the report must **never** use: "legally safe", "trademark cleared", "available to own", "defensible", "approved", "guaranteed."

---

## 9. Success metrics

**Primary metric — decision-usefulness rate:**

> _"Did this report help you identify at least one name you would seriously consider?"_
> Target: Yes ≥50%. Yes or Maybe ≥75%.

**Post-launch metrics:**

| Metric                             | Target     | Measurement                              |
| ---------------------------------- | ---------- | ---------------------------------------- |
| Decision-usefulness rate           | ≥50% "yes" | One-click post-report survey             |
| Free → paid conversion             | >5%        | Stripe vs total free preview generations |
| Report completion rate             | >90%       | Pipeline success rate                    |
| Time to report                     | p95 <90s   | Server-timed                             |
| Refund rate                        | <5%        | Stripe                                   |
| Cost per report (excl. Stripe)     | <$0.50     | `cost.ts` telemetry                      |
| Total variable cost (incl. Stripe) | <$2.00     | Stripe + cost.ts                         |

**Learning metrics (track from launch):**

- Did user provide their own candidate names?
- How many candidate names did they provide?
- Did user's final choice come from their own names or generated alternatives?
- Which report section did they value most?
- Did they download the PDF?
- Did they request deeper review or legal help?

**Tier 2 signal trigger:** ≥30 paid reports AND (≥30% want deeper checks OR ≥5 explicit $49 willingness-to-pay expressions). Default without signal: do not build.

---

## 10. Risks & assumptions

**New assumptions (testable post-launch):**

1. Founders will pay $19 for a decision report, not just for name generation. _Falsified if users say "ChatGPT can do this" or only value the generated names._
2. Accepting user-provided candidate names is the core value driver. _Falsified if users skip the candidate name field and rely entirely on generated alternatives._
3. The two-layer scoring model (Brand Potential + Commitment Readiness) is clearer than a 6-dimension flat score. _Falsified if users ignore the scores and only read the recommendation text._
4. The wedge holds without expanding into positioning/messaging. _Falsified if a meaningful share of paid customers ask for brand strategy guidance._

**Infrastructure risks (unchanged):**

- Anthropic credit exhaustion / cost spike → `cost.ts` telemetry + Slack alerts; falls back to "uncertain" not 502
- Signa / EUIPO / WhoisJSON quota exhaustion → graceful degradation per source; coverage notes surface "check unavailable"
- Customer-claimed missed conflict → disclaimer + refund SOP (see §11 Q2)
- Webhook race → daily `stripe-reconcile` cron + email-me-a-copy backstop

---

## 11. Open questions

**Blocking before v2 work starts:**

1. **Main flow UX — "evaluate my names" vs "generate names."** The pivot makes user-provided names the primary input, but the UX must still work for founders with zero candidates. Decision: is the candidate name field required (min 1), advisory (encourage ≥3 but allow 0), or fully optional with generation as fallback? This determines intake form validation and prompt architecture.

2. **Minimum candidate count.** If the user has no names, does the product generate starting candidates and frame them as "here are 3 to compare — add your own or proceed with these"? Needs a UX decision before the intake form is rebuilt.

3. **Free preview structure.** Current: 1 fully unlocked candidate, rest blurred. New PRD suggests: top 3 with decision roles + partial matrix teaser. Showing 3 reduces paywall incentive. A/B test before committing; do not change as an assumption.

4. **Scoring weights.** Brand Potential (25/20/20/15/10/10) and Commitment Readiness (30/30/15/10/15) are v1 hypotheses. Treat as defaults; expose transparently in the report; recalibrate against decision-usefulness rate after 100+ reports.

5. **Public sample report.** Must demonstrate the new decision-report positioning (comparison table, decision roles, trade-off explanations, avoid list) — not the old "here are 12 generated names" framing. Build the new report structure first, then create the sample.

**Already resolved:**

- ~~Counsel review~~ — resolved 2026-04-25, not engaging at this stage
- ~~Tagline~~ — resolved 2026-04-28: v2 tagline "Choose the right name before you commit."
- ~~Report TTL~~ — resolved 2026-04-25: 7 days

**Still open (pre-launch):**

- **Refund SOP** — manual via Stripe dashboard; criteria and decision tree need documenting in `docs/REFUND_POLICY.md` before launch
- **First-traffic plan** — channel plan documented in `docs/LAUNCH_PLAN.md`; update post drafts to reflect new positioning before posting

---

## 12. Legal and trust language

Every customer-facing surface must include a clear disclaimer.

**Full version:**

> Namewright provides preliminary naming, domain, and trademark-risk signals to support founder decision-making. It does not provide legal advice or trademark clearance. Before committing to a name, registering a business, or filing a trademark, consult a qualified professional.

**Short version (inline):**

> Preliminary screening only. Not legal advice. Not trademark clearance.

Language to **never** use: "verified trademark risk", "defensible name", "own it", "legally safe", "cleared", "approved."

---

## 13. Out of scope for this PRD

- Implementation sequencing → `docs/ROADMAP.md`
- System architecture → `docs/ARCHITECTURE.md`
- Engineering conventions → `CLAUDE.md`
- Specific past audits → `README.md` "Internal audits"
- Detailed pipeline mechanics → `docs/superpowers/specs/2026-04-22-agent-pipeline-design.md`
