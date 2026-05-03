# Security Model

This document describes the security design decisions in Namewright. It is intended for contributors and security reviewers, not end-users.

## Authentication

### Single-report session (post-Stripe, 7 days)

After a successful payment, Stripe redirects the browser to `/api/auth` with a one-time nonce. The route:

1. Calls `peekAuthNonce(stripeSessionId, nonce)` to confirm the nonce matches without deleting it (so Stripe/R2 failures remain retryable).
2. Verifies Stripe `payment_status === 'paid'` against the live Stripe API.
3. After R2 confirms the report exists, calls `consumeAuthNonce` — **atomic** via `kv.getdel`, before any Postgres ownership sync or cookie issuance, so concurrent replay losers receive `403` without mutating `ReportRecord`.
4. If the buyer is signed in as a user, synchronously maps `ReportRecord` ownership in Postgres (otherwise skips DB writes).
5. Issues an HS256 JWT (`SESSION_SECRET` ≥ 32 bytes) with `reportId` and `paid: true`, 7-day expiry, in an `HttpOnly; Secure; SameSite=Lax` cookie when minting a single-report session.

### Multi-report session via magic link (30 days)

Returning customers who want access to all past purchases use a passwordless email flow:

1. `POST /api/auth/magic-link { email }` looks up the user in Postgres. If the user does not exist, the endpoint returns `{ success: true }` with no action — **no enumeration signal**.
2. A 128-bit UUID token is generated and stored in KV with a 15-minute TTL.
3. The customer clicks the link; `GET /api/auth/verify?token=…` calls `consumeMagicLink(token)` — **atomic** via `kv.getdel`. The token is read and deleted in a single round-trip, so a second request for the same token is immediately rejected rather than succeeding in a race window.
4. On success, an HS256 JWT with `userId` is issued, 30-day expiry, same cookie flags.

### Why `peekAuthNonce` plus `consumeAuthNonce`

Stripe success URLs must stay retryable through Stripe/R2 hiccups, so the route **peeks** with `kv.get` before paid verification. **Single-use** is enforced by `consumeAuthNonce` (`kv.getdel`) after paid+R2 succeed and **before** ownership DB writes or the cookie, so losers cannot attach the report to the wrong account. A DB error after consume burns the nonce (rare); that trade-off avoids cross-session ownership races. The read-then-delete pattern (`get` → conditional `del`) would not be atomic for the final consume step — two concurrent requests could both pass a plain read before either deletes — so `getdel` collapses read+delete for that step. Magic-link tokens use the same atomic pattern via `consumeMagicLink`.

## Preview link privacy

`GET /api/preview?report_id=<uuid>` is intentionally unauthenticated. It is the pre-payment teaser that all visitors see after a report is generated. The response exposes:

- `summary` — the one-line brief echo
- `preview` — first 3 candidate **names** only (no trademark notes, no domain breakdown, no full rationale)
- `totalCount` — number of candidates

Sensitive data is withheld until after payment. The `reportId` is a UUIDv4 (122 bits of entropy), making brute-force enumeration infeasible (~5 × 10³⁶ possible values at any realistic request rate). Rate limiting is applied by the proxy middleware (`src/proxy.ts`).

## Webhook signature verification

Every request to `POST /api/webhook` passes through `stripe.webhooks.constructEvent(body, sig, secret)` before any business logic runs. If the signature is invalid, the handler returns 400 and pages Slack. The raw request body is read as text before any JSON parsing to preserve the byte-exact payload Stripe signed.

## Session secrets

- `SESSION_SECRET` must be ≥ 32 bytes (enforced by `validateEnv`).
- JWTs are signed with HS256. The secret is never logged or included in responses.
- Cookies are `HttpOnly`, `Secure`, and `SameSite=Lax`. They are not accessible to JavaScript on the page.

## Dependency validation

`validateEnv()` is called at the top of every API route handler (not at module scope, to avoid build-time failures). Missing required variables throw an error before any business logic runs, surfacing misconfiguration as a hard failure rather than a silent wrong behaviour.
