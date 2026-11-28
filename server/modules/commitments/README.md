# Commitments Module

## What it owns
- Stage commitments lifecycle: accept, extend, complete, abandon, recover
- Authority on deadlines, server-time enforcement, and non-shame rules
- Append-only commitment event logging and idempotent request replays

## Endpoints
- `GET /api/commitments` (verified-bearer, paginated history via cursor)
- `POST /api/commitments` (verified-bearer, idempotent)
- `POST /api/commitments/:id/extend` (verified-bearer, idempotent)
- `POST /api/commitments/:id/complete` (verified-bearer, idempotent)
- `POST /api/commitments/:id/abandon` (verified-bearer, idempotent)
- `POST /api/commitments/:id/recover` (verified-bearer, idempotent)

## Tables
- `commitments`
- `commitment_requests`
- `commitment_events` (append-only)
