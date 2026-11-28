# Progression Module

The progression module owns stage submission state machines, gate unlocks, daily quests, and ritual timers.

## State Machines
- `stageAttemptMachine.js`: Stage attempt states (`draft` -> `submitted` -> `evaluating` -> `accepted` / `needs-revision` / `review-required` -> `rewarded`).
- `gateMachine.js`: Gate lifecycle (`locked` -> `available` -> `in-progress` -> `mastery-pending` -> `complete`).
- `dailyQuestMachine.js`: Daily quests (`suggested` -> `active` -> `completed` / `lapsed` -> `re-entry`).
- `ritualMachine.js`: Ritual sitting (`sitting` -> `minimum-reached` -> `completed`).
