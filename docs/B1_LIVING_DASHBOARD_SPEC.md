# B1 — Living Dashboard Spec

**Status:** Draft for approval · **Track:** B (living experience, read-only) · **Roadmap:** COMPLETION_ROADMAP.md §8
**Companion docs:** UI_DESIGN.md (visual law), RULES.md, PRODUCT_SPEC.md

---

## 1. Goal

When a player opens the app, the dashboard answers three questions in under five seconds:

1. **What should I do today?** One quest, one primary button.
2. **Why this one?** A short reason drawn from how the player is doing.
3. **What changed because of me?** After they act, the screen visibly responds.

## 2. Scope

**In scope**
- A dominant **Today card** with one primary action.
- Card states for each quest type.
- **Arcana atmosphere**: the dashboard's look shifts with the player's current Arcana.
- A **post-completion state** and the transition into it.
- A view-model selector so the UI never reads engine internals.

**Out of scope (other tasks)**
- Reward "why" breakdowns (B2).
- Easier / different / harder choices and the Guidance Chamber (B3).
- Level-up and Gate ceremonies (B4). B1 only hands the engine result to the existing `Ceremony` component.
- Daily variants from a pool (B5).
- Any change to XP, mastery, streak or unlock logic. **B1 computes no rewards.**
- New pages, new colors or new fonts outside UI_DESIGN.md.
- Analytics or tracking.

## 3. Verified against the code (2026-11-23)

| # | Result |
|---|---|
| U-1 | Confirmed. `src/pages/Dashboard.jsx` and `src/store/useGameStore.js` exist and are active |
| U-2 | **Differs from the first draft.** `recommendNextPractice` returns `kind` with values `stage`, `re-entry`, `revise`, `ritual`, `tomorrow`, `next-gate`. There is no `main`, `gentle` or `rest`. `tomorrow` means the daily cap of 2 stages is reached. The lighter variant is a `stage` with `scaffold: true`, whose title the recommender already prefixes with "A lighter start:" |
| U-3 | Confirmed. Arcana palettes are in `docs/UI_DESIGN.md` (§7, §35) and `src/index.css` (`.arcana-*`, `.accent-*`, `.progression-arcana-*` for beast, human, sage) |
| U-4 | **Differs from the first draft.** `Ceremony.jsx` takes `{ r, onClose }`, where `r` is the full engine result. It has no level-change event prop |
| U-5 | Confirmed. Vitest, `@testing-library/react` and `jsdom` are set up (334 client tests pass) |

The spec below follows the verified shapes.

---

## 4. Layout

Mobile first. Desktop widens the same single column with the progress strip beside the card.

```
┌──────────────────────────────┐
│ World header                 │  Arcana name · current Gate · day
├──────────────────────────────┤
│ TODAY                        │
│ ┌──────────────────────────┐ │
│ │ [type chip]   ~N min     │ │
│ │ Quest title              │ │
│ │ Why: one-sentence reason │ │
│ │                          │ │
│ │ [  Primary action  ]     │ │
│ │  Why this? ▾             │ │
│ └──────────────────────────┘ │
├──────────────────────────────┤
│ Progress strip               │
│ Character Lv 7  ▓▓▓▓░░ XP    │
│ Gate mastery    ▓▓░░░░       │  shown separately, never merged
│ Streak 5                     │
└──────────────────────────────┘
```

**Rules**
- Exactly **one primary button** on the screen.
- Character Level (XP) and Mastery are separate meters with separate labels (matches the Level-versus-Mastery decision).
- Streak is shown quietly. No countdowns, no "you will lose" language.
- Nothing else competes with the Today card above the fold.

## 5. Data contract

The UI reads only this view-model. A selector builds it from the output of `recommendNextPractice(state, today)` and store state, so switching to server data later (A-R4, P2-1) changes the selector and nothing in the components. **The recommender's own vocabulary (`kind`) is kept**, so the UI never invents names the engine does not use.

```ts
type TodayViewModel = {
  state: 'ready' | 'done-today' | 'gate-complete' | 'loading' | 'error' | 'locked';
  kind?: 'stage' | 're-entry' | 'revise' | 'ritual' | 'tomorrow' | 'next-gate'; // as returned by recommend.js
  title?: string;              // recommender `title`
  reason?: string;             // recommender `reason`
  focus?: string;              // recommender `focus`
  stageDay?: number;           // recommender `stageDay`
  estimatedMinutes?: number;   // recommender `minutes`, omitted if absent
  scaffold?: boolean;          // recommender `scaffold`: true marks the lighter variant of a stage
  primaryAction?: { label: string; route: string };
  gate?: { id: string; name: string; arcanaId: string };
  progress: {
    characterLevel: number; xpIntoLevel: number; xpForLevel: number;
    gateMastery: number | null;   // 0..1, null if no active Gate
    streak: number;
  };
  completed?: { result: unknown }; // engine result `r` of the completion just made, used only for the "what changed" summary
};
```

**Mapping from the recommender**

| Recommender `kind` | View-model `state` | Meaning |
|---|---|---|
| `stage`, `re-entry`, `revise`, `ritual` | `ready` | A quest is available. The chip text comes from `kind` |
| `tomorrow` | `done-today` | Daily cap reached (`GMP.maxStagesPerDay`, 2 stages) |
| `next-gate` | `gate-complete` | The current Gate is sealed and the next one is offered |

**Rules for the selector (`selectToday`)**
- Pure function of store state, the recommender output and a `dateKey` argument. No clock reads inside.
- Never calculates XP, mastery or unlocks. It reads values that already exist (`progress` values come from existing store fields and `levelFromXp`, never recomputed).
- **Do not modify `recommend.js` or any progression rule.** If a field the UI needs is not exposed, report it and stop.
- Unknown values are `null` or omitted, never defaulted to a made-up number.
- There is no separate "gentle" `kind` in the engine output. Verified: a gentle quest is either `kind: 're-entry'` (the player has been away 3 or more days) or `kind: 'stage'` with `scaffold: true` (recent struggle or several attempts; shorter duration). The selector exposes `scaffold` as is and the UI shows a gentle chip when it is true. `offset` and `difficultySuggestion` are not shown in B1 (B3 uses them).

---

## 6. Card states

| State | When | Card shows | Primary action |
|---|---|---|---|
| `ready` / `stage` | The next Gate stage is available | Stage title, reason, minutes, stage day | Begin quest |
| `ready` / `stage` with `scaffold` | The recommender chose the lighter variant | Gentle chip, the reason, shorter minutes | Begin lighter step |
| `ready` / `re-entry` | The player has been away 3 or more days | Welcoming reason, one small step | Start small |
| `ready` / `revise` | A legacy sealed or needs-revision stage is worth revisiting | Revise chip, reason | Revisit |
| `ready` / `ritual` | All stages are done and the ritual is next | Ritual chip | Begin ritual |
| `done-today` | `tomorrow`: the daily cap is reached | Completion summary, calm "back tomorrow" tone | Open Journal (secondary only, no quest) |
| `gate-complete` | `next-gate`: the Gate is sealed | Gate sealed, next Gate preview | Begin next Gate |
| `loading` | State not hydrated | Skeleton of the same card size | none |
| `error` | State failed to load | Plain message and retry | Try again |
| `locked` | Progression locked pending review (after A-R6) | Short explanation and a link to the review page | Review |

`locked` is built now as a hook so A-R6 only has to supply the data.

**Open decision B1-D1 (presentation only, no rule change).** The daily cap is 2 stages, so after the first stage the recommender still offers a second. Default in this spec: after each completion show the completion moment (§9), then show the normal card with the next stage as an optional "one more today". `done-today` appears only at the cap. Alternative: treat the first stage as "today's goal met" and show `done-today` with a "Go further" secondary action. Choose before slice 3.

---

## 7. Copy rules

All copy follows the UI_DESIGN voice and RULES: calm, specific, no shame, no pressure.

- State the reason in plain language, one sentence. Example shape: "You finished the last stage yesterday, so the next one is ready."
- Re-entry copy welcomes and never counts missed days. Example shape: "Good to see you. One small step is enough today."
- Never use "you lost", "you missed", "don't break your streak", countdowns or guilt phrases.
- Estimated time appears only when the data has it.
- Buttons are verbs: "Begin quest", "Start small", "Revisit".
- The card's eyebrow is "Your next step". The existing "Today’s practice" panel (the player's own schedule) keeps its name, so the two never both say "Today".

The exact strings are reviewed against UI_DESIGN.md before merge. The examples above show tone, not final text.

## 8. Arcana atmosphere

The dashboard takes its feel from the player's current Arcana.

- Each Arcana defines a small set of **CSS custom properties** (accent, surface tint, glow) taken from the existing palette in UI_DESIGN.md. **No new colors are invented in B1.**
- A single wrapper sets the properties from `gate.arcanaId`. Components use the variables and never hard-code an Arcana color.
- Ambient motion (a slow glow or drift) is subtle and decorative only.
- Under `prefers-reduced-motion: reduce`, all ambient and transition motion stops. State changes still show through color and text.
- Text and controls keep WCAG AA contrast on every Arcana. Verified per Arcana.

## 9. Completion transition

When the player finishes today's quest and returns to the dashboard:

1. The card cross-fades from `ready` to `done` (about 300 ms, instant under reduced motion).
2. The progress strip animates from the old to the new value (skipped under reduced motion).
3. The atmosphere shifts one step (slightly brighter accent), then settles.
4. The completion summary lists what changed using values the engine already produced.
5. **Ceremony stays where the action happens.** Verified: `Gate.jsx` renders `Ceremony` from the store's `lastResult`, and closing it clears `lastResult`. The dashboard therefore does not render a second Ceremony. Because `lastResult` is usually cleared before the player reaches the dashboard, the store keeps a separate, UI-only, non-persisted `lastCompletion` summary built from fields the engine result already contains (no recomputation), set wherever `lastResult` is set (stage, ritual, revision, seal). The dashboard shows it once and then consumes it. Changing the ceremony itself is B4.
6. A polite `aria-live` message announces "Quest complete" with the summary, so screen-reader users get the same feedback.

The transition must not block interaction. The player can navigate away at any moment.

## 10. Edge cases

| Case | Behavior |
|---|---|
| First-time player | A single welcoming first quest. No empty meters shown as "0 of 0" |
| All 27 Gates complete | Dashboard shows a completion state and revisions only |
| Date rolls over while the page is open | Selector re-runs at the new `dateKey`. Until P2-1 the date is client-supplied and affects display only |
| Offline or hydration failure | `error` state with retry. No stale card pretending to be current |
| Two tabs open | State reads from the store. A change in one tab refreshes the other on focus |
| Very small screens | Card stays on one screen height. Primary button stays reachable without scrolling |
| Long quest titles | Wrap to two lines then truncate with the full title in the accessible name |
| Locked progression | Card shows the `locked` state. No quest start is possible |

## 11. Accessibility

- One `h1` for the page and one `h2` for the Today card. Landmarks for header, main and progress.
- Focus order: primary action first after the header, then "Why this?", then the progress strip.
- Visible focus rings on every control.
- Touch targets at least 44 px.
- Meters expose `role="progressbar"` with label, current value and max.
- `aria-live="polite"` for completion announcements.
- No information carried by color alone. Every state has text and an icon or label.
- Respects reduced motion and large text settings.

## 12. Acceptance criteria

**Behavior**
- [x] A returning player sees exactly one primary action above the fold on a 360 px wide screen.
- [x] The card shows a reason for each quest type.
- [x] Each state in §6 renders from a fixture view-model.
- [x] Completing a quest changes the card, the progress strip and the atmosphere without a page reload.
- [x] Character Level and Gate Mastery are visibly separate meters.
- [x] No new network call is added.

**Integrity**
- [x] The selector and components contain no XP, mastery, streak or unlock calculation (verified in review and by a lint or grep check).
- [x] The selector is pure: same input and `dateKey` give the same view-model.

**Quality**
- [x] No hard-coded Arcana colors in components.
- [x] Contrast meets AA on all three Arcanas.
- [x] Reduced-motion mode shows no animation and still communicates every state change.
- [x] Keyboard-only run-through completes the whole flow.
- [ ] A screen reader announces the completion message (not automatically testable: polite live region verified by automated unit tests; real screen reader auditory pass requires manual testing).
- [x] Copy contains none of the banned phrases from §7.
- [x] `npm run verify` passes.

## 13. Test plan

| Level | What |
|---|---|
| Unit | `selectToday` for each quest type, first-time user, all-complete, locked, error. Purity check |
| Component | Each card state from fixtures. Primary action label and route. "Why this?" reveals detail |
| Transition | `ready` → `done` updates card, strip and live region. Reduced-motion path skips animation |
| Accessibility | Automated check (axe or the repo's equivalent) plus a manual keyboard and screen reader pass |
| Visual | Screenshots of each state on each Arcana at mobile and desktop widths |
| Guard | A test or lint rule that fails if reward math appears in dashboard files |

## 14. Implementation slices

Small, separately mergeable changes. Names and paths are proposed.

1. **View-model and selector** with fixtures and unit tests (`selectToday`).
2. **Static Today card** for `ready` with real data and the progress strip.
3. **Remaining states and cleanup**: render the card for `done-today`, `gate-complete`, `loading`, `error` and `locked`. Add a slim world header (Arcana emblem and name, Gate name and index) that takes over what `CurrentJourneyPanel` showed, then remove that panel so only one primary action remains. Keep `DailyQuestPreview` (the multi-slot daily plan and the /quests route) as a secondary section. `error` retries through a callback, not a route. `locked` links to a review page only if that route exists.
4. **Arcana atmosphere** via CSS custom properties, with contrast checks.
5. **Completion transition.** Verified flow: the player finishes a stage in `Gate.jsx`, the store sets `lastResult`, and `Gate` renders `Ceremony`, which clears `lastResult` when closed. If the player closed the ceremony, the dashboard never sees `lastResult`, so it cannot depend on it. Design: (a) the store records a small UI-only `lastCompletion` summary built from fields the engine result already contains (no recomputation), consumed once by the dashboard and not persisted; (b) the dashboard remembers the progress values it last displayed and animates the meters from those to the current ones; (c) a polite live region announces the summary; (d) the atmosphere does one brief shift (skipped under reduced motion). `lastResult` and `Ceremony` stay as they are until B4.
6. **Accessibility and copy review** pass, then the visual regression screenshots.

## 15. Definition of done

All criteria in §12 are checked, the six slices are merged, UI_DESIGN.md is updated if any token or pattern was added, and the dashboard still passes the RULES §96 questions: which rule does this add (none), who owns it (UI presents, engine decides), what proves it (the tests above).
