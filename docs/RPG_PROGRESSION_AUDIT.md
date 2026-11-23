# MYTHIC LEVELS V5 - RPG Progression Architecture Audit

## Scope and method

This is a read-only audit of the current V5 repository. It distinguishes behavior present in executable code from statements in product/data-model documentation. The repository and its progression, evaluation, persistence, UI, server, and test implementations were searched and the relevant execution paths were traced. No application source, tests, database schema, or configuration were changed.

The audit does not design or implement the RPG system. Recommendations below are architectural findings for future review.

## 1. Executive summary

V5 has a working, deterministic, client-side progression loop. A player submits a stage reflection, `completeQuest()` evaluates it, accepted submissions award authored quest rewards and attributes, and `settle()` recalculates Gate mastery, achievements, titles, and the next Gate. A separate ritual path handles final trials. XP produces a derived Level for display.

The central integrity limitation is that this progression engine runs on the client and the server persists the client's whole save after checking its shape. The server does not rerun evaluation, reward calculation, Gate requirements, or unlock rules. A validly shaped save can therefore claim XP, resources, attributes, accepted evidence, completed Gates, and unlocked Gates that the player did not earn. This is a confirmed trust-model limitation for a user's own account; the inspected save route does not establish a cross-account write.

The target principle, **Character Level represents RPG experience; Capability and Mastery represent demonstrated personal development**, is only partly realized:

- Level is calculated from XP and shown in the UI, but is not a separately persisted or behaviorally meaningful character-level system.
- Gate-specific mastery is calculated from accepted stage evidence and a ritual score. It is distinct from Level, but does not prove that a real-world action occurred; the evidence is self-reported.
- Attributes accumulate from authored quest rewards, scaled by stage evaluation quality. They are not independently evaluated capabilities and do not currently drive progression.
- There is no separate skills or competencies model.
- MP is an accumulating resource separate from Gate mastery; SP mixes authored quest rewards with streak bonuses. Neither has a spending or unlock use in the inspected code.

Progression events and evaluation records exist inside the mutable save, with caps of 400 and 1,500 entries. They are not an immutable reward ledger and are not presented as a player-facing reward history. In contrast, Commitment System events have a separate append-only database ledger and idempotent request handling, but those records do not grant RPG progression.

Other verified maintenance and product gaps include a stale, unused mastery-weight constant that differs from the active Gate Mastery Protocol; a configurable mastery threshold accepted from saves but not exposed in Settings; a difficulty duration multiplier that is not applied; and unlocked titles that are listed but cannot be selected as the player's active title.

## 2. Existing progression architecture

### Main execution flow

```text
Gate submission
  -> Zustand useGameStore.complete()
  -> progression engine completeQuest()
  -> deterministic evaluateSubmission()
  -> accepted stage only: record evidence and apply authored rewards
  -> settle(): evaluate Gate mastery, achievements, titles, Gate/Arcana unlock
  -> commit complete state to browser storage
  -> debounced PUT /api/save (when account sync is ready)
  -> server validates version and structure, then stores submitted JSON
```

Relevant locations:

- [`useGameStore.complete()`](../src/store/useGameStore.js#L183) invokes the client progression engine. `commit()` writes local storage and schedules synchronization; `push()` sends the current state.
- [`completeQuest()`](../src/services/progression/engine.js#L146) is the central quest and reward transition. `applyRewards()` is at line 45 and `settle()` at line 81.
- [`evaluateGateCompletion()`](../src/services/progression/mastery.js#L26) calculates mastery and checks Gate requirements.
- [`PUT /api/save`](../server/index.js#L731) calls `validateLoadedState()` and persists the supplied save; it does not calculate progression.

### Quest and Gate data

The catalog contains 27 Gates organized into Beast, Human, and Sage Arcanas. Gate stages, boss trials, authored reward amounts, attributes, phases, and Gate title/achievement metadata are static data assembled by `src/data/catalog.js`, `src/data/gateFactory.js`, `src/data/dayPath.js`, and the six Gate data files listed under inspected files. This is not a player-created skill or capability registry.

### Stage submission outcomes

- A rejected or insufficient submission is kept as a draft, increments its attempt count, records an evaluation result, and awards no quest XP, resources, attributes, or stage completion.
- An accepted stage stores its evidence and applies the quest's authored rewards. Stage attribute increments are scaled by quality.
- After the configured number of unsuccessful attempts, `sealStage()` permits a self-reported recovery seal. It advances the checklist and practice counters but intentionally withholds XP, resources, attribute increments, and mastery credit. An accepted later revision releases the deferred stage rewards once.
- A final-trial reward is awarded through the boss quest path after a completed ritual attempt. A later ritual attempt can affect the ritual score but cannot pay the boss reward again.
- Gate completion is computed separately. It can unlock the next Gate and grant Gate-related achievements/titles, but does not itself add a second XP/resource reward.

### Server persistence

The `saves` table contains one JSON save per user plus update time, revision, and device ID. Optimistic revision checks prevent an unacknowledged stale device from silently overwriting a newer save. The explicit `force` path is used when a user chooses to keep a local save. These are synchronization and ownership controls, not proof that the progression inside the save is legitimate.

The browser save is version 1. `validateLoadedState()` is structural and `normalizeLoadedState()` only fills optional attribute defaults. The inspected save path has no semantic progression migration or server-side replay of game actions.

## 3. Current progression inventory

| Feature | Status | Actual behavior | Limitations |
|---|---|---|---|
| XP | Implemented | Authored quest XP is awarded by `applyRewards()` and scaled by difficulty. | Client-calculated and stored in mutable save JSON; no server authorization or reward ledger. |
| MP | Implemented | Quest MP is added to player MP and mirrored to the current Gate's `mp`. | Accumulation only; no spend/use found. It is not the Gate mastery score. |
| SP | Implemented | Quest-authored SP and +1 for starting/continuing a streak day or +2 on return. | Accumulation only; authored rewards mean it is not solely a streak measure. |
| Character levels | Partially implemented | `levelFromXp()` derives Level 1+ from XP and the UI displays it. | Level is not a canonical persisted field or a distinct progression transition; no cap, level rewards, or Level-based unlocks found. |
| Attributes | Implemented | Nine integer attributes, 0-100; authored stage gains are quality-scaled, boss gains are authored, and gains cap at 100. | No separate capability evidence model; attributes do not currently gate activities, rewards, or unlocks. |
| Skills | Missing | No separate skill/competency model or skill progression service found. | Attributes, Gate status, and mastery currently carry overlapping capability-like meanings. |
| Mastery | Implemented | Gate-specific score from practice, consistency, accepted reflection, application, and ritual signals. | It is a save-derived score from self-report; no server recomputation or global mastery model. |
| Achievements | Implemented | Fixed achievement IDs are checked from counters, Gate completion, boss completion, and context. | Stored in client-controlled save; some counters are also incremented by recovery seals. No independent award ledger. |
| Titles | Partially implemented | Earned titles are appended to `player.titles`; profile lists them. | No title selection; `player.title` remains a separate displayed string and is not updated by title awards. |
| Gate progression | Implemented | Sequential Gates; completion state is set by mastery evaluation and unlocks the following Gate. | `completedAt` and `unlocked` are trusted when a structurally valid save is loaded or received by the server. |
| Arcana progression | Partially implemented | Completing Gate 9 moves the current position to Gate 1 of the next Arcana. | No independent Arcana level/mastery progression; Arcana state is represented through Gate positions and titles. |
| Unlocks | Implemented | Sequential Gate unlocks depend on the preceding Gate's `completedAt`. | No XP/Level, MP, SP, or skill-based unlock rules. Server does not verify the prerequisite. |
| Quest rewards | Implemented | Static quest rewards are applied for accepted stages and completed boss trials; deferred seal rewards can be released once. | Client-side calculation and no server-side idempotency key or reward authorization. |
| Reward history | Partially implemented | `progress.events` stores compact events (capped at 400); `progress.history` stores evaluation records (capped at 1,500); attribute snapshots are capped at 120. | All are inside the mutable save; no dedicated reward ledger, immutable database history, or reward-history UI. |
| Progression UI | Partially implemented | Dashboard and navigation show Level; profile shows attributes, resources, achievements, and titles; journey screens show Gate/Arcana status and mastery. | No complete reward lifecycle/history view or Level-up reward flow; some data is displayed without its formula or meaning. |
| Player-facing explanations | Partially implemented | Evaluation feedback, mastery checks, next-step recommendations, and a reward ceremony are shown. | No consistent explanation of XP curve, resource uses, reward provenance, or how attribute gains map to demonstrated capability. |

No separate, implemented feature corresponding to skill progression, MP/SP spending, or character-level rewards was found. Documentation may describe intended concepts, but those do not constitute implemented behavior.

## 4. Reward lifecycle analysis

| Reward-producing action | Trigger and calculation | Duplicate protection | Persistence and auditability | Integrity assessment |
|---|---|---|---|---|
| Accepted stage | `useGameStore.complete()` -> `completeQuest()` -> `evaluateSubmission()`. The stage's authored reward object is passed to `applyRewards()`. XP uses `scaleXp()` (0.9 Gentle, 1 Standard, 1.15 Austere, rounded). Attributes are scaled by evaluation quality. | Stage `completedAt`, stage order, daily-stage limit; rejected stages do not apply rewards. | Full state is committed locally and uploaded as JSON. A `TASK_COMPLETED` event records reward amounts; history records evaluation metadata. | Correctly gated in the normal client flow, but a modified client can submit a fabricated valid save because the server does not replay the flow. |
| Accepted revision after a recovery seal | `reviseEvidence()` reruns evaluation. On first accepted revision, the saved deferred difficulty is used to pay the original quest reward and quality-scaled attributes. | The `deferred` record is deleted after payout, so ordinary repeat revisions do not pay again. | State and event/history updates are saved with the rest of the player JSON. | Local exactly-once behavior is present; server does not independently verify the transition or payout. |
| Boss/final-trial quest | `ritualAction('finish')` validates time, attestation/observation, outcome, self-rating, and accepted reflection, then invokes `completeQuest()` for the boss quest. Boss reward comes from authored quest data. | `bossCompletedAt` prevents a second boss payout; ritual completion is separately represented. | Same mutable save and event stream. | The normal ritual path is guarded. Save validation checks ritual record shape, not that timestamps, segments, score, or outcome were produced by the ritual state machine. `completeQuest()` itself checks for an attempt with `status === 'completed'`, not its full authenticity. |
| Gate completion | `settle()` consumes `evaluateGateCompletion()`. On first completed status it marks the Gate, unlocks the next Gate/Arcana, and checks achievement/title rules. | `completedAt` gates the one-time transition. Achievement/title arrays also prevent duplicate appends in normal execution. | Completion and unlock are fields in the save. No separate Gate-completion or unlock ledger event. | The normal engine uses explicit checks. A client-supplied `completedAt`/`unlocked` value is not re-derived by the save endpoint. |
| Recovery seal | `sealStage()` is available only after the configured unsuccessful-attempt count. No XP/resources/attributes are applied and the sealed stage earns no mastery credit. It increments `questsCompleted` and `practiceMinutes`, advances streak state, then calls `settle()`. | One completion per stage; deferred payout is released once on accepted revision. | `STAGE_SEALED` event and evaluation history are stored in the save. | Intended reward withholding is implemented for currencies/attributes/mastery. However, the incremented counters are immediately used by achievement evaluation, so counter-based achievements such as First Flame, Twenty Steps, and Hundred Minutes can be reached through sealed stages. Whether this is intended is not stated by the seal policy. |
| Commitment completion | Commitment API records the user's completion report and computes on-time/late status from the server clock. | API uses per-user idempotency keys and transactional state changes. | Separate SQLite commitment/event tables; commitment events are append-only. | This does not award XP, resources, attributes, mastery, achievements, or Gate unlocks. Completion is not cross-validated against Gate evaluation; it must not be treated as progression evidence. |

### Formula and reward details

- Stage reward values are authored in quest data. There is no dynamic reward formula based on Level or mastery.
- `scaleXp()` independently maps difficulty to the same factors listed in `DIFFICULTY`. The `DIFFICULTY.xpMul` field is not used by that function.
- `DIFFICULTY.durationMul` is not applied by the progression engine or daily-plan generator. Settings UI text says difficulty changes XP and duration, but inspected behavior changes XP only; displayed/recommended session minutes are driven by quest duration and daily-duration settings.
- Attribute gains are positive authored values scaled by accepted quality with a minimum rounded gain of 1 for a positive value, then capped at 100. Boss attribute gains are not quality-scaled.
- XP/resources are participation rewards for accepted work, not a score of demonstrated capability. This is stated in the engine comments and should remain distinct from mastery.
- `progress.events` and evaluation history are not immutable. They can be removed or rewritten along with the save, and old entries are truncated.
- The separate Commitment System ledger is a useful contrast: it has request idempotency, append-only commitment events, and database constraints, but it is a different domain and does not provide an RPG reward audit trail.

## 5. Character-level audit

There is a real **derived Level display**, but not a full character-level system.

- [`levelFromXp()`](../src/services/progression/xp.js#L1) begins at Level 1 with a 200-XP first threshold. After each level, the next threshold is rounded from the previous threshold multiplied by 1.12. The function returns current Level, XP into the level, and XP to the next level.
- [`scaleXp()`](../src/services/progression/xp.js#L13) applies the difficulty multiplier to authored quest XP.
- `Dashboard` and `WorldLayout` call `levelFromXp(player.xp)` for presentation; quest completion includes the derived level in its result/ceremony.
- The canonical player model stores XP but not Level. State validation tolerates an optional `player.level`, but the calculation and UI ignore that value.
- No maximum Level, level-up state transition, level-up reward, level-based unlock, or separately persisted level history was found.
- Level is therefore best described as an XP-derived RPG display metric. It does not currently represent or authorize capability/mastery.

## 6. Attributes, skills, and mastery

### Attributes

The nine attributes are Focus, Discipline, Awareness, Knowledge, Communication, Emotional Balance, Perspective, Connection, and Wisdom. Values are integers from 0 to 100. Quest data associates reward increments with one or more attributes. Stage increments are scaled by accepted evaluation quality; boss increments use the authored values. Gains are capped at 100.

Attribute values and recent snapshots are stored in the player save. The profile and world layout display them. No implementation was found that independently evaluates these attributes, uses them to authorize progression, or makes the player's current attribute score influence quest eligibility/difficulty. The recommender's `attribute` field is a suggested label sourced from Gate/quest metadata; it is not a skill check.

### Skills and competencies

No distinct skills or competency records, definitions, scoring rules, progression history, or skill UI were found. The current model should not be described as having independent skills.

### Gate mastery

`evaluateGateCompletion()` computes a Gate-specific weighted score:

| Signal | Weight |
|---|---:|
| Accepted practice stages | 20% |
| Distinct practice-day consistency | 15% |
| Accepted reflection quality | 15% |
| Accepted application evidence | 20% |
| Final-trial score | 30% |

The default completion threshold is 0.70. In addition to the score, all Gate stages must be represented, there must be at least `ceil(stage count / max stages per day)` distinct credit-bearing days, at least four accepted stage reflections, at least two accepted application-phase reflections, and a completed ritual. Sealed stages count toward checklist completion but not accepted practice/reflection/application credit or the corresponding practice-day dates. Therefore a Gate can still complete with some sealed stages if the remaining accepted evidence, application, distinct-day, ritual, and weighted-score requirements pass; this is consistent with the explicit four-of-seven accepted-reflection rule, not evidence that every stage must be accepted.

Mastery is evidence-dependent in the limited sense that it consumes stored evaluation evidence and ritual results. It remains self-report: the system cannot establish that an action happened in the real world. The score is Gate-specific; no global mastery score exists. There is no independent mastery history or server recalculation.

`record.completedAt` takes precedence in `evaluateGateCompletion()`: once set, the evaluation reports `COMPLETED` and no missing checks even if underlying evidence is later altered or no longer meets the checks. Normal accepted revisions can change the displayed score but do not revoke the already-persisted completion or unlock.

### Achievements and titles

Achievements are a fixed list based on counters, streaks, completed Gates/bosses, and a Gate completion context. Titles are appended from achievement, Arcana, or Gate conditions. The profile lists unlocked titles, but no in-app title-selection action was found. The active `player.title` shown in the navigation/profile is separate and is not assigned by `settle()`.

### Conceptual distinctions and configuration issue

The active mastery weights live in `src/config/gmp.js`. `src/config/constants.js` still exports an unused `MASTERY_WEIGHTS` with a different schema and different weights (including `boss` rather than `finalTrial`). Repository search found no use of that constant beyond its definition. This is a maintenance hazard: changes to it would not change actual mastery.

The player's `masteryThreshold` defaults to 0.7 and is consumed by mastery evaluation, but it is not exposed in Settings. The save validator accepts any threshold from 0 to 1. In the current client-authoritative model, a modified/imported state can therefore lower the weighted-score requirement; server validation does not restore the default or recompute the Gate.

## 7. XP, MP, and SP economy

| Measure | Implemented earning | Use/spending/unlocking | Persistence and display | Ambiguity or risk |
|---|---|---|---|---|
| XP | Authored stage/boss rewards, multiplied by difficulty and rounded. | Drives the derived Level display only. No spending flow or XP-based unlock found. | Player JSON; shown in progression UI as part of Level progress. | The server trusts the supplied total; no authoritative reward ledger. |
| MP | Authored quest reward amounts; also accumulated on the Gate record. | No MP spending, unlock, or gate-completion condition found. Gate mastery is a separate weighted score. | Player JSON; Gate totals also persist. | Documentation calls MP “Mastery Points,” which risks conflating it with actual Gate mastery. |
| SP | Authored quest rewards plus streak bonuses: +1 for started/continued activity, +2 for returning after interruption. | No spending or unlock use found. | Player JSON; resource UI. | Documentation calls SP “Streak Points,” but authored quest SP means the code does not reserve it exclusively for streaks. |

The data model documentation names AP, DP, KP, and CP as additional resources. They are awarded from authored quest data and accumulated; no spending or unlock uses were found in the inspected source. They are outside the requested XP/MP/SP focus but reinforce that the current resource model is accumulation-only.

No currency conversion, economy sink, cap, server-side balance validation, or explicit relationship between MP and Gate mastery was found. Those meanings should remain documented as unclear rather than inferred from the labels.

## 8. Integrity, security, and persistence findings

### Confirmed implementation facts

1. **Progression is client-calculated.** Quest submission, evaluation, reward calculation, attributes, mastery, achievements, titles, and unlocks all run in browser code.
2. **The save server validates shape, not entitlement.** `PUT /api/save` checks `validateLoadedState(state)`, then stores the provided JSON. It does not rerun `completeQuest()`, compare reward deltas, validate evidence provenance, or recalculate mastery/unlocks.
3. **A modified user client can fabricate its own structurally valid progression save.** The validator accepts finite nonnegative XP/resources, bounded attributes, achievement/title string arrays, player position, valid-looking Gate completion/unlock timestamps, valid-looking evidence/ritual records, and any `masteryThreshold` in [0,1]. It does not require these fields to be derivable from recorded actions. A user can also import a save after the same structural check.
4. **Account ownership is enforced on the save route.** The route obtains the user from the bearer token and reads/writes by that user's ID. The evidence inspected supports a same-account trust limitation, not a claim that one user can write another user's save.
5. **Optimistic revisions address accidental concurrent overwrites, not tampering.** A stale update is rejected unless the client explicitly selects `force`; either accepted write still contains client-authored progression.
6. **No progression reward ledger exists.** Player XP/resources and progress history/events are inside a mutable JSON save. `progress.events` is capped at 400, evaluation history at 1,500, and attribute snapshots at 120. There is no append-only RPG reward table or independent reward transaction.
7. **Schema versioning is limited.** The client/server accept schema version 1. `normalizeLoadedState()` fills optional attribute defaults; the inspected code does not provide a progression-specific version migration path for other save versions.
8. **Commitment integrity is separate.** Commitment operations use user-scoped idempotency, transactions, ownership checks, a unique active commitment, and append-only event constraints. Commitment completion reports are not linked to Gate evaluation or RPG rewards.

### Normal-flow safeguards that do exist

- The engine checks Gate unlock state, stage order, daily stage limits, duplicate stage completion, and duplicate boss completion.
- Rejected stage submissions persist as drafts and do not award the normal stage rewards.
- A sealed stage withholds XP, resources, attributes, and mastery credit; its deferred reward is released once after an accepted revision.
- The ritual state machine enforces stage completion, elapsed active time, observation/attestation, an outcome, self-rating, and accepted reflection in its normal finish path.
- `settle()` applies a Gate completion transition once based on `completedAt`.
- Existing tests cover local duplicate prevention, rejected-stage reward safety, ritual requirements, recovery seals, and structural save validation.

These are useful client-domain rules, but they do not make progression authoritative when a client can submit an entire save.

### Paths that can produce non-evaluation progression

- **Save fabrication:** A modified/imported save can directly set XP, MP/SP/other resources, attributes, accepted-looking evidence, `completedAt`, and `unlocked`. The server does not replay the intended evaluation requirements. This is the clearest path to fabricated progression.
- **Threshold manipulation:** A save can set `masteryThreshold` anywhere from 0 to 1. The server's structural validation allows it, and mastery uses it.
- **Recovery counters and achievements:** `sealStage()` intentionally withholds the named stage rewards and mastery credit but increments `questsCompleted`/`practiceMinutes` and calls `settle()`. Counter-based achievements can consequently be unlocked by sealed stages, despite their descriptions saying “Complete” quests/practice. The intended policy for these achievements on a self-reported seal is not explicit.
- **Self-report boundary:** Accepted evaluations and ritual outcomes are claims in text; they are not external verification that a real-world action happened. This is a product/trust limitation, not evidence that the deterministic evaluator has an external proof source.
- **Boss save records:** `validRitualAttempt()` validates field shapes and allowed values, not the state-machine chronology or whether a timer/score was produced by `applyRitualAction()`. The server then accepts the structurally valid save without replaying ritual rules.

### Duplicate submissions and concurrency

The local engine prevents ordinary duplicate stage/boss payouts. The deferred reward is one-time because its marker is removed when released. The save API uses a revision to prevent stale writes, and there is no server reward endpoint to retry independently.

There is no per-progression-action idempotency key or transaction because progression changes are submitted as whole-save replacements. Consequently, the local guards are not server-side authorization or a reward ledger. The inspected code does not demonstrate a cross-user duplicate-reward exploit; the confirmed issue is that each authenticated owner can author their own progression save.

### Test evidence and missing security invariant

- `src/test/engine.test.js`, `src/test/gmp.test.js`, `src/test/evaluation.test.js`, and `src/test/safety.test.js` exercise normal-flow evaluation, duplicate prevention, recovery, ritual, and reward behavior.
- `server/server.test.js` tests optimistic revision handling and rejects malformed version-1 saves. It does not test rejection of a structurally valid but semantically fabricated save.
- `server/commitments.test.js` tests the separate commitment idempotency and append-only event behavior; those tests do not establish progression reward authority.
- No inspected test asserts that the server independently recomputes or authorizes an RPG reward, Gate completion, mastery threshold, or unlock.

## 9. Quest Intelligence and AI boundaries

### Deterministic recommendations

There is no autonomous AI-based quest generator in the inspected progression flow. `recommend.js` is deterministic candidate selection:

- It reads the current Gate/stage, stage attempts and stored evaluation quality, recent accepted evidence criteria, streak dates, daily-duration setting, and Gate-specific requirements.
- It selects a main, gentle/re-entry, revision, ritual, or rest recommendation and explains why.
- Difficulty adaptation is bounded: support can produce a shorter/gentler recommendation; a harder setting is only suggested. The harder suggestion does not change `settings.difficulty`.
- The recommendation does not change the canonical quest, its rubric, its reward, Gate state, or progression.
- `generateDailyPlan()` separately fills a template from the next canonical stage, daily-duration setting, and standard secondary/reflection prompts. It does not adapt the actual quest rubric or reward.

Thus “adaptive difficulty” currently changes recommendation/presentation and suggested time, not the authored real-world task or its acceptance requirements.

### Coach

The Coach uses a BM25-style keyword search over static Gate descriptions and tasks (`server/coach/retriever.js`) and a rule-based provider that returns an excerpt and a practice prompt (`server/coach/provider.js`). It does not consume player history or alter progression. No language-model Coach implementation was found in the current provider.

### Semantic Analyzer / Gemini

The Gemini semantic provider and contract exist, but the inspected Gate submission path uses the deterministic `evaluateSubmission()` directly and does not call the semantic endpoint. `EvaluationLab` calls the deterministic evaluator in memory and explicitly does not load or write a player save.

The `/api/semantic-analysis` route is development-only, additionally gated by a feature flag and developer user IDs, and returns categorical action/evidence citations with `advisory: true` and `progressionModified: false`. Its contract says a quotation establishes textual provenance, not truth; requirements remain disabled. This route is not a Gate-completion or reward authorization path.

### Future integration boundary

Keep all intelligence advisory. Recommendations may inform which existing canonical task is surfaced, and semantic tools may return constrained evidence facts/citations. Neither should grant currency, change an attribute, mark a Gate complete, or unlock content. A server-owned progression command should apply deterministic policy to trusted/canonical inputs and persist the authorized result.

## 10. Prioritized gap analysis

| Gap ID | Category | Problem | Player impact | Technical risk | Priority | Dependencies |
|---|---|---|---|---|---|---|
| G-01 | Critical integrity | The server stores client-authored progression after structural validation; no authoritative evaluation/reward/unlock calculation. | Any owner can make a save report progression they did not earn; mastery and rewards cannot be trusted as canonical. | High: reward and unlock state are not protected by a server trust boundary. | Critical | Define server-owned progression commands and ownership/idempotency boundaries. |
| G-02 | Critical integrity | `masteryThreshold` is persisted and accepted in [0,1] although Settings does not expose it; `completedAt` and `unlocked` are accepted without semantic derivation. | Gate requirements can be weakened through a modified save and old completion flags cannot be independently audited. | High: mastery/unlocks depend on client-controlled values. | Critical | G-01; define which policy/config is server-owned and how legacy completions are handled. |
| G-03 | Critical integrity / history | Rewards and evaluation history share the mutable save; there is no immutable progression ledger. | Players and support staff cannot reliably explain or audit reward provenance after a save is edited or truncated. | High: no independent record for duplicate detection or reconciliation. | High | G-01; define ledger event schema and retention/migration policy. |
| G-04 | Data model | Skills/competencies are absent; attributes are reward totals rather than independently evidenced capability. | The product's distinction between RPG Level and demonstrated capability is only partially represented. | Medium: future adaptive progression could infer ability from the wrong field. | High | Agree on attribute/skill/mastery meanings before implementation. |
| G-05 | Economy | MP and SP are accumulation-only; MP label overlaps conceptually with Gate mastery, and SP mixes streak and authored rewards. | Players cannot understand what these resources mean or why they are earned. | Medium: future rewards/unlocks may rely on ambiguous balances. | High | Product decision on currency semantics and sinks. |
| G-06 | Recovery policy | A sealed stage increments quest/minute counters used by achievements even though the stage was not accepted. | Some achievement unlocks may feel inconsistent with the “rewards held back” recovery promise. | Medium: achievement truthfulness and consistency. | Medium | Decide whether seals count for each counter/achievement category. |
| G-07 | Character progression | Level is a derived number only; there are no level rewards, max-level rules, level history, or Level-based unlocks. | Level may appear more substantial than its current behavior and can be confused with real capability. | Low to medium: mostly product-model clarity until new rewards depend on it. | Medium | Define Level's distinct RPG role and intended benefits. |
| G-08 | Mastery configuration | Unused `MASTERY_WEIGHTS` conflicts with active `GMP.weights`; threshold is save-configurable. | Maintainers may tune an inactive constant or unintentionally change player policy. | Medium: configuration drift and inconsistent interpretation. | Medium | G-01; choose one authoritative configuration source. |
| G-09 | Player-facing | No player-facing immutable reward history or detailed reward explanation; title selection is absent. | Players cannot inspect why totals changed or use earned titles as a customization. | Low to medium: progression feels less legible and titles are passive. | Medium | G-03 for trustworthy history; title UX decision. |
| G-10 | Intelligence integration | Recommendations are local deterministic suggestions; Coach is static/rule-based; semantic analysis is isolated and advisory. | No adaptive capability model or player-history-aware coaching exists. | Low today; higher only if future AI output is allowed to affect progression. | Medium | G-01 and G-04; keep AI outside reward authorization. |
| G-11 | Persistence/migration | Save schema is version 1 with structural normalization only; no progression ledger migration exists. | Future model changes may leave older saves unreadable or require risky manual conversion. | Medium: migration compatibility becomes harder as progression data grows. | Medium | Define versioned migrations before schema expansion. |
| G-12 | Difficulty behavior | UI/config includes a duration multiplier, but actual difficulty application affects XP only. | The player-facing promise and actual quest-duration behavior differ. | Low: expectation mismatch, not a reward-integrity bypass. | Low | Decide whether duration should change or explanation should be narrowed. |

### Confirmed vulnerabilities vs. design limitations

- **Confirmed integrity vulnerability/design gap:** The API accepts a validly structured save without authenticating the progression inside it. The owner can fabricate their own XP, attributes, evidence, completion, and unlock state.
- **Confirmed policy-control gap:** `masteryThreshold` is client-controlled within an allowed range and is used by completion evaluation.
- **Not established:** Cross-account save modification, arbitrary server-side code execution, or a path to write another user's progression through the inspected save route.
- **Design limitation, not proof of false evaluation:** Self-reported reflections and ritual data do not establish real-world truth.
- **Existing safeguard:** Normal local engine flows reject low-information submissions and protect reward payout on duplicate calls; that safeguard is not server-authoritative.

## 11. Recommended future modular-monolith architecture

Retain the existing modular monolith; do not split progression into services. Separate these responsibilities in code and contracts:

1. **Evaluation** - deterministic evaluation and optional advisory evidence interpretation; emits versioned evidence/decision data, never rewards.
2. **Reward calculation** - pure calculation from canonical quest data, approved difficulty, and accepted event; return a transparent breakdown.
3. **Reward authorization** - server-side command checks ownership, canonical quest/stage, accepted evaluation, prior completion, policy version, and idempotency key before granting.
4. **Character XP and Level** - independently derive Level from authorized XP events; define Level rules/rewards separately from demonstrated mastery.
5. **Attributes and skills** - decide whether attributes are numerical RPG stats, evidence-backed capabilities, or both through distinct models; introduce skills only with explicit definitions and validation.
6. **Mastery evaluation** - Gate-specific evidence aggregation with versioned thresholds; record inputs and result so future policy changes do not silently rewrite past awards.
7. **Gate and Arcana unlocks** - evaluate canonical prerequisites in the progression command; do not infer authority from a client-supplied completion flag.
8. **Achievements and titles** - evaluate from authorized domain events and explicit recovery policies; keep earned titles separate from selected active title.
9. **Reward history/audit** - append-only ledger events with user, source action, policy/evaluator version, reward deltas, and idempotency key; corrections should be compensating events, not edits to past entries.
10. **Player explanations** - derive player-visible explanations from the same authorized result that updates state, including why a reward was granted/withheld and how a value changed.
11. **Persistence/migration** - use explicit save/ledger schema versions and tested migrations; retain optimistic concurrency for devices, but do not treat it as anti-tampering.
12. **Intelligence boundary** - deterministic recommendation and any future Coach/Semantic Analyzer may propose or explain actions. A server-side policy command remains the only component allowed to grant progression.

A future request should not equate every existing XP award with a real-world capability claim. XP/Level can reward RPG participation while attribute/skill/mastery decisions use their own explicit evidence rules.

## 12. Exact files inspected

### Core progression, evaluation, and data

- `src/services/progression/engine.js`
- `src/services/progression/mastery.js`
- `src/services/progression/xp.js`
- `src/services/progression/achievements.js`
- `src/services/progression/unlocks.js`
- `src/services/progression/recommend.js`
- `src/services/progression/ritual.js`
- `src/services/progression/streak.js`
- `src/services/progression/reflection.js`
- `src/services/evaluation/engine.js`
- `src/services/evaluation/protocol.js`
- `src/services/evaluation/semanticContract.js`
- `src/services/quests/dailyPlan.js`
- `src/config/constants.js`
- `src/config/gmp.js`
- `src/config/evaluation.js`
- `src/config/routes.js`
- `src/domain/models.js`
- `src/data/catalog.js`
- `src/data/gateFactory.js`
- `src/data/dayPath.js`
- `src/data/arcanas.js`
- `src/data/achievements.js`
- `src/data/beastGates.part1.js`
- `src/data/beastGates.late.js`
- `src/data/humanGates.early.js`
- `src/data/humanGates.late.js`
- `src/data/sageGates.early.js`
- `src/data/sageGates.late.js`
- `src/data/requirements/schemaV1.js`
- `src/data/requirements/validateRegistry.js`

### Store, persistence, and UI

- `src/store/useGameStore.js`
- `src/services/storage/storage.js`
- `src/services/api/client.js`
- `src/App.jsx`
- `src/pages/Dashboard.jsx`
- `src/pages/Journey.jsx`
- `src/pages/Arcanas.jsx`
- `src/pages/Realm.jsx`
- `src/pages/Gate.jsx`
- `src/pages/Ritual.jsx`
- `src/pages/EvaluationLab.jsx`
- `src/pages/Coach.jsx`
- `src/pages/Others.jsx`
- `src/pages/Settings.jsx`
- `src/components/WorldLayout.jsx`
- `src/components/WorldChamber.jsx`
- `src/components/Ceremony.jsx`
- `src/components/ProgressionIdentity.jsx`

### Server and commitment boundary

- `server/index.js`
- `server/db.js`
- `server/auth.js`
- `server/commitments.js`
- `server/coach/retriever.js`
- `server/coach/provider.js`
- `server/geminiSemanticProvider.js`

### Tests reviewed

- `src/test/engine.test.js`
- `src/test/gmp.test.js`
- `src/test/evaluation.test.js`
- `src/test/safety.test.js`
- `src/test/semanticContract.test.js`
- `src/test/requirements.test.js`
- `src/test/evaluation-lab.test.jsx`
- `server/server.test.js`
- `server/commitments.test.js`
- `server/geminiSemanticProvider.test.js`

### Documentation reviewed

- `docs/DATA_MODEL.md`
- `docs/PROGRESSION_SYSTEM.md`
- Relevant progression and trust-model sections of `docs/PRODUCT_SPEC.md`

## 13. Implementation-readiness assessment

**Not ready to implement the full RPG progression target without product and trust-boundary decisions.** The repository already has a coherent local quest/reward loop, Gate-specific mastery, sequential unlocking, and useful tests for normal-flow safety. The most important prerequisite is deciding whether progression is authoritative on the server or intentionally user-editable/local-first. If server authority is required, define the progression command and reward ledger before adding more currencies, skills, achievements, or AI-driven adaptation.

Before feature implementation, clarify:

1. Whether Level is only an XP-derived display or should have its own rewards/unlocks.
2. Whether attributes are RPG stats or evidence-backed capabilities; how separate skills relate.
3. What MP and SP mean and whether they should be spendable.
4. Whether sealed recovery counts toward achievement counters.
5. Whether the mastery threshold is fixed policy or a player-selectable setting.
6. Whether title awards should automatically set the active title or require player selection.
7. Whether a user's progression is trusted as self-authored or must be protected by server-authoritative validation.

**No application source code, tests, configuration, or database files were modified to produce this audit.**
