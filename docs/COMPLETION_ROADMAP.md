# Mythic Levels V5 — Completion Roadmap

**Status:** Draft for approval · **Owner:** Prem
**Companion docs:** BACKEND_ALGORITHMS_SPEC.md (what the backend computes), RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md (R1–R9 detail), RPG_PROGRESSION_R0_PRODUCT_POLICY.md (decisions), RULES.md (law)

---

## 1. Goal

Finish Mythic Levels as a **live** game: a player opens it each day, sees one specific quest for their situation, gets immediate and explained feedback, and watches the world and their character change. Underneath, every reward is decided by the server, so progress can be trusted.

**Decision already made:** keep the modular monolith. No microservices rewrite. Agentic IDEs (Antigravity or similar) may be used for bounded tasks only, guarded by RULES.md and the acceptance criteria below.

## 2. How the work is organized

| Track | What it is | Player sees it? |
|---|---|---|
| **Track A: Integrity** | Server-authoritative progression and the algorithms in BACKEND_ALGORITHMS_SPEC.md | No, but it makes every reward trustworthy |
| **Track B: Living experience** | Dashboard, guidance, ceremonies, daily variety, built on the existing engine | Yes |

Track B starts **before** Track A finishes. It is read-only and never calculates a reward, so it does not cross the trust boundary. Anything that creates or changes a reward waits for Track A.

## 3. Milestones

| Milestone | Reached when | What the player feels |
|---|---|---|
| **M0 Clean base** | Phase 0 done | Nothing yet. The project is safe to build on |
| **M1 Alive** | B1–B5 done | The game greets them, explains rewards, talks back, celebrates |
| **M2 Trusted** | R1–R4 done | Same game, but progress is server-verified and viewable |
| **M3 Habit** | R5–R8 and Phase 2 done | Daily quest, streak freeze, revisions, Character Hall |
| **M4 Smart** | Phase 3 done | AI explains and coaches in words, installable, gentle reminders |

## 4. Guardrails (apply to every task)

1. **RULES §96 checklist** for any new feature: which rule it adds, who owns it, what proves it. Missing answers mean it is not ready.
2. **Rule changes** go through the RULES §75–76 protocol. No silent rule change.
3. **Track B never computes rewards.** It presents values the engine or server already produced.
4. **No loss mechanics, no shame copy, no leaderboards** (RULES).
5. **AI cannot modify progression** (RULES §97).
6. **A task is done only when** its acceptance criteria are met, `npm run verify` passes, and any changed doc is updated in the same change.
7. **Approvals are yours.** The roadmap lists decisions. It does not make them.

---

## 5. Phase 0 — Clean base (do first)

| ID | Task | Acceptance criteria |
|---|---|---|
| P0-1 | Rotate every secret that was in the ZIP | Old keys revoked at the provider. New keys exist only in an untracked `.env`. The old values do not work |
| P0-2 | Remove `.env`, `server/data/mythic.db` and `dist/` from anything shared. Confirm `.gitignore` covers them | **Verified 2026-11-23:** `.gitignore` covers them and git tracks only `.env.example`. Remaining: make sure the ZIP copies are not shared again, and that no copy of the old keys remains |
| P0-3 | Run `npm ci && npm run verify` for the first time | **Done 2026-11-23:** exit 0 (oxlint 0 errors, 11 warnings; 334 Vitest + 78 server tests = 412; build OK). Remaining: record 412 in PROJECT_HANDOFF.md (it says about 326), and note that the server tests need local loopback sockets, which a Windows sandbox can block |
| P0-4 | Review and commit or discard the dirty working tree on `update/v5` | `git status` clean. Commits are small and described. Suggested groups: (A) docs, (B) server commitments and semantic provider, (C) client commitments and routing |
| P0-5 | Amend RULES.md and PRODUCT_SPEC to match the live mastery formula, threshold and difficulty text, through the §75 protocol | Docs say 20/15/15/20/30 plus completion gates (if D-4 approves). No document disagrees with the code |
| P0-6 | Fix the email error classifier in `server/emailService.js`. It matches `/reject\|5\d\d\|4\d\d/` against the error message, so a connection error whose text contains a port or number like 57090 is classified `rejected` instead of `connection` | Classification uses structured fields (SMTP response code, error code), not digits in message text. A test proves connection errors with ports containing 4xx or 5xx digits stay `connection`. Found 2026-11-23 as a flaky test. **Done 2026-11-24** (`c8fc2b9`): classifier now uses structured error codes, with tests |
| P0-7 | Add `progress.dailyPlans` and the `PLAN_SAVED` event to the migration plan's data groups | The plan lists `dailyPlans` as user-authored planning data: preserved verbatim, not progression evidence, no rewards, never replayed, kept client-side with commitments. `PLAN_SAVED` is not imported into the server ledger. Found 2026-11-24: the data group was missing |

**Exit:** M0.

## 6. Phase 1 — Decisions (R0a, then R0b)

R1 stays blocked until R0 rows are non-pending. Split them so Track A can start early.

**R0a (unblocks R1–R5):** no-replay of historical rewards, formula classification (Preserve, Change, Defer), the fixed 0.70 threshold, `difficultyMode` values and default, string limits, server-owned timezone and `dateKey`, the seal-counter achievement row, phase schema table sign-off.

**R0b (gates R6–R8):** privacy and evidence retention, migration conflict resolution authority, account deletion versus the append-only ledger, and the treatment of `progress.dailyPlans` after the `/api/save` cutover (D-13).

| ID | Task | Acceptance criteria |
|---|---|---|
| P1-1 | Approve R0a rows | Each row has outcome, approver and version filled in. None pending |
| P1-2 | Add a contract test that fails if the phase schema table and the code diverge | Test exists and fails on a deliberate mismatch |
| P1-3 | Approve R0b rows before R6 starts | Same as P1-1. Privacy decision recorded explicitly |
| P1-4 | Decide D-12 (plan alignment), D-13 (off-topic relevance check) and D-14 (XP does not depend on quality) | Each recorded with outcome, approver and version. D-13 and D-14 go through RULES §75–76 |

BACKEND_ALGORITHMS_SPEC.md §7 lists the individual decisions (D-1 to D-11) and which algorithm each blocks.

---

## 7. Track A — Integrity (backend and algorithms)

Detailed R-task text lives in RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md. This table adds the algorithm mapping and the gate for each.

| ID | Roadmap task | Algorithms | Acceptance criteria (summary) | Blocked by |
|---|---|---|---|---|
| A-R1 | Additive SQLite schema | ALG-10 (tables, append-only triggers) | Migrations apply to an empty and a populated database. UPDATE and DELETE on ledger tables are rejected. Existing tests still pass | P1-1 |
| A-R2 | Evaluator and reward policy | ALG-01, 02, 03, 04, 05 | Fixtures per phase pass. Property tests pass. Parity tests prove "Preserve" formulas equal current client output. Client-sent threshold is ignored | A-R1, V-1 to V-5 verified |
| A-R3 | Stage command and atomic ledger | ALG-06, ALG-10 | Replaying a request leaves one ledger set. Concurrent commands resolve cleanly. Fault injection leaves no partial state. `dateKey` is server-owned. The command itself enforces the daily stage cap and linear Gate unlock (`409 daily-stage-limit`, and the engine's existing error for locked stages) | A-R2 |
| A-R4 | Read APIs | none new | `GET /api/progression` returns per-stage attempt, seal and deferred state. History and character endpoints match the API design. Every reward carries a structured explanation | A-R3 |
| A-R5 | Ritual, revision and seal commands | ALG-03, 05 | Seal requires mastery met on the server. Seal no longer counts toward achievement counters if that "Change" is approved | A-R4 |
| A-R6 | V1 migration | ALG-11 | Five fixtures pass (new, identical, local-ahead, server-ahead, conflicting). Import creates no rewards. `needs-review` locks mutations and resolution is idempotent | A-R5, P1-3 |
| A-R7 | Client switch | none | Client submits evidence and renders server results. No client-side reward math remains. Client enforces the R0 string limits (maxlength and counters) so long text is never rejected by surprise. The adapter maps the code field `difficulty` to `challengeContext` | A-R6 |
| A-R8 | Commitment integration and `/api/save` cutover | none | `/api/save` returns `409 progression-authoritative` for progression data. Old clients get the documented error | A-R7 |
| A-R9 | Monitoring | ALG-10 `verifyLedger` | Alerts on revision conflicts, idempotency reuse and chain verification failure | A-R3 |

**Milestone M2** is reached at A-R4. **Gate for any user data on the server:** A-R6 must not start with privacy decisions pending.

---

## 8. Track B — Living experience (client, read-only)

Runs in parallel with Track A. Uses the existing recommender, config and Ceremony component.

| ID | Task | Acceptance criteria |
|---|---|---|
| B1 | **Living dashboard.** One dominant "Today" card: the quest, why it was chosen, the next action. Arcana-specific atmosphere. State change after completing a quest | A returning player sees exactly one primary action. The card shows the reason from `recommend.js`. The page visibly changes after completion. Works on mobile width. Keyboard and screen-reader usable |
| B2 | **Reward explanation.** Every XP, mastery or unlock change shows what produced it | Each reward line has a plain "why". It states that XP depends on the stage and difficulty, and that quality affects acceptance and mastery (a lower-quality later stage can pay more, which surprised a tester). Uses the current engine's values, and switches to server explanations after A-R4. No new reward is created |
| B3 | **Guidance Chamber v0.** Scripted conversation with choices: accept, easier, different, harder (suggest-only), why this? | Each choice calls the existing recommender and changes only what is shown. No reward change. Copy passes the no-shame rule. No AI call |
| B4 | **Level-up and Gate ceremonies.** Short, skippable | Fires on level-up and Gate seal. Under about 5 seconds and skippable. Respects reduced-motion settings. No unlock is implied that RULES does not grant |
| B5 | **Daily variety (authored pool, seeded).** Same quest all day, different next day | Same player and date give the same quest. A new day gives a different variant. Pool file is validated on load. Moves to the server selector in P2-4 |

**Status (2026-11-24):** B1 slices 1 to 5 are committed (`d3131a0`, `40f35ab`, `88587d2`, `6cb1554`, `49114cc`). After slice 4: 388 client plus 79 server tests = 467, lint 0 errors, build OK. An earlier report of 516 tests was a transcription error (the real total after slice 3 was 449).

**Milestone M1** is reached when B1–B5 are done.

**Spaces:** the six "spaces" from the earlier vision map onto existing pages (Dashboard, Plan, Gate, Coach, Profile, Journal). No new pages in this phase.

---

## 9. Phase 2 — Daily engine and Character Hall (after A-R3)

| ID | Task | Algorithms | Acceptance criteria |
|---|---|---|---|
| P2-1 | Server-persisted daily suggestion (the system's pick, from the recommender) | ALG-06, 08 | Inventory done 2026-11-24: `generateDailyPlan` and the /quests page are the player's own schedule and commitments (morning, afternoon, evening slots saved under `dailyPlans[dateKey]`), not the system's pick. They stay as they are. The suggestion is stored separately, is stable across devices and reloads, and pool edits do not change today's. Reroll cap enforced. Aligning the plan's morning slot with the recommender is decision D-12 |
| P2-2 | Streak freeze and gentle recovery | ALG-06 | Parameters approved (D-5). DST fixtures pass. Copy is neutral. A missed day never removes earned XP |
| P2-3 | Revision scheduler | ALG-07 | At most one revision quest per day. A long absence yields one revision, not a backlog |
| P2-4 | Port the existing adaptive layer (`adapt.offset`, `needsRecovery`, `difficultySuggestion`) to the server | ALG-09 | Inventory first. Parity fixtures match current recommender output. Never applied automatically. Austere trade-off decided first (D-10) |
| P2-5 | Character Hall: Character Level and Mastery shown separately, attributes shown as capability | none | Level and Mastery are never merged or confused in the UI. Attributes come from the server |
| P2-6 | Level-up unlocks limited to cosmetics, quest categories and ceremonies | none | Arcana and Gate unlocks remain Gate-based and linear (RULES §23) |

**Milestone M3** is reached after A-R8 and P2-1 to P2-6.

## 10. Phase 3 — AI layer, PWA, reminders (after A-R8)

| ID | Task | Acceptance criteria |
|---|---|---|
| P3-1 | Gemini for **explanation and coaching language only**, behind the advisory boundary | The model receives structured results and returns text. It cannot change progression. Failures fall back to the scripted text |
| P3-2 | Player-visible "why" and correction of any observation the system shows about them | Player can see, dispute and clear it. Derived from structured data only. No diagnosis or clinical claims (PRODUCT_SPEC) |
| P3-3 | PWA install and offline-safe shell | Installs on a phone. Offline shows cached content and queues nothing that changes progression |
| P3-4 | Gentle reminders | Opt-in only. Neutral wording. Frequency capped. No guilt copy |

**Milestone M4** is reached when P3-1 to P3-4 are done.

## 11. Phase 4 — New reward mechanics (last)

Challenge bonus XP, avoidance consequences, mastery-gated quest tiers, a skills tree and a player profile. Each needs its own versioned R0-style decision and a ledger-backed implementation, and each must pass RULES §96. Avoidance consequences must not become loss mechanics. They are re-evaluated against the no-shame rule before any work starts.

**Rejected, not deferred:** MP as "mental" and SP as "spiritual" (conflicts with RULES), and level-ups unlocking Arcanas.

---

## 12. Dependency summary

```
P0 → P1 (R0a) → A-R1 → A-R2 → A-R3 → A-R4 → A-R5 → A-R6 → A-R7 → A-R8
                          │       └─ P2 (daily engine, Hall) ─┘     └─ P3 → P4
P0 ───────────────→ B1 → B2 → B3 → B4 → B5   (Track B, parallel)
P1 (R0b) ────────────────────────────→ A-R6
```

## 13. Risks

| Risk | Mitigation |
|---|---|
| Docs and code disagree (mastery weights, threshold, difficulty) | P0-5 amends docs first. Parity fixtures from current code |
| Privacy decision stays pending and blocks migration | Recommended path stores no raw text server-side. Decide R0b before A-R6 |
| Track B drifts into reward logic | Guardrail 3 and review check. Reward values come only from the engine or server |
| Duolingo-style pressure creeps in | Guardrail 4. Freeze and return are features, guilt notifications are not |
| Scope grows (skills tree, player profile, new spaces) | Phase 4 gate and RULES §96 |
| The project has never run its test suite | P0-3 is the first task |
| Agentic IDE rewrites core rules | Bounded tasks only, with RULES.md in context and acceptance criteria as the check |

## 14. Suggested first week

1. P0-1, P0-2 (secrets and cleanup, hours not days)
2. P0-3, P0-4 (get a real baseline)
3. Approve R0a rows (P1-1), and decide D-3 and D-4
4. Start B1 (living dashboard) while A-R1 begins
