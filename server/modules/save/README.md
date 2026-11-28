# Save Module

## What it owns
- Whole-state save storage and optimistic concurrency
- Save retrieval (`GET /api/save`) and revision-guarded write (`PUT /api/save`)
- Device-level sync conflict detection

## Endpoints
- `GET /api/save` (bearer)
- `PUT /api/save` (bearer, optimistic concurrency via `baseRevision` or explicit `force`)

## Tables
- `saves`: `(user_id, state, updated_at, revision, device_id)`
