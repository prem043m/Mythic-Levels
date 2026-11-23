# Commitment System UX Audit

**Phase:** 2.2.6, Tasks 6.1 + 6.2  
**Audit date:** 2026-11-18  
**Scope:** Read-only inspection of the current application, commitment components, store/outbox/API contracts, backend response behavior, and relevant frontend tests. No application source or test files were changed for this audit.

## Executive summary

The commitment infrastructure is more complete than the player experience around it:

1. The reusable `CommitmentPanel` is not mounted by the Dashboard, Plan, or another route. Its extension, abandonment, recovery, local-operation, and history controls are therefore not reachable in normal navigation.
2. The panel's history rendering does not match the real server response. The backend returns each history entry as `{ commitment, events, eventsTruncated }`; the panel reads `id`, `status`, `gateId`, and `questId` from the wrapper itself. Existing panel tests use flattened fixtures and miss the mismatch. Once mounted, history names and statuses will be unavailable, recovery discovery will fail, and history keys will be undefined.
3. Daily Plan acceptance checks whether the active commitment matches the suggested quest, but does not block when a *different* commitment is already active. That can enqueue a conflicting acceptance and lead to a server 409/reconciliation state.
4. The backend and outbox support commitment completion reports, but no player-facing flow connects a successfully completed Gate stage to that report.
5. Pagination exists in the API, but the store only loads the first page. The panel warns about `nextCursor` but cannot load additional history.
6. Several technical states are represented in code, but they are not discoverable from navigation; reconciliation and attention-required operations have no store/UI resolution flow.

The visual foundations are appropriate: dark surfaces, restrained antique-gold accents, Cinzel display typography, responsive grids, and reduced-motion support. The main UX issue is not a missing visual system; it is that the core lifecycle is disconnected and some displayed data assumptions are incorrect.

## A. Existing implementation

| Area | Verified current behavior |
|---|---|
| Dashboard | [Dashboard.jsx](../src/pages/Dashboard.jsx) renders the World Chamber introduction, Arcana overview, World Tree preview, current journey, daily practice preview, and milestone. It does not import or render `CommitmentPanel`. |
| Daily Plan | [Plan.jsx](../src/pages/Plan.jsx) shows today's and tomorrow's editable suggestions. Today's morning suggestion may expose **Make Commitment** if it resolves to the currently actionable canonical day stage. A confirmation shows canonical Gate/quest, 24/48/72 hours, browser IANA zone, and an estimated deadline; it states that acceptance is not quest completion and grants no rewards. It enqueues and explicitly drains through the store. |
| Acceptance safeguards | The Plan flow requires a matching authenticated account scope and safe save-sync state. The store verifies the server identity and verification status and blocks accept/recover operations while the save is unsynchronized. Verification is discovered at submission time rather than clearly preflighted in the Plan UI. |
| CommitmentPanel | [CommitmentPanel.jsx](../src/components/CommitmentPanel.jsx) renders active details, local operations, history, extension, abandonment, and recovery controls. It refreshes through Zustand on mount. It is not referenced by any product page or route. |
| Zustand | [useGameStore.js](../src/store/useGameStore.js) keeps commitment overview, queue, sync status, errors, last-sync time, and account identity at the store root. The public actions are overview loading, queueing, explicit draining, refresh, and reset. Commitment state is outside the player game/save. There is no public pagination or reconciliation-resolution action. |
| Outbox | [outbox.js](../src/services/commitments/outbox.js) persists operations per account, creates a persisted idempotency key, deduplicates stable operation identities, preserves unresolved work, and drains only when explicitly asked. It handles auth, rate limits, transient errors, 409 reconciliation, and user-attention states. It has no automatic retry timer. It exposes settled-operation cleanup and reconciliation resolution, but the store does not expose those operations to the panel. |
| API client | [client.js](../src/services/api/client.js) provides overview pagination parameters (`limit` and `cursor`) plus accept, extend, complete, abandon, and recover requests. It maps network failures to an offline result and includes `Retry-After` metadata for commitment operations. |
| Backend | [server/index.js](../server/index.js) requires a verified bearer account, rate-limits reads/writes, returns an active commitment directly, and returns history entries as wrappers containing a commitment, events, and an `eventsTruncated` flag. The default history page is 50. [server/commitments.js](../server/commitments.js) supports active, completed-on-time, completed-late, missed, abandoned, and excused history statuses. |
| Navigation | [WorldLayout.jsx](../src/components/WorldLayout.jsx) labels Dashboard as **The World**, Plan as **The Quests**, and has separate Journey, Chronicle, Guide, Records, Settings, and Profile areas. Mobile navigation has four fixed destinations: World, Journey, Quests, and Player. There is no commitment destination or link. |
| UI and responsive conventions | [ui.jsx](../src/components/ui.jsx) supplies `Panel`, `H`, and `Btn`. [index.css](../src/index.css) defines void/obsidian surfaces, antique-gold and cosmic accents, display/body fonts, visible focus, and reduced-motion behavior. The shell switches to a single-column mobile layout at 760px and uses a fixed four-item bottom navigation. Dashboard grids collapse at 900px and section spacing tightens at 560px. |

### Backend contract details that affect UX

- `GET /api/commitments` returns `active` as a commitment object or `null`. `history` is an array of:

  ```json
  {
    "commitment": { "id": "...", "gateId": "...", "questId": "...", "status": "...", "acceptedAt": "...", "deadlineAt": "...", "timeZone": "...", "completedAt": null, "recoveryForId": null, "extensionUsed": false },
    "events": [{ "eventType": "ACCEPTED", "recordedAt": "..." }],
    "eventsTruncated": false
  }
  ```

- `nextCursor` is either a cursor string or `null`. The API accepts a `limit` from 1 to 50. The store's current `loadCommitmentOverview()` calls the API without cursor options and does not provide a next-page action.
- Extension is server-validated: active status, before-deadline eligibility, not previously extended, and a whole-hour extension from 1 to 24.
- Abandonment is server-validated against active status and deadline.
- Recovery accepts a missed source and creates a new linked commitment for a currently eligible canonical day stage. The original missed commitment remains historical.
- The completion endpoint can mark an active commitment completed on time or late. A late report for an already missed commitment records a `LATE_REPORT_RECEIVED` event while leaving its status as `MISSED`.
- The server response does not provide commitment streak or momentum values. Do not infer them from local player-practice streaks.

## B. UX audit by screen and capability

### Dashboard - The World Chamber

**Displayed:** current Arcana/Gate context, mastery, next practice recommendation, prepared daily practices, and milestone.

**Missing:** active commitment, queued operation state, deadline, recovery entry point, and commitment history. The daily practice preview links to Plan but has no commitment state.

**Discoverability and hierarchy:** the Dashboard is the app's primary destination but has no commitment entry. The current panel is not integrated, so even its available controls cannot be found. The Dashboard already has a large visual hierarchy; adding commitment management should prioritize the active player's next action rather than adding another decorative card.

**Mobile:** the Dashboard's multi-column sections collapse to one column; the World shell uses bottom navigation. A compact, prioritized commitment section is feasible, but history should not be expanded by default.

### Daily Plan and acceptance

**Displayed:** morning, afternoon, and evening suggestions for today and tomorrow, editable task text/minutes, and a save-plan action. The today's morning suggestion gets the acceptance entry point.

**What works:** plan generation/viewing/editing does not enqueue. Acceptance requires an explicit confirmation, canonical identity, allowed duration, IANA time zone, and an estimated (not authoritative) deadline. The copy distinguishes commitment from quest completion and rewards. Server confirmation uses the returned deadline.

**Gaps and confusion:**

- **Make Commitment** is below the day's slots rather than tightly attached to the eligible suggestion, so the player must connect the CTA to the morning quest.
- Only the morning/main suggestion is eligible; there is no nearby explanation when other suggestions cannot be committed.
- "Save synchronization required" and "IANA time zone" are technically accurate but can be translated into direct next steps.
- Verification is checked by the store after confirmation is attempted. A player may open the dialog and only then learn email verification is required.
- A different active commitment is not treated as a global blocker. The UI only recognizes an active commitment matching this exact suggestion. A second acceptance can be queued and later rejected by the backend as an active-commitment conflict.
- The accepted status is visible on the Plan page, but there is no obvious management destination to return to later.

**Mobile:** the plan is already a single-column form with full-width task fields. The dialog is readable, but the acceptance CTA and active state are not persistent while navigating elsewhere.

### CommitmentPanel - currently isolated

**Displayed in the component:** active canonical quest/Gate, status, server deadline in stored time zone, remaining duration, accepted time, extension-used flag, recovery link, extension/abandon controls, local queue statuses, and history statuses/timestamps. It offers explicit refresh and queued-operation retry. Extension and abandonment require confirmation; recovery requires confirmation and duration/time-zone selection.

**Discoverability:** none in the actual app route tree. `rg` showed the component is referenced by its test but not by Dashboard, Plan, Gate, or navigation.

**Data-contract defect:** the panel treats each history wrapper as if the wrapper were the commitment. It reads `item.id`, `item.status`, `item.gateId`, `item.questId`, and timestamp fields at the top level, while the actual server returns them under `item.commitment`. The current panel tests use flattened history fixtures. With the actual response, history will show fallback names/status, recovery buttons will not appear, and the recovery relationship lookup will fail. The panel also ignores server event summaries and `eventsTruncated`.

**Other state concerns:**

- The panel renders settled outbox operations under **Local operations** as well as current unresolved work. The outbox retains settled records until explicit cleanup, and the store exposes no cleanup action; a long-lived list can accumulate completed operations and duplicate server history.
- The panel can show a generic recovery relationship when the original is outside the loaded history, but the current wrapper mismatch prevents even that from working with actual responses.
- It shows a status for reconciliation and attention-required operations, but no action can resolve them through the current store API.
- It has a global refresh action and a queue drain action, but retrying drains the account queue rather than a single selected operation.
- It shows the deadline and extension eligibility but not the canonical objective/short description or a direct route to the Gate activity.

### Gate, Settings, Profile, and navigation

- [Gate.jsx](../src/pages/Gate.jsx) owns the stage reflection/evaluation/completion flow and progression rewards. It does not report a matching commitment completion after a stage succeeds.
- [Settings.jsx](../src/pages/Settings.jsx) contains sign-in, email verification, resending verification email, and save synchronization/conflict controls. These capabilities exist, but commitment errors do not consistently link players to the relevant Settings action.
- Profile and Analytics focus on player save/progression values and practice streaks. Commitment data is server-owned and should not be mixed into player-save mastery or local practice streak displays.
- The mobile bottom navigation does not have a commitment destination; a Dashboard entry and clear return link from acceptance are less disruptive than adding a fifth nav item.

### Commitment states and failure behavior

| State | Current representation | UX assessment |
|---|---|---|
| Active | Server `active` object; panel labels and displays it. | Clear in the isolated component; not visible elsewhere. |
| Queued locally | Outbox operation state and panel text. | Correctly distinguished from active, but panel is not integrated. |
| Sending | Inferred from store-wide `draining` state. | When a queue has several operations, all pending rows may read "Sending" although delivery is sequential. |
| Confirmed | Settled outbox row and server overview. | Panel labels settled operations as confirmed, but they remain mixed into "Local operations." |
| Authentication / verification | Store/outbox distinguish 401 and 403; settings has verification controls. | Status exists, but no direct recovery link from the panel/Plan. |
| Rate limited | Outbox retains retry metadata; API exposes `Retry-After`. | State is visible. The UI should explain when retry is available without implying automatic retry. |
| Needs reconciliation | Persistent outbox state. | Dead end: outbox has a resolution function, but the store has no public action and UI has no guided reconciliation flow. |
| Requires attention | Outbox maps otherwise unrecoverable client errors to attention-required. | Visible label, but no explanation of the next safe action. |
| Offline / temporary failure | Outbox preserves pending work and the API returns offline results. | The store/panel can show offline status; the retry action is explicit. No operation is automatically sent by a timer. |
| Storage unavailable | Outbox returns a storage error without treating it as an empty queue. | Correctly fail-closed, but requires calm, actionable copy and a refresh/retry path. |

### Missed commitment, recovery, and history

- The backend marks an active commitment missed when deadline reconciliation occurs (for example during an overview read). There is no dedicated in-app notification or reminder path.
- The Panel can offer recovery from a missed commitment and the backend creates a new linked commitment. The old commitment remains `MISSED`; no game progression or rewards should be rewritten.
- The backend records a missed status and timestamps, not a player-specific explanation for why the deadline was missed. UX copy should describe the recorded deadline, not infer motivation or blame.
- The actual Panel currently cannot find missed records because of the history-wrapper mismatch.
- The server supplies event summaries (up to 20 per entry, with `eventsTruncated`) but the Panel does not render them. The API supports cursor pagination; the store cannot request another page.
- There is no commitment streak/momentum summary in the response. Existing local practice streaks are not a substitute.

## C. Relevant frontend test coverage

| Test file | What it verifies | UX-audit gap |
|---|---|---|
| [planCommitment.test.jsx](../src/test/planCommitment.test.jsx) | Explicit acceptance, durations, time zone, estimated/server deadline, canonical eligibility, save/auth guards, local queue vs confirmation, duplicate clicks. | Does not cover an unrelated active commitment blocking a second acceptance. |
| [commitmentPanel.test.jsx](../src/test/commitmentPanel.test.jsx) | Panel states, extension/abandon/recovery confirmations, history labels, accessibility interactions, no direct fetch/storage/progression mutation. | History fixtures are flattened and do not match the backend wrapper response. No Dashboard mount test. |
| [commitmentStore.test.js](../src/test/commitmentStore.test.js) | Account isolation, save-synchronization gates, explicit drain, operation results, no progression mutation. | No history cursor/load-more action exists to test. No store action exposes reconciliation or settled cleanup. |
| [commitmentOutbox.test.js](../src/test/commitmentOutbox.test.js) | Persistence, identity/idempotency, sequential delivery, auth, rate limits, transient errors, reconciliation, storage errors, cleanup. | Outbox-level capability is not equivalent to a player-facing store/UI capability. |
| [apiClient.test.js](../src/test/apiClient.test.js) | Endpoint payloads, response statuses, `Retry-After`, offline handling, overview cursor query contract. | Does not prove the store consumes cursor pagination. |
| [routing.test.jsx](../src/test/routing.test.jsx) | Journey, Arcana, and Gate navigation/rendering. | No dedicated Dashboard/CommitmentPanel integration test was found. |

## D. Information architecture recommendation

Use the **Dashboard as the primary active-commitment management location**. It is the central return point, already presents current journey and today's practice, and can surface a time-sensitive commitment without turning Profile or Analytics into a server-commitment screen.

- **Dashboard:** one prominent active-commitment module near the top of the World Chamber; current status, deadline, remaining time, one Gate action, extension/abandon controls, local-operation state. Keep detailed history collapsed.
- **Daily Plan:** keep the explicit acceptance flow adjacent to the eligible suggestion. On confirmation, provide a single "View commitment" link to the Dashboard. Do not duplicate the active timer/history here.
- **Gate:** report completion only after a successful local stage completion for the matching commitment. Keep evaluator feedback and progression rewards owned by the Gate flow; commitment reporting is a separate server operation.
- **History:** keep a chronological, expandable section in the Dashboard commitment module, with pagination when the store supports it.
- **Settings:** continue to own account verification and save-conflict resolution. Commitment errors should link to the specific relevant setting instead of reproducing account forms.
- **Profile/Analytics/navigation:** do not add commitment streaks or duplicate commitment cards. A new top-level nav item is not needed for the first iteration.

## E. Files inspected

- `src/pages/Dashboard.jsx`
- `src/pages/Plan.jsx`
- `src/pages/Gate.jsx`
- `src/pages/Settings.jsx`
- `src/pages/Others.jsx`
- `src/components/CommitmentPanel.jsx`
- `src/components/WorldChamber.jsx`
- `src/components/WorldLayout.jsx`
- `src/components/ui.jsx`
- `src/store/useGameStore.js`
- `src/services/commitments/outbox.js`
- `src/services/api/client.js`
- `src/data/catalog.js`
- `src/config/routes.js`
- `src/index.css`
- `src/App.jsx`
- `src/test/planCommitment.test.jsx`
- `src/test/commitmentPanel.test.jsx`
- `src/test/commitmentStore.test.js`
- `src/test/commitmentOutbox.test.js`
- `src/test/apiClient.test.js`
- `src/test/routing.test.jsx`
- `server/index.js`
- `server/commitments.js`
- `server/db.js`
