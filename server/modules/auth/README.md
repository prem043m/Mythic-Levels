# Auth Module

## What it owns
- Account registration, credential verification, and password resets
- Email verification challenges via OTP (6-digit code) and links
- Session tokens, expiration, and authentication dispatching

## Endpoints / Routes
- `POST /api/auth/register` (public, rate limited)
- `POST /api/auth/login` (public, rate limited)
- `POST /api/auth/verify` (public)
- `POST /api/auth/forgot` (public, anti-enumeration)
- `POST /api/auth/reset` (public)
- `POST /api/auth/logout` (bearer)
- `GET /api/me` (bearer)
- `POST /api/auth/verify-otp` (bearer, rate limited)
- `POST /api/auth/resend` (bearer, cooldown limited)
- `POST /api/auth/email` (bearer, rate limited)

## Tables
- `users`
- `tokens`
- `email_tokens`
- `verification_codes`
