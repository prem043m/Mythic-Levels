# API Contract and Frontend Feature Map

**Status:** Draft for approval · **Owner:** Prem · **Date:** 2026-11-28
**Depends on:** BACKEND_ALGORITHMS_SPEC.md (ALG-10, ALG-13), COMPLETION_ROADMAP.md (A-R3, A-R2b)

## 1. Why this document exists

Checkpoint B passed (532 tests, 28 proofs), but live testing still shows gaps. The cause is structural: the API today is auth, a whole-state save (`PUT /api/save`), the coach and commitments. **There is no server command that evaluates a stage or pays a reward.** The client computes rewards and the server stores the result. Every "the backend should decide" request (semantic scoring, tamper-proof XP, ritual timing) needs new endpoints, and every endpoint needs a visible place in the app.

Evidence from the latest test, stated carefully:
- `POST /api/semantic` is **not in the endpoint list**. The routes the repo reports are `POST /api/semantic-analysis` (developer lab) and `POST /api/semantic-advisory` (B7). The test hit a route that does not exist as a public feature.
- The `401 {"error":"unauthorized"}` came from sending the literal text `<YOUR_TOKEN>`. It proves the auth guard works. It does not prove why the in-app notice said `SEMANTIC_UNAVAILABLE`.
- The grep for `SEMANTIC_UNAVAILABLE` under `server/` found nothing, so the code is in the client. The in-app notice is the B7 exception system working, but it is **too generic**: it cannot tell "no API key", "setting off", "session expired", "timeout" and "provider error" apart. Section 5 fixes that.
- Any analysis that names "embedding" or "index" errors is guesswork. This app has no embedding index.

## 2. Contract rules (apply to every endpoint)

1. **Error envelope:** `{ "error": { "code": "STABLE_CODE", "message": "authored, neutral text", "requestId": "..." } }`. Today some errors are a flat `{"error":"unauthorized"}`. Keep the old string readable during migration, then move all routes to the envelope.
2. **Request id:** the server generates one per request, returns it in `X-Request-Id`, and logs it. The UI shows it only in Diagnostics.
3. **Idempotency:** every command that changes progression takes an `Idempotency-Key` header. Same key and same body returns the stored result. Same key and a different body returns `409 IDEMPOTENCY_CONFLICT` (the commitments module raises `idempotency-conflict` internally; the response envelope uses this uppercase code).
4. **Access levels:** `public`, `bearer`, `verified-bearer` as today. Progression commands are `verified-bearer`.
5. **Rate limits:** per account and per route, with `429 RATE_LIMITED` and `Retry-After`. Semantic calls also have a per-account daily cap.
6. **No player text in logs or in new tables.** Note: the existing save blob already contains reflections and drafts (`PUT /api/save` sends `state` with raw text). That is stored today. The "no text" rule applies to new evaluation rows, logs and the exception ring buffer.
7. **Manifest as a contract:** `GET /api` returns the endpoint list you pasted. A test (P-API-01) fails if a route exists that is not in the manifest, or a manifest route has no client wrapper and no proof.

## 3. Existing endpoints and where they show up (agent must verify each row first)

The "App feature" column is the intended user-facing home. The agent's first job (WP-API1) is to report which of these already exist, are partial, or are missing. Do not assume.

| Endpoint | App feature (user friendly) | Notes |
|---|---|---|
| `GET /api/health` | Connection indicator ("Connected" / "Working offline") and a Diagnostics row | Drives the offline banner. Never blocks play |
| `POST /api/auth/register`, `login` | Sign up and sign in screens with inline field errors | Neutral errors, no account enumeration |
| `POST /api/auth/verify`, `verify-otp`, `resend`, `email` | "Verify your email" banner with Resend, Enter code, Change email | Banner shows until verified; verified-only features explain why they are locked |
| `POST /api/auth/forgot`, `reset` | "Forgot password" flow | Same message whether or not the email exists |
| `POST /api/auth/logout`, `GET /api/me` | Account menu with name, email, verified state, Sign out | |
| `GET /api/save`, `PUT /api/save` | Sync status chip ("Saved just now", "Saving…", "Couldn't save, retrying") and a **conflict screen** when `baseRevision` mismatches | Never silent `force`. Offer "Keep this device" or "Use the cloud copy" in plain words |
| `POST /api/coach` | Coach panel with a thinking state, an unverified-account notice and a rate-limit notice | |
| `GET/POST /api/commitments`, `.../extend`, `.../complete`, `.../abandon`, `.../recover` | Commitments screen: current commitment card, history, and one action per state | **No shame mechanics.** Abandon reads "Set this down", recover reads "Start fresh". No loss of rewards earned |

## 4. New endpoints required (Track A, in this order)

| Endpoint | Access | Purpose | Replaces or enables |
|---|---|---|---|
| `GET /api/progression/state` | verified-bearer | Server-derived view of level, XP, attributes, gate and today's step | Client stops being the source of truth (A-R3) |
| `POST /api/progression/stage-submissions` | verified-bearer, idempotent | Server runs ALG-01 evaluation, optional ALG-13 semantic judgment, pays XP/CP/AP, appends the ledger, returns evaluation + reward + new state view | Fixed client-side rewards; semantic scoring (A-R2b) |
| `POST /api/progression/ritual-completions` | verified-bearer, idempotent | Server wall-clock minimum sitting time (ALG-12), reward, ledger | D-16 |
| `GET /api/progression/ledger?cursor=` | verified-bearer | Read-only history of awards with reason codes | Reward explanation screen (B2) |
| `GET /api/settings`, `PUT /api/settings` | bearer | Server-side `semanticConsent` (default false) and display preferences | Consent proof D-19 |
| `GET /api/semantic/status` | bearer | `{ configured, consent, model, lastOutcome }`. **Never** returns the key or any text | Honest Diagnostics and Settings status |
| `POST /api/semantic-advisory` | bearer | Already built (B7). Keep, move to the error envelope and status codes below | |

Migration rule: `PUT /api/save` stays for the offline-first copy but the server **recomputes** progression from commands and flags mismatches (needs-review, per the migration plan). A tampered save cannot raise XP.

## 5. Semantic status codes and what the player sees

The single `SEMANTIC_UNAVAILABLE` is replaced by distinct codes. Each maps to authored copy and one next action. No raw provider text is ever shown.

| Code | Player sees | Next action |
|---|---|---|
| `SEMANTIC_CONSENT_OFF` | "Semantic check is off. Scored by keywords and structure." | Link to Settings |
| `SEMANTIC_NOT_CONFIGURED` | "The semantic check isn't set up on this server." | None for players. Diagnostics shows the owner what to set |
| `SEMANTIC_SESSION_EXPIRED` (401) | "Please sign in again to use the semantic check." | Sign in |
| `SEMANTIC_RATE_LIMITED` (429) | "You've used today's semantic checks." | Wait; scoring continues by keywords |
| `SEMANTIC_TIMEOUT` | "The semantic check took too long. Scored by keywords." | Retry |
| `SEMANTIC_PROVIDER_ERROR` | "The semantic check couldn't finish. Scored by keywords." | Retry |
| `SEMANTIC_MALFORMED` | Same as provider error | Recorded as an exception for the owner |

Every one of these also records an exception (codes only) and appears in `/diagnostics`.

## 6. Proofs to add

- `P-API-01` manifest matches the real routes and every route has a client wrapper or a `server-only` mark (negative control: add a fake route, test fails)
- `P-API-02` every error response uses the envelope and a stable code
- `P-API-03` idempotent commands: replay returns the same result, a changed body returns 409
- `P-API-04` each row of section 3 has a UI entry point or an explicit `MISSING` status in the report
- `P-API-05` each semantic code in section 5 renders its authored copy (one test per code)
- `P-API-06` `/api/semantic/status` never returns a key or text (static and runtime)
- `P-A13-06` the judge maps the category table in ALG-13 (thin 0.8, adequate 1.0, strong 1.2) and an off-topic result returns needs-revision with no reward

## 7. Work packages (insert before Checkpoint C)

- **WP4b (fix before anything else):** the Checkpoint B `semanticJudge.js` blends structural 0.7 and semantic 0.3 and maps linearly. That does **not** match the agreed ALG-13 table, so "adequate" will not equal today's reward and there is no off-topic gate. Rework it to the categorical table, add `needs-revision` for off-topic, keep the fallback exact, update golden-set expectations. Proof `P-A13-06`.
- **WP-API1 (report only):** endpoint to UI coverage matrix for section 3, with file paths and status (exists, partial, missing).
- **WP-API2:** contract foundations: error envelope, request id, rate limits, `GET /api` manifest, `P-API-01/02`.
- **WP-API3:** `GET /api/semantic/status`, the section 5 codes, the notices and Diagnostics rows, `P-API-05/06`.
- **WP-API4:** build the missing or partial UI from WP-API1: sync chip and conflict screen, verification banner flow, commitments screen, account menu. Authored copy only, no shame wording.
- **WP-API5 (needs owner approval of A-R3):** `progression` commands from section 4 with idempotency and ledger, still behind a server flag until the owner turns it on.
