# MYTHIC LEVELS V5 — RPG Progression Legacy Migration Plan

**Status:** Proposed plan; documentation only  
**Related:** [Target Architecture](./RPG_PROGRESSION_TARGET_ARCHITECTURE.md), [API Design](./RPG_PROGRESSION_API_DESIGN.md), [Implementation Roadmap](./RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md)

Product dispositions in the [R0 decision register](./RPG_PROGRESSION_R0_PRODUCT_POLICY.md) are recommendations pending explicit approval. This plan must not be used to treat a pending recommendation as an approved migration rule.

## 1. Migration goal and rules

Move existing V1 player data into a server-owned progression projection without destroying the original, duplicating rewards, or representing self-reported history as independently verified.

The existing V1 browser state is client-generated. Structural validity, an existing server save row, or a prior accepted evaluator result is not cryptographic proof that a real-world activity occurred. The migration is therefore a controlled **grandfathering/import operation**, not retrospective verification.

Migration rules:

- Preserve the source V1 save unchanged before transforming it.
- Recommended, pending R0 approval: convert approved prior balances and progression as an explicitly labeled legacy opening snapshot; never replay historical reward actions.
- Do not silently call historical data server-authorized.
- Do not let old clients overwrite the new canonical projection.
- Make each account migration atomic, idempotent, inspectable, and resumable.
- Do not fabricate missing evidence, event details, dates, or evaluation results.
- Do not persist raw V1 snapshots or new evidence in production until the R0 retention/deletion policy is approved. An explicit deferral keeps those writes disabled.

## 2. Source and provenance

### Preferred source

Use the account's server-resident `saves.state` as the migration source when present. Its content is still historically client-authored and must be labeled `legacy_unverified`; server residence only establishes which snapshot was captured at cutover.

### Local-only or newer local save

The local V1 save may contain progress not present in the server row. It cannot be treated as an authoritative replacement. Preserve/export it and provide a one-time migration/reconciliation flow only after the product approves the exact grandfathering policy. The client may submit a local snapshot to a dedicated migration endpoint, but that endpoint must:

- accept it only once for the authenticated user and only as a legacy snapshot;
- enforce V1 structural and size validation plus canonical catalog identifiers;
- label all imported values and evidence `legacy_unverified`;
- under the recommended no-replay policy, never emit normal per-quest reward events from its contents; this rule remains pending R0 approval;
- record a source hash and migration policy version;
- refuse repeated imports or post-migration replacements.

If policy does not approve local-save grandfathering, retain that save as a downloadable/read-only archive and do not overwrite server-authoritative progress with it. The player can continue from canonical state. This is a material product choice and must be settled before cutover.

## 3. Treatment of each V1 data group

The treatments are proposals until their matching R0 decision is recorded. In particular, baseline import/no-replay, legacy mastery credit, ritual handling, deferred rewards, and historical display must follow the approved R0 outcome rather than this draft's recommended default.

| V1 data | Proposed migration treatment | Trust and reconciliation |
|---|---|---|
| XP and derived Level | Recommended: import approved XP once as a legacy opening balance. Derive Level using the formula/version explicitly selected in R0; do not import stale/optional `player.level`. | R0 should classify the current formula as Preserve, Change, or Defer. Recommended baseline is to preserve existing XP formulas initially; any change is separately versioned. |
| MP, SP, AP, DP, KP, CP | Recommended: preserve approved balances as one legacy opening-balance event/projection. | These are client-editable totals. Do not infer use, meaning, or spend history. Reconcile only numeric/schema validity; flag semantic provenance as legacy. R0 must classify existing resource formulas separately from future economy redesign. |
| Nine attributes and snapshots | Recommended: preserve current bounded values as grandfathered opening values; archive `attributeHistory` only under an approved privacy/retention policy. | Do not regenerate attribute deltas from stages. No inferred skill/capability verification. |
| Completed/unlocked Gates and current position | Preserve canonical Gate records and access/position as grandfathered state, with a source/policy marker. Never create ordinary new unlock rewards/events during import. | Gate identity/order can be structurally checked; completion truth cannot be proved from V1. Preserve access for continuity only under the approved grandfathering policy. |
| Accepted stage evidence/submissions | Preserve original evidence and text as `legacy_unverified`/self-reported. Keep original evaluator metadata and versions as historical claims. | Do not rewrite an old decision as if current server evaluation had produced it. Re-evaluation may be offered as a new, explicit action, not silently performed during migration. |
| Ritual attempts and boss completion | Recommended: preserve attempts and completed boss status as historical self-report; preserve active attempts as incomplete and require a new server-timed attempt after cutover. Under the pending no-replay recommendation, do not replay completed boss rewards or credit client-supplied elapsed time. | The active-ritual and no-replay recommendations require R0 approval; do not implement a resume path by assumption. |
| Achievements and titles | Preserve awarded IDs as legacy-earned/unverified and keep the active display title separate. Do not rerun checks to award duplicates. | Current arrays can be client-authored; migration must not imply independent certification. |
| Progression events/evaluation history/reflections | Preserve original arrays in the legacy snapshot; show as imported history if retained. Do not manufacture one ledger event per historical item or assume truncated entries never existed. | Existing arrays are mutable/capped and have no trusted server timestamps. Label the import boundary and keep original records intact. |
| Drafts/failed attempts | Preserve as legacy drafts/history where allowed. New authoritative attempt counts begin from server-owned post-cutover records unless policy explicitly imports the old count. | Client attempt count is not trusted as an anti-abuse control. |
| Recovery seals/deferred rewards | Recommended: preserve sealed-stage status, evidence, and deferred metadata as legacy; do not automatically pay a deferred reward during import. | Deferred flags and balances are both client-controlled; replay could duplicate already-included rewards. Any future payout requires a separate authorized, versioned rule and R0 approval. |
| Settings/profile | Preserve allowlisted presentation and profile fields separately from progression. Validate enums/lengths and do not accept progression-bearing fields through a settings path. | User-editable settings are not evidence of earned progression. Difficulty effects remain a product/policy decision. |
| Commitments | Leave `commitments`, `commitment_requests`, and `commitment_events` unchanged; they are already separate server-owned data with user ownership and append-only events. | Update eligibility reads from `saves.state` to the canonical progression projection. Commitments do not award RPG rewards. |
| Daily plans (`progress.dailyPlans`) | Proposed: treat as non-progression, user-authored data; imported as is; no ledger entries, no XP or mastery effect. The `PLAN_SAVED` event is treated as an informational non-ledger history event and is not imported into the authoritative progression ledger. | User-authored planning schedule data. Contains no progression evidence, validation, or rewards. Preserved verbatim for continuity; kept separate from canonical progression ledger. |

### Grandfathering recommendation and unresolved point

Recommended continuity default, pending approval: preserve existing unlocked/completed Gates and recorded stages as legacy history for display so players do not lose access to their history; keep provenance visible and do not issue rewards a second time. New post-cutover actions and all resulting rewards are server-authorized.

Whether grandfathered stage records count toward completion/mastery of an unfinished Gate is unresolved. Recommended default, pending approval: preserve/display the evidence as `legacy_unverified`, but grant no new mastery credit. Any contrary policy must be explicit, versioned, and visibly retain its unverified provenance; neither option turns a self-report into proof of an offline action.

## 4. Import algorithm and duplicate prevention

Proposed per-account operation:

1. Authenticate and identify the user from the bearer token; never accept `userId` from the body.
2. Capture the selected V1 source bytes/hash and validate against the exact V1 structural schema and canonical IDs.
3. Begin a SQLite `BEGIN IMMEDIATE` transaction.
4. Check `progression_migrations` for an existing completed/in-progress record and unique `(user_id, source_hash, migration_policy_version)`.
5. If already complete for the same source, return the recorded migration result. If a different source tries to replace a completed migration, return `migration-already-complete` and preserve both copies for review; do not overwrite.
6. Insert the untouched source snapshot and create the canonical initial projection with explicit legacy provenance.
7. Under the approved baseline-import policy, insert exactly one `LEGACY_IMPORT` ledger event containing the opening-balance deltas and source snapshot reference. This is not a quest reward event.
8. Under the recommended no-replay policy, preserve imported history as legacy archival records; do not replay rewards, achievements, or unlocks. If R0 rejects this recommendation, revise the migration design and fixtures before any migration writes.
9. Write the migration completion marker and canonical revision; commit.

All writes for that account roll back together. The original `saves` row remains unchanged until the canonical projection is verified and the new client is ready. A retry after rollback safely repeats the transaction. A retry after successful commit returns the same result and cannot import balances twice.

The normal progression request idempotency table and unique source-action constraints apply after migration. Legacy import uses a distinct operation namespace/policy version so it cannot collide with normal action keys.

## 5. Reconciliation and review states

Migration should report, rather than silently repair:

- invalid schema/version or malformed nested state;
- unknown Gate/quest references;
- impossible progression ordering or completion markers;
- balances/attributes outside structural limits;
- conflicts between a server save and a newer local save;
- evidence summaries that lack original submission fields;
- completed Gate/boss records with no matching usable evidence;
- inconsistent deferred rewards and sealed stages.

Per-account outcomes should be explicit: `pending`, `ready`, `completed`, `needs-review`, or `failed`. A `needs-review` account retains both original sources, has no selected canonical progression projection, and may access a read-only comparison showing both snapshots and provenance through the owner-scoped API in [RPG_PROGRESSION_API_DESIGN.md](./RPG_PROGRESSION_API_DESIGN.md). All progression-changing commands are blocked with `409 progression-reconciliation-required`; the response identifies the review case and performs no attempt, evaluation, reward, event, or progression-revision write.

An authorized resolution must select an unchanged source as the legacy baseline without merging or deleting either source. Record the authenticated actor, selected source ID, reason, policy version, server timestamp, and resolution event. Resume progression only after the resolution transaction commits. The authorized actor class and allowed source-selection options are unresolved R0 decisions; until approved, keep the account locked. Do not infer missing data or silently clamp values into a success state. Reconciliation endpoint behavior is specified in the [API design](./RPG_PROGRESSION_API_DESIGN.md); it remains disabled until its actor policy and raw snapshot retention policy are approved.

Raw V1 snapshots and raw new evidence must not be written to production storage until retention/deletion policy is approved. If privacy is explicitly deferred, schema-only work may proceed but migration snapshot writes remain blocked.

## 6. Old-client behavior and `/api/save`

The existing client uses `/api/save` to GET/PUT the entire V1 state and resolve revision conflicts. Old clients therefore cannot be allowed to continue full-state writes after server-authoritative progression is active.

Rollout:

1. Add new tables/routes additively. Keep existing `/api/save` behavior during development and migration preparation.
2. Deploy a client that reads the canonical projection and submits evidence commands. Deploy a server that can identify client protocol versions.
3. Migrate/capture the existing server save before enabling authoritative writes for that account.
4. At that account's cutover, retain `GET /api/save` only for a labeled legacy export/recovery view. Reject progression-bearing `PUT /api/save` with a clear `409 progression-authoritative` or `426 client-upgrade-required`.
5. Never silently accept an old full-state save, merge its balances, or treat a client-supplied revision as authorization.
6. Keep local V1 exports intact and explain that they are historical data, not a way to overwrite canonical progression.
7. Remove legacy write behavior only after usage, migration, and recovery criteria are met and the removal is separately approved.

While an account is `needs-review`, reject `PUT /api/save` with `409 progression-reconciliation-required` and leave both reviewed sources unchanged. The client must retain its local save for the owner-scoped review/reconciliation flow; do not silently accept a third snapshot.

The server's Commitment System currently reads `saves.state` to determine whether a stage is actionable. Redirect that read to the canonical projection before rejecting legacy writes, or commitment eligibility will stop reflecting progression. Existing commitment records and event history remain untouched.

## 7. Failure recovery and rollback

### Failure halfway through one account

Database transaction rollback leaves no partial projection, ledger event, or completion marker. The source V1 save stays available. A retry uses the same source hash and either completes once or returns the prior completed result.

### Batch interruption

Migrate one account per transaction. Persist status/error metadata outside the account's all-or-nothing projection transaction only if necessary for resumability; such metadata must never make an incomplete account appear migrated. Resume from pending/failed accounts and report counts.

### Rollback

- Before account cutover: disable new routes and continue existing save behavior; leave additive tables empty or retain them for diagnosis.
- After canonical writes begin: do not switch back to accepting old client state as authoritative. Preserve the projection and append-only ledger; roll back the UI/API deployment only if it can still read this state.
- Correct erroneous canonical data with a compensating event and projection update in a transaction, not by deleting or rewriting history.
- Before production rollout, take and verify a SQLite backup and test restoration. Keep the legacy snapshot and migration report through the approved recovery period.

## 8. Required migration tests

- Migrate representative V1 fixtures: new save, partial Gate, completed Gate/Arcana, accepted evidence, ritual/boss, achievements/titles, sealed stage, deferred reward, capped history, and absent optional V1 fields.
- Verify XP/resources/attributes are imported once and Level is derived, not independently imported.
- Under the approved no-replay policy, verify no per-quest rewards or unlock transitions are replayed. If R0 rejects that policy, replace this test expectation and migration design before writing data.
- Verify all imported records are labeled legacy/self-reported and retain source provenance.
- Verify same-source retry is idempotent; different source after completion is rejected.
- Inject failure after each transaction write and verify no partial migration and unchanged source save.
- Run concurrent migration requests across independent SQLite connections and assert a single import event/projection.
- Verify invalid and conflicting saves enter review without destructive replacement.
- Verify `needs-review` exposes both read-only source summaries and provenance, and all progression commands return `409` without writing attempt/evaluation/reward/event/progression revision.
- Verify reconciliation rejects unauthorized actors and mismatched source/case IDs, preserves both sources, records actor/reason/policy version once, and resumes only after commit.
- Verify old-client `PUT /api/save` cannot change canonical progression after cutover; `GET`/export preserves the legacy snapshot.
- Verify commitments, active commitment, event history, and ownership remain unchanged and eligibility reads canonical state after cutover.
- Verify local-only import follows the product-approved grandfathering policy and does not become an unrestricted repeatable progression write.

## 9. Migration risks and approval gates

| Risk | Mitigation / required decision |
|---|---|
| Existing V1 progression may already be fabricated or inconsistent. | Label it legacy/unverified; preserve source and avoid presenting it as independently verified. Decide which parts can be grandfathered. |
| A local save may be newer than its server copy. | Keep both; do not silently prefer either. Require an explicit, one-time reconciliation policy and preserve export. |
| Importing a balance and replaying old quest events double-awards. | Under the recommended no-replay policy, import only an opening balance and never replay historical reward-producing actions; obtain R0 approval before migration writes. |
| Deferred reward may already be reflected in a modified balance. | Do not auto-pay deferred V1 rewards; decide whether a fresh post-cutover evidence action can earn a new reward. |
| Legacy stage evidence may be incomplete or only plain reflection text. | Preserve as-is; do not invent guided fields or current evaluator metadata. Approve credit rules for unfinished Gates. |
| Old clients can overwrite a new projection if the whole-save route stays writable. | Per-account cutover and explicit old-protocol rejection; no dual-writable authoritative state. |
| Commitment eligibility relies on the old save. | Move its read dependency to canonical progression before cutover; preserve commitment tables and event ledger. |
| Reflections include sensitive personal information. | Approve retention/access/deletion rules for archived snapshots and evaluation records before production migration. |
| A failed deploy occurs after authoritative writes. | Roll forward or compensate; never re-enable client-authoritative save replacement as rollback. |

## 10. Unresolved migration decisions

1. Whether local-only V1 saves may be grandfathered, and what one-time constraints apply.
2. Whether the recommended no-new-mastery-credit rule for unfinished Gates is approved.
3. Whether imported achievements/titles remain displayed as legacy-earned and which historical labels are appropriate.
4. Approve preserving active rituals as incomplete and requiring a new server-timed attempt.
5. Confirm no automatic sealed-stage/deferred reward payout and decide whether a future revision can earn any reward.
6. Retention period and deletion treatment for raw V1 snapshots, reflections, evaluations, backups, and immutable reward history. Until approved, raw snapshot migration writes are blocked.
7. Approve the authorized reconciliation actor, choices, mutation lock, resolution record, and resume transition.
8. Classify current progression formulas as Preserve, Change, or Defer; keep any change separately versioned.
9. How long the legacy GET/export endpoint and old-client response remain available.

No implementation should begin migration writes until these choices and the per-user cutover behavior are approved.
