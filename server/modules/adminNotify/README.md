# Admin Notify Module

Owns transactional-outbox notifications to the configured admin email (`ADMIN_NOTIFY_EMAIL`) for account and progression milestones.

## Commands / Entry Points
- `enqueueAdminNotifyEvent`: Enqueues an idempotent notification event (`event_id` unique) with counts and codes only.
- `flushAdminNotifyOutbox`: Sends due outbox items with retries, exponential backoff, hourly cap (`ADMIN_NOTIFY_MAX_PER_HOUR`), and digest rollup for excess events.
- `notifyAdminEvent`: Post-commit helper that enqueues and flushes without ever throwing into caller flows.
- `getAdminNotifyHealth`: Returns on/off status, last sent timestamp, pending count, and failed count for DevConsole.

## Tables
- `admin_notify_outbox` (`006_admin_notify`)
