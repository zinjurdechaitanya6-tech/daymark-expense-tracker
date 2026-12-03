# System Architecture

Daymark is a TypeScript monorepo (`apps/web`, `apps/api`) backed by PostgreSQL.

## Components

- **Web Client (`@daymark/web`, `apps/web`)**: React 18 + Vite 6 + Tailwind CSS SPA with Recharts visualizations, PWA manifest, and a service worker (`public/sw.js`) for offline app-shell caching. Served in production via `nginxinc/nginx-unprivileged:alpine` on port `8080` (`apps/web/nginx.conf`).
- **API Server (`@daymark/api`, `apps/api/src/server.ts`)**: Express 4 REST API with Helmet security headers, configurable `TRUST_PROXY`, CORS (`WEB_ORIGIN`), rate limiting (`/api` and `/api/auth`), Zod request validation, JWT authentication, bcrypt password hashing (cost 12), and Prisma ORM.
- **Background Worker (`apps/api/src/worker.ts`)**: Scheduled job runner (`node-cron`, default `Asia/Kolkata`) that processes due `RecurringRule` entries and generates budget-burn `Notification` records.
- **Database (`db`)**: PostgreSQL 16 (`postgres:16-alpine`) managed via Prisma migrations (`apps/api/prisma/migrations`).

## Deployment Topology (`docker-compose.yml`)

```text
Browser ──► web (Nginx :8080, mapped :5173)
   │
   └──────► api (Express :4000, Node 22 non-root `node` user)
               │
               ├──► db (PostgreSQL 16 :5432)
               └──◄ worker (Node 22 `start:worker`)
```
