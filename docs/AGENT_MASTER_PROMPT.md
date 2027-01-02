# Agent Master Prompt: Mythic Levels V5 (fix, prove, report)

You are working in the Mythic Levels V5 repo (React 19, Vite 8, Tailwind 4, Zustand, native node:http server, SQLite via node:sqlite), a modular monolith, on branch `update/v5`.

## 0. Mission

Fix the issues listed in the work packages below, across the ritual page, the semantic evaluation, the UI, and the backend algorithm modules. For every fix you must produce **machine-checkable proof**, and anything that fails must show up as a **visible exception**, never a silent fallback and never a weakened test.

Work package by package, one commit group each, with checkpoints where you stop and wait for my "continue".

## 1. Read first, in this order

1. `RULES.md` (the law; the UI never owns progression rules)
2. `docs/COMPLETION_ROADMAP.md`
3. `docs/BACKEND_ALGORITHMS_SPEC.md` (especially ALG-01, 02, 03, 04, 05, 06, 12, 13 and the decisions table)
4. `docs/B1_LIVING_DASHBOARD_SPEC.md`
5. `docs/RPG_PROGRESSION_R0_PRODUCT_POLICY.md`, `docs/RPG_PROGRESSION_API_DESIGN.md`, `docs/UI_DESIGN.md`, `docs/PROJECT_HANDOFF.md`

Then run `git log --oneline -30` and `git status`. Some earlier tasks may already be committed. Do not redo them. Verify them and register their proofs.

## 2. Non-negotiable rules

- Keep the monolith. No new services or frameworks. The only dependency you may add is `axe-core` as a dev dependency. Anything else: ask first.
- **No rule, formula, weight, threshold, unlock or reward change** unless the matching switch in section 3 says APPROVED. The UI never owns progression rules and never recomputes evaluator or ritual rules. It reads values the engine already exports.
- **AI never grants rewards.** Until D-17 is approved, AI output must not change acceptance, XP, CP, AP, MP or mastery in any way.
- **Secrets and privacy:** never read, print, log or commit `.env` or any key. The Gemini key lives only on the server and must never appear in client code, `VITE_` variables or the bundle. Never log or persist player text. Use synthetic text in all tests, never real player text.
- No shame or loss copy, no leaderboards, no new colors (existing tokens only). Accessibility on everything you touch: labels, visible focus, 44 px targets, AA contrast, no meaning by color alone.
- Small commits with clear conventional messages. **Do not push.** Run `npm run verify` before each commit group. Never skip, disable or loosen a test to get green. No `it.skip`, `it.only` or equivalents anywhere.
- Do not invent facts. If code and docs disagree, report it. If something blocks you, record an exception (section 7) and move to the next independent item.
- Do not edit the spec or roadmap documents except where a work package says to.

## 3. Approval switches (the owner edits these before sending)

```
D-12  Align the plan's morning slot with the recommender ........ NOT APPROVED
D-14  Off-topic handling (A accept / B advisory note / C tighten taskRelevance). Owner leans: semantic revision request, server-side only ... APPROVED (owner edits)
D-16  Enforce the ritual's minimum sitting time (ritual only; daily quests use the server wall-clock rule regardless) ................. NOT APPROVED
D-17  Bounded AI scores may feed the reward policy (ALG-13) ..... APPROVED
D-18  Quality-to-reward mapping (owner chose 0.8 to 1.2 on XP, CP, AP) ... APPROVED (owner edits)
D-19  Consent: opt-in, default off (owner chose) ................. APPROVED (owner edits)
R0a   Policy rows (no-replay, formula classification, fixed 0.70 threshold, limits) ... NOT APPROVED
```

NOT APPROVED means: no behavior change in the running app for that item. Where a work package says "unwired", you may write pure, tested code that nothing calls. APPROVED means the owner has changed the word on that line.

## 4. Feature Proof system (build first, in WP0)

Every fix gets an id like `P-B6-01`. Build this once and use it everywhere.

**4.1 Registry.** `src/proof/registry.js` lists every feature or fix: `{ id, title, area, docRef, status: 'active' | 'blocked' | 'manual', runtimeCheck? }`. `manual` means it needs a human check (for example a real screen reader pass). Those carry a short checklist for the owner.

**4.2 Proof tests.** A proof test's name starts with `PROOF[<id>]`. Each proof has:
- a positive case,
- a **negative control** that shows the check can actually fail (for example a deliberately broken synthetic input that the check must catch),
- no network access.
Server proofs use `node:test`, client proofs use Vitest.

**4.3 `npm run proof`.** A script `scripts/proof.mjs` runs the client and server suites with JSON reporters, keeps only `PROOF[...]` tests, maps them to the registry, and prints:
- a table: `id | title | PASS / FAIL / NO-PROOF / BLOCKED / MANUAL | evidence (test count)`,
- an **EXCEPTION block** for every FAIL or NO-PROOF: the id, failing test names, the assertion message, and `file:line`.
It exits non-zero when any `active` feature is FAIL or NO-PROOF. It writes `proof-report.md` (add it to `.gitignore`).

**4.4 Runtime exceptions.** `src/proof/exceptions.js`:
- a fixed enum of codes, for example `SEMANTIC_UNAVAILABLE`, `SEMANTIC_MALFORMED`, `SEMANTIC_DISABLED`, `SYNC_FAILED`, `STORAGE_UNAVAILABLE`, `RITUAL_TIMING_MISMATCH`, `ATMOSPHERE_TOKEN_MISSING`, `UNKNOWN`;
- `reportException({ feature, code, severity, detail? })`, where `detail` may contain only enums, numbers and booleans. Free text and player text must be rejected (a test proves it);
- a ring buffer of the last 50 entries, kept in memory and sessionStorage only.

**4.5 Visibility.**
- **In context:** wherever a feature degrades for a player, show a calm one-line notice that includes the code. Example: "Scored without the semantic check (SEMANTIC_UNAVAILABLE)." Never fail silently.
- **`/diagnostics` page:** a table of all registered features with runtime status OK / DEGRADED / EXCEPTION, the last exception, and a "Run checks" button. Status uses text and an icon, never color alone. Link it from Settings. If UI_DESIGN conflicts, hide it behind a Settings toggle "Show diagnostics", default off. Runtime checks must not call external services, except an explicit "Test semantic" button that sends one fixed synthetic phrase through the server.

**4.6 Proof of the proof system.** Tests showing: the reporter rejects free text; `proof.mjs` returns non-zero when a proof fails (use a temporary synthetic failing fixture that is not committed in a failing state); the diagnostics page renders an exception.

## 5. Work packages

### WP0: Proof system
Build section 4. Register every existing feature that already has tests (B1 slices 1 to 5, the email classifier fix, the guard tests). Add proofs where missing.

### WP1: Close the pending queue (skip anything `git log` shows as done)
- Fix the D-14 row wording in `docs/RPG_PROGRESSION_R0_PRODUCT_POLICY.md`: the relevance check exists, so the options are accept as a limit, advisory AI note, or tighten the existing `taskRelevance`. Keep it Pending.
- Evaluator inventory (report only): every criterion with weight, threshold and meaning; every status and its exact conditions; how `duplicate` works; how `taskRelevance` builds its vocabulary and gives partial credit; where `qualityScore` comes from and is used; which tests cover each; what `/api/save` sends (does it include raw reflection text).
- B1 slice 6: axe-core tests on the Dashboard in every state (disable only the color-contrast rule, which jsdom cannot compute), a keyboard order test, a copy audit of every visible string in every state against banned phrases (lost, missed, "don't break", "streak will", countdown wording, expires, time left), atmosphere properties and the TodayCard, ProgressStrip and WorldHeader patterns documented in `UI_DESIGN.md`, and the B1 section 12 checklist ticked only for what is actually met (mark the rest as not met or manual).
- Proofs: `P-B1-01` to `P-B1-06`.

### WP2: Ritual page (roadmap B6), route `#/ritual/<gateId>`
First reproduce each item in the code or browser and report whether it reproduces, with file and line:
1. The distraction box has an input and Pause but no visible way to submit an entry.
2. "Nothing pulled me away" and logged distractions can contradict each other. Check what the engine does with that combination.
3. "Complete the ritual" is clickable at 00:45 of a 30 minute sitting (minimum 24). Check whether the engine enforces the minimum, what happens on early completion, and whether timer state survives a reload.
4. The timer ring is clipped or hidden when the closing section is in view.
5. The Closing card's corner brackets look misaligned with its rounded border. Check whether this is a deliberate pattern in UI_DESIGN.
6. The Yes/Partly/No and 1 to 5 pills: is the selected state clear and exposed (`aria-pressed` or radio semantics)? There is no counter in the Reflection field.
7. The helper text "This check looks at structure, not at whether it is true" lists no rules.

Fix now (UI-only):
- Item 1: a visible "Add" button and an Enter-to-add hint, separate from Pause.
- Item 2: when at least one distraction is logged, uncheck and disable "Nothing pulled me away" with a short explanation. When it is checked, disable the log input. Do not change what the engine accepts. If the engine already rejects the contradiction, surface that same rule.
- Item 4: keep a compact timer visible while the closing form is in view.
- Item 5: align it if it is a bug, leave it if it is a deliberate pattern, and say which.
- Item 6: clear selected states with existing tokens and proper semantics, and a character counter against the EXISTING minimum (and maximum if one exists). No new limits.

Gated:
- Item 3: if the engine enforces the minimum, the UI may disable the button and show the engine's own message by reading an exported value, never recomputing it. If the engine does NOT enforce it, stop and report, and make no change (D-16, ALG-12).
- Item 7: propose copy from the real criteria in the WP1 inventory. Do not add a live evaluation preview or checklist to the UI (it would copy evaluator rules into the UI).

Proofs: `P-B6-01` to `P-B6-06`.

**CHECKPOINT A** after WP0 to WP2: report and wait.

### WP3: Semantic inventory, then advisory feedback (roadmap B7)
Inventory first (report): every place Gemini or the semantic layer is used (`server/geminiSemanticProvider.js`, the routes in `server/index.js`, `src/services/evaluation/semanticContract.js`, client calls); which user actions trigger a call; whether the stage submission path calls it; env variable names, defaults and flags; what happens without a key (silent or visible); whether the key is ever exposed to the browser (yes or no, with evidence, no key values); what `semanticContract.js` defines and whether any logic merges a semantic result into an evaluation; what text is sent; whether any consent setting exists; and where a server-side call for stage evidence would fit.

Build B7 only if the inventory shows the server provider is usable:
- Server-side call only. A Settings opt-in **default OFF** with a plain disclosure that the text is sent to Gemini (mark the disclosure text "for owner review", since D-19 is not approved). With the setting off, no network call is made.
- After a stage submission, show a calm "reading your reflection" state with an 8 second timeout. Then show on-topic or not, what was strong and what to add, using fixed reason codes mapped to authored messages. Never show raw model text.
- **No effect** on acceptance, rewards, mastery or the evaluation itself. Label it "advisory".
- Failure, timeout, malformed output or disabled state shows the in-context exception notice from 4.5 and records an exception. Never silent.
- No player text is logged or persisted anywhere.

Proofs: `P-B7-01` the key is never in client code or `VITE_` variables (static test), `P-B7-02` setting off means no network call, `P-B7-03` failure shows a visible exception, `P-B7-04` the evaluation and rewards are identical with and without the semantic result, `P-B7-05` no text in logs or storage.

### WP4: Semantic judge pure modules (ALG-13), UNWIRED
Write pure, tested modules that nothing calls: output schema validation, clamping, deterministic combination of structural and semantic scores, `qualityMul` with floor and ceiling as parameters, and a fallback that equals today's rewards exactly. Add a golden-set fixture file skeleton of at least 50 labeled synthetic examples (on-topic, off-topic, thin effort, copy-paste, injection attempts) with expected score bands. The owner reviews the labels.

Owner confirmed 2026-11-28: semantic rewards wait for the server. Even if D-17 to D-19 are APPROVED, do **not** wire this into client-side rewards. Reward changes may only be wired in a server command that owns evaluation (A-R3). If that does not exist yet, stop at the pure modules and say so.

Proofs: `P-A13-01` to `P-A13-05` (malformed output rejected, values clamped, injection fixtures cannot exceed the ceiling, fallback equals current rewards, same stored evaluation gives the same reward).

**CHECKPOINT B** after WP3 to WP4: report and wait.

### WP5: UI sweep
Go through every route in `routes.js` (dashboard, journey, gate, ritual, quests, journal, coach, profile or settings, auth pages). At phone and desktop widths check: clipping and overflow, focus order and visibility, labels and landmarks, contrast, copy tone, empty and error states. Use axe and component tests where jsdom can verify it. Where it cannot, register the item as `manual` with a checklist for the owner (for example a real screen reader pass, or how it looks at 360 px).

Fix UI-only issues. List rule-dependent issues with a doc reference and do not build them. Each fix gets a proof or a `manual` checklist entry.

### WP6: Backend algorithm modules, UNWIRED, Preserve only
Pure ESM modules under `server/progression/`, called by nothing, each reproducing **current** behavior with parity tests against the existing client functions:
- ALG-04 level table, built with the same per-step rounding as `xp.js`, plus the 0.5 percent sanity bound against the closed form.
- ALG-05 mastery, pure, with the threshold as a parameter defaulting to the current 0.7, plus boundary fixtures (3 vs 4 days, 3 vs 4 reflections, 1 vs 2 application reflections).
- ALG-06 date and streak, pure, with fixtures for started, same-day, continued and returned, built from `streak.js`.
- ALG-03 reward core (`scaleXp` and `applyRewards` behavior), with per-award rounding.
- ALG-12 ritual timing check, pure, with boundary fixtures at exactly the minimum and one second before it.
If any parity test shows a difference, that is an **EXCEPTION to report**. Do not change the client to hide it.

Proofs: `P-A04-01`, `P-A05-01`, `P-A06-01`, `P-A03-01`, `P-A12-01` and so on.

**CHECKPOINT C** after WP5 to WP6: report and wait.

## 6. Order and checkpoints

Do WP0, WP1, WP2, then stop at CHECKPOINT A. After "continue", do WP3 and WP4, then stop at CHECKPOINT B. After "continue", do WP5 and WP6, then stop at CHECKPOINT C. Within a checkpoint, carry on without asking unless blocked.

## 7. When something fails

Do not hide it, do not weaken a test, and do not mark a failing item done. Record an **EXCEPTION**: the id, what failed, the evidence, the suspected cause, and what you need from me. Continue with the next independent item.

## 8. Report format (at each checkpoint)

For each work package: a 3 to 6 line summary; a table of proof ids with PASS / FAIL / NO-PROOF / BLOCKED / MANUAL; the exceptions list; commit hashes; files touched; the totals from the last `npm run verify` (client and server counts); and the questions that need my decision. At every checkpoint, paste the output of `npm run proof`.
