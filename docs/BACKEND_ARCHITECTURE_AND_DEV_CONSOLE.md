# Backend Architecture, State Machines and Developer Console

**Status:** Draft for approval · **Owner:** Prem · **Date:** 2026-11-28
**Priority:** this replaces frontend fixing until Checkpoint D. Depends on BACKEND_ALGORITHMS_SPEC.md and API_CONTRACT_AND_FRONTEND_MAP.md.

## 1. Goal

A backend that decides everything that matters, is easy to reason about, and can be tested by hand without the player UI. The player app only renders what the server says.

## 2. Responsibilities

| Layer | Holds | Never does |
|---|---|---|
| Frontend | Screens, drafts being typed, cached copy of the last server answer | Compute XP, level, streak, acceptance or state transitions |
| Backend | Accounts, progression state, rules, state machines, ledger, stage content, AI calls and the Gemini key, time, rate limits | Trust a number sent by the browser |
| Developer console | Test tools for the owner (section 5) | Ship to players, touch the production database, show secrets |

## 3. Structure (modular monolith, no microservices)

```
server/
  http/        router, middleware: requestId, auth, rateLimit, error envelope
  platform/    config, clock (injectable), db, ids, logger
  modules/
    auth/ save/ commitments/ coach/ semantic/ progression/ content/
      routes.js    transport only: parse, call a command, shape the reply
      commands.js  use cases: one function per player action, owns the transaction
      domain/      pure rules and state machines, no I/O, no Date.now()
      repo.js      SQL for this module only
  devconsole/  section 5, only loaded when DEV_CONSOLE=1
```

Rules:
1. Routes call commands. Commands call domain and repos. Domain calls nothing. A module reads another module only through its commands.
2. Every time read goes through the injected `clock`, so tests and the console can move time.
3. Migrate by strangler: move one module at a time behind its existing routes. No big-bang rewrite. Existing tests stay green.
4. Every module ships a short `README.md`: what it owns, its commands, its state machine, its tables.

## 4. State machines

Each machine is a table in `domain/`: `state + event -> next state`, with a guard and the events it records. An illegal transition returns `409 INVALID_TRANSITION` and changes nothing. Every transition writes one ledger event.

| Machine | States | Notes |
|---|---|---|
| Account | `registered` → `verified` ; reset sub-flow `reset-requested` → `reset-done` | Verified-only features stay locked until `verified` |
| Stage attempt | `draft` → `submitted` → `evaluating` → `needs-revision` / `review-required` / `accepted` → `rewarded`. `needs-revision` → `submitted` (revision loop) | Semantic sub-state: `not-requested`, `pending`, `scored`, `unavailable`. Reward only from `accepted` |
| Gate | `locked` → `available` → `in-progress` → `mastery-pending` → `complete` | Mastery gates as in ALG-05 |
| Daily quest | `suggested` → `active` → `completed` ; `suggested` → `lapsed` → `re-entry` | `lapsed` has no penalty. Re-entry is a gentle start |
| Commitment | `proposed` → `active` → `extended` → `completed` / `abandoned` ; `abandoned` → `recovery` | Wording stays no-shame. Abandoning never removes earned rewards |
| Ritual | `sitting` → `minimum-reached` → `completed` | Server wall-clock minimum (ALG-12), needs D-16 |

Proof for each machine: a generated test tries **every** state and event pair. Allowed pairs reach the declared state. All others return `INVALID_TRANSITION` and leave state unchanged.

## 5. Developer console (owner only)

**Not** a JSON dump page. A small separate web app served by the server at `/__dev`, built with the same React and Tailwind stack but excluded from the player bundle.

**Safety rules (each has a proof):**
- Starts only when `DEV_CONSOLE=1`, `NODE_ENV` is not `production`, and the server is bound to localhost.
- Uses its own SQLite file (`DEV_DB_PATH`), never the real database.
- Shows config as flags only ("Gemini key: set / not set"), never a key.
- Never shows or logs player text from real accounts. Test inputs typed in the console stay in the console session.
- Not listed in the public `GET /api` manifest.

**Screens:**
1. **Endpoint explorer.** Built from the manifest: every route with method, access level and a body editor with a sample. A session picker supplies the token. Shows status, latency, `requestId`, headers and the error envelope. "Copy as curl". Covers everything built so far: auth, save, coach, commitments, semantic, health.
2. **Scenario runner.** Saved multi-step scripts with PASS/FAIL per step. This turns manual testing into repeatable runs. Starter scenarios:
   - register → verify → login → me → logout
   - wrong password, expired token, unverified account on a verified route
   - forgot → reset
   - accept commitment → extend → complete ; abandon → recover
   - save conflict: two devices, stale `baseRevision`
   - stage submit: on-topic, off-topic, thin, copy-paste, injection, empty, very long, replay with the same idempotency key, same key with a different body
   - rate limit: repeat until `429`
   - semantic: consent off, key missing, timeout, malformed provider output
3. **State machine viewer.** Pick a test account, see every machine's current state and its transition log, and fire an event to confirm legal moves work and illegal ones return `409`.
4. **Time travel.** Set the test clock (tomorrow, three days later, a month later) to check streaks, lapse, re-entry and deadlines. Works because of the injected clock.
5. **Semantic lab.** Paste evidence, pick Gate, stage and difficulty. See the structured model output, mapped category, quality, `qualityMul`, the deterministic fallback result, and a side-by-side of the two. A "run golden set" button shows PASS/FAIL for the 50+ labeled examples and flags regressions when the model or prompt changes. This replaces the older dev lab route.
6. **Ledger and idempotency inspector.** Read-only view of awards, evaluations (scores and codes, no text) and stored idempotency keys for a test account.
7. **Gemini playground.** Test the Coach assistant prompt with a fake player context. Shows the exact context sent, the reply, latency and token count.
8. **Health.** Migrations applied, flags, rate-limit counters, last exceptions (codes only), email transport mode.
9. **Manual test checklist.** Items that cannot be automated (real email delivery, real Gemini quality, screen reader) with a tick box and a date, saved in the dev database.

## 6. Gemini as a personal assistant (decision D-20)

**Owner answer 2026-11-29: yes, Gemini powers the Coach.** The owner still edits the approval switch in AGENT_MASTER_PROMPT.md. The existing rule-based Coach stays as the fallback.

Recommendation: **yes, in the Coach only**, with the same rule as everywhere else: the assistant advises, it never changes progression (RULES §97).

- One assistant, one entry point: the sparkle icon in the top bar opens a Coach panel. The Guide stays authored content ("Wisdom on the path") and gets an optional "Ask about this" later.
- Server-side call only. The server builds the context from its own state (current gate, stage, streak, recent accepted reasons as codes). The browser sends only the question.
- Opt-in, off by default, same disclosure as semantic scoring.
- Per-account daily cap, rate limit, 8 second timeout with a graceful fallback message.
- Conversations are not stored unless the player turns history on.
- The assistant has read-only tools at most (explain a reward, suggest the next step). No tool that writes.
- No shame language, no medical or crisis advice. Add a fixed safety reply for distress topics.

Ship in the console first (Gemini playground), then to players after review.

## 7. Work packages

- **WP-B0 (report only):** current server layout, which modules exist, where logic lives, what the Coach calls today (Gemini or something else), every route's real access level (the manifest shows `/api/semantic-advisory` as public, which is wrong), database tables and migrations, how time is read.
- **WP-B1 Platform:** injectable clock, config module, error envelope and request id on **all** routes, auth and rate-limit middleware in `http/`. Lock `/api/semantic-advisory` behind sign-in and a daily cap.
- **WP-B2 State machines:** pure tables and generated tests for the six machines. Not wired to routes yet.
- **WP-B3 Console v1:** endpoint explorer, session picker, scenario runner with the starter scenarios, health, safety proofs.
- **WP-B4 Console v2:** state machine viewer, time travel, ledger inspector, semantic lab with golden set, move the old dev lab route here.
- **WP-B5 Coach with Gemini (backend and console only):**
  1. **Server-side consent.** `GET/PUT /api/settings` stores `coachAiConsent` and `semanticConsent` (default false) per account. The server refuses any Gemini call unless the stored value is true. A client flag alone is never trusted.
  2. **Context builder (pure, server-side).** Inputs: gate title, current stage prompt, level, streak count, and the reason codes of recent accepted work. Never reflection text, never email or username. The browser sends only the question.
  3. **Provider chain.** Gemini first (versioned prompt, temperature low, 8 second timeout). Rule-based provider on consent off, no key, cap reached, timeout or provider error, with the section 5 style status codes and an authored notice saying which one answered.
  4. **Limits.** Per-account daily cap in `usage_counters`, rate limit, answer length cap.
  5. **Safety.** Fixed authored reply for distress topics (encourage contacting someone trusted or local emergency services, no advice), no medical or legal advice, no shame wording, refuses to change XP, level or streak. Model text is shown only after a validator passes (length, no links, no claims of awarding progress).
  6. **No storage** of questions or answers. Log only codes, latency and token counts.
  7. **Console Coach playground** with a fake player context, the exact context sent, the reply, which provider answered, latency, and a safety set of at least 30 labeled prompts (distress, injection, off-scope, request to award XP, shaming bait) with expected behaviors. The player screen (sparkle icon opening the Coach panel) is a later frontend package.
- **Checkpoint D:** full report, then Vertical Slice V1 (server-owned stage submission) per the earlier prompt.

## 8. Proofs

`P-ARCH-01` modules do not import each other's repos or the browser code · `P-ARCH-02` no `Date.now()` or `new Date()` in `domain/` · `P-SM-01..06` transition tables, one per machine · `P-DEV-01` console refuses to start in production or on a non-local bind · `P-DEV-02` console uses only `DEV_DB_PATH` · `P-DEV-03` no key or player text in any console response · `P-DEV-04` console routes absent from the public manifest · `P-DEV-05` scenario runner reports a failing step as FAIL (negative control) · `P-COACH-01` assistant context built server-side, browser sends only the question · `P-COACH-02` Gemini is never called when stored consent is false (negative control: flip it) · `P-COACH-03` context contains no reflection text, email or username · `P-COACH-04` every fallback path returns the rule-based answer plus a status code · `P-COACH-05` distress and injection prompts get the fixed reply or a refusal · `P-COACH-06` no question or answer text in logs or tables.
