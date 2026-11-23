# MYTHIC LEVELS V5 — Server-Authoritative Progression Implementation Roadmap

**Status:** Proposed sequence; no implementation performed  
**Constraints:** incremental changes in the existing React/Zustand/native Node HTTP/SQLite modular monolith; no microservices or new infrastructure.

This roadmap implements the target in [RPG_PROGRESSION_TARGET_ARCHITECTURE.md](./RPG_PROGRESSION_TARGET_ARCHITECTURE.md), follows [RPG_PROGRESSION_MIGRATION_PLAN.md](./RPG_PROGRESSION_MIGRATION_PLAN.md), uses [RPG_PROGRESSION_API_DESIGN.md](./RPG_PROGRESSION_API_DESIGN.md), and records R0 decisions in [RPG_PROGRESSION_R0_PRODUCT_POLICY.md](./RPG_PROGRESSION_R0_PRODUCT_POLICY.md). Product decisions marked unresolved are gates, not assumptions.

## Task R0 — Approve progression and migration policy

- **Objective:** Resolve policies that determine whether the server can authorize new transitions without changing expected player behavior.
- **Expected files:** No application files; resolve and record decisions in `docs/RPG_PROGRESSION_R0_PRODUCT_POLICY.md` before implementation.
- **Dependencies:** None.
- **Decisions:** Record each product recommendation as `Approved`, `Rejected`, or `Deferred` with approver, policy version, and scope. Resolve local-only save treatment; no historical reward replay; no new legacy mastery credit by default; active-ritual and deferred-reward treatment; conflict review actor/choices/lock/resume; evidence retention/deletion; skills deferral; and formula classification as Preserve/Change/Defer. Technical contract corrections include the exact phase schemas, `challengeContext`/`difficultyMode`, attempt/revision semantics, and migration review API.
- **Required tests:** Decision-derived fixtures for legacy complete, partial, sealed/deferred, active ritual, conflicting saves, `needs-review` mutation lock, read-only snapshot review, authorized reconciliation, and post-commit resume.
- **Security:** Disallow client-authored post-cutover progression even if grandfathering is approved.
- **Acceptance:** No R0 row remains pending; each outcome has an approver/version/scope. Conflicts preserve both snapshots, block writes, and have a testable review/resolution/resume contract. Existing formulas are classified without requiring a rebalance. If evidence privacy is deferred, raw evidence and snapshot writes remain disabled.
- **Rollback:** No data changes; stop if decisions are unresolved.

## Task R1 — Additive SQLite progression schema and repositories

- **Objective:** Add server-owned projection, request/idempotency, evaluation/attempt, append-only progression and migration-audit event, migration marker, and legacy snapshot schema.
- **Expected files/modules:** `server/db.js`; proposed `server/progression/repository.js`, `server/progression/ledger.js`, `server/progression/migrations.js`; focused `server/progression/*.test.js`.
- **Dependencies:** R0 decision register complete. If raw-evidence privacy is deferred, R1 is schema/repository only and must not persist raw evidence or V1 snapshots.
- **Required tests:** Table/index/foreign-key checks; event update/delete rejection; atomic rollback; request-key uniqueness; separate attempt IDs and progression revision; repository owner scoping; additive schema preserves existing saves/commitments.
- **Security:** Prepared statements, `(user_id, idempotency_key)` uniqueness, append-only event restrictions, no request-supplied user IDs. Under deferred privacy, create schema only; do not persist raw evidence or V1 snapshots.
- **Acceptance:** New schema can coexist with V1 saves; attempt records do not affect progression revision; no application behavior changes or raw-evidence writes occur under a deferred privacy decision; SQLite transaction APIs follow current `DatabaseSync` patterns.
- **Rollback:** Before any writes, disable code using the tables; retain or remove only via a reviewed additive-migration rollback plan. Never drop user data.

## Task R2 — Isolate server evaluation and reward policy

- **Objective:** Make deterministic evaluation callable in server context and introduce pure, versioned reward calculation with no persistence side effects.
- **Expected files/modules:** Reuse `src/services/evaluation/engine.js`, `src/config/evaluation.js`, `src/data/catalog.js`; proposed `server/progression/evaluator.js`, `server/progression/rewardCalculator.js`, `server/progression/policy.js`; new focused server tests.
- **Dependencies:** R0 for a selected preserve/change/defer disposition for each formula. R1 is not required for pure functions but should precede integrated writes.
- **Required tests:** Exact accepted/rejected decisions for existing calibration and false-acceptance regressions; no reward calculation for rejected evaluations; existing formula parity when marked Preserve; separately versioned outputs when marked Change; canonical reward input only; policy version/fingerprint stability; quality/difficulty/rounding and caps; evaluator failure never accepts.
- **Security:** Do not accept client evaluator proposals, scores, reward amounts, or `masteryThreshold`. Keep any future semantic output advisory.
- **Acceptance:** Same versioned deterministic input yields a stable result; reward calculator is pure and explainable; no client or AI path can call a persistence mutation.
- **Rollback:** Keep existing client engine unchanged until the server route and migration are ready; disable the unexposed module without data changes.

## Task R3 — Authoritative stage command and atomic ledger transition

- **Objective:** Implement the first server-authorized stage submission, including idempotency, evaluation, reward calculation, mastery/achievement/unlock policy, projection, and immutable history in one transaction.
- **Expected files/modules:** Proposed `server/progression/eligibility.js`, `server/progression/authorization.js`, `server/progression/service.js`; R1 repository/ledger; R2 evaluator/policy; tests in `server/progression/service.test.js`.
- **Dependencies:** R0–R2 and an approved active reward formula policy. Raw evidence persistence additionally requires approved retention/deletion policy; without it, persist only non-sensitive evaluation results/request hashes and do not retain submitted text.
- **Required tests:** Accepted and non-accepted submissions; rejected attempts have separate IDs and leave progression revision unchanged; no rewards on rejection; same key/same payload replay; same key/different payload conflict; different keys for same completed stage; locked/out-of-order stage; concurrent requests on independent DB connections; injected insert/update failure rolls back evaluation/attempt/request/event/projection; atomic Gate completion/unlock.
- **Security:** The service loads canonical player state from SQLite; only authenticated server identity selects the owner. Never accept balances, completion flags, mastery, achievements, titles, or unlocks in request JSON.
- **Acceptance:** Each accepted source action produces at most one reward event and the exact same retry result; no partial state is observable after failure.
- **Rollback:** Route is not exposed until tested. Once writes are enabled, correct errors with compensating events, not deletion.

## Task R4 — Read APIs, evaluation retrieval, and history

- **Objective:** Expose the authorized state and explanations needed by the browser without exposing cross-user data or writable balances.
- **Expected files/modules:** `server/index.js`; proposed `server/progression/queries.js`; `server/server.test.js` or focused API test file; API client `src/services/api/client.js` in a later client task.
- **Dependencies:** R1 and R3.
- **Required tests:** Auth failures; owner-only evaluation/history/reconciliation review; bounded pagination/cursor behavior; legacy provenance; no raw private text in summaries/history; `needs-review` exposes both sources read-only and progression GET/mutations follow the reconciliation contract; stable derived Level; no mutation on GET.
- **Security:** User scope derived from bearer auth; avoid reflection text in list endpoints; explicit response schemas and limits.
- **Acceptance:** `GET /api/progression`, `/evaluations/:id`, `/history`, `/character`, and future-ready skills response match the API design. Read endpoints cannot mutate progression.
- **Rollback:** Hide new routes while retaining additive tables; no existing save route changes yet.

## Task R5 — Authoritative ritual, revision, and recovery commands

- **Objective:** Move boss trial timers, accepted revisions, and recovery seals behind server eligibility and idempotent transitions.
- **Expected files/modules:** `server/progression/ritualService.js`; reuse/refactor the deterministic portions of `src/services/progression/ritual.js`; proposed route additions in `server/index.js`; tests for ritual/revision/seal.
- **Dependencies:** R0–R4. Approved retention/deletion policy is required before persisting ritual notes/reflections; while pending, store only non-sensitive ritual state and evaluation results, or disable any command whose idempotency contract requires retaining raw text.
- **Required tests:** Server-generated timing; cannot finish too early or without required attestation/reflection; no cross-Gate ritual reuse; one boss reward; revision payout once only under approved policy; seal attempt threshold from server records; no seal XP/attributes/mastery; achievement policy for seals; concurrent duplicate finish/revision.
- **Security:** Ignore client timers/scores/attempt counts and completion flags. Under the pending no-auto-payout recommendation, do not replay old deferred rewards automatically.
- **Acceptance:** All reward-producing and recovery transitions are authorized through server command transactions; failures do not partially mutate progression. No raw ritual/revision text is persisted before retention approval.
- **Rollback:** Keep ritual actions local only before cutover; do not activate server routes without the new client and account migration.

## Task R6 — V1 migration, archive, and reconciliation

- **Objective:** Capture and transform each approved V1 save into a grandfathered canonical projection exactly once.
- **Expected files/modules:** `server/progression/migration.js`; `server/db.js`; `server/index.js` migration/status routes; migration fixtures/tests; optional V1 client migration UI only after policy approval.
- **Dependencies:** R0–R5; migration policy and target projection must be stable.
- **Required tests:** All V1 data groups; malformed/conflicting data; local/server conflict; needs-review lock and both-snapshot review; unauthorized and authorized resolution; unchanged sources after selection; resume only after committed resolution; same-source retry; different-source rejection; injected partial failure; concurrent migration; unchanged original saves/commitments; no duplicate reward replay when approved; provenance and review status.
- **Security:** One-time user-scoped migration; compute source hash server-side; imported evidence and balances marked legacy/unverified; no normal per-quest events from imported history.
- **Acceptance:** Per-account import commits atomically; failures preserve source; conflicts cannot silently discard/merge progress; no balance or reward duplication; incomplete/untrusted records are explicitly surfaced for review. No raw snapshot writes occur until retention policy is approved.
- **Rollback:** Keep V1 row and archive; before cutover disable migration; after cutover never revert to client-save authority.

## Task R7 — Client switches to server-authoritative state

- **Objective:** Make Zustand and player screens display canonical server progression and submit evidence commands, while keeping offline drafts non-authoritative.
- **Expected files/modules:** `src/store/useGameStore.js`, `src/services/api/client.js`, `src/pages/Gate.jsx`, `src/pages/Ritual.jsx`, `src/pages/Others.jsx`, `src/components/Ceremony.jsx`, `src/components/WorldLayout.jsx`, `src/pages/Dashboard.jsx`, focused component/store tests.
- **Dependencies:** R3–R6 and stable API contracts.
- **Required tests:** Accepted response updates canonical view; rejected response grants nothing and leaves progression revision unchanged; retries preserve one result; offline queue stores evidence only and does not show confirmed XP/unlocks; `needs-review` displays both sources/provenance, keeps history read-only, blocks progression commands, and resumes only after recorded resolution; stale revision/reconciliation; reload uses server projection; active commitment and normal navigation still work.
- **Security:** Remove client reward calls from authenticated progression paths; local V1 save remains an archive/draft source only. Never display queued local rewards as earned.
- **Acceptance:** No browser path can commit progression balances or completion state to the server; UI explanations come from authorized response/history.
- **Rollback:** Release behind account/protocol feature gating; on UI rollback, retain the server projection and reject old writes.

## Task R8 — Commitment integration and legacy save cutover

- **Objective:** Redirect commitment stage eligibility to canonical progression, then close the old full-save write path without removing recovery reads prematurely.
- **Expected files/modules:** `server/commitments.js`, `server/index.js`, `src/services/api/client.js`, `src/store/useGameStore.js`, `server/commitments.test.js`, `server/server.test.js`.
- **Dependencies:** R6 and R7; canonical projection reads must be available.
- **Required tests:** Commitment acceptance sees server-authorized current stage; account ownership remains enforced; all existing commitment history/idempotency/concurrency tests continue passing; old-client `PUT /api/save` cannot overwrite projection; GET/export preserves legacy snapshot; explicit stale/upgrade error.
- **Security:** No dual-writable authoritative state. Do not trust `saves.state` or a client revision for progression after cutover.
- **Acceptance:** Existing commitment records and append-only events remain unchanged; eligibility uses canonical state; old client writes fail clearly and harmlessly.
- **Rollback:** Per-account kill switch may pause new progression commands but cannot re-enable legacy full-state writes after any authoritative events. Use forward fixes or compensating events.

## Task R9 — Cutover monitoring and legacy retirement review

- **Objective:** Verify migrations, idempotency, conflict/error rates, and client upgrade behavior before considering legacy route or archive retirement.
- **Expected files/modules:** Test/operations documentation and targeted server tests; no new infrastructure required. Any instrumentation changes stay within `server/index.js` and existing logging conventions.
- **Dependencies:** R8.
- **Required tests:** Migration report consistency, retry/concurrency, backup restoration rehearsal, API contract checks, no legacy progression write success after cutover.
- **Security:** Avoid logging evidence text, bearer tokens, or full saves. Keep legacy data access scoped and audited.
- **Acceptance:** Approved migration/recovery window and retirement criteria are met; archival data retention/deletion policy is followed.
- **Rollback:** Legacy route removal is a separate reviewed step. Preserve canonical ledger/projection and backups.

## Dependency order

```text
R0
 ├─ R1 ─┐
 └─ R2 ─┴─ R3 ─ R4 ─ R5 ─ R6 ─ R7 ─ R8 ─ R9
```

R1 and R2 can proceed independently after policy approval; R3 requires both. Do not enable a new progression write route or reject legacy saves before the migration path, client, and commitment eligibility are ready.

## Cross-cutting regression risks

- Existing client-only tests may pass while a server route still trusts a submitted projection; assert adversarial payload rejection at HTTP and database boundaries.
- Deterministic evaluator output and reward formulas may drift between browser and server; centralize/shared-version them and retain calibration fixtures.
- Grandfathering may misrepresent self-reported evidence as verified or strand unfinished Gates; provenance and legacy credit policy must be tested visibly.
- A response timeout after commit must replay the original idempotent result, not pay twice.
- Updating `server/commitments.js` too late can make valid commitments appear ineligible after save cutover.
- Old clients may interpret rejected saves as data loss; return an explicit upgrade path and preserve export.
- An append-only ledger conflicts with deletion/privacy expectations unless retention and account-deletion rules are approved before storing raw evidence.

## Explicit non-goals

- No Gemini or other AI integration.
- No new skill awards, economy sinks, reward balancing, thresholds, or attribute semantics without separate approval.
- No microservices, Redis, vector database, external queue, or framework migration.
- No wholesale rewrite of `src/services/progression/engine.js`; migrate one command/path at a time and retire client authority only after server/client/migration readiness.
