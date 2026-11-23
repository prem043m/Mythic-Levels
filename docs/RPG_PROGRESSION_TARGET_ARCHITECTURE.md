# MYTHIC LEVELS V5 — Server-Authoritative Progression Target Architecture

**Status:** Proposed target; documentation only  
**Decision already made:** progression changes are server-authoritative.  
**Architecture constraint:** retain the current React, Zustand, native `node:http`, SQLite modular monolith.

## 1. Purpose and scope

This document defines the target trust boundary and module responsibilities for replacing client-authorized progression. It does not claim these modules or guarantees exist today. Existing behavior and migration details are documented in [RPG_PROGRESSION_AUDIT.md](./RPG_PROGRESSION_AUDIT.md) and [RPG_PROGRESSION_MIGRATION_PLAN.md](./RPG_PROGRESSION_MIGRATION_PLAN.md).

The governing distinction is:

> **Character Level represents RPG experience. Capability and Gate Mastery represent demonstrated personal development. These are related through play but are not interchangeable.**

Server authority means the server decides what a submitted action means and changes canonical progression only after applying versioned policy. It does not prove that an offline action described by the player actually happened.

## 2. Existing implementation versus target

### Existing V5

- `useGameStore.complete()` calls the browser-side `completeQuest()`.
- The client evaluator, reward calculation, mastery, achievements, titles, and unlock transitions operate on a client-held V1 save.
- `PUT /api/save` authenticates the account and validates save structure, then persists the submitted JSON. It does not replay or authorize the progression.
- Normal client flows guard duplicate stages/rewards, but those guards are not a server trust boundary.
- `server/commitments.js` already demonstrates the repository's native SQLite transaction, idempotency, ownership, and append-only event patterns. Its eligibility check currently reads progression from `saves.state` and must be redirected to the canonical progression projection before save writes are restricted.

### Target

The browser sends an action and evidence, not a resulting game state. Server modules evaluate the evidence and apply canonical progression rules. The only persisted progression transitions are server-authorized transactions whose request, evaluation, rewards, and progression events can be audited.

## 3. Module boundaries in the existing modular monolith

Proposed modules live under `server/progression/` and reuse shared domain/catalog/evaluator code where safe. No separate service, queue, cache, or framework is needed.

```text
React UI / Zustand
    │ evidence + canonical identifiers + Idempotency-Key
    ▼
native HTTP routes (server/index.js)
    │ authenticated user ID; strict request contract
    ▼
Progression command service
    ├── Eligibility and canonical catalog lookup
    ├── Deterministic evaluation (decision only)
    ├── Reward calculation (breakdown only)
    ├── Progression authorization (the only mutation authority)
    ├── SQLite transaction
    │     ├── canonical progression projection
    │     ├── evaluation record
    │     ├── idempotency/request result
    │     └── append-only progression events
    └── authorized result and explanation
```

### A. Player action and quest submission

**Proposed responsibility:** accept the authenticated account identity from the route, canonical Gate and quest IDs, evidence fields, an allowed difficulty choice, and an idempotency key.

For day stages, the server derives `phase` from canonical catalog data and applies the exact `protocol-v1` required/optional field map recorded in [RPG_PROGRESSION_R0_PRODUCT_POLICY.md](./RPG_PROGRESSION_R0_PRODUCT_POLICY.md). The public evidence key is `challengeContext`; `difficultyMode` is a distinct top-level selection. The server may adapt `challengeContext` to a legacy evaluator input internally. Boss rituals use a separate command-specific schema.

The service must:

1. Look up the Gate and quest in the server's canonical catalog; reject unknown, non-stage, or mismatched identifiers.
2. Load progression from the server-owned projection, not from a submitted save.
3. Check Gate access, next-stage ordering, completion state, recovery state, and any approved per-day limits using server-controlled dates and policy.
4. Treat difficulty as a constrained player choice only where policy explicitly allows it; calculate its effects server-side. Do not accept client reward amounts or progression totals.
5. Store evidence as self-reported text, with bounded fields and privacy-aware retention.
6. Route final-trial activity through a server-controlled ritual state machine; a client timer or `completed` flag is not authorization.
7. Record a completed evaluation attempt with its own immutable attempt ID and evaluation reference, without applying rewards when it is not accepted. A failed evaluator/provider operation is not an accepted evaluation and is not recorded as a completed attempt.

The client may report optional duration or context for display/analytics, but these are self-reported and cannot prove an hour of practice or authorize a reward. Rules relying on the current client-supplied duration (including duration-based achievements) must be revised or explicitly labeled as self-attested.

### B. Evaluation engine

**Proposed responsibility:** deterministically evaluate submitted evidence against canonical stage context and the selected, versioned rubric.

The evaluator returns a versioned decision, dimensions, confidence, reasons, and evidence references. It does not mutate progression or calculate rewards. Store the evaluator/rubric version with each result so later code changes do not silently rewrite history.

The current deterministic evaluator is the only V1 authorization input. A future Semantic Analyzer may provide constrained, validated advisory facts/citations, but:

- it cannot set the final decision, reward, mastery, or unlock;
- provider failure or disagreement must not be interpreted as acceptance;
- the deterministic server policy remains the final decision maker;
- AI output and source quotations do not prove an offline action occurred.

No Gemini integration is part of this design task.

### C. Reward calculation engine

**Proposed responsibility:** calculate a pure, explainable breakdown using canonical quest reward definitions, the server-approved difficulty, and an accepted evaluation result.

The calculator receives trusted catalog data and a server-produced result, not a reward object from the browser. Output includes the reward deltas and their calculation inputs (policy version, base reward, multiplier, quality rule, caps/rounding). It does not persist or authorize its output.

**Recommended R0 baseline, pending product approval:** preserve existing XP/resource formulas for initial server-authoritative operation. Classify each current XP/resource/Level/mastery/attribute/achievement formula as **Preserve**, **Change** (a separate versioned product decision), or **Defer**. Do not rebalance as a prerequisite for the additive schema. New spending mechanics, currencies, and major economy redesign remain deferred. The current `scaleXp()` factors and attribute scaling are not to be changed without an explicit versioned decision.

### D. Progression authorization engine

**Proposed responsibility:** the only module permitted to change canonical progression.

It verifies:

- account ownership through the route-authenticated user ID;
- canonical quest/Gate identity and current server projection;
- accepted deterministic evaluation and progression prerequisites;
- no prior authorized completion or reward for the source action;
- the approved policy/evaluator versions and idempotency status;
- mastery conditions, achievements/titles, Gate completion, and next Gate/Arcana unlock rules.

It returns a transition plan to be written in one SQLite transaction. It must not accept client-supplied booleans such as `accepted`, `gateCompleted`, `unlocked`, or authoritative balance values.

### E. Character progression concepts

These are separate projections/rules, even if a single SQLite transaction updates several of them:

| Concept | Proposed V1 boundary | Must not be conflated with |
|---|---|---|
| Character XP and Level | Authorized XP events; Level is derived by a versioned server/domain rule from authorized XP. | Real-world capability or Gate completion. |
| RPG attributes | The existing nine numeric attributes may be retained as game stats, with server-authorized deltas and explanations. Their meaning and whether they indicate capability need product clarification. | Skills, mastery, or proof of behavior. |
| Skills/competencies | Future evidence-backed capability records with explicit definitions and criteria. No V1 awards or direct browser writes. | Attributes or XP. |
| Gate-specific Mastery | Server-calculated from eligible stage evidence and final-trial result under a versioned Gate policy. Preserve the existing multidimensional concept only after threshold and legacy-credit policy are approved. | Character Level or a global attribute total. |
| Achievements and titles | Server policy evaluates authorized events. Earned title and selected display title are distinct fields. Recovery and self-report conditions are explicit. | Browser-maintained counters/arrays. |
| Gate/Arcana progression | Server-owned Gate state and sequential unlock rules; transitions are derived, not posted by clients. | Client position or a calculated Level. |

No skill schema, attribute rebalance, currency sink, or new leveling reward is silently introduced by this architecture.

### F. Persistence and append-only progression ledger

Proposed tables are additive to the current SQLite schema. Exact columns and indexes are implementation details to review before migration.

| Proposed table | Purpose |
|---|---|
| `progression_state` | Current server-owned projection per `user_id`, with schema version, monotonically increasing revision, and update time. Increment revision only when canonical progression state changes; it is not writable through a client-provided replacement JSON. |
| `progression_requests` | Idempotency record keyed by `(user_id, idempotency_key)`, containing operation, canonical request hash, and exact response for successful and business-rejected submissions. |
| `progression_attempts` | Immutable attempt ID, owner, canonical Gate/stage, evaluation reference, status, and server timestamp for completed evaluations. Attempt history is separate from the progression projection revision. |
| `progression_evaluations` | Versioned evaluation results and their source action/user/Gate/quest references. Sensitive source text retention must be explicitly controlled. |
| `progression_events` | Append-only authorized reward/progression events, with event ID, action/request reference (resolving to the user-scoped idempotency key), user, source action and canonical quest IDs, evaluation reference, reward breakdown, progression changes, policy/evaluator versions, server timestamp, explanation, provenance, and optional `correction_of`. A `LEGACY_IMPORT` baseline is distinct from ordinary accepted-action rewards; historical quest rewards are not replayed under the pending R0 recommendation. |
| `legacy_progression_snapshots` | One-time archived V1 source snapshot and its provenance/status, kept separate from newly authorized events. Raw snapshot writes are disabled until retention/deletion policy is approved. |
| `progression_migrations` | Per-user migration state/source hash and completion marker, with uniqueness preventing re-import; retains review-case and reconciliation status. |
| `progression_migration_events` | Append-only review/resolution audit records with case/source IDs, authenticated actor, reason, policy version, and server timestamp. These records do not represent earned rewards. |

The progression ledger is not merely a display cache. It is an append-only record of authorized deltas and explicitly typed baseline events. The current projection is updated atomically with the corresponding ledger event. Corrections append a compensating event referencing the original; database triggers/repository rules prevent update/delete of historical progression events. Administrative corrections require an attributable server-side reason and audit record. Migration review decisions use a separate append-only audit stream and never masquerade as rewards.

#### Required SQLite transaction

For each mutation, use the existing native SQLite connection with an explicit write transaction (`BEGIN IMMEDIATE`) and prepared statements:

1. Validate/authenticate the request and normalize canonical request bytes/hash.
2. Begin the transaction and look up `(user_id, idempotency_key)`.
3. If an identical request exists, return its stored response without mutation. If the key exists with a different operation/hash, return `idempotency-conflict`.
4. Read the latest server-owned progression projection and verify current eligibility.
5. Run deterministic evaluation and calculate the transition; rejected attempts are also recorded as evaluation/request results, but receive no reward deltas.
6. For a completed evaluation, insert its evaluation and attempt record. For an accepted evaluation, also insert immutable progression event(s) and enforce unique source-action/reward constraints.
7. Apply authorized progression changes and increment `progression_state.revision` only if canonical progression state changes. A rejected evaluation commits its attempt/evaluation and idempotent response without updating the progression projection or revision.
8. Insert the exact request response. Commit.

Any exception or constraint failure rolls back evaluation, ledger, request, and projection writes together. SQLite's serialized writer plus uniqueness constraints prevents races across requests/connections. Never perform a remote AI call while holding this transaction; future advisory evaluation occurs outside it and cannot authorize the subsequent transition.

An evaluator/provider failure is not a completed evaluation attempt and cannot become acceptance. A transaction failure leaves no partial attempt, evaluation, reward, ledger event, or progression transition. After a successful commit, the same idempotency key and payload returns the exact stored result.

## 4. Browser trust boundary

### Allowed client actions

- Submit self-reported evidence and a canonical Gate/stage identifier.
- Request an authorized evaluation/progression command.
- Request the canonical progression projection, character profile, skills view, and paginated history.
- Display server responses and reward explanations.
- Keep a local draft/outbox of evidence-only commands while offline. The client must not optimistically display rewards or unlocks as confirmed; queued actions remain pending until the server responds.
- Maintain presentation-only preferences locally where approved.

### Prohibited authority

The client must not submit or overwrite authoritative XP/MP/SP balances, attribute totals, mastery/threshold, achievement/title grants, completion flags, or Gate/Arcana unlocks. Those fields are absent from mutation request schemas. Server responses are the only canonical values.

Local storage and exports remain useful for drafts and a recoverable legacy archive, but cannot become a source of authoritative progression after cutover.

## 5. Existing `/api/save` behavior

Do not delete `/api/save` immediately. It currently provides account save roundtrips and optimistic revision handling used by V5 synchronization.

Proposed staged transition:

1. Add canonical progression reads/commands and migrate each account while retaining the original V1 save unchanged.
2. Update the client to load authorized state and send action commands; update commitment eligibility to read canonical progression rather than `saves.state`.
3. Keep `GET /api/save` temporarily for legacy export/recovery and migration status, but label its state as legacy/non-authoritative after migration.
4. After the announced cutover, reject `PUT /api/save` attempts that contain progression state with `409 progression-authoritative` (or `426 client-upgrade-required` for an explicitly unsupported old protocol). Never silently accept, merge, or ignore authoritative fields.
5. If safe editable profile/settings fields remain on that route, move them to explicit allowlisted endpoints first; do not accept arbitrary JSON replacements.
6. Retain the old row and revision metadata through the migration/recovery window. Removing the route or archival data is a later reviewed change, not part of the initial cutover.

Old clients must receive a clear upgrade-required response, retain their local file for export, and must not overwrite the canonical projection. A time-limited compatibility window may preserve read/export behavior, but cannot preserve legacy progression writes once server authority is enabled.

While a migration case is `needs-review`, reject legacy save writes with `409 progression-reconciliation-required`; do not overwrite either source or accept a third snapshot. Owner-scoped review/export remains read-only until reconciliation commits.

When migration status is `needs-review`, preserve both snapshots and expose a read-only comparison with provenance. Block all progression-changing commands until an authorized resolution is recorded; do not silently select by XP or timestamp. The authorized actor class and exact choices remain R0 product decisions. Resume only after the resolution transaction succeeds; retain both source snapshots and the resolution record.

The review read shows both source summaries and provenance without creating a merged canonical projection. A resolution selects an unchanged source as the legacy baseline, records the authenticated actor, source ID, reason, policy version, and server time, and preserves both snapshots. The specific authorized actor/role must be approved; until then the review case remains locked. R0 recommends but has not approved this lifecycle. If raw-evidence retention is pending or deferred, no raw snapshot is persisted and migration writes remain disabled.

## 6. Security and product invariants

The target system guarantees game-state authorization and duplicate control, not truth of offline behavior:

- One accepted source action can produce at most one reward event per user.
- A retry with the same user/key/payload receives the exact stored result.
- Reusing a key with a different operation or payload is rejected.
- Evaluation, reward authorization, ledger insertion, projection update, mastery, achievements, and unlock transitions commit or roll back atomically.
- Concurrent requests cannot bypass eligibility or unique constraints.
- Canonical catalog data and policy are loaded server-side.
- Authentication identity comes from the existing bearer-token lookup; request bodies never choose `user_id`.
- AI output cannot mutate progression or authorize a reward.
- Historical progression events are immutable; corrections append compensating events.
- Existing commitment records and ownership checks remain intact; commitment completion does not grant game progression.
- Reflections and ritual observations remain self-reported. The service must describe them as such and must not claim independent real-world verification.

## 7. Decisions still requiring product approval

Server authority is confirmed. These details are not resolved by that decision:

1. Whether legacy local-only saves can receive grandfathered progression, or only be preserved as read-only archives.
2. Whether the recommended no-new-mastery-credit rule for unfinished Gates is approved and how legacy provenance is shown.
3. Whether deferred rewards can ever receive a post-cutover payout; recommended policy is no automatic migration payout.
4. Which current formulas are preserved, changed under separate versioned decisions, or deferred. Recommended baseline is to preserve existing XP/resource formulas initially; no balancing change is implied.
5. Whether duration-dependent achievements can remain self-attested or must require server-timed ritual records.
6. Which evaluation/reflection content is retained, for how long, and how account deletion applies to the append-only audit model. Raw evidence writes remain blocked until resolved.
7. Whether MP/SP and AP/DP/KP/CP have future uses; no use is assumed here.
8. Which actor/role may resolve a `needs-review` conflict and which non-merging source-selection choices are allowed.

Until approved, implementation should preserve existing values as explicitly grandfathered legacy data and avoid inventing verified evidence, reward events, or new progression rules.
