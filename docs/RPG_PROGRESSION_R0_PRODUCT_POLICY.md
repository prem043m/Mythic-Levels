# MYTHIC LEVELS V5 — R0 Product Policy Decisions

**Status:** Decision draft for product approval; R1 is blocked until required decisions are resolved  
**Scope:** Server-authoritative progression policy and safe V1 migration only  
**Related:** [Target Architecture](./RPG_PROGRESSION_TARGET_ARCHITECTURE.md), [Migration Plan](./RPG_PROGRESSION_MIGRATION_PLAN.md), [API Design](./RPG_PROGRESSION_API_DESIGN.md), [Implementation Roadmap](./RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md)

This document records confirmed constraints, recommended policies awaiting explicit approval, unresolved product questions, and examples that must become migration/test fixtures. It does not authorize implementation or migration writes. An item marked **Recommended — pending approval** must not be treated as an approved default.

Each product decision must record an outcome of **Approved**, **Rejected**, **Deferred**, or **Pending**, plus the approver, policy version, and any scope/implementation gate. `Pending` is not approval. The recommendations below remain pending until an authorized product decision is recorded.

## 1. Confirmed decisions and constraints

| Area | Decision | Status |
|---|---|---|
| Progression authority | The server independently authorizes new progression changes; client-submitted balances, rewards, mastery, completions, and unlocks are never authoritative. | Confirmed |
| Architecture | Keep the React, Zustand, native `node:http`, SQLite modular monolith. | Confirmed |
| AI | Gemini or another AI provider cannot authorize evaluation acceptance, rewards, or progression. Advisory-only future use requires separate approval. | Confirmed |
| Historical truth | V1 evidence is self-reported and cannot be relabeled as independently verified by migration. | Constraint |
| Historical reward replay | Do not replay old quests or reward actions during migration. | Recommended — pending approval |
| Conflicting saves | Recommended: preserve both snapshots, set `needs-review`, and require explicit reconciliation without silent selection or deletion. | Pending product approval |
| Implementation sequence | Complete R0 product decisions before R1 schema/repository implementation. Do not start R1 while blocking decisions remain. | Confirmed by review |

## 2. R0 product decision register

The recommended dispositions are proposals, not approvals. Resolve each row by selecting an outcome and recording the approver and policy version. If deferred, identify the later task that remains blocked.

| Area | Recommended disposition | Outcome | Recorded decision / rationale | Approver | Policy version / scope |
|---|---|---|---|---|---|
| Historical rewards | Never replay old rewards, Gate unlocks, or achievement checks. Import any approved legacy balances once as a `LEGACY_IMPORT` baseline. | Pending | Not decided | TBD | TBD |
| Legacy unfinished-Gate mastery | Preserve and display imported evidence as `legacy_unverified`; grant no new mastery credit by default. | Pending | Not decided | TBD | TBD |
| Conflicting saves | Preserve both snapshots; set `needs-review`; do not silently select, merge, or discard either. | Pending | Not decided | TBD | TBD |
| Reconciliation lifecycle | Show both snapshots and provenance; block progression-changing actions; record an authorized source resolution, actor, reason, and policy version; resume only after resolution commits. | Pending | Not decided | TBD | Actor/authority policy TBD |
| Local-only saves | Decide whether local-only data is eligible for one-time grandfathered import or archive/export only. | Pending | Not decided | TBD | TBD |
| Active rituals | Preserve V1 active attempts as historical/incomplete; require a new server-timed attempt after cutover. | Pending | Not decided | TBD | TBD |
| Deferred recovery rewards | No automatic payout during migration. Any later eligibility requires a separate authorized, versioned rule. | Pending | Not decided | TBD | TBD |
| Evidence privacy | Keep raw reflections private and out of ordinary history. Approve retention, deletion, and backup-expiration rules before production evidence storage. If deferred, raw evidence storage remains disabled. | Pending | Not decided | TBD | Raw evidence storage blocked |
| Skills | Defer skill trees/awards to a future progression feature; do not create or infer V1 skills. | Pending | Not decided | TBD | Deferred scope to be recorded |
| Existing XP/resource formulas | Preserve existing XP/resource formulas initially unless a specific defect is separately approved for change. Record the exact formula/policy versions used. | Pending | Not decided | TBD | Existing baseline/version to identify |
| Future balancing | Any formula change is a separately versioned product decision; defer new spending mechanics, currencies, and major economy redesign. | Pending | Not decided | TBD | Deferred scope to be recorded |
| Difficulty-mode options | Keep `difficultyMode` separate from evidence; approve the allowed values/default and whether players may select it before endpoint activation. Do not infer a reward change from the field name. | Pending | Not decided | TBD | TBD |
| Existing attributes and legacy values | Preserve approved legacy balances and nine attributes without recalculation; keep them explicitly `legacy_unverified`. | Pending | Not decided | TBD | TBD |
| Character Level | Derive from the approved XP formula/version; do not trust a separately supplied legacy Level. | Pending | Not decided | TBD | Formula version TBD |
| Achievements, titles, and legacy continuity | Preserve/display only under explicit legacy labels; do not replay award checks. Decide how selection and visibility work. | Pending | Not decided | TBD | TBD |
| Duration achievements | Decide whether duration remains self-attested or requires server-timed ritual records. | Pending | Not decided | TBD | TBD |
| Treatment of dailyPlans after cutover (D-13) | Treat `progress.dailyPlans` as non-progression, user-authored data; imported as is without ledger entries, XP, or mastery effect. Decide persistence mechanism after `/api/save` cutover. | Pending | Not decided | TBD | Scope: ALG-11 / cutover |
| Off-topic submissions (D-14) | Decide whether to accept off-topic submissions as an inherent limit, add an advisory AI note, or tighten the existing `taskRelevance` criterion (stage-specific prompt terms plus a minimum overlap). | Pending | Not decided | TBD | Scope: ALG-01 evaluation |

Server authority, the modular-monolith constraint, and the prohibition on AI-authorized progression are already confirmed. This table tracks the remaining product choices; it does not reopen those decisions.

## 3. Submission and evaluation contract

These are technical contract corrections, separate from reward balancing:

1. The public evidence field is `challengeContext` (“what made it hard”), not `difficulty`. `difficultyMode` is a distinct top-level game-mode selection; it is not evidence or a reward amount. A server adapter may map `challengeContext` to a legacy evaluator input internally, but the HTTP contract must not expose both names.
2. The authenticated server resolves the canonical stage and its `phase`; the client cannot choose a phase or schema. The exact V1 evidence allowlist derived from current [`protocol-v1`](../src/services/evaluation/protocol.js) and canonical day-phase assignment in [`dayPath.js`](../src/data/dayPath.js) is:

   | Canonical day phase | Required string fields | Optional string fields |
   |---|---|---|
   | Recognition | `situation`, `reflection` | `challengeContext` |
   | Observation | `situation`, `challengeContext`, `outcome` | `reflection` |
   | Practice | `action`, `outcome` | `situation`, `reflection` |
   | Resistance | `action`, `challengeContext`, `outcome` | `reflection` |
   | Application | `situation`, `action`, `outcome` | `reflection`, `challengeContext` |
   | Challenge | `action`, `challengeContext`, `outcome`, `reflection` | `situation` |
   | Trial / day 7 reflection | `outcome`, `reflection` | None |

   These phases are assigned by canonical `day.phase`, not the display/task `type`. Each present field is a bounded string; prompt text and phase are server-owned. Reject unknown fields and unsupported phases rather than silently falling back to another schema. Exact string bounds and the allowed `difficultyMode` values/default remain product-policy inputs and must be specified before endpoint activation. Boss-trial ritual commands use their separate command-specific schema; they are not day-stage submissions.
3. Rejected evaluations may create an attempt record with its own immutable ID and evaluation reference, but do not increment progression revision unless canonical progression state changes. They never create reward deltas.
4. A provider/evaluator exception is a failed operation, never an accepted evaluation. A committed request retried with the same user-scoped idempotency key and payload returns the exact stored result. Reusing the key with a different payload is rejected.
5. If a transaction fails, it leaves no partial evaluation, attempt, reward, ledger event, or progression transition. The client receives an explicit failure, not a success-shaped fallback.

Illustrative request; allowed `fields` depend on the canonical phase:

```json
{
  "gateId": "canonical-gate-id",
  "questId": "canonical-stage-id",
  "fields": {
    "action": "What I attempted",
    "challengeContext": "What made it difficult",
    "outcome": "What happened",
    "reflection": "What I learned"
  },
  "difficultyMode": "standard"
}
```

The request does not submit `phase`; the server derives it from the canonical Gate/day. The names above are the external contract. No evaluator threshold or reward formula is set by this schema.

## 4. Privacy and personal evidence policy

Recommended rules requiring approval before production storage:

- Evaluation and history list responses contain summaries by default; they do not return raw evidence or personal reflection text.
- Raw evidence, if a product-approved feature, is available only through an authenticated, owner-scoped detail request with an explicit response shape.
- Ordinary reward-history responses never include reflection text.
- Define retention periods, account-deletion behavior, backup expiration, and any legal/audit exception for raw reflections and V1 snapshots before production migration.
- Logs and routine diagnostics must not include evidence text, full saves, or bearer tokens.
- Immutable reward events should reference evidence/evaluation records without duplicating personal reflection content.
- While retention/deletion policy is pending or explicitly deferred, do not persist raw new evidence or raw V1 snapshots in production. A deferred decision must name the blocked storage/migration tasks.

**Unresolved:** retention duration; whether a player can delete raw evidence while retaining a minimized non-text audit event; treatment of backups and imported V1 event arrays; and any mandatory retention exception.

## 5. Legacy migration policy decisions

| Question | Recommended default | Why it needs product approval |
|---|---|---|
| Can local-only V1 saves be imported? | Preserve/export them; allow at most a one-time, authenticated import only if explicitly approved. Never let a local save replace an already migrated canonical projection. | Local state is client-editable and may conflict with the server snapshot. |
| How are local and server saves reconciled when they disagree? | Preserve both, mark `needs-review`, expose a read-only comparison with provenance, block progression mutations, and resume only after an authorized resolution is committed. Never auto-select by XP or timestamp. | The identity/role authorized to resolve and the available resolution choices still need approval. |
| Can legacy stage evidence count toward unfinished Gate mastery/completion? | Preserve/display it as `legacy_unverified`; recommended default is no new mastery credit. | This affects continuity and the meaning of demonstrated mastery. |
| What happens to active rituals? | Preserve as historical/incomplete; require a new server-timed attempt after cutover. | Client-supplied timers and state cannot establish a trusted active ritual. |
| Can sealed stages receive deferred rewards? | No automatic payout during migration. | A deferred reward may already be included in the mutable legacy balance. |
| What happens to old rewards/achievements/titles? | Preserve the recorded IDs and balances as legacy and show provenance; recommended policy is not to replay reward checks. | Legacy arrays and totals are client-authored; no-replay remains pending approval. |
| What happens if migration fails halfway? | Roll back the account's migration transaction, preserve the original save(s), and allow a safe retry. | No partially migrated account may appear successful. |
| How do old clients interact after cutover? | Retain recovery/export reads during the approved window; reject progression-bearing full-save writes clearly. Do not silently merge or ignore fields. | Prevent old clients overwriting canonical state without stranding player data. |

### Migration acceptance rules

These are target acceptance criteria once the corresponding product decision is approved. Policy-dependent tests must not treat a recommended disposition as approved.

- Preserve original server and local sources before transformation; never destructively replace them.
- Record source hashes, migration policy version, status, and provenance. The server computes hashes; a client checksum is display-only.
- Under the recommended no-replay policy (pending product approval), import an approved legacy balance once as a baseline, not as newly earned rewards, and do not create per-quest reward events from historical arrays.
- Preserve conflicts for review. A conflict or invalid record becomes an explicit `needs-review`/failure state, not a blank save, silent clamp, or silent source selection.
- While `needs-review`, expose both source summaries and provenance read-only; block all progression-changing commands without any reward, attempt, or progression-revision write.
- Commit reconciliation as a separately idempotent, auditable operation; preserve both source snapshots after selecting an approved baseline, and resume progression only after that commit.
- Make the per-account import atomic and idempotent. Same source/policy retry returns the prior result; a different source cannot overwrite a completed import.
- Preserve commitments and their history; move commitment eligibility to canonical progression before legacy progression writes are rejected.
- Keep newly authorized events distinguishable from the `LEGACY_IMPORT` baseline and all imported self-reports.
- Make rollback non-destructive: before cutover, pause migration; after authoritative writes begin, preserve the canonical projection and use forward fixes/compensating events rather than restoring client authority.

## 6. Required policy examples and fixtures

These are candidate acceptance fixtures, not a definition of reward amounts or evaluator thresholds. Policy-dependent outcomes become normative only after their Section 2 decision is approved.

| Fixture | Expected policy outcome |
|---|---|
| Valid server V1 save with XP, resources, nine attributes, completed Gates, and history | Under the recommended no-replay policy, preserve approved balances/attributes as a single legacy baseline; derive Level per the approved rule; do not replay historical rewards; label imported state `legacy_unverified`. No-replay remains pending approval. |
| Local save contains more progress than the server save | Preserve both snapshots, enter `needs-review`, show both and their provenance read-only, block progression mutations, and resume only after an authorized resolution is recorded. Do not silently select, merge, or discard either. |
| A Gate has imported stage evidence but is unfinished | Preserve and display the evidence as legacy; recommended default is no new mastery credit, pending approval. |
| Active V1 ritual includes a client-reported timer | Preserve as historical/incomplete; do not credit elapsed time or boss reward. Require a new server-timed attempt after approval. |
| Sealed V1 stage has a deferred reward flag and the balance may already include it | Import no automatic payout; preserve metadata for review and prevent duplicate reward. |
| Import fails after any individual database write | Roll back all migration-owned writes; original save remains available; retry cannot duplicate a baseline or reward. |
| A `needs-review` account submits a progression command | Return `409 progression-reconciliation-required`; create no reward, progression event, attempt, or progression revision change. Read-only review remains available. |
| Rejected evaluation is recorded | Persist an attempt with its own ID and evaluation reference; do not increment progression revision or grant rewards unless a separate canonical progression transition actually occurs. |
| Evaluator/provider fails before commit | Return an explicit failure; no accepted result or partial progression write exists. A retry of an already committed identical request returns its original result. |

## 7. Decisions and technical work still required to close R0

Resolve product rows in Section 2 explicitly. Separately complete these technical contract items; they do not require a game-balance redesign:

1. Add the authorized actor/role, allowed resolution choices, request/response, audit event, and resume transition for migration review. Until approved, keep the account locked.
2. Align the five design documents to the phase-specific evidence table in Section 3 and define string bounds/`difficultyMode` values before endpoint activation.
3. Keep attempt IDs/history separate from progression revision; only a committed canonical progression change increments that revision.
4. Keep evaluator failure non-accepting, committed idempotent retries exact, and failed transactions all-or-nothing.
5. Classify each current XP/resource/Level/mastery/attribute/achievement formula as **Preserve**, **Change** (separate versioned approval), or **Defer**. Do not make a rebalance a prerequisite for the additive schema task.

## 8. R0 exit criteria and implementation gate

R0 is complete only when:

- Every Section 2 row has an explicit `Approved`, `Rejected`, or `Deferred` outcome, approver, policy version, and scope; no row remains `Pending` for R0 closure.
- Conflicting sources remain preserved; the account lock, read-only review, authorized actor, resolution record, and resume behavior are defined and testable.
- Raw evidence privacy/retention is either approved before production storage or explicitly deferred with raw evidence and V1 snapshot writes disabled.
- API examples use the phase-specific schema and distinguish `challengeContext` from top-level `difficultyMode`.
- Attempt history and progression revision semantics are identical across all five documents.
- Existing formulas are classified as preserve/change/defer; any changes are separate, versioned decisions.
- Migration fixtures and acceptance cases in Section 6 are mapped to tests in the roadmap.
- Approved/deferred policy outcomes are reflected consistently in the target architecture, migration plan, API design, and implementation roadmap.

Until these criteria are met, do not start R1 or perform migration writes. If privacy is explicitly deferred, an additive schema-only R1 may not persist raw evidence; R3 raw submission storage, R5 raw ritual/revision text storage, and R6 raw migration snapshot writes remain blocked until retention is approved. Evaluation/ritual commands may persist only non-sensitive results and request hashes if their retry contract does not require storing raw text. The product recommendations in Section 2 are still pending and are not represented as approved.
