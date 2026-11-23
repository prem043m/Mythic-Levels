# MYTHIC LEVELS V5 — Server-Authoritative Progression API Design

**Status:** Proposed contracts; documentation only  
**Transport:** Existing native `node:http` server, JSON, `/api` prefix  
**Authentication:** Existing bearer token; user identity always comes from `userFromAuth()`, never a request body.  
**Related:** [Target Architecture](./RPG_PROGRESSION_TARGET_ARCHITECTURE.md), [Migration Plan](./RPG_PROGRESSION_MIGRATION_PLAN.md)

## 1. Contract conventions

- All endpoints below are proposals. They are not implemented.
- JSON request bodies use exact allowlisted keys and bounded string/array sizes.
- Authenticated routes are scoped to the bearer-token owner. Cross-user IDs return `404` to avoid ownership disclosure.
- Mutation requests require `Idempotency-Key` using the existing restricted format and a per-user uniqueness scope. Same key and same canonical payload replay the stored result; same key with a different method/payload returns `409 idempotency-conflict`.
- Server timestamps, Gate state, reward values, evaluation decisions, mastery, achievement/title grants, and unlocks are authoritative.
- Standard errors: `400 invalid-request`, `401 unauthorized`, `404 not-found`, `409` state/idempotency conflict, `413 request-too-large`, `415 unsupported-content-type`, `422` valid request requiring review or a missing domain requirement, `429 rate-limited`, and sanitized `500 server-error`. Error objects use `{ "error": "<code>" }`.
- Failed authentication, malformed input, and unsupported protocol do not mutate progression. Business-level evaluation results such as insufficient evidence are successful evaluation responses, not server failures.
- A `needs-review` migration state permits read-only review but blocks all progression-changing commands with `409 progression-reconciliation-required`. Only the approved reconciliation command may resolve that state.
- Revisions are server-generated. A mutation may supply `expectedRevision` to detect a stale UI; mismatch returns `409 progression-conflict` with the current revision and makes no change. An evaluation-attempt record has its own ID and does not increment progression revision; only a committed canonical progression change does.

## 2. Submit/evaluate a canonical stage action

### `POST /api/progression/submissions`

**Authentication:** bearer token. No extra email-verification requirement is proposed; retain the current save account-auth contract unless product/security review decides otherwise.

**Headers:** `Idempotency-Key` required; optional `If-Match`/`expectedRevision` for optimistic client UX.

**Request**

```json
{
  "gateId": "beast-01",
  "questId": "canonical-stage-id",
  "fields": {
    "action": "Player's self-reported action",
    "challengeContext": "What made it difficult",
    "outcome": "What happened",
    "reflection": "What the player learned"
  },
  "difficultyMode": "standard",
  "expectedRevision": 12
}
```

The server derives the stage `phase` from canonical data; clients cannot submit a phase. The following target request schema is derived from current [`protocol-v1`](../src/services/evaluation/protocol.js) and [`dayPath.js`](../src/data/dayPath.js). For `protocol-v1`, `fields` may contain only the required fields for that phase and its listed optional fields. Values must be strings; unknown fields, unsupported phases, non-string values, or missing required fields are rejected. Blank/whitespace required values are evaluated as missing information and cannot produce acceptance; blank optional values are treated as absent. `challengeContext` is the public name; a server-only adapter may map it to the existing evaluator's internal `difficulty` property. This is a proposed server contract, not a claim that the current client normalizer rejects unknown fields.

| Canonical day phase | Required string fields | Optional string fields |
|---|---|---|
| Recognition | `situation`, `reflection` | `challengeContext` |
| Observation | `situation`, `challengeContext`, `outcome` | `reflection` |
| Practice | `action`, `outcome` | `situation`, `reflection` |
| Resistance | `action`, `challengeContext`, `outcome` | `reflection` |
| Application | `situation`, `action`, `outcome` | `reflection`, `challengeContext` |
| Challenge | `action`, `challengeContext`, `outcome`, `reflection` | `situation` |
| Trial / day 7 reflection | `outcome`, `reflection` | None |

This table follows the existing `protocol-v1` phase mapping; `phase`, labels, and stage prompts come from canonical data. The sample JSON above illustrates a Challenge-phase payload. The server must reject an unknown phase instead of falling back to the Practice schema. Exact string bounds and the permitted `difficultyMode` values/default remain policy gates and must be fixed before route activation. `difficultyMode` is top-level game-mode input, never a member of `fields`. Boss-trial ritual commands use their separate schema in Section 8.

The API does not accept `userId`, reward amounts, XP/resource totals, attributes, evaluator score/decision, mastery/threshold, completion dates, attempt count, achievement/title IDs, completion flags, or unlock state. Optional duration telemetry is excluded from V1 authorization; if later accepted, it must be bounded and labeled self-reported. While retention policy is pending, the server may evaluate evidence in memory and store only non-sensitive results/request hashes; it must not persist submitted field text.

**Server behavior**

1. Resolve the catalog stage and current user progression.
2. Validate ownership, Gate access, next-stage ordering, duplicate state, and policy constraints.
3. Use server policy for the allowed `difficultyMode` enum/formula. A player-selected allowed difficulty is an input, not a client-calculated reward.
4. Evaluate evidence with the deterministic, versioned evaluator.
5. Persist the evaluation and request result. Only an authorized `ACCEPTED` result may enter reward calculation/authorization.
6. Atomically update canonical state, reward/progression ledger, and request idempotency record. A non-accepted decision records the attempt/evaluation but grants no reward.

**Response: accepted**

```json
{
  "actionId": "server-generated-id",
  "evaluation": {
    "id": "server-generated-id",
    "attemptId": "server-generated-attempt-id",
    "decision": "ACCEPTED",
    "qualityScore": 82,
    "confidence": 0.88,
    "evaluatorVersion": "deterministic-v1",
    "policyVersion": "progression-v1",
    "verification": "self-reported"
  },
  "rewards": {
    "xp": { "base": 20, "multiplier": 1, "awarded": 20 },
    "resources": { "mp": 1, "sp": 1 },
    "attributes": { "focus": 2 }
  },
  "progression": {
    "revision": 13,
    "level": 1,
    "gate": { "id": "beast-01", "mastery": 0.24, "completed": false },
    "unlockedGate": null,
    "achievements": [],
    "titlesEarned": []
  },
  "explanation": ["Accepted evidence met the stage criteria.", "XP was calculated from canonical quest reward and approved difficulty."]
}
```

The values above illustrate response shape only, not proposed reward amounts or thresholds.

**Response: non-accepted evaluation**

HTTP `200` with an `attemptId`, evaluation metadata, a decision such as `INSUFFICIENT_INFORMATION`, `NEEDS_REVISION`, or `REVIEW_REQUIRED`, `missingCriteria`, feedback, unchanged authorized balances, unchanged progression revision, and no reward deltas. The attempt has its own ID and is recorded separately; recording it does not increment progression revision. Do not return an accepted-looking fallback on evaluator/provider errors.

**Validation and errors**

- `400`: unknown keys, invalid evidence shape/length, unsupported difficulty, invalid identifier syntax.
- `404`: unknown/non-owned progression target where appropriate.
- `409`: duplicate-completed stage, stage not actionable, Gate locked, stale `expectedRevision`, or idempotency conflict.
- `429`: configured request limit.
- `500`: deterministic evaluator or persistence failure; transaction rolls back.
- Evaluation outcomes are not HTTP errors. A provider failure is not acceptance.

## 3. Retrieve an evaluation

### `GET /api/progression/evaluations/:evaluationId`

**Authentication:** bearer token. Evaluation ownership is checked against the authenticated user.

**Request:** no body.

**Response**

```json
{
  "evaluation": {
    "id": "server-generated-id",
    "attemptId": "server-generated-attempt-id",
    "gateId": "beast-01",
    "questId": "canonical-stage-id",
    "decision": "NEEDS_REVISION",
    "qualityScore": 48,
    "confidence": 0.7,
    "missingCriteria": [{ "id": "actionSpecificity", "reason": "weak" }],
    "feedback": ["Describe the specific action you attempted."],
    "evaluatorVersion": "deterministic-v1",
    "policyVersion": "progression-v1",
    "verification": "self-reported",
    "createdAt": "server-generated timestamp"
  }
}
```

**Validation/errors:** malformed IDs return `400`; missing or another user's evaluation returns `404`; unauthenticated returns `401`. GET is read-only and requires no idempotency key.

The response is a summary and excludes raw submitted fields, including reflection text. Any future raw-evidence detail request must be owner-scoped and gated on an approved retention/deletion policy; it is not defined for V1.

## 4. Retrieve canonical progression

### `GET /api/progression`

**Authentication:** bearer token.

**Request:** no body.

**Response**

```json
{
  "revision": 13,
  "schemaVersion": 1,
  "player": {
    "id": "server-player-id",
    "name": "Seeker",
    "xp": 420,
    "level": { "level": 2, "intoLevel": 220, "toNext": 224 },
    "resources": { "mp": 10, "sp": 4 },
    "attributes": { "focus": 5 },
    "achievements": [],
    "earnedTitles": [],
    "selectedTitle": "The Awakening"
  },
  "position": { "arcanaId": "beast", "gateNumber": 1 },
  "gates": [],
  "provenance": {
    "currentProjection": "server-owned",
    "legacyBaseline": "legacy_unverified"
  }
}
```

The shape is illustrative. Include all existing supported resources/attributes in a stable schema or explicitly version their omission. Gate data contains only the authenticated player's canonical progression; it does not expose another account. Legacy amounts/evidence must have provenance visible to the client.

**Validation/errors:** no body; `401` if unauthenticated; `404` only if no initialized progression and no initial state can be returned. Read is idempotent.

## 5. Reward history

### `GET /api/progression/history?limit=25&cursor=<opaque>`

**Authentication:** bearer token.

**Request:** optional `limit` integer 1–50, opaque cursor; reject unknown query parameters.

**Response**

```json
{
  "events": [{
    "id": "server-event-id",
    "type": "STAGE_ACCEPTED",
    "gateId": "beast-01",
    "questId": "canonical-stage-id",
    "evaluationId": "server-evaluation-id",
    "rewards": { "xp": 20, "resources": { "mp": 1 }, "attributes": { "focus": 2 } },
    "changes": { "gateMastery": { "before": 0.1, "after": 0.24 } },
    "policyVersion": "progression-v1",
    "evaluatorVersion": "deterministic-v1",
    "recordedAt": "server-generated timestamp",
    "explanation": ["Evidence was accepted under the recorded policy."],
    "provenance": "server-authorized"
  }],
  "nextCursor": null
}
```

Legacy-import events are explicitly `LEGACY_IMPORT` with `provenance: "legacy_unverified"` and are not represented as per-quest earned rewards.

**Validation/errors:** invalid limit/cursor returns `400`; `401` unauthenticated. Cursor is bound to the authenticated user and stable ordering. GET has no idempotency key.

History never returns raw evidence or reflection text. During `needs-review`, it may expose imported historical entries with their source and `legacy_unverified` provenance; it must not merge conflicting sources into an authoritative progression projection.

## 6. Character profile

### `GET /api/character`

**Authentication:** bearer token.

**Request:** no body.

**Response**

```json
{
  "profile": {
    "name": "Seeker",
    "level": { "level": 2, "intoLevel": 220, "toNext": 224 },
    "xp": 420,
    "resources": { "mp": 10, "sp": 4 },
    "attributes": { "focus": 5, "discipline": 2 },
    "achievements": [],
    "earnedTitles": [],
    "selectedTitle": "The Awakening"
  },
  "provenance": {
    "currentProjection": "server-owned",
    "legacyBaseline": "legacy_unverified"
  }
}
```

The client cannot PATCH progression through this endpoint. Profile preferences, if later server-persisted, need a separate exact allowlist and do not include progression values.

**Validation/errors:** read-only, no body; `401` unauthenticated; `404` if no initialized player; `409 progression-reconciliation-required` when no canonical profile is available because migration review is unresolved. Use the migration review endpoint for read-only access to the competing historical sources.

## 7. Skills and competencies (future-ready; not V1 awards)

### `GET /api/character/skills`

**Authentication:** bearer token.

**Request:** no body.

**V1 response:** `{ "status": "not_implemented", "skills": [], "schemaVersion": 1 }`.

No mutation endpoint is defined in V1. A future skill award must be derived by server policy from explicit evidence/events; the browser cannot submit skill totals. Future read responses should include skill ID, definition version, demonstrated evidence references, current status/level, and provenance.

**Validation/errors:** read-only; `401` unauthenticated. No idempotency key. A future skill mutation contract requires a separate reviewed design.

## 8. Required companion mutations

These are necessary to retain current ritual and recovery capabilities without allowing the browser to submit completion flags. They are proposals, not existing endpoints.

### `POST /api/progression/rituals`

**Authentication:** bearer token. **Idempotency-Key:** required for every command.

**Request:** `{ "gateId": "beast-01", "trialId": "canonical-boss-id", "command": "prepare|start|pause|resume|abandon|finish", "payload": { "...": "command-specific bounded inputs" }, "expectedRevision": 13 }`.

The boss trial is not a day-phase evidence submission. Its allowlisted payload is command-specific:

| Command | Accepted payload fields |
|---|---|
| `prepare` | `task` (string), `intention` (string), `preparationChecksCompleted` (integer from 0 through the canonical checklist count) |
| `start`, `resume`, `abandon` | No payload fields |
| `pause` | Optional `note` (string) |
| `finish` | `outcome` (`yes`, `partly`, or `no`), `selfRating` (integer 1–5), `reflection` (string), and optional `noInterruptions` (boolean self-attestation) |

Reject all unknown fields. Exact text limits are a policy gate. The preparation checklist count, outcome, rating, and reflection are player attestations, not independent proof. The server owns timestamps and elapsed segments, checks canonical stage completion and ritual requirements, and on a valid first finish authorizes the boss reward once. Client-supplied duration, score, `completedAt`, `status`, or reward data is rejected.

Ritual notes and reflections are personal evidence. Do not persist them until the retention/deletion policy is approved. While pending, the server may persist non-sensitive ritual state/evaluation results only if idempotency can be maintained without storing raw text; otherwise keep that command disabled.

**Response:** command state plus server-timed ritual data; `finish` returns evaluation, authorized reward breakdown, progression revision, any mastery/Gate/unlock transition, and explanation. `prepare/start/pause/resume/abandon` return no rewards.

**Errors:** common errors; `409` for invalid ritual transition, locked Gate, stages incomplete, duplicate boss payout, stale revision, or key conflict; `422` for a validly formed finish that lacks a required attestation/reflection; no reward on failure. Same-key retries replay exact result.

### `POST /api/progression/gates/:gateId/stages/:questId/revision`

**Authentication:** bearer token. **Idempotency-Key:** required.

**Request:** `{ "fields": { "reflection": "revised self-reported evidence" }, "expectedRevision": 13 }`.

Server verifies the stage exists and is eligible for revision, reevaluates it, and if an imported/deferred recovery policy explicitly allows a payout, authorizes that payout once in the same transaction. V1 migration does not auto-release legacy deferred rewards; policy must be approved before this endpoint pays them. Revised reflection text is subject to the approved retention/deletion policy; do not persist raw text while that policy is pending.

**Response:** evaluation and progression result; no reward on a non-accepted revision. **Errors:** common errors; `409` invalid stage/state or idempotency conflict; `404` unknown target. Retries replay the stored result.

### `POST /api/progression/gates/:gateId/stages/:questId/seal`

**Authentication:** bearer token. **Idempotency-Key:** required.

**Request:** `{ "expectedRevision": 13 }`. Evidence/attempt count is read from the server; the client cannot declare that the seal threshold was met.

**Response:** authorized sealed-stage result with no XP/resource/attribute/mastery reward, according to the approved recovery policy. **Errors:** common errors; `409` insufficient attempts or invalid stage state; exact retry replay. Whether seals count toward achievements/counters must be decided before implementation.

## 9. Legacy migration endpoint

### `GET /api/progression/migration`

**Authentication:** bearer token. **Request:** no body.

**Response:** `{ "status": "pending|ready|completed|needs-review|failed", "legacySaveAvailable": true, "reviewCaseId": "server-case-id-or-null", "progressionActionsBlocked": true, "progressionRevision": null, "provenance": "legacy_unverified" }`. `progressionActionsBlocked` must be `true` for `needs-review` and reflects whether commands are enabled for other statuses; `progressionRevision` is `null` when no canonical projection exists yet.

The route returns only the authenticated user's migration state and whether a legacy snapshot is available; it does not return the full save. Full legacy export remains a separately access-controlled recovery response.

**Errors:** `401` unauthenticated; `404` only if the account has no migration state and no legacy save. Read is idempotent.

### `GET /api/progression/migration/review`

**Authentication:** bearer token; owner-scoped to the authenticated account. A privileged reviewer may access only if an approved server-side role permits it; reviewer access must not imply access to raw reflections.

**Response:** a read-only review case containing `caseId`, `caseRevision`, status, both preserved source IDs, source type, server-computed source hash, server receipt/capture time, untrusted client-claimed timestamps if present, provenance, and side-by-side decision-relevant progression data (balances, attributes, Gate/stage status, and historical records needed for reconciliation). It must not choose, merge, or rewrite either source. Only the authenticated account owner can retrieve the case; a separately authorized reviewer may see only policy-approved fields. Raw reflections are private owner data and may be included only after the retention/deletion policy is approved; ordinary history and reward endpoints never include them.

`caseRevision` is server-generated, begins at 1, and changes when the review case's source set or resolution status changes. A resolution must match the latest case revision.

`GET /api/progression` returns `409 progression-reconciliation-required` while there is no canonical projection because a case is unresolved. The review endpoint and owner-scoped legacy export remain read-only. History may be read with each entry labeled by source and `legacy_unverified` provenance.

**Errors:** `401` unauthenticated; `404` if no review case exists. GET never resolves a case or mutates progression.

### `POST /api/progression/migration/reconciliation`

**Authentication:** authenticated actor authorized by the approved reconciliation policy. **Idempotency-Key:** required. The authorized actor class (account owner, privileged reviewer, or both) is a product decision; this route remains disabled until that policy is approved.

**Request:** `{ "caseId": "server-case-id", "sourceId": "server-source-id", "resolution": "select-as-legacy-baseline", "reason": "bounded explanation", "expectedCaseRevision": 1 }`.

The server validates the case, actor permission, and source ID. The operation selects one unchanged snapshot as the legacy baseline; it does not merge or edit either snapshot. Both source snapshots remain preserved and `legacy_unverified`, and the selected source is recorded with actor identity, reason, policy version, server timestamp, and an append-only resolution event. Any accepted legacy projection is created only after the operation commits. Progression mutations resume only after the case is resolved.

**Response:** `{ "status": "completed", "caseRevision": 2, "resolutionId": "server-id", "selectedSourceId": "server-source-id", "progressionRevision": 1, "provenance": "legacy_unverified" }`.

**Errors:** `401` unauthenticated; `404` unknown/unauthorized case or source; `409 case-stale|resolution-conflict|idempotency-conflict|evidence-retention-policy-required`; `422` invalid resolution or unauthorized actor. A repeated same-key/same-payload request returns the committed result. This endpoint cannot be enabled while raw snapshot retention/storage policy is pending.

### `POST /api/progression/migration`

**Authentication:** bearer token. **Idempotency-Key:** required; migration is one-time per account.

**Request:** `{ "schemaVersion": 1, "source": "local-export", "state": { "...": "V1 save" }, "expectedSourceHash": "optional client checksum for conflict display only" }`.

The server computes its own canonical source hash; the client checksum is never trusted. An implementation may instead migrate only the server-held V1 row and omit `state` entirely. Local snapshot acceptance/grandfathering is unresolved and must be approved. The server validates/archives the V1 state and labels it `legacy_unverified`; under the recommended no-replay policy, it does not emit ordinary quest reward events from that body. This recommendation remains pending R0 approval; if rejected, revise the migration contract before implementation. If server/local sources conflict, do not build a canonical projection or select a source: create a `needs-review` case and lock progression mutations. Raw snapshots cannot be persisted until retention policy is approved; while it is pending, requests requiring new raw snapshot storage return `409 evidence-retention-policy-required` without accepting or discarding the local source. Preserve the submitted local source at the client until it can be safely archived and reviewed.

**Response:** `{ "migrationId": "...", "status": "completed|needs-review", "reviewCaseId": "server-case-id-or-null", "progressionRevision": 1, "provenance": "legacy_unverified" }`. `progressionRevision` is `null` for `needs-review` until reconciliation creates the initial projection.

**Response status:** `200` when completed; `202` when the source is safely archived under an approved retention policy but the account is `needs-review`. If retention policy is pending, return `409 evidence-retention-policy-required` before creating a review case from any newly submitted raw snapshot; keep the local source with the client and do not overwrite the server source.
**Errors:** `400` invalid V1 structure, `401` unauthenticated, `409 migration-already-complete|idempotency-conflict|source-conflict|evidence-retention-policy-required`, `413` too large, `422` when the request is valid JSON but cannot be reconciled or archived under the approved policy. Same key/source returns the prior migration response; another source cannot replace a completed migration.

All progression mutations (submission, ritual, revision, seal, and any reward-producing command) return `409 progression-reconciliation-required` while the account is `needs-review`; they write no attempt, evaluation, reward, event, or progression revision. The reconciliation command is the only permitted state-changing exception.

## 10. Legacy save endpoint compatibility

- `GET /api/save` remains available during the migration/recovery window for a clearly labeled legacy export/status response.
- After per-account cutover, `PUT /api/save` must reject any full progression replacement with `409 progression-authoritative` or an explicit unsupported-client `426 client-upgrade-required`.
- No silent merge, field-ignore, or client revision can authorize progression.
- Safe profile/settings writes, if needed, move to separate allowlisted endpoints.
- Commitment eligibility must read canonical progression before legacy writes are rejected.
- While an account is `needs-review`, reject `PUT /api/save` with `409 progression-reconciliation-required`; do not overwrite either preserved source or silently accept a third client snapshot.

## 11. API-level security invariants

- Ignore/reject body-provided user identity; use the existing authenticated bearer user.
- Apply exact schemas, byte and field limits, canonical IDs, and route-level rate limits.
- Use request hashes and user-scoped idempotency for all progression mutations.
- Read eligibility and write projection/events in one SQLite transaction.
- Return only server-calculated reward and progression results.
- Keep AI advisory data out of accepted reward authorization.
- Ensure evaluation/history/profile endpoints enforce owner-scoped reads.
- Treat offline evidence as self-report, not independently verified fact.

