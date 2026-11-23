# PROJECT_HANDOFF — Mythic LEVELs V5

> **Purpose:** This document is the working handoff for the next engineering agent. It describes the uploaded `My.zip` snapshot, distinguishes implemented behavior from proposed architecture, records the repository state, and gives an ordered implementation plan.
>
> **Audit basis:** Static inspection of the ZIP archive, source files, tests, documentation, package/configuration files, Git metadata, and SQLite schema. The project was not modified during inspection. Runtime test/build results are explicitly marked as not executed.

---

## 0. Executive Summary

Mythic LEVELs is a mythology-inspired personal-development RPG. Players progress through three Arcanas—Beast, Human, and Sage—by completing structured real-world practices, submitting self-reported evidence/reflections, and demonstrating Gate mastery. The product philosophy is:

> **The game is the interface. The real world is the arena.**

The uploaded project is a substantial V5 React/Node modular monolith, not the earlier small static React prototype. It contains:

- React 19 + Vite 8 + Tailwind CSS 4 frontend.
- Zustand 5 player-state store.
- A client-side deterministic evaluation and progression engine.
- A native Node.js HTTP server with SQLite persistence.
- Authentication, email verification/reset flows, cloud saves, commitment endpoints, and an optional Gemini semantic-evaluation provider.
- 27 authored Gate definitions and a seven-stage Gate model.
- A significant documentation set, including separate audit/target-architecture/roadmap documents for moving progression authority to the server.
- 22 test files with approximately 326 `it()`/`test()` declarations found by static counting.
- A Git working tree containing substantial uncommitted changes on branch `update/v5`.

**Most important architectural finding:** the current progression engine is still client-authoritative. The server authenticates and structurally validates cloud-save data, but the current save architecture does not independently replay/authorize the client's XP, resources, evidence acceptance, Gate completion, mastery, or unlock transitions. This is already documented in `docs/RPG_PROGRESSION_AUDIT.md`. The server-authoritative design in `docs/RPG_PROGRESSION_TARGET_ARCHITECTURE.md` and its roadmap is a target, not an implemented guarantee.

**Most important operational finding:** the ZIP contains a real `.env` file and a SQLite database file despite both being intended to be excluded from normal source distribution. Treat the `.env` values as exposed. Rotate any configured credentials/secrets before deployment or sharing. Do not copy secret values into issues, reports, prompts, or commits.

**Execution caveat:** `node_modules/` is absent from the archive. Static import resolution found no missing relative or `@/` source imports, but `npm run verify` was not run because dependencies are not installed in this audit environment. The shipped `dist/` directory is a build artifact and is not proof that the current working source builds.

---

# 1. Project Overview & Architecture

## 1.1 Product purpose and domain model

The product contains:

- **3 Arcanas:** `beast`, `human`, `sage`.
- **9 Gates per Arcana:** 27 total.
- **7 stages per Gate:** Recognition, Observation, Practice, Resistance, Application, Challenge, Trial.
- A final ritual/Boss Trial path for Gate completion.
- Evidence-based reflections and a recovery-seal mechanism.
- XP/levels, resources, attributes, achievements, titles, mastery, streaks, and unlocks.
- Daily Plan and commitment workflows.
- Optional account/cloud-save and Coach/semantic-provider capabilities.

The Gate catalog is data-driven. `src/data/catalog.js` imports the six Arcana/Gate data modules, combines them into `ALL_GATES`, and provides `listGates`, `getGateById`, `getGateByPosition`, `getArcana`, `gatesForArcana`, and `getQuest`.

Gate content is authored in:

- `src/data/beastGates.part1.js`
- `src/data/beastGates.late.js`
- `src/data/humanGates.early.js`
- `src/data/humanGates.late.js`
- `src/data/sageGates.early.js`
- `src/data/sageGates.late.js`

`src/data/dayPath.js` and `src/data/gateFactory.js` support repeated stage/day construction. `src/data/arcanas.js` defines Arcana metadata. `src/data/achievements.js` defines achievements. `src/data/identityAssets.js` maps visual identity assets.

## 1.2 Technology stack and key dependencies

### Runtime and frontend

- Node.js **22+** (CI workflow uses Node 22; audit runtime was Node 22.16.0).
- React `19.2.8`.
- React DOM `19.2.8`.
- Vite `8.2.2`.
- React Router DOM `7.18.3`.
- Zustand `5.0.15`.
- Framer Motion `^13.2.0`.
- Tailwind CSS `^4.3.3`.
- `@tailwindcss/vite` `^4.3.3`.
- `@vitejs/plugin-react` `^6.1.0`.
- `@google/genai` `3.6.0` for optional Gemini integration.

### Development and test dependencies

- Vitest `^5.0.0`.
- Testing Library React `^16.3.3`.
- Testing Library User Event `^14.6.7`.
- `@testing-library/jest-dom` `^7.0.1`.
- jsdom `^29.1.1`.
- Oxlint `^1.79.0`.

### Backend

- Native Node.js HTTP server (`node:http`).
- Native SQLite API via `node:sqlite` (`DatabaseSync` in `server/db.js`).
- No Express, Prisma, Sequelize, or external ORM is present.
- Password hashing/authentication helpers are implemented in `server/auth.js`.
- Email delivery is abstracted through `server/emailService.js`, `server/mailer.js`, and `server/emailTemplates.js`.

### Package scripts (`package.json`)

| Script | Command / purpose |
|---|---|
| `dev` | `vite` |
| `build` | `vite build` |
| `lint` | `oxlint` |
| `preview` | `vite preview` |
| `test` | `vitest run` |
| `verify` | lint → frontend tests → server tests → production build |
| `server` | Starts `server/index.js` with `.env` loading and `server/register.mjs` |
| `test:server` | Node test runner for server, mailer, email, Gemini provider, and commitments tests |

The CI workflow `.github/workflows/ci.yml` runs `npm ci` and `npm run verify` on push and pull request.

## 1.3 Directory tree

The archive contains 1,540 ZIP entries, including Git metadata and generated build output. Excluding `.git/` and `dist/`, the meaningful project layout is:

```text
My/
├── .env                         # Sensitive local configuration; must not be distributed
├── .env.example                 # Environment-variable template
├── .github/workflows/ci.yml     # CI: npm ci + npm run verify
├── .gitignore
├── .oxlintrc.json               # Oxlint configuration
├── README.md                    # V5 product and architecture overview
├── info.md                      # Large project/product context document
├── package.json
├── package-lock.json
├── vite.config.js               # React/Tailwind plugins, @ alias, API proxy, Vitest config
├── jsconfig.json
├── index.html
├── public/
│   ├── assets/{beast,human,sage}/
│   │                            # Arcana and Gate emblem artwork
│   ├── favicon.svg
│   └── icons.svg
├── desgin-reference/            # Spelled this way in repository; design reference images
│   ├── Identity-emblems/
│   ├── gate-emblems/
│   ├── The_World.png
│   ├── beast_realm.png
│   ├── human_realm.png
│   └── sage_realm.png
├── docs/
│   ├── ARCHITECTURE.md
│   ├── DATA_MODEL.md
│   ├── PRODUCT_SPEC.md
│   ├── RULES.md
│   ├── STATE_MACHINE.md
│   ├── WORLD_DESIGN.md
│   ├── UI_DESIGN.md
│   ├── IMPLEMENTATION_PLAN.md
│   ├── ALGORITHMS.md
│   ├── EVENT_SYSTEM.md
│   ├── PROGRESSION_SYSTEM.md
│   ├── EVALUATION_AND_ADAPTIVE_IMPLEMENTATION.md
│   ├── RPG_PROGRESSION_*.md
│   ├── COMMITMENT_UX_*.md
│   ├── EMAIL_DELIVERABILITY_AUDIT.md
│   ├── evaluation/
│   │   ├── HUMAN_EVALUATION_GUIDE.md
│   │   ├── HUMAN_EVALUATION_RESULTS_V1.md
│   │   └── HUMAN_LABELLED_DATASET_V1.md
│   └── plan/
│       ├── Mythic_Levels_Overall_Project_Scope_OneNote.md
│       └── Mythic_Levels_Technical_Blueprint.md
├── src/
│   ├── App.jsx
│   ├── main.jsx
│   ├── index.css
│   ├── assets/
│   ├── components/
│   │   ├── Ceremony.jsx
│   │   ├── CommitmentPanel.jsx
│   │   ├── Emblem.jsx
│   │   ├── ProgressionIdentity.jsx
│   │   ├── Restore.jsx
│   │   ├── RubricLive.jsx
│   │   ├── Sigil.jsx
│   │   ├── WorldChamber.jsx
│   │   ├── WorldLayout.jsx
│   │   └── ui.jsx
│   ├── config/
│   │   ├── constants.js
│   │   ├── evaluation.js
│   │   ├── gmp.js
│   │   └── routes.js
│   ├── data/
│   │   ├── achievements.js
│   │   ├── arcanas.js
│   │   ├── *Gates*.js
│   │   ├── catalog.js
│   │   ├── dayPath.js
│   │   ├── gateFactory.js
│   │   ├── identityAssets.js
│   │   └── requirements/
│   │       ├── schemaV1.js
│   │       └── validateRegistry.js
│   ├── domain/
│   │   └── models.js
│   ├── hooks/
│   │   └── useReminder.js
│   ├── pages/
│   │   ├── Home.jsx
│   │   ├── Awakening.jsx
│   │   ├── Dashboard.jsx
│   │   ├── Journey.jsx
│   │   ├── Realm.jsx
│   │   ├── Gate.jsx
│   │   ├── Plan.jsx
│   │   ├── Ritual.jsx
│   │   ├── Coach.jsx
│   │   ├── Settings.jsx
│   │   ├── AuthPages.jsx
│   │   ├── EvaluationLab.jsx
│   │   └── Others.jsx
│   ├── services/
│   │   ├── api/client.js
│   │   ├── commitments/outbox.js
│   │   ├── evaluation/
│   │   │   ├── engine.js
│   │   │   ├── protocol.js
│   │   │   ├── calibrate.js
│   │   │   └── semanticContract.js
│   │   ├── progression/
│   │   │   ├── engine.js
│   │   │   ├── mastery.js
│   │   │   ├── ritual.js
│   │   │   ├── unlocks.js
│   │   │   ├── xp.js
│   │   │   ├── achievements.js
│   │   │   ├── reflection.js
│   │   │   ├── recommend.js
│   │   │   └── streak.js
│   │   ├── quests/dailyPlan.js
│   │   ├── settings/settings.js
│   │   └── storage/storage.js
│   ├── store/
│   │   └── useGameStore.js
│   ├── test/                     # Vitest frontend/unit/component tests
│   └── utils/
│       ├── dates.js
│       ├── hash.js
│       ├── ids.js
│       ├── sanitize.js
│       └── text.js
└── server/
    ├── index.js                  # Native HTTP app/routes
    ├── db.js                     # SQLite schema/migrations
    ├── auth.js                   # Account/session/token helpers
    ├── securityConfig.js
    ├── commitments.js
    ├── emailService.js
    ├── emailTemplates.js
    ├── mailer.js
    ├── geminiSemanticProvider.js
    ├── coach/{provider.js,retriever.js}
    └── *.test.js                 # Node test-runner tests
```

Notes:
- `desgin-reference/` is the actual spelling; do not rename it without updating references.
- `dist/` is present in the ZIP although `.gitignore` excludes it. Treat it as generated output.
- `server/data/mythic.db` is present in the ZIP although `.gitignore` excludes `server/data/`. Treat it as a local database snapshot, not a migration source or distributable artifact.
- `src/assets/react.svg` and `src/assets/vite.svg` are starter assets; check whether still used before removal.

## 1.4 Frontend routing and page flow

`src/App.jsx` uses `HashRouter` and React Router. Routes include:

- `/` → `Home` unless a ready player is redirected to `/dashboard`.
- `/awakening` → `Awakening` unless already initialized.
- `/verify`, `/forgot`, `/reset` → authentication flows.
- `/dashboard` → `Dashboard`.
- `/journey` → `Journey`.
- `/journey/:arcanaId` → `Realm`.
- `/gate/:gateId` → `Gate`.
- `/ritual/:gateId` → `Ritual`.
- `/plan` → `Plan`.
- `/coach` → `Coach`.
- `/settings` → `Settings`.
- `/journal`, `/analytics`, `/profile` → exports from `pages/Others.jsx`.
- `/evaluation-test` is development-only and lazy-loads `EvaluationLab`.

`src/config/routes.js` centralizes route constants and `shouldLoadPlayerSave()`. `src/App.jsx` loads the player save except for the development evaluation lab. The `Shell` in `App.jsx` handles loading/error/new-player states and wraps authenticated/initialized application pages in `WorldLayout`.

## 1.5 State management and data flow

### Zustand store

`src/store/useGameStore.js` is the central frontend application store. It combines:
- Player save loading and persistence.
- Local state mutation through progression engine functions.
- Authentication state helpers.
- API calls.
- Commitment outbox/sync state.
- Save synchronization and error states.

The store imports and calls progression operations including `completeQuest`, `enterGate`, `upsertReflection`, `deleteReflection`, `saveDailyPlan`, `validateLoadedState`, `normalizeLoadedState`, `ritualAction`, `reviseEvidence`, and `sealStage` from `src/services/progression/engine.js`.

### Progression engine

`src/services/progression/engine.js` is a large (~760-line) domain/application engine. It creates initial player state, applies quest completion, evaluates Gate completion, settles rewards, advances unlocks, applies rituals, tracks events and handles save validation/normalization. Important exports include:

- `createInitialState`
- `getGateMastery`
- `completeQuest`
- `enterGate`
- `upsertReflection`
- `deleteReflection`
- `saveDailyPlan`
- `validateLoadedState`
- `normalizeLoadedState`
- `reviseEvidence`
- `ritualAction`
- `sealStage`

`src/domain/models.js` creates player, settings, progress, Gate progress and empty attributes.

### Evaluation engine

`src/services/evaluation/engine.js` provides deterministic reflection evaluation. It exports `DECISION`, `DIMS`, `consistencyIssues`, `ruleBasedEvaluator`, `sanitizeProposal`, `evaluateSubmission`, `toEvidence`, `scaleAttributes`, and `summarize`.

The four scoring dimensions are:
- `actionSpecificity`
- `taskRelevance`
- `difficultyAwareness`
- `reflectionQuality`

Decisions include:
- `ACCEPTED`
- `NEEDS_REVISION`
- `INSUFFICIENT_INFORMATION`
- `REVIEW_REQUIRED`

`src/config/evaluation.js` contains the current rubric configuration and explicitly comments that the values are proposals awaiting product approval/calibration. Current defaults include acceptance quality 60, key-dimension floor 50, minimum confidence 0.5, 25 distinct tokens for full confidence, two distinct tokens for a required guided field, and maximum disagreement 40. Phase-specific weights exist for recognition, observation, practice, resistance, application, challenge, and trial.

`src/services/evaluation/protocol.js` defines stage-specific field requirements. `src/services/evaluation/semanticContract.js` validates semantic provider input/output contracts. `src/services/evaluation/calibrate.js` runs calibration against a dataset. `server/geminiSemanticProvider.js` implements the optional Gemini provider. AI output must remain advisory/proposal-only; deterministic application policy must authorize decisions/rewards.

### Persistence

`src/services/storage/storage.js` wraps an adapter and uses the schema version and storage key from `src/config/constants.js`. The browser adapter uses `window.localStorage`; a memory adapter supports tests. It returns structured errors for corrupt/unsupported saves and persistence failures.

`src/services/api/client.js` calls `/api` endpoints, reads bearer auth from localStorage, manages a browser device ID, validates commitment request inputs, and exposes auth/save/commitment/Coach operations.

### Backend and database

`server/index.js` exports `createApp()` and implements the native HTTP API. `server/db.js` uses `DatabaseSync` and additive migrations. The server is a modular monolith; do not introduce a framework/ORM or split services unless explicitly approved.

SQLite tables present in the shipped database schema:
- `users`
- `tokens`
- `saves`
- `email_tokens`
- `verification_codes`
- `commitments`
- `commitment_requests`
- `commitment_events`

Relevant constraints/indexes/triggers include:
- Unique user email index.
- One active commitment per user partial unique index.
- Commitment history indexes.
- Completion timestamp/status consistency triggers.
- Append-only commitment-event update/delete prevention triggers.
- Foreign keys and checks for commitment ownership/status relationships.

`server/commitments.js` implements transactional commitment operations with idempotency keys and canonical request hashing. Exports include `acceptCommitment`, `getCurrentCommitment`, `getCommitmentOverview`, `extendCommitment`, `recordCompletion`, `abandonCommitment`, and `createRecoveryCommitment`.

### Commitment workflow

Frontend:
- `src/pages/Plan.jsx`
- `src/components/CommitmentPanel.jsx`
- `src/services/commitments/outbox.js`
- Commitment state/actions in `src/store/useGameStore.js`
- API contract in `src/services/api/client.js`

Backend:
- `server/commitments.js`
- Commitment tables/migrations in `server/db.js`
- Routes in `server/index.js`

The outbox is intended to preserve/reconcile operations through offline/transient states. Do not bypass it with direct UI fetches or duplicate commitment actions.

## 1.6 Environment and configuration

`.env.example` lists these variables:

- `NODE_ENV`
- `FRONTEND_URL`
- `PUBLIC_API_URL`
- `SESSION_TTL_SECONDS`
- `OTP_VERIFIER_SECRET`
- `EMAIL_PROVIDER`
- `EMAIL_FROM`
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_PASS`
- `SMTP_SECURE`
- `RESEND_API_KEY`
- `EMAIL_TIMEOUT_MS`
- `GEMINI_API_KEY`
- `GEMINI_MODEL`
- `GEMINI_TIMEOUT_MS`
- `SEMANTIC_LAB_ENABLED`
- `SEMANTIC_LAB_DEVELOPER_USER_IDS`

Do not assume all are required in every mode. Inspect `server/securityConfig.js`, `server/emailService.js`, `server/mailer.js`, and `server/geminiSemanticProvider.js` for mode-specific validation. `EMAIL_PROVIDER=mock` is explicitly supported for local tests.

`vite.config.js`:
- Enables React and Tailwind Vite plugins.
- Maps `@` to `src`.
- Proxies `/api` to `http://localhost:8787`.
- Configures Vitest with jsdom and `src/test/setup.js`.
- Frontend tests are `src/**/*.{test,spec}.{js,jsx}`; server tests use Node's native test runner.

---

# 2. Current Implementation Status

## 2.1 Implemented in the uploaded source

The following are present as executable source, not merely product-doc promises:

1. **27 Gate catalog entries** across six Gate data modules.
2. **Seven-stage Gate content model**, with stage data built via `buildDays()` from `src/data/dayPath.js`.
3. **Dynamic catalog lookup** in `src/data/catalog.js`.
4. **React pages and routing** for awakening, dashboard, journey, Arcana realm, Gate, ritual, plan, Coach, settings, auth, journal, analytics, and profile.
5. **Zustand store** in `src/store/useGameStore.js`.
6. **Client-side progression engine** in `src/services/progression/engine.js`.
7. **Deterministic evaluation** in `src/services/evaluation/engine.js`.
8. **Requirement schema and registry validation** in `src/data/requirements/schemaV1.js` and `src/data/requirements/validateRegistry.js`.
9. **Recovery/seal and revision flows** through progression engine exports and Gate/Ritual UI.
10. **Local save persistence** through `src/services/storage/storage.js`.
11. **Account/auth and cloud save API** in `server/auth.js`, `server/index.js`, and `src/services/api/client.js`.
12. **SQLite schema and migrations** in `server/db.js`.
13. **Commitment lifecycle and event/idempotency handling** in `server/commitments.js`.
14. **Frontend commitment outbox** in `src/services/commitments/outbox.js`.
15. **Optional Gemini semantic provider** in `server/geminiSemanticProvider.js`.
16. **Email service/provider abstractions** and associated tests.
17. **Development-only Evaluation Lab** route/page.
18. **CI workflow** configured to run the full `verify` script.

## 2.2 Partially implemented / target architecture, not yet delivered

### A. Server-authoritative progression — not implemented

The current client runs evaluation and progression. The cloud-save route stores a structurally validated client state; it does not independently replay the user's action and authorize rewards/unlocks. This is a critical trust-boundary gap for competitive/valuable progression state.

Target documents:
- `docs/RPG_PROGRESSION_TARGET_ARCHITECTURE.md`
- `docs/RPG_PROGRESSION_API_DESIGN.md`
- `docs/RPG_PROGRESSION_MIGRATION_PLAN.md`
- `docs/RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md`
- `docs/RPG_PROGRESSION_R0_PRODUCT_POLICY.md`

The roadmap explicitly says R0 product-policy decisions must be approved before R1 implementation. Do not skip that gate.

### B. Semantic evaluation — optional provider seam, not truth verification

The deterministic evaluator is present. Gemini provider code is present. This does not establish that a real-world task happened. All evidence remains self-reported. Provider availability/configuration and production behavior must be tested in the target deployment environment. AI must not authorize progression.

### C. Commitment UX integration — backend/client plumbing exists; roadmap still proposes UX corrections

`docs/COMMITMENT_UX_IMPLEMENTATION_ROADMAP.md` is marked proposal-only. It identifies tasks such as aligning history rendering with actual response shape, preventing a second acceptance when a server-confirmed active commitment exists, and making Dashboard the primary commitment-management destination. Verify each task against current `Plan.jsx`, `Dashboard.jsx`, `CommitmentPanel.jsx`, and tests before implementing; do not assume the proposal has been applied.

### D. Production operations and deployment

The archive contains CI configuration and server implementation, but no deployment manifest or production infrastructure definition was identified in the inspected file tree. Deployment platform, reverse proxy/TLS, backups, database durability, email-domain setup, log retention, monitoring, rate-limit persistence, and restore drills require explicit operational verification.

### E. UI/product breadth

Many pages and design assets exist, but the archive alone does not prove every screen has been manually usability-tested at desktop/mobile sizes or against assistive technology. The very large `src/index.css` (~65 KB) deserves component/style ownership review and responsive/accessibility regression testing.

## 2.3 Repository state and source-of-truth warning

Git metadata reports:

- Branch: `update/v5`.
- HEAD: `d668e58` — `chore: finalize Mythic Levels V5 baseline`.
- HEAD points to `origin/update/v5`.
- Tag `v5-baseline` points to `fefa691`.
- `origin/main` points to `7334303` — `v4 complete`.

The working tree is **not clean**. It contains many modified and untracked files, including:
- Modified package files, server DB/auth/email/API files, frontend pages, store, evaluation registry, tests, and docs.
- New commitment backend/service/UI files.
- New progression audit/target architecture/API/migration/roadmap/policy docs.
- New commitment UX audit/design/roadmap docs.

The archive therefore represents a working tree that is ahead of the checked-out commit in many areas, not a clean snapshot of HEAD. The next agent must preserve this work. Do not run `git reset`, `git clean`, checkout, rebase, or blanket formatting commands. First inspect `git status`, `git diff`, and untracked files. Ask before committing or discarding anything.

## 2.4 Concrete archive/configuration risks

1. **`.env` is present in the ZIP.** It is ignored/untracked in Git, but its values are included in this archive. Treat all non-empty secrets/credentials in it as exposed and rotate them. Remove `.env` from future ZIPs and share only `.env.example`.
2. **SQLite DB snapshot is present.** `server/data/mythic.db` is excluded by `.gitignore` but was included in the ZIP. Do not commit/share user data. Retain only schema/migration definitions in source control.
3. **`dist/` is included.** It is generated output and should not be used as the source of truth. Rebuild from source after installing dependencies.
4. **`node_modules/` is absent.** `npm ci` is required before tests/build.
5. **No missing source imports were found** in the static scan of relative and `@/` imports. This is not a substitute for a Vite build.
6. **The `.env.example` and several tracked files have working-tree modifications** according to Git status. Read diffs before treating current docs/config as canonical.
7. `desgin-reference/` is misspelled. Avoid opportunistic renaming.

## 2.5 Known risks and technical debt

- Client-authoritative progression is the primary integrity issue.
- Save-shape validation is not progression authorization.
- Browser localStorage and client-held state are modifiable by the user; client-side duplicate guards are not a security boundary.
- Current evaluation thresholds/weights in `src/config/evaluation.js` are explicitly proposals requiring product approval and calibration.
- Rule-based text checks can assess structure/relevance signals, not factual truth or whether a claimed event occurred.
- Gemini is a proposal provider and must remain non-authoritative.
- `src/store/useGameStore.js` has broad responsibilities and is a likely future decomposition candidate, but do not refactor before preserving behavior with tests.
- `src/services/progression/engine.js` is large and central; isolate domain policies carefully if/when the server-authoritative migration is implemented.
- `src/index.css` is large; avoid a wholesale styling rewrite during progression work.
- Native Node SQLite is tied to supported Node versions; keep CI/runtime versions aligned.
- Commitment outbox/idempotency/reconciliation logic is correctness-sensitive; avoid simplifying it without tests.
- A local SQLite file in a ZIP may contain personal/account data. Treat it as sensitive even if the audit reads schema only.

---

# 3. Evaluation & Progression Audit

## 3.1 Current evaluation pipeline

The documented and implemented shape is:

```text
Guided reflection fields
        |
        v
Submission protocol
(src/services/evaluation/protocol.js)
        |
        v
Deterministic checks
(required fields, length, copy/similarity,
contradiction/consistency signals)
        |
        v
Rule-based scoring
(src/services/evaluation/engine.js)
        |
        +---- Optional semantic proposal
        |     (server/geminiSemanticProvider.js)
        |     validated by semanticContract.js
        |
        v
Decision policy
ACCEPTED / NEEDS_REVISION /
INSUFFICIENT_INFORMATION / REVIEW_REQUIRED
        |
        v
Progression engine
(src/services/progression/engine.js)
        |
        v
Rewards, evidence, mastery, Gate completion,
achievements, titles, unlocks
```

The four scoring dimensions are sensible as a first structured rubric:
- Action specificity.
- Task relevance.
- Difficulty awareness.
- Reflection quality.

Quality and confidence are separate concepts. The evaluator has a low-confidence abstention path, copy-detection signals, and review-required outcomes. This is preferable to forcing a binary accept/reject decision on weak evidence.

## 3.2 Evaluation strengths

- Deterministic baseline is explainable and testable.
- Stage-specific protocols prevent a single generic reflection form from being used for every kind of task.
- The evaluator can abstain when evidence volume is insufficient.
- Semantic provider output is normalized through a contract; provider output is not supposed to directly set XP or unlocks.
- A disagreement path exists between semantic proposal and rule-based baseline.
- Human-labelled dataset, guide, and results files exist under `docs/evaluation/`.
- Calibration code and tests exist.
- Recovery sealing separates completion-through-recovery from accepted evidence/mastery credit.
- Evaluation history is intended to be text-free and bounded in `src/config/evaluation.js`.

## 3.3 Evaluation weaknesses / improvements

### A. Threshold calibration and version governance

`src/config/evaluation.js` explicitly says the values are proposals pending product approval/calibration. Do not silently tune constants. Use the human-labelled dataset and calibration runner; report:
- Precision/recall by decision class.
- False-accept rate (especially unrelated or fabricated-sounding generic responses).
- False-revision rate.
- Review/abstention rate.
- Per-dimension agreement.
- Per-phase and per-Gate slices.
- Confidence calibration.
- Confusion matrix and sample sizes.

Store rubric version/fingerprint with decisions (the code already defines `EVAL_FINGERPRINT`). Any threshold change should have a version, rationale, before/after metrics, and regression fixtures.

### B. Text structure is not truth

The app can evaluate whether a reflection is specific, relevant, and internally coherent. It cannot prove that the player actually performed the task. Preserve the explicit self-reported label and avoid language such as “verified” unless a separate, approved evidence source exists.

### C. Language and writing-style bias

Distinct-token thresholds, Jaccard similarity, and English-language regex heuristics may disadvantage:
- Non-native English writers.
- Short but meaningful responses.
- Users with different writing styles.
- Users who use domain-specific vocabulary.
- Users writing in other languages.

Evaluate the rubric across a diverse labelled dataset. Avoid rewarding verbosity for its own sake. Consider field-specific structured signals and calibrated semantic review, with transparent user feedback.

### D. Contradiction detection limitations

`consistencyIssues()` in `src/services/evaluation/engine.js` uses regex/root-word heuristics and intentionally only requests clarification for high-confidence patterns. Keep it conservative. Expand with adversarial and temporal-scope fixtures; never auto-reject based solely on a brittle regex.

### E. Semantic provider reliability

Test missing key, invalid model response, malformed JSON, timeout, rate limiting, provider outage, unexpected fields, score clamping, and disagreement cases. Ensure fallback is deterministic and observable. Ensure prompt injection in user narrative cannot alter system policy or authorize rewards.

### F. Stage/gate rubric coverage

The requirements registry schema supports categories, condition trees, applicability, evidence types, attempt/resistance policies, and bounded tree depth. Add cross-validation that every Gate/stage requirement maps to an existing Gate/stage, all referenced evidence types are supported, and all policy combinations have tests.

## 3.4 Progression audit

### Current strengths

- Central progression engine is a single place for the client-side transition rules.
- Gate completion is derived through `evaluateGateCompletion()` from `src/services/progression/mastery.js`.
- Unlock progression is separated into `src/services/progression/unlocks.js`.
- XP/level calculation is separated into `src/services/progression/xp.js`.
- Ritual handling is separated into `src/services/progression/ritual.js`.
- Streak, achievements, recommendations and reflection helpers have separate modules.
- Duplicate settlement is guarded by completion timestamps in the client engine.
- Save validation/normalization exists.

### Critical weakness: client-authoritative state

`src/store/useGameStore.js` invokes client progression. `src/services/api/client.js` exposes `putSave(state, baseRevision, force)`. The current backend save model stores a client-submitted state JSON after validation. A user can modify their browser state or API request and claim rewards/completion/unlocks. This is not necessarily a cross-account compromise, but it undermines integrity of progression for the account.

The intended future design is already documented:
- Client sends action + evidence, not resulting balances.
- Server evaluates/authorizes action.
- Server calculates rewards and unlocks.
- Server persists canonical progression.
- Client receives a canonical projection/snapshot.

Do not start this migration until R0 product policy is resolved.

### Character Level vs Capability/Mastery

Preserve the target distinction in `docs/RPG_PROGRESSION_TARGET_ARCHITECTURE.md`:
- Character Level represents RPG experience.
- Capability and Gate Mastery represent demonstrated personal development.
- They are related but not interchangeable.

Do not make XP a proxy for real-world mastery. Keep accepted evidence, recovery-sealed completion, Gate mastery, and character level as distinct concepts.

### Commitment rules

The newer product decision is:
- Daily Plan = choice.
- Dashboard = Commitment Center.
- Gate = evidence/evaluation.
- History = accountability.
- Accepting a commitment grants no XP/MP/SP.
- Deterministic Gate evaluation authorizes rewards/mastery.
- Missed, late, or abandoned commitments incur no XP/MP/SP penalties.

`server/commitments.js` uses SQLite transactions, idempotency, ownership checks, append-only events, and event summaries. However, its eligibility path currently reads progression from the `saves.state` JSON. The progression target architecture explicitly calls out that this must be redirected to a canonical progression projection before client save writes are restricted.

## 3.5 Performance and scalability

Current project scale is reasonable for a single-user/early product modular monolith, but monitor:

- `ALL_GATES` lookups currently use array operations in `src/data/catalog.js`; 27 entries are small, but a `Map` by `(arcana, gateNumber)` can remove repeated linear lookup if useful.
- `src/services/progression/engine.js` clones and recalculates state; profile before optimizing.
- `src/store/useGameStore.js` is broad and may cause large rerenders if selectors are not narrow.
- `src/index.css` is ~65 KB and should be audited for duplicated rules and unused styles, not rewritten wholesale.
- Commitment history is paginated (server max page size 50); preserve cursor validation and truncation behavior.
- Commitment event summaries are bounded; preserve this limit.
- `progress.events` is capped at 400 and evaluation history at 1,500 in current configuration. Validate retention policy against product needs.
- SQLite is suitable for a single-instance modular monolith with appropriate backups and transaction discipline. If horizontally scaling, file-based SQLite and in-memory rate limits need a deliberate architecture decision.

## 3.6 Security and privacy audit

### Positive implementation signals

- Password/session handling is isolated in `server/auth.js`.
- Security configuration validation exists in `server/securityConfig.js`.
- OTP verifier secret minimum length is enforced.
- Commitment routes use ownership checks and idempotency.
- SQLite enables foreign keys and uses transactional operations.
- Commitment events are append-only through triggers.
- API client validates commitment request shape and idempotency keys.
- Text sanitization helpers exist in `src/utils/sanitize.js`.

### Risks / required verification

1. **Secrets exposure:** `.env` is in the archive. Rotate OTP, SMTP and Gemini credentials if they are live. Remove local `.env` and database files from future exports.
2. **Progression integrity:** client-submitted save state is not authoritative; server authorization migration is the critical security/correctness task.
3. **Save payload validation:** structural validation must be strict, bounded, and tested for deeply nested/oversized payloads. It is not equivalent to progression authorization.
4. **Auth/session:** audit token expiry, revocation, password reset invalidation, email verification requirements, brute-force/rate-limit behavior, and timing-safe comparisons in `server/auth.js` and `server/index.js`.
5. **Rate limiting:** inspect whether limits are process-memory only. In-memory limits are not shared across multiple server processes/restarts.
6. **CORS/CSRF/origin:** verify production origin restrictions and cookie/bearer-token threat model. Bearer token storage in localStorage is exposed to successful XSS; CSP and output sanitization matter.
7. **Coach/provider:** ensure user content is treated as untrusted input and secrets are never returned to clients/logs.
8. **Database backups:** define encrypted backups, retention, restore tests, and deletion/export policy for account and reflection data.
9. **PII in logs:** never log passwords, OTPs, bearer tokens, full reflections, email credentials, or raw provider secrets.
10. **SQLite snapshot:** do not ship a populated database file in source archives.

## 3.7 Test coverage and verification status

Static inventory found:
- 22 test files.
- Approximately 326 `it()`/`test()` declarations.
- Frontend tests under `src/test/`.
- Server tests under `server/*.test.js`.
- CI workflow runs `npm run verify`.

Coverage areas include routing/shell, progression engine, evaluation, calibration, requirements registry, settings, safety, identity, API client, commitment outbox/store/panel/plan, auth/server, email, mailer, and Gemini provider.

**Not verified in this audit:**
- Actual pass/fail status of Vitest tests.
- Actual pass/fail status of Node server tests.
- Lint result.
- Vite production build.
- Browser interaction and responsive layout.
- Live SMTP/Gemini integration.
- Production deployment behavior.

Reason: `node_modules/` is not included in the ZIP. The next agent must run `npm ci` and then `npm run verify` in a controlled environment after secret cleanup. Do not infer that tests pass merely because test files exist or `dist/` is present.

---

# 4. Prioritized Action Plan — Next Agent

## Operating rule

Work incrementally. Before modifying code:
1. Read this handoff and the relevant canonical docs.
2. Inspect `git status --short`, `git diff`, and untracked files.
3. Preserve all existing user work.
4. Establish a passing baseline where possible.
5. Make one bounded change set at a time.
6. Run focused tests, then the full verification suite.
7. Record decisions and test results.

Do not combine the server-authoritative migration with unrelated UI redesign.

## P0 — Protect the repository and secrets

### P0.1 Secure the archive and credentials

**Files/paths:**
- `.env`
- `.env.example`
- `.gitignore`
- `server/data/mythic.db`
- `dist/`

**Changes:**
- Treat all configured credentials in `.env` as exposed. Rotate `OTP_VERIFIER_SECRET`, SMTP credentials, Gemini API key, and any other non-placeholder secret.
- Remove `.env` from shared archives; retain `.env.example`.
- Ensure `server/data/` and `dist/` are excluded from future source ZIPs.
- Confirm `.env`, database snapshots, and generated output are not tracked (`git ls-files`).
- Do not print secrets in logs or reports.

**Acceptance criteria:**
- Fresh source archive contains no `.env`, populated DB, or `dist/`.
- `.env.example` contains only placeholders.
- Rotated secrets are installed through deployment secret management.
- `git status` shows no accidental secret/data additions.

### P0.2 Preserve working tree and establish baseline

**Files:** repository-wide; no source edits initially.

**Changes:**
- Capture branch, HEAD, status, diff stats, untracked file list.
- Preserve current `update/v5` changes; do not reset/clean/rebase.
- Install dependencies with `npm ci`.
- Run:
  - `npm run lint`
  - `npm test`
  - `npm run test:server`
  - `npm run build`
  - `npm run verify`
- Save logs and classify failures as baseline failures vs environment failures.

**Acceptance criteria:**
- A written baseline report lists exact command exit codes and failing test names.
- No existing changes are discarded.
- A production build is generated from current source, not reused from ZIP `dist/`.

## P1 — Resolve progression authority policy before implementation

### P1.1 Complete R0 policy decisions

**Files:**
- `docs/RPG_PROGRESSION_R0_PRODUCT_POLICY.md`
- `docs/RPG_PROGRESSION_TARGET_ARCHITECTURE.md`
- `docs/RPG_PROGRESSION_MIGRATION_PLAN.md`
- `docs/RPG_PROGRESSION_API_DESIGN.md`
- `docs/RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md`

**Changes:**
- Resolve every pending policy item in R0 with explicit `Approved`, `Rejected`, or `Deferred`, approver, policy version, and scope.
- Specifically resolve local-only save treatment, historical reward replay, legacy mastery credit, active ritual/deferred rewards, conflict review/resume behavior, evidence retention/deletion, skills deferral, and formula classification.
- Correct API/schema contract inconsistencies identified by the roadmap (phase schemas, `challengeContext`/`difficultyMode`, attempt/revision semantics, migration review API).
- Do not treat recommended defaults as approved until recorded.

**Acceptance criteria:**
- No required R0 item remains `Pending`.
- Every decision has an approver and policy version.
- Migration fixtures and tests are derived from approved decisions.
- R1 remains blocked until this is complete.

## P2 — Evaluation quality and requirement integrity

### P2.1 Establish evaluation baseline metrics

**Files:**
- `src/config/evaluation.js`
- `src/services/evaluation/engine.js`
- `src/services/evaluation/calibrate.js`
- `src/test/calibration.js` / `src/test/calibration.test.js`
- `src/test/calibration/dataset.js`
- `docs/evaluation/HUMAN_EVALUATION_GUIDE.md`
- `docs/evaluation/HUMAN_EVALUATION_RESULTS_V1.md`
- `docs/evaluation/HUMAN_LABELLED_DATASET_V1.md`

**Changes:**
- Run current calibration before changing weights/thresholds.
- Report confusion matrix, per-class precision/recall, false accept/revision rates, review rate, per-dimension error, confidence calibration, and per-phase slices.
- Add test fixtures for short-but-specific responses, verbosity without specificity, non-native English phrasing, unrelated but fluent answers, temporal contradictions, copied text, and not-started tasks.
- Version every approved rubric change and preserve the evaluation fingerprint.

**Acceptance criteria:**
- Reproducible calibration command and checked-in result summary.
- No threshold change without before/after metrics and product approval.
- Tests prove semantic provider output cannot set decision/rewards/unlocks.

### P2.2 Validate requirement registry against Gate catalog

**Files:**
- `src/data/requirements/schemaV1.js`
- `src/data/requirements/validateRegistry.js`
- `src/data/catalog.js`
- `src/test/requirements.test.js`
- `src/test/requirementRegistry.fixtures.js`

**Changes:**
- Ensure every requirement references an existing Arcana, Gate, and stage.
- Verify category/evidence/status/attempt/resistance/applicability policy combinations.
- Add malformed, cyclic, sparse-array, unknown-key, excessive-depth, duplicate-ID, and invalid-reference tests.
- Ensure every Gate/stage has the intended requirement coverage, with explicit exemptions/alternatives where applicable.

**Acceptance criteria:**
- Registry validation runs in CI.
- All 27 Gates and all expected stages are covered or explicitly documented as exempt.
- Invalid registry data fails fast with stable error codes and useful paths.

## P3 — Commitment workflow correctness

### P3.1 Complete commitment UX roadmap in small tasks

**Files:**
- `src/components/CommitmentPanel.jsx`
- `src/pages/Plan.jsx`
- `src/pages/Dashboard.jsx`
- `src/store/useGameStore.js`
- `src/services/commitments/outbox.js`
- `src/test/commitmentPanel.test.jsx`
- `src/test/planCommitment.test.jsx`
- `src/test/commitmentStore.test.js`
- `src/test/commitmentOutbox.test.js`

**Changes:**
- Compare actual server response contract with UI history rendering.
- Enforce no second acceptance while any server-confirmed active commitment exists.
- Make Dashboard the primary commitment management surface; Plan remains the choice/acceptance surface.
- Cover active, empty, queued, offline, stale overview, account mismatch, rate-limited, recovery, and reconciliation states.
- Preserve idempotency/outbox semantics; do not bypass queue with ad hoc fetches.

**Acceptance criteria:**
- No normal Plan path can enqueue a second commitment when a server-confirmed active commitment exists.
- History renders actual backend-shaped fixtures correctly.
- Offline/retry/reconciliation states remain explicit and recoverable.
- Accepting a commitment grants no XP/MP/SP.

### P3.2 Commitment domain integration contract

**Files:**
- `server/commitments.js`
- `server/db.js`
- `server/index.js`
- `src/services/commitments/outbox.js`
- `src/services/api/client.js`
- associated tests

**Changes:**
- Preserve ownership checks, transaction boundaries, idempotency request hashes, one-active-commitment constraint, append-only events, and recovery links.
- Define how commitment eligibility will read canonical progression once server-authoritative progression lands.
- Keep missed/late/abandoned commitments free of XP/MP/SP penalties.

**Acceptance criteria:**
- Duplicate idempotent requests return the same stored result.
- Reusing an idempotency key with a different payload returns conflict.
- Cross-user commitment access is denied.
- Event history remains append-only.
- Commitment eligibility reads the approved authoritative progression source.

## P4 — Server-authoritative progression (critical architecture migration)

**Prerequisite:** P1.1 R0 product decisions approved.

**Primary documents:**
- `docs/RPG_PROGRESSION_TARGET_ARCHITECTURE.md`
- `docs/RPG_PROGRESSION_API_DESIGN.md`
- `docs/RPG_PROGRESSION_MIGRATION_PLAN.md`
- `docs/RPG_PROGRESSION_IMPLEMENTATION_ROADMAP.md`
- `docs/RPG_PROGRESSION_AUDIT.md`

**Likely files to modify/add:**
- `server/index.js`
- `server/db.js`
- `server/auth.js`
- `server/commitments.js`
- `src/services/api/client.js`
- `src/store/useGameStore.js`
- `src/services/progression/engine.js`
- New server-side domain modules/repositories exactly as approved by target architecture.
- New migration, API, repository, and integration tests.

**Changes:**
1. Introduce server-owned canonical progression state/projection and versioned schema.
2. Add action-oriented API commands: submit evidence/action, revise evidence, seal stage/recovery, ritual action, and authorized read/snapshot endpoints as specified by the approved API design.
3. Server independently validates user ownership, Gate/stage eligibility, attempt/revision semantics, evidence schema, and transition preconditions.
4. Server runs deterministic evaluation and progression policy; AI remains advisory only.
5. Server calculates rewards, mastery, Gate completion, achievements, and unlocks.
6. Client submits intent/evidence, never authoritative resulting balances or completed/unlocked flags.
7. Use transactions and idempotency for state-changing commands.
8. Add safe V1 migration with conflict preservation and no silent reward replay.
9. Update commitments to read canonical progression projection.
10. Keep local/offline behavior consistent with the approved policy; do not create a second authority accidentally.

**Acceptance criteria:**
- Forged client XP/resources/attributes/mastery/completed Gate/unlock values are ignored/rejected.
- A valid command can be applied once; duplicate retry is idempotent.
- Invalid/out-of-order Gate actions cannot advance progression.
- Server and client snapshots agree after accepted commands.
- Migration preserves historical evidence as self-reported and follows approved reward/mastery policy.
- Conflicting saves are handled according to approved review workflow.
- AI/provider output cannot independently authorize a state transition.
- Integration tests cover concurrent submissions, retries, stale revisions, offline recovery, and ownership.

## P5 — Authentication, privacy, and operations hardening

**Files:**
- `server/auth.js`
- `server/securityConfig.js`
- `server/index.js`
- `server/emailService.js`
- `server/mailer.js`
- `server/geminiSemanticProvider.js`
- `server/db.js`
- `.env.example`
- `docs/EMAIL_DELIVERABILITY_AUDIT.md`
- server tests

**Changes:**
- Verify auth lifecycle: register, email verification, OTP retry/lockout, resend cooldown, forgot/reset, password change, session expiry/revocation/logout.
- Verify production origin/CORS policy, request size limits, rate limits, security headers, error redaction, and bearer-token storage threat model.
- Ensure rate limits are appropriate for deployment topology; in-memory counters are not multi-instance durable.
- Add operational docs for TLS/reverse proxy, backups, restore drills, database migration, email DNS (SPF/DKIM/DMARC), monitoring, and incident response.
- Ensure no PII/reflection text/secrets appear in logs.
- Add retention/export/deletion policy for user evidence and account data.

**Acceptance criteria:**
- Security tests cover all auth abuse paths and cross-user access.
- No secrets in source/archive/log output.
- Backup restore drill succeeds.
- Deployment configuration documents every required secret and environment mode.

## P6 — UI/UX and performance polish

**Files likely involved:**
- `src/index.css`
- `src/components/WorldLayout.jsx`
- `src/components/WorldChamber.jsx`
- `src/components/CommitmentPanel.jsx`
- `src/pages/Dashboard.jsx`
- `src/pages/Plan.jsx`
- `src/pages/Gate.jsx`
- `src/pages/Ritual.jsx`
- `src/pages/Realm.jsx`
- component tests

**Changes:**
- Preserve the established ancient/cosmic visual identity and readable typography.
- Keep mythology subordinate to clear real-world instructions.
- Verify responsive layout at mobile/tablet/desktop.
- Verify keyboard navigation, focus indicators, labels, error announcements, reduced-motion support, and contrast.
- Profile Zustand selector usage and large component rerenders before optimization.
- Audit CSS duplication and unused selectors before restructuring.
- Keep Gate stage content data-driven; do not create 27 bespoke Gate pages.

**Acceptance criteria:**
- Critical flows work at narrow viewport and keyboard-only.
- No core task requires hover-only interaction.
- Reduced-motion preference is respected.
- No visual refactor changes progression behavior.
- UI tests cover loading, empty, error, locked, active, completed, recovery and offline states.

---

# 5. Agent Context & Guardrails

## 5.1 Product rules that must not be broken

1. The real-world task is the product; mythology is the interface/narrative layer.
2. There are 3 Arcanas and 27 Gates; do not invent or rename Gate identities without product approval.
3. Each Gate uses the shared seven-stage structure.
4. Gate content must remain data-driven through the Gate catalog/factory/template pattern.
5. Evidence is self-reported. The evaluator judges structure/relevance/clarity, not objective truth.
6. AI may propose semantic scores but must never authorize acceptance, rewards, mastery, or unlocks.
7. Character XP/Level is not equivalent to capability or Gate mastery.
8. Recovery-sealed completion is not accepted evidence and does not automatically receive mastery/reward credit; follow the exact progression policy.
9. Accepting a commitment grants no progression rewards.
10. Missed, late, or abandoned commitments do not incur XP/MP/SP penalties.
11. Daily Plan is for choosing; Dashboard is the Commitment Center; Gate is for evidence/evaluation; History is for accountability.
12. Server-authoritative progression is the intended trust model, but migration requires approved R0 decisions first.

## 5.2 Architecture rules

- Keep the existing React + Zustand + native Node HTTP + SQLite modular monolith.
- Do not introduce microservices, a new backend framework, or an ORM without explicit approval.
- `src/data/catalog.js` is the canonical Gate lookup surface.
- `src/services/progression/engine.js` currently owns client progression transitions; do not duplicate rules in components.
- `src/services/evaluation/engine.js` owns evaluation decisions; UI components should render results, not reimplement scoring.
- `src/store/useGameStore.js` is the application-state boundary; do not make pages write directly to localStorage or bypass store actions.
- `src/services/api/client.js` is the frontend API client; do not scatter raw `/api` fetches.
- `server/commitments.js` owns commitment domain operations; preserve transaction/idempotency/event invariants.
- `server/db.js` owns SQLite schema and additive migrations.
- Keep server and frontend tests in their existing runners.
- Keep `@/` alias imports consistent with Vite config.
- Honor schema versions and migration compatibility; do not silently mutate existing save shape.

## 5.3 Naming and content conventions

- Arcana IDs: `beast`, `human`, `sage`.
- Gate IDs follow the existing catalog convention, e.g. `beast-01`.
- Gate metadata includes `arcana`, `gateNumber`, `name`, `archetype`, `symbol`, `characteristic`, `weakness`, `capability`, `principle`, related attributes, difficulty, lore, outcome, rewards, and `days`/`bossTrial` where defined.
- Stage phase IDs in evaluation config are lowercase: `recognition`, `observation`, `practice`, `resistance`, `application`, `challenge`, `trial`.
- Requirement enums and status strings must match `src/data/requirements/schemaV1.js` exactly.
- Do not rename `desgin-reference/` as part of unrelated work.

## 5.4 Git and collaboration guardrails

- Current branch is `update/v5`; working tree is dirty with significant modified and untracked work.
- Do not run destructive Git commands (`reset --hard`, `clean -fd`, checkout over files, force-push, rebase) without explicit approval.
- Do not assume HEAD includes every file in the ZIP. Inspect diffs and untracked files.
- Do not commit without user approval.
- Keep each task small and independently testable.
- Before edits, identify exact files and acceptance criteria.
- After edits, report changed files, tests run, results, and remaining risks.

## 5.5 Security guardrails

- Never expose or reproduce `.env` values.
- Rotate secrets included in the archive.
- Never commit `.env`, `server/data/mythic.db`, `dist/`, or user data.
- Treat all reflection content, Coach prompts, and semantic-provider input as untrusted.
- Do not log credentials, OTPs, tokens, or full private reflections.
- Do not trust client-supplied progression totals, rewards, mastery, completion timestamps, or unlock flags.
- Preserve ownership checks and idempotency for all account-bound writes.

---

# 6. Exact First Session Checklist for the Next Agent

1. Read this file.
2. Run `git status --short`, `git branch --show-current`, `git log -5 --oneline`, `git diff --stat`, and inspect untracked files.
3. Preserve the current working tree.
4. Secure/rotate secrets exposed in the ZIP; remove `.env` and DB snapshot from future archives.
5. Run `npm ci`.
6. Run `npm run verify` and record exact failures.
7. Read `docs/RPG_PROGRESSION_AUDIT.md` and `docs/RPG_PROGRESSION_R0_PRODUCT_POLICY.md` before touching progression.
8. Complete R0 policy decisions before server-authoritative progression implementation.
9. Run evaluation calibration before changing rubric thresholds.
10. Use the approved roadmap task IDs and acceptance criteria; do not start broad refactors.

---

## 7. Audit Limitations

- This report is based on the uploaded ZIP snapshot, not a live repository connection.
- Static import resolution checked relative and `@/` imports in source/server JS modules; it does not prove bundler/runtime correctness.
- Runtime tests, lint, and build were not executed because `node_modules/` is absent from the archive.
- The SQLite database was inspected for schema objects only; user/account records were not read.
- `.env` values were inspected only to determine whether non-empty configuration values exist; secret values are intentionally not reproduced.
- No live SMTP, Gemini, browser, or deployed-server tests were performed.
- Documentation may itself contain pending or superseded proposals. Where documents distinguish current implementation from target architecture, this report preserves that distinction.

**End of handoff.**
