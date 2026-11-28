# Coach Module

The Coach module provides offline context-aware assistance for player questions using BM25 passage retrieval over gate texts and curriculum rules.

## Routes
- `POST /api/coach` (verified-bearer): Answer player question within the context of a specific gate.
