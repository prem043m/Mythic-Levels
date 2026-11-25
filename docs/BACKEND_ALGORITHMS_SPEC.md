# Mythic Levels V5 — Backend Algorithms Spec

**Status:** Draft for approval · **Owner:** Prem · **Scope:** Track A (server-authoritative progression)
**Depends on:** RPG_PROGRESSION_R0_PRODUCT_POLICY.md, RPG_PROGRESSION_API_DESIGN.md, RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md, RULES.md

---

## 1. Purpose

This document specifies the algorithms the backend needs so that progression is **server-authoritative, deterministic, explainable and testable**. Each algorithm has inputs, outputs, complexity, invariants and the tests that prove it. It is the contract that R1–R8 implementation follows.

It does not approve any R0 decision. Where an algorithm depends on a pending R0 row, that row is named under **Decision needed**.

## 2. Ground rules (apply to every algorithm)

1. **Pure functions.** No clock reads, no randomness without a seed, no database or network access inside an algorithm. The command layer passes in `now`, `dateKey`, state and ids, and persists the result.
2. **Versioned.** Every result carries a `policyVersion` (for example `rpg-policy-2026.1`). Changing a formula, threshold or weight means a new version and a new R0-style decision (RULES §75–76). There are no silent changes.
3. **No AI in the reward path.** AI (Gemini) may explain a result after the fact (RULES §97). It never produces or alters one.
4. **No loss mechanics.** No algorithm outputs a negative reward, a penalty or a visible demotion (RULES: no shame or loss).
5. **No raw reflection text stored server-side in V1** (recommended R0 privacy position, still pending). Algorithms that need text receive it for the duration of one request and persist only derived values: scores, reason codes and fingerprints.
6. **Fixtures first.** Every algorithm ships with input → expected-output fixtures before its implementation is merged.

## 3. Verified against the code (2026-11-23)

Checked by running the repo on branch `update/v5` and reading the source. Baseline: `npm run verify` passes (oxlint 0 errors, 334 Vitest and 78 server tests, build OK). These are facts. Fixtures for every "Preserve" item are generated from this behavior.

| # | Fact | Source |
|---|---|---|
| V-1 | The first level costs 200 XP. Each later cost is `Math.round(previousCost × 1.12)`. `scaleXp(base, difficulty)` is `Math.round(base × xpMul)` with xpMul gentle 0.9, standard 1, austere 1.15. `DIFFICULTY` also holds `durationMul` 0.75 / 1 / 1.25, which is unused | `src/services/progression/xp.js`, `src/config/constants.js` |
| V-2 | Mastery weights: practice 0.20, consistency 0.15, reflection 0.15, application 0.20, finalTrial 0.30. The threshold is `DEFAULT_MASTERY_THRESHOLD = 0.7` in `constants.js`, resolved as `state.settings.masteryThreshold ?? 0.7`, so it is **client-editable today**. Seal gates: all 7 stages complete; practice on at least `ceil(7 / maxStagesPerDay)` = 4 distinct days; at least 4 accepted reflections; at least 2 accepted application-type reflections (phases resistance, application, challenge); ritual done; score + 1e-9 ≥ threshold, otherwise `NEEDS_MORE_PRACTICE` | `src/config/gmp.js`, `constants.js`, `src/services/progression/mastery.js` |
| V-3 | XP is rounded with `Math.round` **per award**, inside `applyRewards`, as `scaleXp(rewards.xp, difficulty)` (0 if absent) added to `player.xp` | `engine.js` |
| V-4 | Evidence fields per phase: recognition (situation, reflection; optional difficulty), observation (situation, difficulty, outcome), practice (action, outcome), resistance (action, difficulty, outcome), application (situation, action, outcome), challenge (action, difficulty, outcome, reflection), trial (outcome, reflection). The code field `difficulty` is `challengeContext` in the R0 public contract. **No maximum string length is enforced today**; there is only a 12-character minimum in `reflection.js` | `protocol.js`, `dayPath.js`, `reflection.js` |
| V-5 | `recommendNextPractice(state, today)` builds candidates by rule, then ranks them by a weighted score (`EVAL.ranking` over gate, need, fit, time, recovery). Output `kind` is one of `stage`, `re-entry`, `revise`, `ritual`, `tomorrow` (2 stages already done today) or `next-gate`. Fields: gateId, attribute, focus, kind, title, minutes, stageDay, context, scaffold, reason, difficultySuggestion, offset, ranking. It already contains an adaptive layer (`adapt.offset`, `needsRecovery`, `difficultySuggestion`) | `recommend.js` |
| V-6 | Streak uses local `YYYY-MM-DD` keys and the player's `availableDays`. Same day: no change. No available day skipped: `current + 1` and `longest` updated. At least one available day skipped: `current = 1`, `interrupted = true`, kind `returned`. XP and progress are untouched | `streak.js`, RULES §25 |
| V-7 | The existing rule-based evaluator (`ruleBasedEvaluator` and `evaluateSubmission` in `src/services/evaluation/engine.js`) already scores these criteria: `actionSpecificity`, `difficultyAwareness`, `reflectionQuality`, `length`, `duplicate` and `taskRelevance`. Statuses include `ACCEPTED` and `REVIEW_REQUIRED` (when `taskRelevance` is 0 and `actionSpecificity` ≥ 50). `qualityScore` scales attribute gains only. `taskRelevance` gives partial credit for even 1–2 words that match the Gate's broad vocabulary, so a loosely related or off-topic text can still be `ACCEPTED` | `src/services/evaluation/engine.js`, your audit |

Numbers marked **(proposed)** below are starting values, not decisions.

---

## 4. Build order and task mapping

| Algorithm | Roadmap task | Depends on |
|---|---|---|
| ALG-10 Integrity layer | R1 (schema), R3 (command) | none |
| ALG-04 XP and level math | R2 | V-1, V-3 |
| ALG-01 Evaluator | R2 | V-4 |
| ALG-02 Near-duplicate detector | R2 | privacy decision |
| ALG-05 Mastery | R2 | V-2 |
| ALG-03 Reward policy | R2 | ALG-01, 04, 05 |
| ALG-06 Date and streak engine | R3 | server timezone decision |
| ALG-11 Migration reconciliation | R6 | R1–R5 |
| ALG-07 Revision scheduler | Phase 2 (after R3) | ALG-06 |
| ALG-08 Daily quest selector | Phase 2 (after R3) | ALG-06, V-5 |
| ALG-09 Adaptive difficulty (port the existing layer) | Phase 2 (after R3) | ALG-01 |

Proposed module layout, one file per algorithm, all pure: `server/progression/{canonical,ledger,levels,evaluator,similarity,mastery,reward,calendar,streak,revision,daily,difficulty,reconcile}.js`.

---

## 5. Algorithms

### ALG-01 Evaluator

**Purpose:** Decide whether a stage submission is accepted, needs revision or is rejected, deterministically and with explainable reasons.

**Signature:** `evaluateSubmission({ phase, evidence, challengeContext, difficultyMode, priorFingerprints, policyVersion }) → Evaluation`

**Output:** `{ verdict: 'accepted' | 'needs-revision' | 'rejected', criteria: [{ id, passed }], dimensions: { <name>: 0..1 }, quality: 0..1, missingCriteriaIds: [], reasonCodes: [], fingerprint, policyVersion }`

**Algorithm**
1. **Validate shape and bounds** against the phase schema from the R0 table. Oversize or wrong-type fields return `rejected` with `schema-violation`. Never truncate silently.
2. **Normalize text:** Unicode NFKC, trim, collapse whitespace. Keep the original for length rules and use a lowercased copy for matching.
3. **Evaluate criteria:** each phase defines a fixed list of criteria (for example minimum length, a required field present, an "application" statement for application phases). Each is a pure predicate that returns `passed`.
4. **Score dimensions:** each dimension is a bounded 0..1 value from deterministic features (length adequacy, field completeness, specificity cues). The feature list lives in the policy, not in the UI.
5. **Duplicate check:** run ALG-02 against `priorFingerprints`. A near-duplicate adds the criterion `distinct-from-prior` as failed.
6. **Verdict:** `accepted` if every required criterion passes. `needs-revision` if only revisable criteria fail. `rejected` for schema violations.

**Relevance (proposed new criterion, from live testing, see §8):** a deliberately off-topic Stage 6 submission was accepted and rewarded. The current checks are structural (fields present, minimum length), so unrelated text passes. Proposal: a deterministic lexical relevance score. Take the content words of the submission (lowercased, stopwords removed, light stemming) and compare them with three term sets: the stage prompt, the stage task text and the Gate lexicon, using cosine similarity over term frequencies (or BM25). A clear mismatch (no meaningful overlap with any set) gives `needs-revision` with reason `off-topic-suspected` and a neutral message. Mid values only lower a `relevance` dimension. Limits: lexical overlap misses legitimate paraphrase, so it may only block clear mismatches, and thresholds need a calibration corpus of real accepted entries. This is a rule change (RULES §75–76), so it needs decision D-13. AI relevance checks stay advisory (RULES §97) and cannot gate rewards.

**Complexity:** O(n) in total text length.

**Invariants and tests**
- Same input and policy version → identical output (run 100 times, compare serialized).
- Criteria order does not change the verdict (shuffle test).
- `rejected` and `needs-revision` never produce reward entries (asserted in ALG-03).
- Oversize input is rejected, never truncated.
- A fixture exists for each phase's pass, fail-each-criterion and boundary-length cases.
- A test fails if the R0 phase table and the evaluator's phase config diverge (this addresses the audit gap).

**Naming and limits (V-4):** the code's evidence field `difficulty` is exposed as `challengeContext` in the public contract, so the API adapter maps one to the other. Maximum string lengths do not exist in the code today, so the R0 limits are a new restriction. The client must show those limits (maxlength and a counter) before the server enforces them, so a player's long text is never rejected by surprise. Legacy evidence imported by migration is not re-evaluated against the new limits.

**Existing criteria are the baseline (V-7).** The evaluator already has `actionSpecificity`, `difficultyAwareness`, `reflectionQuality`, `length`, `duplicate` and `taskRelevance`, with statuses such as `ACCEPTED` and `REVIEW_REQUIRED`. The server evaluator ports these exactly (Preserve), and maps the engine's status names to the API's verdicts in one documented table. My criteria list above is therefore not a new design. It is the existing one.

**Known gap (your own audit, 2026-11-25):** an off-topic Stage 6 submission was accepted. `taskRelevance` already exists, but it gives partial credit for 1–2 words that match the Gate's broad vocabulary, so a loosely related text clears it. Options for decision D-14: (a) accept it as an inherent limit, since there are no leaderboards and the only person misled is the player; (b) an advisory AI note ("this looks unrelated, want to revise?") that never blocks and never changes rewards (RULES §97); (c) **tighten the existing `taskRelevance`**: match against the stage's own prompt terms and not only the Gate-wide vocabulary, and require a minimum overlap, with the threshold calibrated on real accepted and off-topic examples. Option (c) changes an existing rule, so it needs the §75 protocol and fixtures.

**Decision needed:** R0 phase schema rows, and the string limits.

---

### ALG-02 Near-duplicate detector

**Purpose:** Catch pasted, recycled or trivially edited reflections without storing the text.

**Overlap (V-7):** the evaluator already has a `duplicate` criterion. Before building this, inventory how it works (what it compares against, whether it needs raw prior text) and keep its behavior. The SimHash design below is needed only if the server cannot keep raw prior text (privacy decision) and so must compare fingerprints instead. In that case it is a port of the existing criterion to a fingerprint form, with parity fixtures.

**Algorithm:** SimHash, 64-bit.
1. Tokenize the normalized text into lowercase alphanumeric words.
2. If there are fewer than 8 tokens (proposed), return `fingerprint: null` and skip the check. Short texts give noisy hashes.
3. Build 3-word shingles. Hash each to 64 bits (first 8 bytes of SHA-256).
4. For each bit position, add +1 if the shingle's bit is set and −1 otherwise. The fingerprint bit is 1 where the sum is positive.
5. Compare with prior fingerprints (same player and same phase, last 50, proposed) by Hamming distance. Distance ≤ **6** (proposed) is a near-duplicate.

**Observed on a quick prototype:** a sentence with its last words dropped scored distance 3 against the original. An unrelated sentence scored 33. A threshold of 6 separates the two with room, but this is two samples. Calibrate on a fixture corpus before approving.

**Stored:** a 16-hex-character fingerprint and a token count. Not the text.

**Complexity:** O(n) to compute, O(50) to compare.

**Behavior:** a near-duplicate yields `needs-revision` with a neutral message ("This looks very close to an earlier entry. Add something from today."). It carries no penalty and no streak effect (RULES: no shame).

**Invariants and tests**
- Identical text → distance 0. Fingerprint is stable across runs and platforms.
- Reordering or editing a few words stays under threshold. Unrelated text stays far above it.
- A fingerprint cannot be turned back into text (document this limitation honestly: it leaks little but is not zero).

**Decision needed:** whether storing a derived fingerprint is allowed under the pending privacy row, plus the threshold and token floor.

---

### ALG-03 Reward policy

**Purpose:** Turn an accepted evaluation into ledger entries, once.

**Signature:** `computeReward({ state, evaluation, stageKey, dateKey, difficultyMode, policyVersion }) → { entries: [...], stateDelta }`

**Entry:** `{ type: 'xp' | 'mastery' | 'streak' | 'attribute' | 'unlock', amount, reasonCode, explanation }`. The `explanation` is a structured object (inputs and factors) that feeds the "why" UI. It is not free text.

**Algorithm**
1. If `verdict !== 'accepted'`, return no entries.
2. Look up the stage's base reward from the policy table (**Preserve** the existing values).
3. XP = `scaleXp(base, difficultyMode)` = `Math.round(base × factor)` with factors 0.9 / 1.0 / 1.15. Round **per award**, exactly as `applyRewards` does today (V-3). Do not sum first and round once.
4. Apply first-completion-only: a stage already credited returns no XP.
5. Attribute gains use the existing quality-scaled `scaleAttributes` and its cap. Unlocks follow the linear Gate rule only.
6. Emit entries in a fixed order so the ledger is reproducible.

**Quality is not a factor in XP (as built, V-3):** XP is `base × difficulty`, rounded per award. Quality decides acceptance and feeds mastery. This is why a lower-quality Stage 6 paid more than Stage 5 in live testing: later stages have a higher base. Preserve it (decision D-14) and say it plainly in the reward explanation (B2).

**Complexity:** O(1) per submission.

**Server-owned preconditions (your own audit, 2026-11-25):** today the daily cap (`maxStagesPerDay` = 2) and the linear Gate unlock are visible in the recommender and the UI. The server command must enforce both itself, rejecting a third stage on the same `dateKey` with `409 daily-stage-limit` and a locked Gate or out-of-order stage with `409 stage-locked`, whatever the client sends. `daily-stage-limit` is the engine's existing error name, and the locked-stage error should reuse the engine's existing name too. Today the cap counts completions whose `completedDate` equals a client-supplied day key, and all checks are client-side, so changing the device date or editing the save sidesteps them. The server-owned `dateKey` (ALG-06) closes that. Tests: a client that posts a third stage, or a locked Gate's stage directly, is refused.

**Reward basis (V-3):** XP, CP and AP come from the stage's base reward and the difficulty factor (`applyRewards`). Evaluation quality (`qualityScore`) decides acceptance and mastery and scales **attribute gains only** (`scaleAttributes`). For example, beast-02 Stage 5 pays 28 XP and Stage 6 pays 40 XP before the difficulty factor, so a later stage can pay more than an earlier one even with a lower quality score. That is current behavior, and this spec preserves it. If you want rewards to depend on quality, that is a new rule and a separate decision.

**Invariants and tests (property-based)**
- Every `amount ≥ 0`.
- Same `(state, evaluation, policyVersion)` → same entries.
- Sum of entry amounts equals the state delta.
- Re-submitting a credited stage yields zero XP.
- Level after applying entries equals `levelFromXp(totalXp)` (ties to ALG-04).
- `LEGACY_IMPORT` entries are never produced here.
- Parity: for a corpus of recorded inputs, server entries equal the current client `applyRewards` output.

**Decision needed:** formula classification (Preserve, Change, Defer), the fixed 0.70 threshold, and the seal-counter achievement row.

---

### ALG-04 XP and level math

**Verified definition (V-1):** the cost from level 1 to 2 is 200. Each later cost is `Math.round(previousCost × 1.12)`. Because rounding happens at every step, the costs and totals differ slightly from a pure geometric series.

**Rounded table (first levels):** cost 200, 224, 251, 281, 315, 353. Total XP to reach level 2, 3, 4, 5, 6 is 200, 424, 675, 956, 1271. Level 10 needs 2,956 total.

**Implementation rule**
1. Build the **integer threshold table** by running the same iteration the code uses today, rounding at every step, up to the level cap. This table is the source of truth. Generate it from the current `xp.js` and commit it as a fixture.
2. `levelFromXp` is a binary search on that table: O(log n), exact.
3. The closed form `T(L) = 200 × (1.12^(L−1) − 1) / 0.12` is a **sanity bound only**. Measured drift from the rounded table is at most 0.34% up to level 100 (for example level 50: table 426,978 versus formula 428,396). It is not exact, and a plain float version misplaced a level boundary in an earlier check, so never use it to decide a level.

**Invariants and tests**
- `levelFromXp(table[L]) === L` and `levelFromXp(table[L] − 1) === L − 1` for every level.
- Monotonic: more XP never lowers the level.
- The table matches the current `xp.js` output level by level (parity).
- The table is within 0.5% of the closed form (sanity bound).
- Client and server import the same table module (single source, ends client/server drift).

---

### ALG-05 Mastery

**Purpose:** Decide whether a Gate may be sealed.

**Signature:** `computeMastery({ evaluations, ritual, dateKeys, policyVersion }) → { score, threshold: 0.7, met, status, blockers: [] }`

**Verified behavior (V-2), preserved exactly**
1. Component scores are practice, consistency, reflection, application and finalTrial, each computed from **server-held evaluation rows only**.
2. `score = 0.20·practice + 0.15·consistency + 0.15·reflection + 0.20·application + 0.30·finalTrial`.
3. Gates: all 7 stages complete; evidence on at least 4 distinct server `dateKey`s (`ceil(7 / maxStagesPerDay)`); at least 4 accepted reflections; at least 2 accepted application-type reflections (phases resistance, application, challenge); ritual completed.
4. `met` when every gate passes and `score + 1e-9 ≥ threshold`. If the gates pass but the score is short, `status = NEEDS_MORE_PRACTICE`. `blockers` lists each failing gate with a reason code.

**The one change:** today the threshold is `state.settings.masteryThreshold ?? 0.7`, so a client can lower it (audit finding). On the server it is the fixed constant 0.7 from the policy, and the client value is ignored. This is a trust fix, not a rebalance.

**Complexity:** O(e), the number of evaluations for the Gate.

**Invariants and tests**
- Weights sum to 1.0 (asserted).
- Gate counts never decrease as accepted evidence accrues.
- A client-sent threshold is ignored (test sends 0.1 and expects no effect).
- Boundary fixtures at 0.69, 0.70 and 0.71, and at each gate's exact limit (3 versus 4 days, 3 versus 4 reflections, 1 versus 2 application reflections).
- Parity: server result equals current `mastery.js` output for a recorded corpus, with the threshold fixed at 0.7.

**Decision needed:** confirm the live weights as canonical, amend RULES.md and PRODUCT_SPEC to match, and approve the fixed threshold.

---

### ALG-06 Date and streak engine

**Purpose:** Server-owned days and streaks.

**Date key:** `resolveDateKey(nowUtcMs, timeZone) → 'YYYY-MM-DD'`, computed on the server from the account's stored timezone. The caller no longer supplies `dateKey` (RULES §35 gap).

**Streak transition (V-6, preserved):** the streak counts the player's `availableDays`, not a plain 24-hour gap. Let `skipped` be the number of available days strictly between `lastActiveDate` and `dateKey`.
- No `lastActiveDate`: `current = 1`, kind `started`.
- Same day (gap ≤ 0): no change, kind `same-day`.
- `skipped = 0`: `current + 1`, `longest = max(current, longest)`, kind `continued`.
- `skipped ≥ 1`: `current = 1`, `interrupted = true`, kind `returned`. Historical XP and progress are untouched.
- `dateKey` earlier than `lastActiveDate` (clock or timezone went backwards): no change, and a monitoring event.

**Day arithmetic:** convert date keys to `Date.UTC(y, m−1, d)` and step in whole calendar days, so daylight-saving shifts cannot create a 23- or 25-hour error. Cap the walk at 366 days. O(gap).

**Freeze tokens (new, needs a decision):** a token covers one skipped available day, so `skipped` is reduced by one per token spent. Earn rate and cap are policy parameters (`freezeCap`, `earnEveryNDays`). I am not proposing numbers.

**Server ownership of `availableDays` and timezone:** both are client settings today, so a player can edit them to avoid an interruption. The server stores both and allows changes with a cooldown (proposed: once per 7 days). With no leaderboards the stakes are low, but the streak should still mean what it says.

**Invariants and tests**
- Two submissions on the same `dateKey` never double-increment.
- Fixtures for every kind above (started, same-day, continued, returned) generated from the current `streak.js`.
- Across DST changes in at least three zones, skipped days are counted correctly.
- A timezone or `availableDays` change cannot raise a streak by more than it would have gained anyway.
- Functions take `dateKey` as an argument and never read the clock.

**Decision needed:** server-owned date, timezone and `availableDays` rule, freeze parameters, change cooldown.

---

### ALG-07 Revision scheduler (Phase 2)

**Purpose:** Bring completed Gates back at the right time. This is the spaced-repetition mechanic.

**Algorithm:** Leitner boxes 1 to 5 with intervals of **1, 3, 7, 14, 30 days (proposed)**.
- Each completed Gate starts in box 1 with `dueDate = sealDate + 1`.
- Accepted revision: box + 1 (capped at 5). `dueDate = reviewDate + interval(box)`.
- Revision not done or weak: box − 1 (floor 1). This is internal scheduling only. The UI shows "ready to revisit" and never a demotion.
- Selection: among due items, sort by days overdue (capped so a long absence does not pile up guilt), then by Gate order. **At most one revision quest per day.**

**Complexity:** O(m log m) for m completed Gates, with m ≤ 27.

**Rewards:** the scheduler decides *what to show*. Revision rewards stay as defined by the R0 policy and remain deferred until decided.

**Invariants and tests:** due dates are never in the past relative to the last review. Box stays within 1–5. The same state and date give the same selection. A long gap yields one revision quest, not a backlog.

**Decision needed:** intervals, demotion rule, daily cap.

---

### ALG-08 Daily quest selector (Phase 2)

**Purpose:** One specific, fresh quest per day that is stable within the day.

**Relation to the existing plan (inventory 2026-11-24):** `generateDailyPlan` and the /quests page are the player's own schedule and commitments: a morning, afternoon and evening template, editable, saved client-side under `dailyPlans[dateKey]`, and linked to commitments. ALG-08 is a different thing: the **system's pick** of what to do next. It does not replace the plan. It feeds the plan's morning slot (see D-12), because today `generateDailyPlan` ignores the daily cap and the adaptive layer, so after two stages it still lists a third in the morning slot while the recommender says rest.

**Algorithm**
1. **Candidates and ranking:** use the existing `recommendNextPractice` logic (V-5). Candidates come from its rules (next-gate, ritual, tomorrow, stage, gentle or re-entry, revise), then are ranked by its weighted score (`EVAL.ranking`). This is a weighted ranking, not a fixed priority list, and it is **preserved** here. It moves server-side with parity fixtures.
2. **Variant:** for the chosen kind and stage, take the authored pool and remove variants shown in the last K days (K proposed 5). Seed a PRNG with `SHA-256(userId | dateKey | kind | rerollCount)`, using the first 32 bits. Pick `pool[prng() mod |pool|]`.
3. **Reroll ("something different"):** increments `rerollCount`, with a daily cap of 2 (proposed). No reward changes.
4. **Persist a daily plan row** `(userId, dateKey, plan, rerollCount)` so reads are idempotent and later pool edits do not change today's quest.

PRNG: mulberry32 (a small 32-bit generator, easy to port and test).

**Invariants and tests:** same `(userId, dateKey, rerollCount)` → same quest. Never repeats within K days while the pool has more than K variants. Reroll cap enforced. The pool is validated at load (non-empty, ids unique). Ranking parity: server ranking equals current `recommend.js` ranking for a recorded corpus.

**Decision needed:** authored pool format, K, reroll cap.

---

### ALG-09 Adaptive difficulty (Phase 2): port the existing layer

**Finding (V-5):** `recommend.js` already has an adaptive layer: `adapt.offset` (−1, 0, 1), `needsRecovery` (away ≥ 3 days, offset < 0, or 2 or more attempts) and `difficultySuggestion` (`null` or `{ to, reason }`). **Do not build a second system next to it.**

**Inventory (verified 2026-11-23, `adaptDifficulty` in `recommend.js`):** it looks at the last 3 stage submissions. `offset = +1` when they were completed in at most 1 attempt with score ≥ 80, which produces a `difficultySuggestion` toward a harder mode that is never applied automatically. `offset = -1` when there were 2 or more attempts or score < 45, which triggers recovery: a lighter `scaffold` variant (shorter, titled "A lighter start") or `re-entry` when the player has been away 3 or more days. Otherwise `offset = 0`. This already covers the intent of the candidate design below, so that design is probably not needed.

**Plan**
1. Finish the inventory: confirm the score scale and where attempt counts come from, and list its existing tests.
2. Port it server-side with parity fixtures so the same history gives the same suggestion.
3. Only if the inventory finds a real gap, consider the candidate design below.

**Candidate design (only if a gap is found):** EMA over the last 5 evaluation `quality` scores (α = 0.4, proposed). Suggest `austere` if EMA ≥ 0.85 and the last 3 were accepted, `gentle` if EMA < 0.50, otherwise `standard`. Hysteresis of ±0.05 around each boundary. No suggestion with fewer than 3 data points.

**Rules either way:** the output is a suggestion with a reason code. It never changes rewards and is never applied automatically. The player's stored choice always wins.

**Known issue to resolve first:** `durationMul` is unused, so austere is strictly dominant in XP (audit finding). A "try harder" suggestion therefore means "earn more XP for the same work". Decide whether austere gets a real trade-off (R0 "Defer" item) before shipping.

**Invariants and tests:** parity with current output on a recorded corpus. No output without enough data. Suggestion never changes rewards. Hysteresis fixtures prove no flapping on a score series that hovers at a boundary.

**Decision needed:** keep the existing thresholds or change them, and the austere trade-off.

---

### ALG-10 Integrity layer

**Purpose:** Make every progression command atomic, replay-safe and tamper-evident.

**Canonical JSON:** sorted keys, no whitespace, UTF-8, integers as integers, reject `NaN`/`Infinity`/duplicate keys. One function used by hashing, idempotency and migration.

**Idempotency**
- `requestHash = SHA-256(canonical(body))`, excluding the idempotency key itself.
- Unique constraint on `(userId, idempotencyKey)`.
- Same key and same hash → return the stored response, change nothing.
- Same key and different hash → `409 idempotency-key-reuse`.

**Command transaction**
1. `BEGIN IMMEDIATE`.
2. Check the idempotency record.
3. Load state and compare `expectedRevision` → `409 revision-conflict` on mismatch.
4. Check preconditions (pure): the Gate is unlocked and current, the stage is the next uncompleted one, and the daily cap (`maxStagesPerDay`, 2) is not reached on the server `dateKey`. A failure returns a `409` with a reason code and changes nothing. Then run ALG-01 → 03 → 05 → 06 (pure).
5. Insert attempt, evaluation and ledger events. Update `progression_state`. Increment `revision` **only if canonical state changed**.
6. Store the response against the idempotency key and `COMMIT`.

**Hash-chained ledger (optional, recommended):** `eventHash = SHA-256(prevHash | canonical(event))`, with a per-account genesis hash. `verifyLedger(userId)` walks the chain in O(n) and is used by tests and by R9 monitoring.

**Honest limit:** the chain makes accidental or partial tampering detectable. Someone with full database write access can recompute it. With no leaderboards, treat it as an integrity and debugging aid, not anti-cheat.

**Invariants and tests**
- Replaying any command 10 times leaves one ledger entry set.
- Two concurrent commands on the same account: one wins, the other gets `revision-conflict` or replays, and the ledger stays consistent.
- Failure injected after step 4 leaves no partial state (rollback test).
- Append-only triggers reject `UPDATE` and `DELETE` on ledger tables.
- `verifyLedger` fails when any event is altered in a test database.
- A third stage on the same server day is rejected even when the client calls the command directly. A locked Gate and an out-of-order stage are rejected too.

**Decision needed:** account-deletion behavior versus append-only triggers (known conflict). Whether to include the hash chain in V1.

---

### ALG-11 Migration reconciliation

**Purpose:** Import V1 data without replaying rewards and without losing conflicting saves.

**Algorithm**
1. **Canonicalize** the V1 local snapshot and any server snapshot using ALG-10's canonical JSON.
2. **Compare hashes** per data group (groups from the migration plan).
3. **Decide:**
   - No server progression state → import the local snapshot as one `LEGACY_IMPORT` baseline entry, with `legacy_unverified` provenance.
   - Both exist and hashes are equal → no-op.
   - Both exist and differ → `needs-review`: lock progression, return `409 progression-reconciliation-required` on mutations, expose the read-only diff.
4. **Diff:** recursive structural diff over canonical JSON, reported as counts and field paths. **No raw text** while the privacy decision is pending.
5. **Resolution:** a single command, `select-as-legacy-baseline`, choosing which snapshot becomes the baseline. It writes exactly one `LEGACY_IMPORT` event, records the chosen snapshot hash, unlocks progression and resumes.
6. **Unfinished-Gate evidence** is shown as history with no new mastery credit.

**Complexity:** O(size of snapshot).

**Invariants and tests**
- No reward entries are created by import (asserted on the ledger).
- Resolution is idempotent: running it twice yields one `LEGACY_IMPORT`.
- Equal states in different key order hash identically.
- A locked account rejects every mutation endpoint with the right error code.
- Fixtures: new user, identical saves, local-ahead, server-ahead and conflicting-both-sides.

**Decision needed:** privacy dead end (recommended: no raw text stored server-side in V1), owner-only conflict resolution, and the R0b rows that gate R6–R8.

---

## 6. Cross-cutting test matrix

| Layer | Method | Covers |
|---|---|---|
| Unit fixtures | input → expected output, committed | ALG-01 to 06 |
| Property-based | random states and sequences | ALG-03, 04, 05, 06, 10 |
| Determinism | repeat and serialize | all pure functions |
| Concurrency | parallel commands on one account | ALG-10 |
| Fault injection | throw mid-transaction | ALG-10 |
| Contract | R0 phase table vs evaluator config | ALG-01 |
| Parity | new server output vs current client formulas for "Preserve" items | ALG-03, 04, 05 |

## 7. Open decisions (collected)

| # | Decision | Blocks |
|---|---|---|
| D-1 | Allow derived text fingerprints server-side (privacy) | ALG-02 |
| D-2 | Duplicate threshold and token floor | ALG-02 |
| D-3 | Formula classification and fixed 0.70 threshold | ALG-03, 05 |
| D-4 | Amend RULES.md and PRODUCT_SPEC to match live mastery | ALG-05 |
| D-5 | Server-owned timezone, freeze parameters, change cooldown | ALG-06 |
| D-6 | Account deletion versus append-only ledger | ALG-10 |
| D-7 | Hash chain in V1 or later | ALG-10 |
| D-8 | Revision intervals, demotion rule, daily cap | ALG-07 |
| D-9 | Daily pool format, repeat window, reroll cap | ALG-08 |
| D-10 | Austere trade-off before any "try harder" suggestion | ALG-09 |
| D-11 | Migration privacy path and conflict-resolution authority | ALG-11 |
| D-12 | Align the plan's morning slot with the recommender (cap, re-entry and scaffold aware) | ALG-08 |
| D-13 | Treatment of `progress.dailyPlans` in the migration and after the `/api/save` cutover (proposed: non-progression user data, imported as is, no ledger) | ALG-11 |
| D-14 | Off-topic submissions: accept as a limit, advisory AI note, or tighten the existing `taskRelevance` criterion | ALG-01 |
| D-13 | Add the deterministic relevance criterion to the evaluator (off-topic text needs revision) | ALG-01 |
| D-14 | Confirm that XP depends on stage and difficulty, not quality (quality affects acceptance and mastery) | ALG-03 |

## 8. Evidence from live testing (2026-11-24)

From a hands-on test run of the app (Stage 6 completed and sealed, then the Journey and Dashboard pages reviewed). The notes about what the pages showed come from a summary of the screens, not from reading the code.

| Observation | What it means | Where it lands |
|---|---|---|
| An off-topic Stage 6 submission was accepted and rewarded | The evaluator is structural and cannot see relevance | ALG-01 relevance criterion (D-13) |
| Stage 6 paid more XP than Stage 5 despite a lower quality score | Expected as built: XP is base × difficulty, with no quality factor | Keep (D-14) and explain it in B2 |
| Level 3 showed 117 / 251 XP and 134 to the next level | Matches the rounded table (cost from level 3 to 4 is 251) | Confirms ALG-04 |
| The Dashboard showed "Done for today" while "Today's practice" showed 0 / 3 prepared practices | The plan ignores the daily cap | Confirms D-12 |
| Locked Gates are shown as locked, but direct route access was not tested | Unknown whether the engine or only the UI blocks it | Code check requested. The server must enforce it (ALG-10 preconditions) |
| All progress is client-side (localStorage plus sync) | A player can edit saved values | Closed by A-R3, A-R7 and A-R8 |
