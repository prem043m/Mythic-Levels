# Semantic Module

## What it owns
- Semantic provider integration (Gemini 3.5 Flash Lite)
- Non-binding advisory feedback (`POST /api/semantic-advisory`)
- Semantic status inspection (`GET /api/semantic/status`)
- Developer semantic analysis lab (`POST /api/semantic-analysis`)
- Per-account daily caps via `usage_counters` and IP rate limits

## Endpoints
- `GET /api/semantic/status` (public)
- `POST /api/semantic-advisory` (bearer, daily cap + IP rate limit)
- `POST /api/semantic-analysis` (verified-bearer, developer-allowlist only)

## Tables
- `usage_counters`
