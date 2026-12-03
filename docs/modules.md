# Modules

## `apps/api` (`@daymark/api`)

- `src/server.ts`: Express application bootstrap, security middleware (`helmet`, `cors`, `express-rate-limit`, `TRUST_PROXY`), Zod schemas, auth/accounts/categories/transactions/budgets/recurring/notifications/reports/OCR-stub routes, and centralized error handler. Exports `app` without listening when `NODE_ENV === 'test'`.
- `src/categorize.ts`: `suggestCategory(description, examples)` — deterministic keyword-rule matcher with a per-user Multinomial Naive Bayes fallback.
- `src/worker.ts`: Recurring transaction catch-up and daily scheduled execution (`node-cron`).
- `prisma/schema.prisma`: Models `User`, `Category`, `Account`, `Transaction`, `Budget`, `RecurringRule`, and `Notification` (with `CategoryType` enum `EXPENSE` | `INCOME`).
- `test/server.test.ts` & `test/categorize.test.ts`: Jest + Supertest API security/validation tests and categorizer unit tests.

## `apps/web` (`@daymark/web`)

- `src/main.tsx`: React root mount and production-only service worker registration (`/sw.js`).
- `src/App.tsx`: Authentication screen, overview dashboard, transactions table with search/category filter/pagination, CSV column-mapping import, receipt OCR stub modal, budgets, recurring rules, insights, and preferences. Lazy-loads `CashflowChart` and `SpendingRhythmChart` from `src/Charts.tsx` via `React.lazy` + `Suspense`.
- `src/Charts.tsx`: Recharts `CashflowChart` (overview) and `SpendingRhythmChart` (insights) components, code-split out of the initial bundle.
- `src/App.test.tsx`: Vitest + React Testing Library tests for `AuthScreen` and authenticated overview/modal rendering.
- `nginx.conf`: Unprivileged Nginx server on `:8080` with security headers, SPA fallback, immutable `/assets/` caching, and `no-cache` for `/sw.js` and `/manifest.webmanifest`.
