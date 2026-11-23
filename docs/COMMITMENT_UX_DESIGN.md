# Commitment Experience Design

**Phase:** 2.2.6, Task 6.2  
**Status:** Proposal only. No application code was changed.

## Design principles

The commitment should feel like a deliberate vow in the player's path, not another generic task card or a second game-progression system.

1. Keep server state and player progression visibly separate. A commitment is a time-bound agreement; it does not complete a Gate, grant rewards, or increase mastery.
2. Show one current commitment first. Keep history and technical operation details secondary.
3. Treat local queueing as pending, never as acceptance. Only a server response may show an active commitment or authoritative deadline.
4. Use canonically resolved Gate and quest names; never render arbitrary labels from a commitment response.
5. Give errors a human action: sign in, verify email, sync the save, wait for a retry time, refresh server state, or seek resolution. Do not expose HTTP codes or "outbox" as player-facing vocabulary.
6. A missed commitment is an event, not a moral judgment. Recovery is a new linked commitment; it does not rewrite the old record or alter rewards.
7. Do not invent commitment streak, momentum, or progress values. The current server contract does not supply them.

## Primary location and information hierarchy

### Dashboard: primary management

Mount the reusable commitment experience in the Dashboard as the player's **Current Commitment** (or **Current Vow**) section, high enough in the page to be seen before the broad World Tree and Arcana overview. The exact placement should preserve the Dashboard's current-journey and daily-practice hierarchy while prioritizing an active, time-bound promise.

Use one main surface with clear internal sections instead of multiple nested cards:

```text
THE WORLD CHAMBER

CURRENT COMMITMENT
[Gate emblem] Quest title                         ACTIVE
Gate name · canonical short objective
Deadline: Fri, 20 Nov · 7:00 AM · America/New_York
Remaining: 1d 18h
Extension: available (one use)                     [Extend]
                                                    [Abandon]

Local operation, only when needed:
Queued locally - awaiting server confirmation      [Retry]

History  [Show history]
```

The active commitment is the primary information. Queue errors and unresolved operations appear directly beneath it as one concise status message. History is secondary and collapsed by default. Avoid a second copy of this full panel on Plan or Profile.

### Daily Plan: choose and accept

Keep the Plan as the place to choose a canonical actionable stage and accept it explicitly. Place the acceptance affordance immediately beside the eligible suggestion, rather than after all three daily slots. The other suggestions remain visibly non-binding.

After a server-confirmed acceptance, show a concise confirmation and a **View commitment** link to the Dashboard. If only locally queued, say so and keep it separate from the active state. Do not duplicate the active timer, extension controls, abandonment controls, or history on Plan.

### Gate: act, reflect, report

The Gate remains authoritative for quest evaluation and progression. After the existing local completion action succeeds for the commitment's matching Gate/quest, enqueue the separate commitment completion report. The two results are independent:

- Gate accepted: local progression/rewards remain governed by the existing engine.
- Commitment report: server status remains pending until confirmed.

If report delivery is offline, tell the player the Gate stage was completed locally but the commitment report is still awaiting server confirmation. Never roll back accepted progression because the separate commitment API is unavailable.

## Player journey: Choose -> Commit -> Act -> Reflect -> Complete or Recover -> Continue

| Step | What the player sees | What they understand | Available action | Normal feedback | Failure/exception feedback |
|---|---|---|---|---|---|
| Choose | Today's eligible canonical main-stage suggestion in Plan, with Gate identity and a short objective. Other suggestions remain suggestions. | Selecting/editing a suggestion does not create a commitment. Only the canonical actionable stage is eligible. | **Make Commitment** on the eligible suggestion. | Opens the confirmation, without changing progression. | If no canonical actionable stage exists, explain why and keep acceptance disabled. |
| Commit | Confirmation with canonical quest/Gate, 24/48/72-hour duration, selected IANA zone, estimated deadline, and plain-language consequences. | Acceptance is not quest completion and gives no game rewards. The estimated deadline is only a preview; it becomes active only after server confirmation. | Confirm or cancel. | On server confirmation, show **Commitment confirmed**, authoritative deadline, and a link to the Dashboard. | Queued locally is explicitly pending. Explain verification, save synchronization, rate limits, offline state, or storage failure with one safe next action. Never claim active status without the server response. |
| Act | Dashboard current-commitment surface with Gate/quest identity, short objective, active status, authoritative deadline, remaining duration, and extension availability. | The commitment is a server-owned promise; Gate completion still belongs to the existing game flow. | Open the relevant Gate; optionally extend or abandon. | Show current server status and keep actions attached to this commitment. | If overview is stale/unavailable, retain known server data but mark it stale and offer refresh. Do not infer missed status from the local clock. |
| Reflect | Existing Gate stage prompt, reflection/evaluation feedback, and progression result. | Reflection/evaluation determines game-stage acceptance; commitment reporting is separate. | Complete the existing Gate flow. | On successful stage completion, enqueue a report for the matching commitment. | If reporting is queued, say the Gate stage completed but commitment status is awaiting server confirmation. Do not evaluate or award again. |
| Complete | Server history entry with completed-on-time or completed-late status, completion time, and any event history. | The status is returned by the backend, not recalculated by the UI. | Continue the journey; optionally inspect history. | The active commitment clears only after server state refresh confirms it. | If delivery fails, preserve the completion report in the outbox and show a retry action. |
| Recover | A missed history entry with its original accepted/deadline details and a calm explanation. Recovery confirmation identifies the original and new commitment, duration, and zone. | Recovery creates a new linked commitment. The original remains missed; no quest result, reward, or mastery is rewritten. | Confirm a new 24/48/72-hour recovery commitment or cancel. | Show queued vs server-confirmed result. The new commitment becomes active only from the server response. | Explain if a current active commitment or server eligibility prevents recovery. Preserve the missed record and queued operation. |
| Continue | Dashboard returns to the current active commitment or an empty state and the normal journey. | Commitment state and game progression are related but separate. | Continue Gate/Plan flow. | One current status; history remains available by disclosure. | Keep unresolved system status visible until resolved; do not erase it on navigation. |

## Acceptance confirmation content

Use a focused dialog with these fields and statements:

- **Quest:** canonical quest title.
- **Gate:** canonical Gate name and emblem.
- **Duration:** 24, 48, or 72 hours; 24 hours is the default.
- **Time zone:** selected IANA zone, visible before submission.
- **Estimated deadline:** local preview, explicitly marked as estimated and non-authoritative.
- **Meaning:** "This creates a commitment, not quest completion. It does not award XP, attributes, mastery, or other game rewards."
- **Confirmation rule:** "It becomes active only after the server confirms it."

The submit button should read **Confirm commitment**. Disable double submission. A cancellation must not enqueue anything. An offline enqueue should read **Queued locally - awaiting server confirmation**, not "Accepted" or "Active." Once confirmed, replace the estimate with the authoritative server deadline and stored time zone.

## Active commitment presentation

The primary surface should contain:

- Canonical Gate emblem/name and quest title.
- A catalog-derived short objective/description, not a server-supplied display label.
- One plain status label: Active, Completed on time, Completed late, Missed, Abandoned, or Excused.
- The server deadline formatted in the commitment's stored time zone.
- A quiet text duration/countdown; it is display-only and must not change server status.
- Extension-used state and one extension action only when the server reports Active and unused.
- Abandonment as a secondary/destructive action with explicit consequences.
- Recovery relationship, if present, with a link to the original missed record when available.

Do not use a streak counter, momentum ring, reward meter, or success-color treatment that implies game mastery.

## Recovery interaction

Recovery should be introduced from the missed history entry itself, not as a global button. Copy should be factual and non-punitive:

> This commitment's deadline passed before completion was recorded. Its history remains missed. You can create a new linked commitment for this eligible stage; this does not change your Gate progress or rewards.

Before submission, show canonical Gate/quest, the new duration (24/48/72), and the chosen IANA time zone. Confirmation creates a `recover` outbox operation with the missed commitment ID; no client-side operation changes the source record. If the server rejects eligibility or another commitment is active, explain the returned condition and preserve existing history.

## State and error language

| Technical state | Player-facing copy |
|---|---|
| Pending outbox operation | Queued locally - awaiting server confirmation |
| Store draining | Sending |
| Settled server response | Confirmed by server |
| 401/auth-required | Sign in again to sync this commitment |
| 403/email-not-verified | Verify your email in Settings to use commitments |
| Unsynchronized player save | Upload this device's latest save or resolve its sync conflict before accepting/recovering |
| 429/rate limited | Temporarily rate limited; try again after the displayed retry time |
| 409/reconciliation-required | The server could not safely confirm this operation. Check current server state before retrying; do not submit a duplicate |
| Attention-required | This operation needs review. Keep it saved; do not create a replacement |
| Storage error | The operation could not be saved on this device; no server action was attempted |
| Offline/transient error | No server confirmation yet. The queued operation is preserved and can be retried |

Reconciliation is currently a dead end in the public store/UI. Do not present an action such as "Resolve" until the store exposes a safe resolution operation and the UI has a trustworthy basis for the resolution.

## History and progressive disclosure

Show a chronological history list with canonical names, server status label, accepted time, deadline, completion time when present, and recovery relation. Use each record's own stored time zone for date formatting. Offer an event disclosure for `ACCEPTED`, `EXTENDED`, completion, missed, abandonment, and recovery events; honor `eventsTruncated`.

The backend returns 50 history records by default and a cursor for additional pages. Until the store can request/merge another page, the UI must state that more history exists and must not imply the first page is complete. Do not add a direct component-to-API call.

## Visual, responsive, and accessibility direction

- Reuse `Panel`, `H`, `Btn`, existing `--color-void`, `--color-obsidian`, `--color-ancient`, `--color-mystic`, `--color-cosmic`, and `--color-muted` tokens.
- Use a single strong commitment surface with one subtle antique-gold edge. Reserve cosmic/ember accents for meaning (progress/attention), not decoration.
- Use Cinzel for the primary title and short labels, Source Sans 3 for dates, descriptions, inputs, and status explanations.
- Status must be text, not color alone. Use one status label per operation and avoid a badge pile.
- Use one concise empty state: "No active commitment" plus a Plan link; explain account/verification requirements only when relevant.
- Loading: a short announced line or compact skeleton that preserves page height; do not show "No commitments" while a verified refresh is in progress.
- Error: preserve queued work and last known data, mark stale when appropriate, and offer refresh/retry only when the store supports it.
- Dialogs: explicit title/description, initial focus, focus containment, Escape/cancel behavior, focus return, and disabled submission while sending. Destructive abandonment must require confirmation.
- Mobile: single-column layout; long Gate/quest names wrap; actions wrap; no wide table. Ensure the fixed shell bottom navigation does not cover content. Keep history collapsed and dialogs vertically scrollable.
- Respect existing reduced-motion preferences. No additional glow/animation is needed for routine status changes.
