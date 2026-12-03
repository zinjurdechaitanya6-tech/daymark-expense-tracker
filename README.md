# Daymark Personal Expense Tracker

Daymark is a full-stack personal finance and expense tracking web application. It provides a responsive, installable Progressive Web App (PWA) frontend, a secure REST API, a scheduled background worker, and PostgreSQL persistence orchestrated through Docker Compose.

## Executive Summary

Daymark helps individuals track income, expenses, budgets, and recurring commitments across multiple accounts and currencies. Designed for clarity and operational reliability, it pairs an intuitive React dashboard with automated transaction categorization, multi-currency reporting, CSV bank export imports, and proactive budget-burn notifications.

### Key Capabilities

- **Account and Transaction Management**: Owner-scoped CRUD for financial accounts, custom expense/income categories, and transactions with server-side search, category filtering, and pagination.
- **Automated Categorization**: Deterministic keyword-rule matching combined with a per-user Multinomial Naive Bayes fallback trained on the user's historical transactions.
- **Multi-Currency Support**: Stores each transaction in its original currency alongside a converted base-currency amount (`amountBase`), with optional live rates from ExchangeRate-API and cached fallback rates.
- **Budgets and Recurring Rules**: Weekly and monthly budgets (per category or overall) and scheduled recurring expense rules processed automatically by a dedicated background worker.
- **Data Ingestion**: Multipart CSV/bank-export import with interactive column mapping (5 MB limit) and a receipt image upload endpoint with mock OCR extraction (8 MB limit), ready for external OCR integration.
- **Installable PWA**: Service worker app-shell caching for offline navigation, standard 192x192 / 512x512 / Apple touch icons, and strict exclusion of `/api/*` responses from browser caching.

## Screenshots

Application screenshots and repository view are stored in [images/](images/).

### 1. Overview Dashboard

Displays total balance, monthly income, monthly spending, remaining budget, the Cashflow area chart, Spending breakdown donut, and recent transactions.

![Overview Dashboard](images/Output/Screenshot%201%20PR%202.png)

### 2. Transactions Management

Provides transaction search, category filtering, CSV import, receipt scanning, and paginated transaction history.

![Transactions Management](images/Output/Screenshot%202%20PR%202.png)

### 3. Budgets Tracking

Tracks the total monthly budget alongside per-category budget limits, spent amounts, and remaining balances.

![Budgets Tracking](images/Output/Screenshot%203%20PR%202.png)

### 4. Recurring Expenses

Shows the estimated monthly equivalent of active recurring commitments, the next upcoming charge, and individual recurring rules.

![Recurring Expenses](images/Output/Screenshot%204%20PR%202.png)

### 5. Insights and Currency Rates

Summarizes monthly leftover amount, top spending category, spending rhythm over time, and exchange rates relative to the user's base currency.

![Insights and Currency Rates](images/Output/Screenshot%205%20PR%202.png)

### 6. GitHub Repository View

Shows the published repository structure and project overview on GitHub.

![GitHub Repository View](images/Github/Github%20Screenshot.png)

## Architecture Overview

Daymark is organized as an npm workspaces monorepo with four runtime services defined in [docker-compose.yml](docker-compose.yml):

```text
Browser (http://localhost:5173)
   |
   +--> web (Nginx unprivileged :8080 -> host :5173)
   |       Serves production Vite build, SPA fallback, security headers,
   |       immutable /assets/ caching, and revalidated /sw.js + manifest
   |
   +--> api (Express + TypeScript :4000 -> host :4000)
           JWT auth, Helmet, CORS, rate limiting, Zod validation, Prisma ORM
              |
              +--> db (PostgreSQL 16 :5432)
              |
              +--> worker (Node.js cron worker, Asia/Kolkata default)
                      Processes due recurring rules and budget-burn alerts
```

Detailed technical documentation is maintained in [docs/](docs/README.md):

- [Architecture](docs/architecture.md)
- [Data Flow](docs/data-flow.md)
- [Modules](docs/modules.md)
- [Model and Dataset](docs/model-and-dataset.md)
- [Execution and Validation Log](docs/execution-log.md)

## Technology Stack

- **Frontend**: React 18, TypeScript, Vite 6, Tailwind CSS, Recharts (code-split via `React.lazy` and `Suspense`), Lucide icons
- **Backend**: Node.js 22, Express 4, TypeScript, Prisma ORM, Zod, Multer, `csv-parse`, `node-cron`
- **Database**: PostgreSQL 16 (`postgres:16-alpine`)
- **Security**: `bcryptjs` (cost 12), `jsonwebtoken` (7-day bearer tokens), `helmet`, `express-rate-limit`, configurable `TRUST_PROXY`, owner-scoped queries
- **Testing**: Vitest + React Testing Library (`@daymark/web`), Jest + Supertest (`@daymark/api`)
- **Containers**: Multi-stage Dockerfiles (`apps/web/Dockerfile`, `apps/api/Dockerfile`) running unprivileged (`nginxinc/nginx-unprivileged:alpine` and `USER node`)

## Project Structure

```text
.
├── apps/
│   ├── api/
│   │   ├── prisma/             # Prisma schema and committed SQL migrations
│   │   ├── src/
│   │   │   ├── server.ts       # Express API server and route handlers
│   │   │   ├── categorize.ts   # Keyword rules and Naive Bayes categorizer
│   │   │   └── worker.ts       # Scheduled recurring rules and alerts worker
│   │   ├── test/               # Jest and Supertest test suites
│   │   └── Dockerfile          # Multi-stage production API image
│   └── web/
│       ├── public/             # PWA manifest, service worker, SVG/PNG icons
│       ├── src/
│       │   ├── App.tsx         # Main application shell and views
│       │   ├── Charts.tsx      # Lazy-loaded Recharts components
│       │   └── App.test.tsx    # Vitest and RTL component tests
│       ├── nginx.conf          # Production Nginx config with security headers
│       └── Dockerfile          # Multi-stage Nginx web image
├── docs/                       # Technical architecture and execution logs
├── images/                     # Repository screenshots and media assets
├── docker-compose.yml          # Full-stack local orchestration
├── .env.example                # Environment variable template
└── package.json                # Monorepo workspace scripts
```

## Getting Started

### Prerequisites

- Node.js 20+ (tested with Node.js 22 in Docker and Node.js 26 locally)
- Docker Desktop with Docker Compose

### Option 1: Run the Full Stack with Docker Compose

1. Create a local `.env` file from the template and populate private secrets:

```sh
cp .env.example .env
# Generate random secrets using: openssl rand -hex 32
```

2. Build and start all services (`db`, `api`, `worker`, `web`):

```sh
docker compose up --build -d
```

3. Access the application:

- Web UI: `http://localhost:5173`
- API Health Check: `http://localhost:4000/api/health`

### Option 2: Run Locally for Development

```sh
cp .env.example .env
cp apps/api/.env.example apps/api/.env
docker compose up -d db
npm install
npm run db:generate
npm run db:migrate -- --name init
npm run dev
```

## Environment Variables

All sensitive values are loaded from `.env` (excluded from Git via `.gitignore`). Never commit `.env` files.

| Variable | Required | Description |
|---|---|---|
| `POSTGRES_PASSWORD` | Yes | PostgreSQL password used by `db`, `api`, and `worker` |
| `JWT_SECRET` | Yes | Random signing secret (minimum 32 characters; placeholders rejected in production) |
| `VITE_API_URL` | No | Public API base URL baked into the web build (default: `http://localhost:4000/api`) |
| `WEB_ORIGIN` | No | Allowed CORS origin for the API (default: `http://localhost:5173`) |
| `EXCHANGE_RATE_API_KEY` | No | Optional ExchangeRate-API key for live FX rates; falls back to cached indicative rates |
| `TRUST_PROXY` | No | Optional Express proxy trust setting (hop count such as `1`, or trusted IP/CIDR list) |

## API Endpoints

All endpoints except `/api/health`, `/api/auth/register`, and `/api/auth/login` require `Authorization: Bearer <token>`.

- `/api/health`: Service health check
- `/api/auth`: `register`, `login`, `me`, `preferences`
- `/api/accounts`: List, create, update, archive, or delete accounts
- `/api/categories`: List, create, update, or delete custom categories
- `/api/transactions`: List (with `page`, `size`, `search`, `categoryId`, `from`, `to`), create, update, delete, and bulk import
- `/api/import/csv`: Multipart CSV upload with column mapping
- `/api/import/ocr`: Multipart receipt image upload returning mock OCR lines
- `/api/budgets`: List, create, and delete weekly/monthly budgets
- `/api/recurring`: List, create, and delete recurring expense rules
- `/api/notifications`: List recent notifications and mark notifications as read
- `/api/reports`: Cashflow (`cashflow`), monthly summary (`summary`), and FX rates (`rates`)

## Testing and Build Verification

Run automated tests and production builds across both workspaces:

```sh
npm run db:generate
npm test
npm run build
npm run build -w @daymark/api
```

- **Frontend tests**: `npm run test -w @daymark/web` (Vitest + React Testing Library)
- **API tests**: `npm run test -w @daymark/api` (Jest + Supertest + categorizer unit tests)
- **Docker build verification**: `docker compose build api web`
