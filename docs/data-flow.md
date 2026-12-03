# Data Flow

## Authentication & Request Lifecycle

1. Client submits credentials to `/api/auth/register` or `/api/auth/login`.
2. API validates input with Zod (`signupSchema` / `loginSchema`), hashes/verifies passwords with `bcryptjs`, and issues a 7-day JWT (`sub` = `user.id`).
3. Client stores the token in `localStorage` (`daymark_token`) and sends `Authorization: Bearer <token>` on subsequent requests.
4. Protected routes pass through `auth` middleware, which verifies the JWT and scopes all Prisma queries to `req.userId`.
5. When `TRUST_PROXY` is set (hop count or trusted IP/CIDR), Express resolves `req.ip` from the configured proxy chain so `express-rate-limit` keys per client IP rather than the reverse proxy.

## Transaction & Currency Flow

1. Transactions store both original `amount`/`currency` and converted `amountBase`/`baseCurrency` using `getRates(base)` (ExchangeRate-API when `EXCHANGE_RATE_API_KEY` is set, otherwise cached fallback rates).
2. Uncategorized transactions pass through `categorizeForUser` (`suggestCategory` in `apps/api/src/categorize.ts`).
3. Updating user currency preference (`PUT /api/auth/preferences`) recalculates `amountBase` and `baseCurrency` across the user's transactions inside `prisma.$transaction`.

## PWA Caching Flow (`apps/web/public/sw.js`)

- **Pre-cached shell**: `/`, `/index.html`, `/manifest.webmanifest`, `/icon.svg`, `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png` under `daymark-shell-v3`.
- **API requests (`/api/*`) & non-GET/cross-origin**: Bypassed by the service worker (never cached).
- **Navigation requests**: Network-first, falling back to cached `/` or `/index.html` when offline.
- **Static assets**: Cache-first in SW; served by Nginx with `Cache-Control: public, max-age=31536000, immutable` for `/assets/*` and `no-cache` for `/sw.js` and `/manifest.webmanifest`.
