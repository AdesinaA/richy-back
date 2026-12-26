# RICHKRIS API — Backend

NestJS backend for the RICHKRIS platform. It lives in `backend/` next to the existing
Next.js frontend, which stays at the repository root and is **not** part of this
package or its tooling.

Implemented so far: Phase 1 (health, configuration, MongoDB connection, validation,
error envelope, security baseline, logging, tests), Phase 2 (authentication and
member management), Phase 3 (sponsor genealogy, binary placement, referral codes
and the network API), Phase 4 (membership payment records, server-priced
registration fee initiation, verification, webhook ingestion and reconciliation),
Phase 5 (investment package catalogue, investment records, lifecycle and
audit history), Phase 6 (investment cycles, commission rules and commission
ledger), Phase 7 (member wallet, payouts and renewal rewards), Phase 8
(investment accounting and quarterly distributions), Phase 9 (Richkris Global
Elite — applications only; contributions and distributions are not activated)
and Phase 10 (production-readiness hardening: proxy/throttle topology,
settlement re-drive, cursor-based reconciliation, persistent financial audit
trail and immutability, index bootstrap, readiness probe, error monitoring).
No live payment gateway adapter is wired yet.

## Architecture

```text
backend/
├── src/
│   ├── main.ts                     # Bootstrap: helmet, CORS, body limits, Swagger, shutdown hooks
│   ├── app.module.ts               # Root module: config, logger, throttler, global pipe/filter/interceptor/guard
│   ├── config/
│   │   ├── configuration.ts        # Typed configuration factory (namespaced groups)
│   │   └── env.validation.ts       # Startup environment schema + cross-field rules
│ ├── database/
│ │ ├── database.config.ts # Options factory + connection lifecycle logging
│ │ ├── index-bootstrap.util.ts # Non-destructive index bootstrap (npm run db:indexes)
│ │ └── bootstrap-indexes.ts # CLI entry for the index bootstrap
│   ├── common/
│   │   ├── decorators/             # Swagger error-envelope decorator
│   │   ├── dto/                    # Standard error envelope DTO
│   │   ├── exceptions/             # AppException (typed error with stable code)
│   │   ├── filters/                # AllExceptionsFilter (consistent error responses)
│ │ ├── monitoring/ # MonitoringService + ERROR_MONITORING_SINKS APM hook
│ │ ├── persistence/ # Immutability guards, cursor streaming helper
│   │   ├── interceptors/           # RequestIdInterceptor (correlation id)
│   │   ├── pipes/                  # Global ValidationPipe factory
│   │   └── utils/                  # Pino logger configuration
│ ├── health/
│ │ ├── health.controller.ts # GET /api/v1/health, GET /api/v1/health/ready
│ │ ├── health.service.ts
│ │ └── dto/health-response.dto.ts
├── docs/RUNBOOK.md # Deployment, backup/restore, failover, logging operations
├── test/                           # e2e suites (Jest + Supertest)
├── .env.example
├── nest-cli.json
└── tsconfig.json / tsconfig.build.json
```

## Prerequisites

- Node.js 20 or newer (developed on Node 22)
- npm 10 or newer
- MongoDB 6+ reachable through `MONGODB_URI` (local `mongod`, Docker, or Atlas)

## Installation

```bash
cd backend
npm install
```

The backend has its own `package.json` and lockfile. Installing it does not touch the
frontend dependencies at the repository root.

## Environment configuration

```bash
cd backend
cp .env.example .env
```

Then edit `.env`. Configuration is validated at startup by `validateEnv`; missing or
invalid values abort bootstrap before the HTTP server starts. Required and optional
variables:

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `development` \| `test` \| `production` |
| `PORT` | no | `3001` | 1–65535 |
| `APP_NAME` | no | `richkris-api` | Reported by the health endpoint |
| `APP_VERSION` | no | `0.1.0` | Reported by the health endpoint and Swagger |
| `MONGODB_URI` | **yes** | — | Must start with `mongodb://` or `mongodb+srv://` |
| `MONGODB_DB_NAME` | no | from URI | Optional explicit database name |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | no | `5000` | 100–120000 |
| `MONGODB_RETRY_ATTEMPTS` | no | `3` | 0–20; `0` fails fast on the first attempt |
| `MONGODB_RETRY_DELAY_MS` | no | `1000` | 100–60000 |
| `MONGODB_MAX_POOL_SIZE` | no | `10` | 1–100 |
| `MONGODB_AUTO_INDEX` | no | `true` | `false` is supported in production **only** together with the index bootstrap (`npm run db:indexes`, see Phase 10.3) — without it the unique indexes are never created |
| `CORS_ORIGINS` | in production | `http://localhost:3000` | Comma-separated; production requires explicit `https://` origins, `*` is rejected |
| `REQUEST_BODY_LIMIT` | no | `1mb` | e.g. `512kb`, `1mb` |
| `RATE_LIMIT_TTL_MS` | no | `60000` | Window length for the in-memory throttler |
| `RATE_LIMIT_LIMIT` | no | `120` | Requests per window per client |
| `LOG_LEVEL` | no | `debug` (dev) / `info` (prod) / `silent` (test) | `fatal`…`trace`, `silent` |
| `SWAGGER_ENABLED` | no | `true` outside production, **`false` in production** | Serves `/api/docs` and `/api/docs-json`. Enabling it in production additionally requires `SWAGGER_ALLOW_PRODUCTION=true` — otherwise startup is rejected (Phase 10.6, F-1) |
| `SWAGGER_ALLOW_PRODUCTION` | no | `false` | Explicit acknowledgement required together with `SWAGGER_ENABLED=true` in production (Phase 10.6, F-1) |

First-administrator provisioning (Phase 10.6, F-4) uses the operator CLI
`npm run bootstrap:admin` with `RK_BOOTSTRAP_ADMIN_EMAIL`,
`RK_BOOTSTRAP_ADMIN_PASSWORD`, `RK_BOOTSTRAP_ADMIN_FIRST_NAME` and
`RK_BOOTSTRAP_ADMIN_LAST_NAME` set in the shell. There is no HTTP endpoint; the
command refuses to run once any `ADMIN`/`SUPER_ADMIN` exists. See
[`docs/RUNBOOK.md` §13](docs/RUNBOOK.md).

Never commit a real `.env`. It is git-ignored in both the root and backend `.gitignore`.

## Running the backend

The backend runs independently of the frontend:

```bash
cd backend
npm run start        # single run
npm run start:dev    # watch mode, pino-pretty logs
npm run start:prod   # node dist/main (after npm run build)
```

Ensure MongoDB is up before starting, e.g.:

```bash
docker run --rm -p 27017:27017 --name richkris-mongo mongo:7
```

Endpoints:

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Liveness, API status, database status, version, timestamp |
| `GET` | `/api/v1/health/ready` | Readiness probe: 200 when the database is connected, 503 (`NOT_READY`) otherwise |
| `GET` | `/api/docs` | Swagger UI — disabled in production unless explicitly acknowledged; returns `404` otherwise |
| `GET` | `/api/docs-json` | OpenAPI document — same exposure policy as the UI |

Health and readiness probes are **not** rate limited (`@SkipThrottle()`): a load
balancer or orchestrator always receives the real `200`/`503` (Phase 10.6, F-2).

If MongoDB is unreachable at boot, the process logs the connection error and exits
after the configured retries instead of serving traffic in a broken state.

## Production build

```bash
cd backend
npm run build        # outputs dist/
NODE_ENV=production node dist/main
```

In production `CORS_ORIGINS` must be set explicitly to the frontend origins over https.
No wildcard origins, no stack traces in responses, JSON logs (no pretty transport).

**Release identifier (Phase 10.6, F-3):** the authoritative identifier of a deployed
build is the Git commit SHA of the commit that contains `backend/`
(`git rev-parse --short HEAD`); record it on the deployment ticket. `APP_VERSION` is the
human-readable complement reported by `/api/v1/health` and Swagger. The repository's
`.gitignore` files exclude only `node_modules/`, `dist/`/`build/`, `.env*` (except
`.env.example`), coverage, logs and local database files — source, tests and docs are
tracked normally.

Logs are written to **stdout only** as single-line JSON (no file transport, no in-process
rotation). Log collection and rotation are deployment responsibilities: configure the
container log driver (`max-size`/`max-file`) or ship stdout to a collector, and register
an `ErrorMonitoringSink` adapter if an APM/Sentry hook is wanted. Operational procedures —
release/index bootstrap, probes, backup/restore, replica-set failover and the pre-go-live
checklist — are in [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

## Testing

```bash
npm test # unit tests (no real MongoDB required)
npm run test:e2e # Supertest E2E suites
npm run test:all # unit tests, then E2E
```

Tests never require a real MongoDB:

- Unit tests cover pure logic: config validation, health service, the exception filter,
  Mongoose options, cursor streaming, the index bootstrap, monitoring, the logger
  configuration, reconciliation, commission/accounting/reward arithmetic and utilities.
- Suites that do not touch persistence (health, HTTP baseline, proxy trust, validation,
  webhook throttle) override the Mongoose connection token with a fake connection.
- The database-failure suite asserts that an unreachable MongoDB aborts startup and that
  a raw Mongoose connection fails within the configured selection timeout.
- The auth, network, payment, investment, commission, wallet, accounting, Global Elite and
  audit-trail suites run against an in-memory MongoDB (`mongodb-memory-server`, binary
  cached on first run — the first run needs network access) because they exercise real
  queries, unique indexes and transactions. The transactional paths use a single-node
  replica set; the standalone-only path is covered separately.
- Payment and investment tests inject a fake provider adapter
  (`test/support/fake-payment-provider.ts`); no real gateway is ever called.
- Health, shutdown, index-bootstrap and webhook-throttle suites cover the Phase 10
  hardening (readiness probe, `app.close()`, `npm run db:indexes` with
  `MONGODB_AUTO_INDEX=false`, per-route throttle on the public webhook).
- `src/docs/documentation.spec.ts` guards the documentation invariants (README has no
  stale "future phases" transactions claim and links the runbook; the runbook keeps the
  backup/restore/failover/index-bootstrap/log-collection sections).
- E2E tests ignore `.env` files and drive configuration through `process.env`.

## MongoDB setup

- **Local:** `mongodb://127.0.0.1:27017/richkris`
- **Atlas / replica set:** `mongodb+srv://<user>:<password>@<cluster>/<db>?retryWrites=true&w=majority`
- **Transactions:** required since Phase 3 — every financial write runs inside a MongoDB
  transaction and there is no non-transactional fallback. The deployment must be a
  replica set: pass a URI that includes `replicaSet=...` (Atlas provides this by
  default). A standalone `mongod` is only usable for the non-transactional paths
  (e.g. `test/network-standalone.e2e-spec.ts`).
- Create a dedicated database user with the minimum privileges required for the
  application database; never reuse an admin user.

## Error response shape

All failures render the same envelope:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": ["isAdmin should not exist"],
    "requestId": "6d2f8f8e-3f7b-4a0e-9a1c-2b9f0d5d8c11"
  },
  "path": "/api/v1/example",
  "method": "POST",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

`x-request-id` is generated per request (or reused when supplied) and echoed on the
response so log entries can be correlated with client reports.

## Phase 1 boundaries

> **Historical note:** this section describes what Phase 1 shipped. Phases 2–9 added
> authentication, persistence models, the network, payments, investments, commissions,
> wallets, accounting and Global Elite, and Phase 10 added the production hardening.
> The statements below are therefore no longer current — they are kept for history.

- No authentication, membership, investment or referral endpoints.
- No persistence models or seeded/fake business data.
- Rate limiting uses the in-memory throttler store (no Redis).
- Secrets are only read from the environment.

## Phase 3 — sponsor genealogy and binary placement

Two independent relationship structures are recorded in separate collections.
Neither duplicates member profile fields; both reference members by internal
ObjectId and carry only the public member id for safe display.

### Collections and indexes

| Collection | Purpose | Key indexes |
| --- | --- | --- |
| `members` (extended) | Adds `referralCode` (`RF…`, unique, sparse) | `uniq_referralCode` |
| `sponsor_links` | One active sponsor link per sponsored member: `sponsorRef`, `sponsorCode` snapshot, materialised `ancestors` (root first) and `depth` (generation) | `uniq_active_sponsor_member` (unique partial on `memberRef` where `status=ACTIVE`), `sponsor_direct_referrals`, `sponsor_descendants` (`ancestors`, `depth`) |
| `binary_placements` | One active placement per member: `parentRef`, `side` (`LEFT`/`RIGHT`), `method` (`DIRECT`/`SPILLOVER`), materialised binary `ancestors` and `depth` | `uniq_active_placement_member` (unique partial on `memberRef`), `uniq_active_placement_slot` (unique partial on `parentRef, side`), `placement_children`, `placement_subtree` |

Relationship documents are append-only: `ACTIVE` is the current relationship and
`SUPERSEDED` records are retained as audit history. No endpoint in this phase
modifies an established relationship — sponsor and placement are immutable under
ordinary member operations.

### Sponsor genealogy

- A member has at most one direct sponsor, recorded once at enrolment.
- Registration accepts `sponsorCode` (a referral code or public member id). The
  sponsor is resolved and validated server-side; unknown, malformed, suspended
  or deactivated sponsors are rejected with `INVALID_SPONSOR_CODE`.
- Each link stores the ancestor chain and generation depth, so ancestor lookup
  is a single read, descendant lookup/counts use the multikey index and
  generation counts are one grouped aggregation. Trade-off: chains are never
  rewritten in this phase, so no propagation is required.
- Self-sponsorship (`SELF_SPONSORSHIP_FORBIDDEN`), duplicate relationships
  (`SPONSOR_ALREADY_ASSIGNED`) and cycles (`SPONSOR_CYCLE_DETECTED`) are
  rejected in the service and backed by the unique partial index.

### Binary placement engine

- `BinaryPlacementService` owns placement; controllers stay thin.
- The spillover policy is a strategy port (`BINARY_PLACEMENT_STRATEGY`). The
  recommended default (`BreadthFirstLeftFirstStrategy`, pending business
  approval) starts at the sponsor's preferred branch (`LEFT` unless a preferred
  side is supplied), places `DIRECT` when that slot is free, otherwise searches
  that branch breadth-first inspecting `LEFT` before `RIGHT` at each level
  (`SPILLOVER`), and only then falls back to the opposite branch. Search is
  bounded by a maximum depth (`DEFAULT_MAX_PLACEMENT_DEPTH = 64`).
- A client can submit only a preferred side — never a placement parent.
- Unique partial indexes are the concurrency guarantee: a contested slot is
  rejected by the database and the enrolment is re-planned from fresh state.

### Concurrency and transactions

- Enrolment (`NetworkEnrolmentService`) writes the member, sponsor link and
  placement in one MongoDB transaction (`withTransaction`, snapshot read
  concern) when the deployment supports it (replica set / Atlas). Retryable
  relationship conflicts restart the enrolment (bounded, jittered backoff).
- On a standalone `mongod` (no transactions) the same steps run with
  compensating writes: a placement retry loop plus best-effort cleanup of the
  member record if a relationship write fails. This is weaker than a
  transaction; production should run a replica set. Verified by
  `test/network-standalone.e2e-spec.ts` and `test/network.e2e-spec.ts`
  (replica-set memory server for the transactional path).

### Network API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/network/me` | Member | Own network summary (sponsor, generations, binary legs) |
| `GET` | `/api/v1/network/me/sponsor` | Member | Direct sponsor |
| `GET` | `/api/v1/network/me/referrals` | Member | Personally sponsored members (paginated) |
| `GET` | `/api/v1/network/me/binary` | Member | Placement, legs and bounded subtree (`depth` ≤ 10) |
| `GET` | `/api/v1/network/me/genealogy` | Member | Ancestry, bounded generation counts, paginated descendants |
| `GET` | `/api/v1/network/referrals/:code` | Public (throttled) | Validate a referral code, returns masked sponsor identity |
| `GET` | `/api/v1/network/admin/members` | Admin/Support | Search by exact `referralCode` or `memberId` |
| `GET` | `/api/v1/network/admin/members/:id/genealogy` | Admin/Support | Sponsor genealogy inspection |
| `GET` | `/api/v1/network/admin/members/:id/binary` | Admin/Support | Binary placement inspection |
| `GET` | `/api/v1/network/admin/members/:id/history` | Admin/Support | Sponsor and placement relationship history |
| `GET` | `/api/v1/network/admin/integrity` | Admin/Support | Read-only integrity audit of relationship records |

Member responses expose public member ids and masked display names only; internal
ObjectIds never leave the service layer. Tree endpoints are depth-bounded and
paginated, so no endpoint returns an unbounded network tree.

## Phase 4 — membership payment records

Payments are recorded as an auditable ledger, never as a boolean on the member.
No money moves in this phase: the only accepted provider is `unconfigured`, which
performs initiation, reads and reconciliation but refuses to confirm anything.

### Collections and indexes

| Collection | Purpose | Key indexes |
| --- | --- | --- |
| `payments` | One document per payment attempt: public `reference`, `memberRef`, `memberId`, `paymentType`, server-decided `amountMinor` + `currency`, `status`, provider fields, `idempotencyKeyHash`, `verification` snapshot, timestamps | `uniq_public_payment_reference`, `uniq_provider_transaction_reference` (unique partial on `provider + providerTransactionReference`), `uniq_payment_idempotency` (unique partial on `memberRef + paymentType + idempotencyKeyHash`), `member_payments_recent`, `status_updated`, `member_payment_status` |
| `payment_events` | Append-only provider event log (webhooks and verification attempts) with the outcome | `uniq_provider_event` (unique on `provider + eventId` — makes duplicate delivery a no-op), `receivedAt_desc`, `event_payment_timeline` |

### Money rules

- The registration fee (`PAYMENT_REGISTRATION_FEE_MINOR`, default `3000` = USD 30.00,
  `PAYMENT_REGISTRATION_FEE_CURRENCY`, default `USD`) is read from configuration on
  the server. Clients cannot submit an amount, currency or status.
- Amounts are integer minor units; no floating point arithmetic.
- A payment is the financial source of truth. Eligibility is cached on the member as
  `membershipPaymentStatus` (`UNPAID`, `PAYMENT_PENDING`, `PAID`, `REFUNDED`,
  `DISPUTED`), is only ever written by trusted verification or reconciliation, and
  reconciliation reports drift between the two. Only `PAID` grants sponsoring; email
  verification stays independent.
- Status changes go through a single transition table (`PAYMENT_TRANSITIONS`).
  `SUCCEEDED` is terminal except for refund/dispute; `FAILED`/`CANCELLED` can never
  move back to `SUCCEEDED` by an ordinary transition (a late provider confirmation is
  a reconciliation case, not a status edit).

### Initiation, verification and idempotency

- `POST /api/v1/payments/me/registration-fee` creates (or reuses) the member's
  registration payment. Initiation **never** activates a membership.
- Repeating the call with the same `idempotencyKey` body field returns the existing record;
  without a key an already open registration payment is reused, so a member cannot
  create a pile of parallel attempts. The unique partial index is the concurrency
  guarantee.
- `POST /api/v1/payments/me/:reference/verify` asks the configured provider adapter
  to verify a pending payment. Only a trusted provider verification can move a
  payment to `SUCCEEDED`; a browser redirect or query-string flag is never accepted
  as confirmation.
- With `PAYMENT_PROVIDER=unconfigured` verification fails closed: the adapter refuses
  and the endpoint answers `502 PAYMENT_PROVIDER_UNAVAILABLE` while the payment stays
  `PENDING`.
- `POST /api/v1/payments/webhooks/:provider` is the provider-independent ingestion
  entry point. Until a live adapter exists the route answers `404`; when one is added
  the adapter owns signature verification and the `provider + eventId` index makes
  duplicate deliveries safe. The raw request body is preserved for signature checks.
  Because the route is `@Public()` it carries its own per-client throttle
  (30 requests / 60 s, Phase 10.4 / L-2) so a spam or enumeration burst is rejected
  with `429` before any adapter code runs.

### Provider port

`PaymentProvider` is an interface (`initiatePayment`, `verifyPayment`,
`getPaymentStatus`, `verifyWebhook`, `refundPayment`, plus `name`/`live`) injected
through the `PAYMENT_PROVIDER` token. The only implementation is
`UnconfiguredPaymentProvider`, which fails closed on every operation. Adding a
gateway means adding one adapter class and widening the `PAYMENT_PROVIDER` enum —
controllers, services and the ledger stay untouched.

### Reconciliation and audit

- `GET /api/v1/payments/admin/reconciliation` reports the inconsistencies worth a
  human look: stuck (open) payments, settled payments without a paid membership,
  paid memberships without a payment, duplicate provider references and refund
  inconsistencies. It is read-only and audited.
- `POST /api/v1/payments/admin/:reference/reconcile` (super admin / admin) aligns
  derived membership eligibility with the stored payment record. It never fabricates
  a successful payment and every run is written to the audit log.
- Admin listing, detail, reconciliation and verification attempts all record audit
  events with the acting member, so "who changed what" is answerable.

### Payments API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/payments/me` | Member | Own payment records (paginated, filterable by status/type) |
| `POST` | `/api/v1/payments/me/registration-fee` | Member | Initiate or reuse the registration fee payment |
| `GET` | `/api/v1/payments/me/:reference` | Member | One of the member's own payment records |
| `POST` | `/api/v1/payments/me/:reference/verify` | Member | Ask the provider to verify a pending payment |
| `POST` | `/api/v1/payments/webhooks/:provider` | Public | Signed provider webhook (404 until an adapter is configured); throttled to 30/min per client |
| `GET` | `/api/v1/payments/admin` | Admin/Support | List payment records with filters |
| `GET` | `/api/v1/payments/admin/reconciliation` | Admin/Support | Reconciliation report |
| `GET` | `/api/v1/payments/admin/:reference` | Admin/Support | Payment record with event timeline |
| `POST` | `/api/v1/payments/admin/:reference/reconcile` | Super Admin/Admin | Reconcile one payment (audited) |

Members only ever see their own records; references are opaque public ids and
internal ObjectIds never leave the service layer.

### Phase 4 boundaries

- No live gateway, no card data and no PCI scope: the adapter is a stub.
- No commissions, packages or wallets.
- Initiation creates a payable record; it does not activate a membership, and no
  endpoint in this phase can be tricked into doing so without a trusted provider
 confirmation.

## Phase 5 — investment packages and investment records

Phase 5 adds the predefined USD investment package catalogue, member investment
records, an explicit investment lifecycle and an append-only audit history. It
builds on Phase 4: an investment is created `PENDING_PAYMENT` together with an
`INVESTMENT` payment and is activated **only** by trusted payment verification.
Commissions, wallets, vouchers, quarterly distributions, Global Elite and any
profit/return calculation are intentionally not part of this phase.

### Package catalogue

The twelve predefined USD packages are seeded by `InvestmentPackagesSeeder`:

| packageId | amountMinor | USD |
| --- | --- | --- |
| `PKG-USD-250` | 25 000 | 250 |
| `PKG-USD-500` | 50 000 | 500 |
| `PKG-USD-1000` | 100 000 | 1 000 |
| `PKG-USD-2500` | 250 000 | 2 500 |
| `PKG-USD-5000` | 500 000 | 5 000 |
| `PKG-USD-10000` | 1 000 000 | 10 000 |
| `PKG-USD-25000` | 2 500 000 | 25 000 |
| `PKG-USD-50000` | 5 000 000 | 50 000 |
| `PKG-USD-100000` | 10 000 000 | 100 000 |
| `PKG-USD-250000` | 25 000 000 | 250 000 |
| `PKG-USD-500000` | 50 000 000 | 500 000 |
| `PKG-USD-1000000` | 100 000 000 | 1 000 000 |

The USD 30 membership registration fee is a separate payment type
(`MEMBERSHIP_REGISTRATION`) and is never an investment package.

- **Seeding (idempotent):** `npm run seed:investment-packages`. It uses
  `$setOnInsert` keyed by `packageId`: re-running never duplicates a package and
  never overwrites an existing (possibly deactivated) one.
- **Immutability:** there is no endpoint that edits a package amount. Changing a
  price means deactivating the old package and creating a new one (same amount ⇒
  new `version`). Investment records keep their own package snapshot.
- **Active / inactive:** deactivated packages keep existing investment records
  intact and are hidden from member-facing endpoints (404), while administrators
  can still list and read them.

### Investment record model

`investments` collection — one document per investment:

- `reference` (`IV` + 24 random chars, public), `memberRef` (internal id),
  `memberPublicId`, `packageRef` (internal package id) and the immutable snapshot
  `packageId`, `packageVersion`, `packageName`, `amountMinor`, `currency`.
- `status` (`PENDING_PAYMENT`, `ACTIVE`, `FAILED`, `CANCELLED`), `paymentReference`
  (public), `paymentRef` (internal payment id), `initiatedAt`, `lastStatusAt`,
  `activatedAt`, `failedAt`, `cancelledAt`, `failureReasonCode`, `metadata`.
- Financial values are integer minor units (USD 250.00 = 25000). No floating point
  arithmetic anywhere; an amount cannot change after creation.

Indexes (each serves one query shape):

| Index | Purpose |
| --- | --- |
| `uniq_public_investment_reference` (unique on `reference`) | Unique investment references |
| `uniq_investment_payment_ref` (unique partial on `paymentRef`) | One payment activates at most one investment |
| `member_investments_recent` (`memberRef + createdAt desc`) | Member investment history |
| `investment_status_recent` (`status + createdAt desc`) | Administrative status filtering |
| `investment_package_recent` (`packageRef + createdAt desc`) | Package lookup / snapshot consistency |
| `investment_payment_reference` (partial on `paymentReference`) | Payment-reference lookup |

`investment_packages` indexes: `uniq_public_package_id` (unique on `packageId`),
`uniq_active_package_amount` (unique partial on `currency + amountMinor` where
`status = ACTIVE`, so a deactivated package can be replaced by a new version) and
`package_catalogue` (`status + currency + displayOrder`).

`investment_events` (append-only audit log) index: `investment_event_timeline`
(`entityType + entityId + at`).

### Investment lifecycle

```
PENDING_PAYMENT ──(trusted payment verification)──▶ ACTIVE
      │
      ├──(provider reports failure)─────▶ FAILED
      └──(provider reports cancellation)─▶ CANCELLED
```

- Only `PaymentVerificationService` can move an investment to `ACTIVE`, inside the
  same MongoDB transaction that marks the linked `INVESTMENT` payment `SUCCEEDED`.
  No endpoint accepts a status, a "payment succeeded" flag or a redirect parameter
  as confirmation.
- `ACTIVE`, `FAILED` and `CANCELLED` are terminal: a failed or cancelled investment
  can never be activated by a later request. Verification is idempotent — repeated
  success records one activation event.
- If the transaction cannot run or cannot activate the investment (e.g. it is
  already `CANCELLED`), settlement aborts: the payment stays `PENDING` and the
  investment stays unchanged (`503 PAYMENT_SETTLEMENT_PENDING`).
- Verification checks member, amount, currency and payment purpose against the
  stored payment row; an `INVESTMENT` payment is priced by its own stored amount
  (the package snapshot taken at initiation), never by the registration fee.

### Financial precision and audit

- All amounts are integer minor units; DTOs validate `amountMinor` as an integer and
  reject unknown fields (a client cannot submit an amount, currency or status).
- `investment_events` is append-only (insert-only writer `InvestmentEventsService`):
  creation, activation, failure, cancellation and package create / activate /
  deactivate record the actor (public member id + role), previous and new status,
  timestamp and non-sensitive metadata.
- Structural audit events are also emitted through the shared `AuditService`.
- No wallet, commission ledger or return projection exists in this phase.

### Member eligibility

The existing rules are reused unchanged: the account must not be suspended or
`DEACTIVATED`, and `membershipPaymentStatus` must be `PAID` (the Phase 4 derived
eligibility). No new eligibility condition is invented; binary placement and
sponsor genealogy are untouched.

### API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/investments/packages` | Public | Active packages only, catalogue order |
| `GET` | `/api/v1/investments/packages/:packageId` | Public | One active package (404 when inactive/unknown) |
| `GET` | `/api/v1/investments/me` | Member | Own investment records (paginated) |
| `POST` | `/api/v1/investments/me` | Member | Initiate an investment (`packageId`, optional `idempotencyKey`) → `PENDING_PAYMENT` + `INVESTMENT` payment |
| `GET` | `/api/v1/investments/me/:reference` | Member | One of the member's own investments + audit history |
| `GET` | `/api/v1/investments/admin/packages` | Admin/Support | All packages including inactive (filters: `status`, `currency`) |
| `POST` | `/api/v1/investments/admin/packages` | Super Admin/Admin | Create a package (audited) |
| `GET` | `/api/v1/investments/admin/packages/:packageId` | Admin/Support | One package (active or inactive) |
| `POST` | `/api/v1/investments/admin/packages/:packageId/activate` | Super Admin/Admin | Activate a package (audited) |
| `POST` | `/api/v1/investments/admin/packages/:packageId/deactivate` | Super Admin/Admin | Deactivate a package (audited) |
| `GET` | `/api/v1/investments/admin` | Admin/Support | Investment records; filters `status`, `currency`, `memberId`, `packageId`, `from`, `to` |
| `GET` | `/api/v1/investments/admin/:reference` | Admin/Support | Investment record + append-only audit history |

Authorization uses the existing global `JwtAuthGuard` + `RolesGuard`. Members only
ever see their own investments (another member's reference is a 404). DTOs are
whitelisted and reject unknown fields; initiation and package writes are throttled.

### Payment integration limitations

- `PAYMENT_PROVIDER` remains `unconfigured`: initiation records a `PENDING`
  `INVESTMENT` payment with no checkout URL and `providerConfigured: false`;
  verification answers `503 PAYMENT_PROVIDER_NOT_CONFIGURED`, so an investment
  stays `PENDING_PAYMENT` until a real adapter is configured. Nothing pretends the
  investment has been paid.
- `refundPayment` and the `REFUNDED` / `PARTIALLY_REFUNDED` / `DISPUTED` payment
  states exist on the port/table but no endpoint or reconciliation path produces
  them yet; investment statuses therefore stop at `PENDING_PAYMENT`, `ACTIVE`,
  `FAILED`, `CANCELLED`.
- Adding a gateway means implementing one `PaymentProvider` adapter and widening
  the `PAYMENT_PROVIDER` enum — the investment module needs no change.

### Phase 5 exclusions

No referral commissions (10%/5%/5%/1%, 30% cap), no binary placement or sponsor
changes, no wallets, vouchers or renewal points, no USD 10 monthly payment, no
quarterly distributions, no profit or return projections, no Global Elite, no real
gateway, no Redis/BullMQ and no frontend changes.

## Phase 6 — investment cycles, commission rules and commission ledger

### Collections and indexes

| Collection | Purpose | Notable indexes |
| --- | --- | --- |
| `investment_cycles` | Lifecycle window for approvals (`DRAFT → OPEN → CLOSED`, `OPEN → CANCELLED`) | unique `cycleId` |
| `commission_rules` | Versioned rate tables (one `ACTIVE` version per currency) | unique `versionId`, partial-unique `{currency}` where `status: ACTIVE` |
| `investment_approvals` | One approval per (investment, cycle) | unique `{investmentRef, cycleRef}` |
| `commissions` | Commission ledger entries | unique `idempotencyKey`, unique `reference`, `{status, cycleId, currency, generation}` |
| `commission_reversals` | Compensating records for reversed commissions | unique `commissionRef` |
| `commission_events` | Append-only state machine / approval audit trail | `{entityType, entityId, at}` |

### Commission arithmetic

All amounts are integer minor units; no floating point is produced. Each generation is
computed from the ORIGINAL qualifying investment amount (`applyRateBps(amount, bps) =
floor(amount * bps / 10 000)`) — never from a previous generation's commission and never
from the current package price. Rates are per generation (10% = 1000 bp, 5% = 500 bp,
1% = 100 bp) and the aggregate commission for one investment is capped by
`maxAggregateBps` (30% = 3000 bp). Generations skipped by the cap, by an ineligible
sponsor or by a missing rate are recorded on the approval as `skippedGenerations`.

### Approval and automatic commission generation

`POST /commissions/admin/approvals/investments/:reference` approves an `ACTIVE`
investment inside an `OPEN` cycle whose date window covers "now". In one MongoDB
transaction it resolves the active rule for the investment currency, walks the sponsor
chain from the investor upward, writes the approval, writes one `PENDING` commission per
eligible generation (with the rule version, rate snapshot and deterministic idempotency
key `<investmentReference>:<ruleVersion>#G<generation>`), marks the rule version as used
and records a `commission_event`. A failure anywhere rolls the whole transaction back
and returns `503 INVESTMENT_NOT_APPROVED` — no partial approval or commission survives.

Approval is a separate record: the investment status stays `ACTIVE`. Repeating the
approval returns the original approval and generates no duplicate commissions
(`investment.approved_for_cycle` idempotency). Refusals: `CYCLE_NOT_OPEN`,
`INVESTMENT_NOT_ELIGIBLE`, `COMMISSION_RULE_NOT_CONFIGURED` (409).

### Rule versioning

A new rule version supersedes the previous `ACTIVE` version for the same currency
(previous becomes `SUPERSEDED`, commissions already generated keep their own
`commissionRuleVersion` and `ruleSnapshot`). A version that has been used by an approval
cannot be deactivated. Generation and rate must be integers, a generation must be within
`maxGeneration`, a rate must be between 0 and 10000 bp, duplicate generations are
rejected, and the rule must define at least one rate (400 `INVALID_COMMISSION_RATES`).

### Commission ledger state machine

`PENDING → APPROVED → PAID → REVERSED`, with `PENDING/APPROVED → REVERSED`. Repeating
approve/pay on a commission already in that status is idempotent (200). Reversal
preserves the original record (`status: REVERSED`, `reversalReason`) and writes a
compensating `commission_reversals` document with a `commissionReference`; a reversal
requires a `reason` (400 without one).

### API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/commissions/admin/cycles` | Super Admin/Admin | Create a `DRAFT` cycle |
| `GET` | `/api/v1/commissions/admin/cycles` | Admin/Support | List cycles (filters `status`, `page`, `limit`) |
| `GET` | `/api/v1/commissions/admin/cycles/:cycleId` | Admin/Support | One cycle |
| `POST` | `/api/v1/commissions/admin/cycles/:cycleId/open` | Super Admin/Admin | Open a cycle (idempotent) |
| `POST` | `/api/v1/commissions/admin/cycles/:cycleId/close` | Super Admin/Admin | Close a cycle |
| `POST` | `/api/v1/commissions/admin/cycles/:cycleId/cancel` | Super Admin/Admin | Cancel a cycle (`reason` required) |
| `POST` | `/api/v1/commissions/admin/rules` | Super Admin/Admin | Create a rule version |
| `GET` | `/api/v1/commissions/admin/rules` | Admin/Support | List rule versions |
| `GET` | `/api/v1/commissions/admin/rules/:versionId` | Admin/Support | One rule version |
| `POST` | `/api/v1/commissions/admin/rules/:versionId/activate` | Super Admin/Admin | Activate (supersedes the currency's active version) |
| `POST` | `/api/v1/commissions/admin/rules/:versionId/deactivate` | Super Admin/Admin | Deactivate an unused version |
| `GET` | `/api/v1/commissions/admin/approvals/eligible-investments` | Admin/Support | `ACTIVE` investments with an `OPEN` cycle |
| `POST` | `/api/v1/commissions/admin/approvals/investments/:reference` | Super Admin/Admin | Approve an investment for a cycle and generate commissions |
| `GET` | `/api/v1/commissions/admin/approvals/investments/:reference/history` | Admin/Support | Approval history of an investment |
| `GET` | `/api/v1/commissions/admin/approvals/:approvalReference/summary` | Admin/Support | Approval summary with generated commissions and skipped generations |
| `GET` | `/api/v1/commissions/admin` | Admin/Support | Commission ledger (filters `status`, `generation`, `currency`, `cycleId`, `beneficiaryMemberId`, `from`, `to`) |
| `GET` | `/api/v1/commissions/admin/:reference` | Admin/Support | One commission with its events and reversal |
| `POST` | `/api/v1/commissions/admin/:reference/approve` | Super Admin/Admin | `PENDING → APPROVED` (idempotent) |
| `POST` | `/api/v1/commissions/admin/:reference/pay` | Super Admin/Admin | `APPROVED → PAID` (`settlementReference` of a recorded payout settlement, see Phase 7) |
| `POST` | `/api/v1/commissions/admin/:reference/reverse` | Super Admin/Admin | `APPROVED/PAID → REVERSED` (`reason` required) + compensating record |

Reads are open to all administrative roles (`SUPER_ADMIN`, `ADMIN`, `SUPPORT`); writes are
restricted to `SUPER_ADMIN` and `ADMIN`. `MEMBER` is denied everywhere. Every cycle,
rule, approval, ledger and reversal action is audited through `AuditService` (structured
log records) and `commission_events` (append-only, inside the same transaction).

### Phase 6 exclusions

No withdrawals, payouts, wallets, tax documents or settlement batches; no USD 10
monthly payment, renewal points, quarterly distributions or profit projections; no real
payment gateway; no binary placement or sponsor changes; no frontend changes.

## Phase 7 — member wallet, payouts and renewal rewards

### Collections and indexes

| Collection | Purpose | Notable indexes |
| --- | --- | --- |
| `wallets` | Member cash wallet (one per member and currency, USD only) | unique `reference`, unique `{memberId, currency}` |
| `wallet_transactions` | Append-only cash ledger with previous/new balances | unique `reference`, unique `idempotencyKey`, unique `{sourceType, sourceReference, type}`, `{walletReference, recordedAt}` |
| `payouts` | Recorded externally settled payouts | unique `reference`, unique `settlementReference` |
| `payout_requests` | Internal payout-request structure (workflow disabled) | unique `reference` |
| `rewards_accounts` | Integer points account per member (never cash) | unique `reference`, unique `memberId` |
| `rewards_transactions` | Append-only points ledger | unique `reference`, unique `idempotencyKey`, unique `{sourceType, sourceReference, type}` |

### Wallet model and balance calculation

All cash amounts are integer minor units (never floating point). A wallet has four columns:
`availableMinor`, `reservedMinor`, `totalCreditedMinor`, `totalDebitedMinor`. Balances are a
projection of the immutable ledger and are only ever moved atomically together with one
`wallet_transactions` insert inside the same MongoDB transaction:

| Type | Direction | Available | Reserved | Credited | Debited |
| --- | --- | --- | --- | --- | --- |
| `COMMISSION_CREDIT` | CREDIT | +amount | – | +amount | – |
| `ADMIN_CREDIT` | CREDIT | +amount | – | +amount | – |
| `ADMIN_DEBIT` | DEBIT | −amount | – | – | +amount |
| `REVERSAL` | DEBIT | −amount | – | – | +amount |
| `PAYOUT_RESERVATION` | TRANSFER | −amount | +amount | – | – |
| `PAYOUT_RELEASE` | TRANSFER | +amount | −amount | – | – |
| `PAYOUT_SETTLEMENT` | DEBIT | – | −amount | – | +amount |

Debits and reversals require sufficient `availableMinor`; settlement and release require
sufficient `reservedMinor`. Reserved funds are never spendable and balances can never be
negative: the balance precondition is part of the atomic `findOneAndUpdate` filter. Each entry
stores `previousAvailableMinor`, `newAvailableMinor`, `previousReservedMinor`,
`newReservedMinor`, `sourceType`, `sourceReference`, `idempotencyKey`, `reason`, actor and
`recordedAt`. Entries are never updated or deleted. There is no API that edits a balance directly.

### Commission integration

Commission approval (`PENDING → APPROVED`) writes exactly one `COMMISSION_CREDIT` entry for the
beneficiary inside the same transaction as the status change (idempotency key
`COMMISSION:<reference>:CREDIT`, source reference = commission reference, preserving amount,
currency, beneficiary, investment and rule version). Repeating approval is idempotent and never
duplicates the credit, and if the wallet credit fails the approval is rolled back and the
commission stays `PENDING`. Reversing an `APPROVED` commission writes a compensating `REVERSAL`
entry (requires available balance; never negative). A `PAID` commission reversal keeps the
existing compensating `commission_reversals` record and does not debit the wallet again,
because the payout settlement already moved the cash out.

Marking a commission `PAID` (`POST /commissions/admin/:reference/pay`) now requires a recorded
payout settlement (unique `settlementReference`) for the same member and currency, covering the
commission (explicitly allocated via `commissionReferences` or an unallocated payout whose amount
is at least the commission). Marking `PAID` links `payoutReference` on the commission and writes
**no** extra wallet entry, so the settlement is counted exactly once.

### Payout infrastructure and limitations

No bank or payout provider is integrated and the withdrawal policy is not approved. Minimum and
maximum amounts, fees, frequency, processing timelines, verification requirements and payout
methods are intentionally **not** invented. The member-facing payout-request workflow is disabled
(`PayoutsService.requestPayout` throws `PAYOUT_POLICY_NOT_CONFIGURED` and no endpoint exposes it);
only `payout_requests` documents and internal ledger types (`PAYOUT_RELEASE`) exist for the future
workflow. What is supported is administrative recording of an externally settled payout:
in one transaction it creates `PAYOUT_RESERVATION` then `PAYOUT_SETTLEMENT`, links optionally
named `APPROVED` commissions once (`payoutReference` / `payoutAllocatedAt`) and writes the
`payouts` record with the settlement reference, member, amount, currency, settlement date, who
recorded it and audit history. The settlement reference is unique; a duplicate, an overdraw or
any invalid commission rolls the whole transaction back.

### Rewards account and points ledger

Renewal rewards are a separate financial domain: an integer `pointsBalance` per member in
`rewards_accounts` and an append-only `rewards_transactions` ledger (`CREDIT`, `DEBIT`,
`ADMIN_CREDIT`, `ADMIN_DEBIT`, `REVERSAL`). Points are never convertible to cash, investment
capital or commissions and are never mixed with wallet balances. No referral earning activity,
conversion rate, expiry rule or points-based renewal redemption is implemented: points only move
through audited administrative adjustments (mandatory reason, idempotent on the optional
idempotency key) and compensating reversals, which preserve the original entry and can be applied
only once. A reversal of a debit credits the points back.

### Authorization rules

| Surface | Roles |
| --- | --- |
| `/wallets/me*`, `/rewards/me*` | Any authenticated member (own records only) |
| `/wallets/admin*`, `/rewards/admin*` reads | `SUPER_ADMIN`, `ADMIN`, `SUPPORT` |
| Wallet adjustments, payout recording, points adjustments, reversals | `SUPER_ADMIN`, `ADMIN` only |

The existing JWT guard, `@Roles` guard and throttler are reused; no parallel role system exists.
Member DTOs never include actor fields or internal identifiers. Every adjustment, payout recording
and reconciliation run is audited through `AuditService`.

### Transaction and idempotency guarantees

Every financial change (wallet credit, adjustment, payout reservation/settlement, commission
approval credit/reversal, points movement) runs inside one MongoDB transaction using the
replica-set deployment; there is no non-transactional fallback. Unique indexes enforce one wallet
per `{memberId, currency}`, one ledger entry per idempotency key and one entry per
`{sourceType, sourceReference, type}`, so duplicate commission credits, duplicate point entries and
repeated payouts are impossible at the database level. Concurrent operations serialise through
MongoDB write conflicts and transaction retries.

### Reconciliation process

`GET /api/v1/wallets/admin/reconciliation` (read-only, audited) recomputes wallet balances from the
ledger and reports balance mismatches, ledger entries without a wallet, `APPROVED`/`PAID`
commissions without a wallet credit, `PAID` commissions without a settlement reference, and payouts
whose settlement entry is missing or mismatched. `GET /api/v1/rewards/admin/reconciliation` does
the same for points accounts. Neither endpoint mutates financial data.

The financial lifecycle events are distinct and are never conflated:
`commission generated` (PENDING) → `commission approved` → `wallet credited` →
`payout reserved` → `payout settled` → `commission marked paid`.

### API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/wallets/me` | Member | Own cash wallet balance |
| `GET` | `/api/v1/wallets/me/transactions` | Member | Own wallet transaction history (`type`, `currency`, `from`, `to`, `page`, `limit`) |
| `GET` | `/api/v1/wallets/me/payouts` | Member | Own settled payout history (`from`, `to`, `page`, `limit`) |
| `GET` | `/api/v1/rewards/me` | Member | Own rewards points balance |
| `GET` | `/api/v1/rewards/me/transactions` | Member | Own points transaction history (`type`, `from`, `to`, `page`, `limit`) |
| `GET` | `/api/v1/wallets/admin` | Admin/Support | List wallets (`member`, `currency`, `page`, `limit`) |
| `GET` | `/api/v1/wallets/admin/reconciliation` | Admin/Support | Wallet / commission / payout reconciliation report |
| `GET` | `/api/v1/wallets/admin/transactions` | Admin/Support | Filter wallet transactions (`member`, `wallet`, `type`, `currency`, `sourceReference`, `from`, `to`) |
| `GET` | `/api/v1/wallets/admin/payouts` | Admin/Support | List settled payouts (`member`, `currency`, `from`, `to`) |
| `GET` | `/api/v1/wallets/admin/payouts/:reference` | Admin/Support | One settled payout |
| `POST` | `/api/v1/wallets/admin/payouts` | Super Admin/Admin | Record an externally settled payout (`memberId`, `amountMinor`, `settlementReference`, `settlementDate`, optional `commissionReferences`) |
| `GET` | `/api/v1/wallets/admin/members/:memberId` | Admin/Support | Retrieve a member wallet |
| `POST` | `/api/v1/wallets/admin/members/:memberId/adjust` | Super Admin/Admin | Audited wallet adjustment (`type` ADMIN_CREDIT/ADMIN_DEBIT, `amountMinor`, mandatory `reason`, optional `idempotencyKey`) |
| `GET` | `/api/v1/rewards/admin/accounts` | Admin/Support | List rewards accounts |
| `GET` | `/api/v1/rewards/admin/reconciliation` | Admin/Support | Points reconciliation report |
| `GET` | `/api/v1/rewards/admin/accounts/:memberId` | Admin/Support | Retrieve a member rewards account |
| `GET` | `/api/v1/rewards/admin/transactions` | Admin/Support | Filter points transactions (`member`, `type`, `from`, `to`) |
| `POST` | `/api/v1/rewards/admin/accounts/:memberId/adjust` | Super Admin/Admin | Audited points adjustment (`direction`, `points`, mandatory `reason`, optional `idempotencyKey`) |
| `POST` | `/api/v1/rewards/admin/transactions/:reference/reverse` | Super Admin/Admin | Audited compensating points reversal (mandatory `reason`) |

### Deferred business rules

Pending and intentionally not implemented in this phase: the USD 10 monthly "property ladder"
payment (classification, billing cycle, due date, grace period, non-payment consequences), the
relationship between renewal points and renewal, referral activities that earn points, point
conversion rates, point expiry, points-based membership renewal, payout policy (minimum/maximum,
fees, frequency, timelines, verification, payout methods), bank accounts and live payout
providers, quarterly investment distributions, investment profit calculations and
Richkris Global Elite. Phase 7 does not modify sponsor genealogy or binary placement.

## Phase 8 — investment accounting and quarterly distributions

### Collections and indexes

| Collection | Purpose | Notable indexes |
| --- | --- | --- |
| `investment_projects` | Investment project / asset pool (never deleted, currency immutable) | unique `reference`, `{status, createdAt}`, `{category, currency}` |
| `investment_allocations` | Explicit investment-to-project allocation | unique `reference`, unique `investmentReference` (one active allocation per investment) |
| `project_financial_entries` | Append-only project financial ledger | unique `reference`, unique `{projectReference, sourceReference, entryType}`, unique `idempotencyKey`, `{projectReference, transactionDate}`, `{periodReference, status}` |
| `accounting_periods` | Quarterly accounting periods | unique `reference`, unique `{year, quarter}`, `{status, startDate}` |
| `project_performance_snapshots` | Versioned performance calculations | unique `reference`, unique `{projectReference, periodReference, version}` |
| `distribution_policies` | Distribution policy versions | unique `version`, unique active policy per currency |
| `distribution_batches` | Quarterly distribution batches | unique `reference`, `{status, createdAt}` |
| `distribution_entitlements` | Member distribution entitlements | unique `reference`, unique `{batchReference, memberId}`, `{memberId, createdAt}`, `{batchReference, status}` |

### Accounting rules

All amounts are integer minor units in the project currency. Investment contributions and
unrealized asset appreciation have no entry type and can never become project income or count
toward a distribution: only **APPROVED** project financial entries are inputs, and a project can
only receive entries while it is `ACTIVE`, `PAUSED` or `COMPLETED` in an `OPEN` period.

| Rule | Behaviour |
| --- | --- |
| Project lifecycle | `DRAFT → ACTIVE/PAUSED/CLOSED/CANCELLED`, `PAUSED → ACTIVE/CLOSED/CANCELLED`, `COMPLETED → CLOSED`; `CLOSED`/`CANCELLED` terminal; every change is appended to `statusHistory` |
| Allocation | Explicit only (verified investments are never auto-allocated); requires an `ACTIVE` project, matching currency, an `ACTIVE` investment, an existing investment-cycle approval, the full investment amount (partial allocations rejected) and no existing active allocation |
| Ledger | Immutable: entries are inserted `PENDING` and move only `PENDING → APPROVED/REJECTED`; no edit or delete path, no balance is ever stored |
| Corrections | A compensating `ADJUSTMENT` entry in an open period referencing an `APPROVED` entry, opposite direction, never greater than the original amount, once per original entry |
| Periods | Calendar quarters, non-overlapping; `DRAFT → OPEN → UNDER_REVIEW → CLOSED` (with `OPEN`/`CANCELLED` paths); closed periods are immutable |
| Performance | `netRealizedResultMinor = income + disposal income − operating/acquisition/other expenses ± adjustments`; reserve movements are reported separately; each calculation appends a new versioned snapshot and never overwrites history |
| Policy | Explicit scope required (projects or categories), `reserveBps + deductionBps ≤ 10000`, optional absolute `capMinor`, one `ACTIVE` policy per currency; only `PRO_RATA_ORIGINAL_AMOUNT` is implemented — other methods are rejected at approval (`POLICY_METHOD_NOT_SUPPORTED`) |
| Batch | `DRAFT → CALCULATED → UNDER_REVIEW → APPROVED` (`CANCELLED` with mandatory reason); calculation requires an `ACTIVE` applicable policy, the latest performance snapshot whose approved entries are unchanged, and no unverified entries; a non-positive distributable amount fails |
| Entitlements | Created only inside the single approval transaction; entitlement totals always reconcile to the batch `totalAllocatedMinor`; unapproved batches yield no entitlements (`BATCH_WITHOUT_ENTITLEMENTS` / `ENTITLEMENTS_FOR_UNAPPROVED_BATCH` issues in reconciliation) |
| Wallet credit | `ON_APPROVAL` policies credit the wallet atomically during approval; `MANUAL_ADMIN_CREDIT` policies require `POST /accounting/admin/entitlements/:reference/credit`; both use the distinct `INVESTMENT_DISTRIBUTION_CREDIT` transaction type and the idempotency key `DISTRIBUTION:<entitlementReference>:CREDIT` |
| Payout settlement | A recorded external payout may list `distributionEntitlementReferences`; only `CREDITED` entitlements of the same member and currency can be settled, once (marks `SETTLED` and records `payoutReference`), and the settlement is never double-debited |

### Authorization rules

All accounting reads are limited to administrative roles (`SUPER_ADMIN`, `ADMIN`, `SUPPORT`);
every state change is limited to `SUPER_ADMIN`/`ADMIN`, throttled and audited. Members only reach
the read-only `/api/v1/distributions/me/entitlements` endpoints, which never expose another
member's record (404, not 403) and offer no write path.

### API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/accounting/admin/projects` | Super Admin/Admin | Create a `DRAFT` project |
| `GET` | `/api/v1/accounting/admin/projects` | Admin/Support | List projects (`status`, `category`, `currency`, `page`, `limit`) |
| `GET` | `/api/v1/accounting/admin/projects/:reference` | Admin/Support | Retrieve a project |
| `PATCH` | `/api/v1/accounting/admin/projects/:reference` | Super Admin/Admin | Update permitted metadata (name, description, location) |
| `POST` | `/api/v1/accounting/admin/projects/:reference/status` | Super Admin/Admin | Change project status (validated transitions, optional reason) |
| `POST` | `/api/v1/accounting/admin/allocations` | Super Admin/Admin | Allocate a full approved investment (`investmentReference`, `projectReference`, `allocationDate`, optional `idempotencyKey`) |
| `GET` | `/api/v1/accounting/admin/allocations` | Admin/Support | List allocations (`project`, `investment`, `member`, `page`, `limit`) |
| `GET` | `/api/v1/accounting/admin/allocations/investment/:investmentReference/history` | Admin/Support | Allocation history for an investment |
| `GET` | `/api/v1/accounting/admin/allocations/:reference` | Admin/Support | Retrieve an allocation |
| `POST` | `/api/v1/accounting/admin/entries` | Super Admin/Admin | Record a `PENDING` financial entry |
| `GET` | `/api/v1/accounting/admin/entries` | Admin/Support | List financial entries (`project`, `period`, `entryType`, `status`) |
| `GET` | `/api/v1/accounting/admin/entries/:reference` | Admin/Support | Retrieve a financial entry |
| `POST` | `/api/v1/accounting/admin/entries/:reference/approve` | Super Admin/Admin | Approve a `PENDING` entry (idempotent) |
| `POST` | `/api/v1/accounting/admin/entries/:reference/reject` | Super Admin/Admin | Reject a `PENDING` entry with a mandatory reason |
| `POST` | `/api/v1/accounting/admin/entries/:reference/compensate` | Super Admin/Admin | Record a compensating `ADJUSTMENT` in an open period |
| `POST` | `/api/v1/accounting/admin/periods` | Super Admin/Admin | Create a quarterly period (`year`, `quarter`) |
| `GET` | `/api/v1/accounting/admin/periods` | Admin/Support | List periods (`year`, `status`) |
| `GET` | `/api/v1/accounting/admin/periods/:reference` | Admin/Support | Retrieve a period |
| `POST` | `/api/v1/accounting/admin/periods/:reference/open` | Super Admin/Admin | Open a `DRAFT` period |
| `POST` | `/api/v1/accounting/admin/periods/:reference/submit` | Super Admin/Admin | Submit an `OPEN` period for review |
| `POST` | `/api/v1/accounting/admin/periods/:reference/close` | Super Admin/Admin | Close a period (immutable afterwards) |
| `POST` | `/api/v1/accounting/admin/performance/calculate` | Super Admin/Admin | Calculate project performance for a period (new versioned snapshot) |
| `GET` | `/api/v1/accounting/admin/performance` | Admin/Support | List snapshots (`project`, `period`) |
| `GET` | `/api/v1/accounting/admin/performance/compare` | Admin/Support | Compare two snapshots of the same project and period (`from`, `to`) |
| `GET` | `/api/v1/accounting/admin/performance/:reference` | Admin/Support | Retrieve a snapshot |
| `POST` | `/api/v1/accounting/admin/policies` | Super Admin/Admin | Create a `DRAFT` distribution policy version |
| `GET` | `/api/v1/accounting/admin/policies` | Admin/Support | List policy versions (`status`, `currency`) |
| `GET` | `/api/v1/accounting/admin/policies/:version` | Admin/Support | Retrieve a policy version |
| `POST` | `/api/v1/accounting/admin/policies/:version/approve` | Super Admin/Admin | Approve a valid `DRAFT` policy |
| `POST` | `/api/v1/accounting/admin/policies/:version/activate` | Super Admin/Admin | Activate an `APPROVED` policy (one active per currency) |
| `POST` | `/api/v1/accounting/admin/policies/:version/deactivate` | Super Admin/Admin | Deactivate a policy (terminal) |
| `POST` | `/api/v1/accounting/admin/batches` | Super Admin/Admin | Create a `DRAFT` batch for a project, period, snapshot and policy version |
| `GET` | `/api/v1/accounting/admin/batches` | Admin/Support | List batches (`project`, `period`, `status`, `policyVersion`) |
| `GET` | `/api/v1/accounting/admin/batches/:reference` | Admin/Support | Retrieve a batch (including its allocation plan) |
| `GET` | `/api/v1/accounting/admin/batches/:reference/entitlements` | Admin/Support | List entitlements for a batch |
| `POST` | `/api/v1/accounting/admin/batches/:reference/calculate` | Super Admin/Admin | Calculate the batch plan |
| `POST` | `/api/v1/accounting/admin/batches/:reference/submit` | Super Admin/Admin | Submit a `CALCULATED` batch for review |
| `POST` | `/api/v1/accounting/admin/batches/:reference/approve` | Super Admin/Admin | Approve a batch (idempotent, atomic entitlements and optional wallet credits) |
| `POST` | `/api/v1/accounting/admin/batches/:reference/cancel` | Super Admin/Admin | Cancel an unapproved batch with a mandatory reason |
| `GET` | `/api/v1/accounting/admin/entitlements` | Admin/Support | List entitlements (`member`, `project`, `period`, `batch`, `status`, `currency`) |
| `GET` | `/api/v1/accounting/admin/entitlements/:reference` | Admin/Support | Retrieve an entitlement |
| `POST` | `/api/v1/accounting/admin/entitlements/:reference/credit` | Super Admin/Admin | Credit an `APPROVED` entitlement for `MANUAL_ADMIN_CREDIT` policies (idempotent) |
| `GET` | `/api/v1/accounting/admin/reconciliation/project` | Admin/Support | Read-only project reconciliation report |
| `GET` | `/api/v1/accounting/admin/reconciliation/period` | Admin/Support | Read-only period reconciliation report |
| `GET` | `/api/v1/accounting/admin/reconciliation/distribution` | Admin/Support | Read-only distribution reconciliation report |
| `GET` | `/api/v1/accounting/admin/reconciliation/wallet` | Admin/Support | Read-only distribution wallet credit and payout settlement report |
| `GET` | `/api/v1/distributions/me/entitlements` | Member | Own approved distribution entitlements (`period`, `project`) |
| `GET` | `/api/v1/distributions/me/entitlements/period/:period` | Member | Own entitlements for a period |
| `GET` | `/api/v1/distributions/me/entitlements/project/:project` | Member | Own entitlement history by project |
| `GET` | `/api/v1/distributions/me/entitlements/:reference` | Member | Retrieve one of own entitlements (404 for other members) |

### Deferred business rules

Intentionally not implemented in this phase: allocation methods other than
`PRO_RATA_ORIGINAL_AMOUNT` (`TIME_WEIGHTED_CAPITAL`, `AVERAGE_ELIGIBLE_CAPITAL`,
`PROJECT_PARTICIPATION_UNITS`) and policy terms for `minHoldingDays`/`eligiblePackages` beyond
recording them, partial or splitting allocations (rejected until an approved allocation policy
defines them), automatic classification of bank/rental statements into financial entries, tax and
depreciation calculations, unrealized asset valuation, automatic distribution approval (a human
`UNDER_REVIEW → APPROVED` step is always required), bank payout providers or instant settlement of
distributions, multi-currency project allocations and any recalculation of a closed period other
than via compensating entries in an open period.

---

## Phase 9 — Richkris Global Elite

Richkris Global Elite is a **construction-focused investment offering that is fully
independent of the Property/Land Network**. It has its own collections, DTOs, services,
endpoints, lifecycles and audit events. Phase 9 implements only the foundation: **no Global
Elite financial logic is active** (see below).

### Architecture

- `src/global-elite/` — self-contained `GlobalEliteModule`, imported by `AppModule`. It imports
  only `AuditModule` and `MongooseModule`; it does **not** import wallets, commissions,
  payments, Phase 8 accounting or network modules.
- Reused, not duplicated: global `JwtAuthGuard` + `RolesGuard` (`@Roles(...)`), `AppException`
  envelope, global `ValidationPipe` (whitelist + forbidNonWhitelisted), `AuditService`,
  `CurrentMember`, Swagger decorators, paging response shape and the unambiguous-alphabet
  reference convention.
- Global Elite uses **`GE`-prefixed references** (`GEP` project, `GEA` application, `GED`
  document, `GER` progress report) so they can never collide with Phase 8 `PJ`/`IA`/`FE` codes,
  member ids (`RK…`) or network codes.
- Global Elite records reference members by their **public `memberId`** (`RK…`); no internal
  ObjectId is stored or returned.

### Collections and indexes

| Collection | Purpose | Notable indexes |
| --- | --- | --- |
| `global_elite_projects` | Construction project (never deleted; lifecycle + publication flag) | unique `reference`, `{status, createdAt}`, `{published, status}`, `constructionCategory` |
| `global_elite_applications` | Member investor application (amount boundary only) | unique `reference`, `{memberId, createdAt}`, `{projectReference, status}`, `{memberId, status}` |
| `global_elite_documents` | Document metadata + storage reference (never file bytes) | unique `reference`, `{projectReference, version}`, unique `{projectReference, documentType, version}`, `{projectReference, publicationStatus, accessClassification}` |
| `global_elite_progress_reports` | Construction progress reports (versioned, immutable once published) | unique `reference`, unique `{projectReference, version}`, `{projectReference, status, reportingDate}` |

### Relationships

`GlobalEliteProject.reference` ← `GlobalEliteApplication.projectReference`,
`GlobalEliteDocument.projectReference`, `GlobalEliteProgressReport.projectReference`.
`GlobalEliteApplication.memberId` ← `Member.memberId`. `GlobalEliteProject.documentReferences`
aggregates attached `GlobalEliteDocument.reference` values.

### Project lifecycle

Statuses: `DRAFT → UNDER_REVIEW → APPROVED → OPEN_FOR_APPLICATIONS → IN_PROGRESS → COMPLETED`,
plus `ON_HOLD`, `CANCELLED`. Transitions are validated against an explicit transition table and
every transition is appended to `statusHistory` (`from`, `to`, `at`, `by`, `reason`).

- **Approving a project never opens it for applications**: `APPROVED → OPEN_FOR_APPLICATIONS`
  is a separate administrative action.
- `COMPLETED` and `CANCELLED` are terminal.
- Publication (`published`, `publishedAt`, `publishedBy`) is an **independent** administrative
  flag set through `POST /global-elite/admin/projects/:reference/publication`. A published
  project is discoverable by members; an unpublished project is invisible (404).
- `CANCELLED` projects are never visible to members even when published.
- Projects carry `internalNotes` (administrative-only, never returned to members) and
  `imageReferences` (safe storage references only).

### Application lifecycle

Statuses: `DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED | REJECTED`, plus `WITHDRAWN` (member
action allowed from `DRAFT`, `SUBMITTED`, `UNDER_REVIEW`). `APPROVED`, `REJECTED` and
`WITHDRAWN` are terminal.

| Rule | Behaviour |
| --- | --- |
| Amount boundary | Requested amount is submitted in major units (whole USD) and stored as integer minor units; must be within **$1,000 – $100,000,000 USD** (`GLOBAL_ELITE_AMOUNT_OUT_OF_RANGE` otherwise). This is a **validation boundary only** — not capacity, allocation or investment confirmation |
| Currency | Only `USD` is accepted (`GLOBAL_ELITE_CURRENCY_UNSUPPORTED` for anything else) |
| Project gate | A member may only apply to a project that is **published and `OPEN_FOR_APPLICATIONS`** (404 for unknown/unpublished, 409 when not open) |
| Editing | Only `DRAFT` applications can be edited (amount and notes); anything else is 409 |
| Duplicate applications | Allowed — each submission is a distinct application record with its own reference |
| Review | Administrators must move `SUBMITTED → UNDER_REVIEW` first (`start-review`), then `review` with `decision: APPROVED | REJECTED`; a rejection reason is mandatory (`GLOBAL_ELITE_REJECTION_REASON_REQUIRED`) |
| Timestamps | `submittedAt`, `reviewedBy`, `reviewedAt`, `approvedAt`, `rejectedAt`, `withdrawnAt` are recorded; every transition is in `statusHistory` |
| Approval is not investment | Approval records an administrative decision only. It creates **no** contribution, ownership, wallet credit or distribution |

### Authorization rules

| Surface | Roles |
| --- | --- |
| `GET /global-elite/admin/**` | `SUPER_ADMIN`, `ADMIN`, `SUPPORT` (read-only) |
| Every state-changing admin route | `SUPER_ADMIN`, `ADMIN` only (`MEMBER_MANAGEMENT_ROLES`), throttled and audited |
| `/global-elite/**` member routes | Any authenticated member; results are scoped to the caller |

Member data isolation is enforced in the query, not the client: own-application lookups filter
on `memberId` and return **404** (not 403) for another member's application. Members cannot
widen their scope through query parameters (`member` filter is ignored on `/applications/me`).

### Document access rules

Documents are stored as **metadata + `storageReference`** (a pointer into the existing storage
architecture); no file bytes are written to MongoDB. Each document has `documentType`,
`projectReference`, `version` (auto-incremented per project/type), `uploadedBy`, `uploadedAt`,
`publicationStatus`, `accessClassification` and optional `supersedesReference`.

| Classification | Member visibility |
| --- | --- |
| `PUBLIC` | Any authenticated member, once the document is `PUBLISHED` and the project is published |
| `INVESTOR_ONLY` | Only members with an **APPROVED** application for that project |
| `ADMIN_ONLY` | Never returned by any member endpoint |

- Unpublished documents are never returned to members, even for public projects.
- Restricted documents return **404** (same as a missing document) so their existence is not leaked.
- `storageReference` values are validated (no dot-segments, no leading slash) — traversal-style
  references are rejected at validation.
- Publishing a document whose `supersedesReference` points at an earlier published document marks
  the earlier one `SUPERSEDED` (read-only history). `SUPERSEDED` documents cannot be edited or
  withdrawn (`GLOBAL_ELITE_DOCUMENT_IMMUTABLE`).
- `supersedesReference` must belong to the same project.

### Progress reporting workflow

Statuses: `DRAFT → PUBLISHED`, plus `WITHDRAWN`; `SUPERSEDED` records the previous version of a
corrected report. Version is auto-incremented per project.

| Rule | Behaviour |
| --- | --- |
| Drafts | Editable (`PATCH`), publishable, withdrawable |
| Published | **Immutable**: edits are rejected with 409. Corrections use `POST .../corrections`, which creates a **new DRAFT version** with `supersedesReference` pointing at the published report; publishing that version marks the original `SUPERSEDED` |
| History | The original published report keeps its content and is never overwritten |
| Member visibility | Members only see `PUBLISHED` reports of **published** projects; drafts and withdrawn reports are invisible (404) and `createdBy` is omitted from member responses |
| Content | Reports record `reportingDate`, optional `reportingPeriod`, `progressDescription`, `projectStatusAtReport`, `milestones` (name/completed/completedAt/notes), `documentReferences`, `imageReferences` |

### API

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/global-elite/admin/projects` | Super Admin/Admin | Create a `DRAFT`, unpublished project |
| `GET` | `/api/v1/global-elite/admin/projects` | Admin/Support | List projects (`status`, `constructionCategory`, `published`) |
| `GET` | `/api/v1/global-elite/admin/projects/:reference` | Admin/Support | Retrieve a project (includes `internalNotes`) |
| `PATCH` | `/api/v1/global-elite/admin/projects/:reference` | Super Admin/Admin | Update project information |
| `POST` | `/api/v1/global-elite/admin/projects/:reference/status` | Super Admin/Admin | Change lifecycle status (validated transition) |
| `POST` | `/api/v1/global-elite/admin/projects/:reference/publication` | Super Admin/Admin | Publish/unpublish the project information |
| `GET` | `/api/v1/global-elite/admin/applications` | Admin/Support | List applications (`status`, `project`, `member`) |
| `GET` | `/api/v1/global-elite/admin/applications/:reference` | Admin/Support | Retrieve an application with review information |
| `PATCH` | `/api/v1/global-elite/admin/applications/:reference/review-notes` | Super Admin/Admin | Update administrative review notes |
| `POST` | `/api/v1/global-elite/admin/applications/:reference/start-review` | Super Admin/Admin | `SUBMITTED → UNDER_REVIEW` |
| `POST` | `/api/v1/global-elite/admin/applications/:reference/review` | Super Admin/Admin | Approve or reject an application under review |
| `POST` | `/api/v1/global-elite/admin/documents` | Super Admin/Admin | Register document metadata |
| `GET` | `/api/v1/global-elite/admin/documents` | Admin/Support | List document metadata |
| `GET` | `/api/v1/global-elite/admin/documents/:reference` | Admin/Support | Retrieve document metadata |
| `PATCH` | `/api/v1/global-elite/admin/documents/:reference` | Super Admin/Admin | Update metadata or access classification |
| `POST` | `/api/v1/global-elite/admin/documents/:reference/publish` | Super Admin/Admin | Publish a `DRAFT` document (supersedes the previous version) |
| `POST` | `/api/v1/global-elite/admin/documents/:reference/withdraw` | Super Admin/Admin | Withdraw with a mandatory reason |
| `POST` | `/api/v1/global-elite/admin/progress-reports` | Super Admin/Admin | Create a `DRAFT` progress report |
| `GET` | `/api/v1/global-elite/admin/progress-reports` | Admin/Support | List progress reports |
| `GET` | `/api/v1/global-elite/admin/progress-reports/:reference` | Admin/Support | Retrieve a progress report |
| `PATCH` | `/api/v1/global-elite/admin/progress-reports/:reference` | Super Admin/Admin | Edit a `DRAFT` report |
| `POST` | `/api/v1/global-elite/admin/progress-reports/:reference/publish` | Super Admin/Admin | Publish a `DRAFT` report |
| `POST` | `/api/v1/global-elite/admin/progress-reports/:reference/corrections` | Super Admin/Admin | Create a new `DRAFT` version correcting a published report |
| `POST` | `/api/v1/global-elite/admin/progress-reports/:reference/withdraw` | Super Admin/Admin | Withdraw with a mandatory reason |
| `GET` | `/api/v1/global-elite/projects` | Member | List published projects (`constructionCategory`, `page`, `limit`) |
| `GET` | `/api/v1/global-elite/projects/:reference` | Member | Retrieve a published project (no internal notes) |
| `GET` | `/api/v1/global-elite/projects/:reference/documents` | Member | List documents the caller may access |
| `GET` | `/api/v1/global-elite/projects/:reference/documents/:document` | Member | Retrieve an authorized published document |
| `GET` | `/api/v1/global-elite/projects/:reference/progress-reports` | Member | List published progress reports |
| `GET` | `/api/v1/global-elite/projects/:reference/progress-reports/:report` | Member | Retrieve a published progress report |
| `POST` | `/api/v1/global-elite/applications` | Member | Create a `DRAFT` application (amount boundary validated) |
| `GET` | `/api/v1/global-elite/applications/me` | Member | List own applications (`status`, `project`) |
| `GET` | `/api/v1/global-elite/applications/me/:reference` | Member | Retrieve one of own applications (404 for others) |
| `PATCH` | `/api/v1/global-elite/applications/me/:reference` | Member | Edit own `DRAFT` application |
| `POST` | `/api/v1/global-elite/applications/me/:reference/submit` | Member | Submit own `DRAFT` application |
| `POST` | `/api/v1/global-elite/applications/me/:reference/withdraw` | Member | Withdraw an own undecided application |

### Audit events

Every administrative state change emits an `AuditService` record with the actor member id and
role: `global_elite.project.created`, `.updated`, `.status.changed`, `.published`, `.unpublished`,
`global_elite.application.created`, `.updated`, `.status.changed`, `.review_notes.updated`,
`global_elite.document.uploaded`, `.updated`, `.published`, `.withdrawn`,
`global_elite.progress_report.created`, `.updated`, `.published`, `.correction_created`,
`.withdrawn`.

### Financial features intentionally disabled

**No Global Elite financial logic is implemented or activated.** Specifically:

- No contribution acceptance, payment initiation or investment confirmation.
- No ownership, equity, debt, profit-sharing or participation-unit allocation.
- No funding target, capacity, contribution schedule or project funding model.
- No profit, return, yield or distribution calculation of any kind.
- No wallet credit, payout, commission, referral or sponsor-genealogy interaction.
- No interaction with Phase 5 investment packages, Phase 6 commissions, Phase 7 wallet/rewards or
  Phase 8 project accounting — Global Elite uses separate collections and `GEA`/`GEP`/`GED`/`GER`
  references, and the isolation E2E test asserts that zero wallet, commission and sponsor-link
  records are created by a full Global Elite flow.

Any future contribution model must be designed and approved separately before it is added; no
placeholder financial code exists that could be switched on by configuration.

### Unresolved business decisions required before financial activation

1. Project ownership structure and the legal vehicle for each project.
2. Whether investor participation is equity, debt, profit-sharing or another structure, and what contractual rights attach to an approved application.
3. Contribution schedules and how/when an approved application becomes a recorded contribution.
4. Project funding targets, capacity and oversubscription rules.
5. How investor returns are calculated (basis, timing, measurement period).
6. Distribution frequency and the allocation formula.
7. Treatment of project losses, delays, cost overruns and cancellations.
8. Withdrawal, exit and transfer rules for investors.
9. Fees, deductions and reserves applied to Global Elite projects.
10. Which document types carry contractual weight and the approval/signature workflow.
11. Whether investor-only documents require a signed acknowledgement.

### Testing

- Unit: `src/global-elite/enums/global-elite.enum.spec.ts` (amount boundary constants, project
  and application transition tables, terminal states) and
  `src/global-elite/util/global-elite-reference.util.spec.ts` (reference format, uniqueness, no
  Phase 8 prefixes).
- E2E: `test/global-elite.e2e-spec.ts` (20 tests, MongoDB replica set via
  `MongoMemoryReplSet`) covers RBAC, project validation and lifecycle, publication gating,
  application amount/currency/malformed input validation, the full review lifecycle, rejection
  reasons, draft editing/withdrawal/duplicates, member isolation, document access
  classification, document versioning/supersede history, progress report immutability and
  correction versioning, audit records, unpublished project/report invisibility, and isolation
  from wallets, commissions, sponsor genealogy and Phase 8 accounting.

## Phase 10.2 — financial audit trail and schema-level immutability

### Collections and indexes

| Collection | Role |
|---|---|
| `financial_audit_events` | Append-only financial audit trail (one document per audited financial action) |

`financial_audit_events` indexes: unique `reference`, entity timeline
(`entityType, entityReference, occurredAt desc, _id desc`), actor timeline
(`actorMemberId, occurredAt desc, _id desc`), module/event recency
(`module, eventType, occurredAt desc`), global recency (`occurredAt desc, _id desc`) and a
partial `correlationId` index.

### Audit event model

Each event stores the public `reference` (`AU…`), `module`, `entityType` /
`entityReference` (never internal ObjectIds), `eventType`, `outcome`
(`SUCCESS`/`FAILURE`), an actor (`MEMBER` with `actorMemberId`/`actorRole`, or
`SYSTEM` with `actorService`), `occurredAt`, `correlationId` (the request id),
`sourceReference` (idempotency key or settlement reference), redacted
`previousState`/`newState`, `reason`, `relatedReferences` and redacted
`metadata`.

Persistence goes through `AuditService.recordFinancial(event, { session? })`.
The existing `AuditService.record()` log-only call sites are unchanged; the
financial services additionally persist a structured event. When a `session` is
passed the audit write is part of the business transaction (a rollback removes
both). Outside a transaction a persistence failure is logged and swallowed so
an already-committed business change is never reported as failed.

The request id is bound to the async call scope by `RequestIdInterceptor`, so
events persisted deep in a call stack carry the same `correlationId`.

### Redaction and immutability

- `src/audit/audit-redaction.util.ts` replaces any credential-like key
  (password, secret, token, hash, otp, pin, cvv, iban, card/account number, …)
  with `[redacted]` at every nesting level, truncates long strings and bounds depth.
- `src/common/persistence/immutability.util.ts` registers Mongoose pre-hooks
  that reject `updateOne`, `updateMany`, `findOneAndUpdate`, `replaceOne`,
  `findOneAndReplace`, `deleteOne`, `deleteMany`, `findOneAndDelete`,
  `findOneAndRemove`, `remove`, `bulkWrite` and `save` on existing documents with
  `IMMUTABLE_RECORD`. It is applied to `wallet_transactions`, `rewards_transactions`,
  `payment_events`, `commission_events`, `project_financial_entries`,
  `project_performance_snapshots` and `financial_audit_events`. Collections with a
  controlled lifecycle whitelist only those fields via `transitionFields`:
  `payment_events` (`paymentRef`, `outcome`, `outcomeReason`) and
  `project_financial_entries` (`status`, `approvedBy`, `approvedAt`,
  `rejectionReason`); only `$set`/`$unset` of those paths is permitted. Two
  non-business writes Mongoose itself adds are tolerated: `updatedAt` (from
  `timestamps: true`) and paths offered only through `$setOnInsert`, which can
  never touch an existing document.
- The hooks are declared with zero parameters on purpose. Mongoose's hook engine
  (Kareem) treats any hook that declares parameters as callback-style and passes
  `next` as the first argument, so a hook that returns without calling `next()`
  would hang the query indefinitely. A zero-arity hook runs synchronously and
  reads the update document from `this.getUpdate()`.
- The guard runs inside Mongoose and is bypassed by a client connected directly
  to MongoDB. Database-level enforcement therefore requires a least-privileged
  MongoDB user without `update`/`remove` on the protected collections (plus
  Atlas/Enterprise audit logging). In `NODE_ENV=test` deletes are allowed so E2E
  suites can reset collections; updates remain blocked.

### Correction and reversal verification

Corrections are recorded as *new* documents: ledger reversals / compensating
entries (`wallet.transaction.reversal`, …), `CommissionReversal`, compensating
project financial entries (`compensatingForReference`), distribution batch
cancellation and Global Elite progress-report versioning. Because the original
records are immutable, the trail always shows both the original and the
compensating record.

### Administrative API (read-only)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/v1/audit/admin/events` | Paginated event list (newest first). Filters: `module`, `entityType`, `entityReference`, `eventType`, `actorMemberId`, `outcome`, `correlationId`, `from`, `to`, `page`, `limit` (max 100). `from`/`to` span is capped at 366 days and must be ordered |
| `GET` | `/api/v1/audit/admin/entities/:entityType/:entityReference` | Entity audit timeline plus `eventCount`, `hasCompensatingEvent`, latest event type/time; `404 AUDIT_ENTITY_NOT_FOUND` when the entity has no events |

Both require an administrative role (`ADMINISTRATIVE_ROLES`). There is no write
endpoint: audit records are produced only by the financial services.

### Testing

- Unit: `src/audit/audit-redaction.util.spec.ts` (nested/array redaction, bounds,
  truncation) and `src/common/persistence/immutability.util.spec.ts` (policy,
  whitelisted transitions, unsafe operators, hook wiring).
- E2E: `test/audit-trail.e2e-spec.ts` covers persistence with correlation ids,
  ledger-append auditing, payment lifecycle auditing, schema-level rejection of
  updates, RBAC, filter validation and pagination, the entity timeline with
  compensating-event verification, credential redaction and audit-failure
  isolation.

## Phase 10.3 — remaining MEDIUM remediation (M-2, M-4, M-7, M-8)

Controlled remediation of the four remaining MEDIUM findings from
`PHASE_10_PRODUCTION_READINESS_AUDIT.md` §11. No financial rule, commission rate,
generation rule, distribution formula, authentication behaviour or payment-provider
architecture was changed; the Phase 10.1 (H-1/H-2/H-3) and Phase 10.2 (audit trail,
schema-level immutability) work is untouched.

### M-2 — index bootstrap (`npm run db:indexes`)

- **Original risk:** `MONGODB_AUTO_INDEX` defaults to `true`; setting it to `false` in
  production would silently leave the schema-declared indexes — including the unique
  indexes that are the concurrency and idempotency guarantees — uncreated.
- **Correction:** `src/database/index-bootstrap.util.ts` (`bootstrapIndexes`) + CLI
  `src/database/bootstrap-indexes.ts` (`npm run db:indexes`). The command opens an
  application context and, for every registered Mongoose model with declared indexes,
  calls `Model.createIndexes()` (one `createIndex` per schema index).
  **Non-destructive by construction:** it never calls `syncIndexes()`, `dropIndex` or
  `dropIndexes`, never drops data, and is idempotent. All models are attempted; any
  failure is collected and reported as `IndexBootstrapError` with the process exiting
  non-zero so a deployment fails loudly.
- **Deployment procedure (production, when `MONGODB_AUTO_INDEX=false`):**
  1. deploy/upgrade the schema code;
  2. run `npm run db:indexes` as a one-off release job against the target database (it
     creates collections implicitly; the account needs `createIndex` on the application
     database collections);
  3. start the API instances. Index builds on large collections can take time and hold
     resources — run during a low-traffic window with a generous job timeout.
  Leaving `MONGODB_AUTO_INDEX=true` (the unchanged default) remains supported; the
  bootstrap is then a harmless idempotent ensure.
- **Application vs database vs operations:** the index definitions live in the
  application schemas; creating them requires `createIndex`, a database-administration
  permission the runtime role may not hold. The release/migration account is therefore
  distinct from the least-privileged runtime account (no `update`/`remove`/`drop` on the
  protected financial collections).
- **Tests:** unit `src/database/index-bootstrap.util.spec.ts`; E2E
  `test/index-bootstrap.e2e-spec.ts` (boots with `MONGODB_AUTO_INDEX=false`, proves the
  unique indexes are absent, runs the bootstrap, proves the unique constraint now rejects
  a duplicate, and proves an operator-created index survives repeated runs).

### M-4 — streamed reconciliation scans

- **Original risk:** `accounting/reconciliation.service.ts` loaded whole collections with
  `find({})` (projects, batches, entitlements, payouts) — memory and latency grew with
  collection size.
- **Correction:** every whole-collection read now streams a Mongoose cursor in bounded
  batches (`RECONCILIATION_BATCH_SIZE = 200`, helper
  `src/common/persistence/cursor-stream.util.ts`) with a field projection, keeping only
  compact cross-reference views in memory. Per-project / per-period / per-batch filtered
  reads are unchanged. Semantics and issue codes are unchanged.
- **Interrupted scans (same contract as H-3 wallet reconciliation):** if any scan fails
  mid-way the report is marked `truncated: true` with a machine-readable
  `interruptionReason` (e.g. `ENTITLEMENT_SCAN_INTERRUPTED:Error`), `ok` is `false`, and
  cross-record findings are never asserted from an incomplete scan.
  `ReconciliationReportDto` gained the additive fields `truncated` and
  `processedBatches` plus optional `interruptionReason`; existing fields are unchanged.
- **Tests:** unit `src/accounting/reconciliation.service.spec.ts` (cursor streaming, clean
  reports, mismatch detection, interruption reporting); the existing E2E reconciliation
  scenarios in `test/accounting.e2e-spec.ts` pass unchanged.

### M-7 — readiness probe and graceful-shutdown smoke test

- **Original risk:** one combined health endpoint; no dedicated readiness probe for a load
  balancer, and shutdown relied on Nest's default without a verification test.
- **Correction:** `GET /api/v1/health/ready` returns 200 `{status:'ready', database}` only
  while the MongoDB connection is connected and 503 `NOT_READY` (standard error envelope)
  otherwise. `GET /api/v1/health` is unchanged (liveness + dependency snapshot). No
  credentials or URI are exposed. Shutdown still relies on `app.enableShutdownHooks()` in
  `main.ts` plus Nest's Mongoose module (`onApplicationShutdown` closes the connection);
  `test/shutdown.e2e-spec.ts` is the smoke test proving `app.close()` resolves promptly
  and leaves the connection closed.
- **Tests:** unit `src/health/health.service.spec.ts` (`getReadiness`); E2E
  `test/health.e2e-spec.ts` (503 when disconnected, 200 when connected) and
  `test/shutdown.e2e-spec.ts`.
- **Operations:** point the orchestrator/load-balancer readiness probe at
  `/api/v1/health/ready`; keep liveness on `/api/v1/health`.

### M-8 — error-monitoring hook

- **Original risk:** no APM/error-monitoring integration point; pino stdout was the only
  sink.
- **Correction:** `src/common/monitoring/monitoring.service.ts` + `MonitoringModule`
  (global). `AllExceptionsFilter` reports every **5xx** response to `MonitoringService`
  (4xx client errors are never reported). The service always emits one structured log
  record (`monitoring: true`, code, status, error name/message, path, method, request id,
  timestamp) — the single-line JSON on stdout that the platform log collector ships — and
  fans the event out to any adapter registered via the multi-provider token
  `ERROR_MONITORING_SINKS`. Connection strings are redacted from error messages, messages
  are truncated, and a failing adapter is isolated so it can never break error handling.
- **Deployment/operations:** wire stdout → collector (Docker/CloudWatch/Datadog agent
  etc.) and optionally register an APM/Sentry adapter implementing `ErrorMonitoringSink`;
  no third-party SDK was added to the application.
- **Tests:** unit `src/common/monitoring/monitoring.service.spec.ts` and the monitoring
  cases in `src/common/filters/all-exceptions.filter.spec.ts`.

### Residual items after Phase 10.3

MEDIUM M-2, M-4, M-7 and M-8 are closed at the application layer and covered by tests.
Operational steps still required before go-live: run `npm run db:indexes` when
`MONGODB_AUTO_INDEX=false`; point probes at `/health/ready`; ship stdout logs to a collector
and register an APM adapter; apply the least-privileged MongoDB role. LOW items L-1–L-5
remain open and were intentionally not addressed in this phase.

## Phase 10.4 — remaining LOW remediation (L-1 to L-5)

Final code-remediation stage of Phase 10. No financial rule, commission rate, generation
rule, distribution formula, authentication behaviour or payment-provider architecture was
changed; no runtime dependency was added (no Redis, no BullMQ, no gateway, no APM SDK) and
no Phase 10.1–10.3 control was weakened.

| ID | Finding | What was actually wrong | Correction | Residual / operational |
|---|---|---|---|---|
| L-1 | stdout JSON not append-guarded for log rotation | Production logger already writes one JSON object per line to **stdout** and never opens a file — the "append guard" is unnecessary in-process; what was missing was the documented contract and the rotation/collection requirement | Locked the contract with `logger.config.spec.ts` (production has no `transport`/file destination; redaction; health excluded; request-id reuse) and documented rotation/collection in the runbook | **Operational:** container log driver `max-size`/`max-file` or a collector must be configured by the deployment owner |
| L-2 | no `@Throttle` on the `@Public()` webhook route | The route only rode the global 120/min limiter | `@Throttle({ default: { limit: 30, ttl: 60_000 } })` on `POST /payments/webhooks/:provider` (per client IP, applied before the adapter runs); `test/webhook-throttle.e2e-spec.ts` proves requests 1–30 reach the handler and the 31st is `429` without affecting other routes | Still process-local like the rest of the throttler (shared edge/WAF limiter is the production control) |
| L-3 | `@Public()` health endpoint reports database state | Accepted risk — a load balancer cannot authenticate, and the payload already contains only status data | No behaviour change; `test/health.e2e-spec.ts` now asserts the **exact allow-list** of public fields on both `/health` and `/health/ready` and the absence of URIs/credentials/secrets | Accepted; probes must stay unauthenticated |
| L-4 | no backup/restore or DR runbook in the repo | Documentation gap only — nothing in code blocks backups | Added `docs/RUNBOOK.md`: deployment topology, DB roles, release + index bootstrap, probes, logging/rotation, backup, restore, replica-set failover, monitoring, scheduled reconciliation, pre-go-live checklist | **Operational:** schedules, off-host copies and at least one rehearsed restore remain to be executed — the runbook documents the procedure, it does not claim it was performed |
| L-5 | README drift (Phase 1 "no transactions", stale phase list, duplicated/garbled lines) | Earlier phases appended sections without correcting the Phase 1-era statements | Fixed the intro phase list, the transaction bullet in §MongoDB setup, marked §Phase 1 boundaries as historical, repaired the Architecture tree and the Testing section, added the webhook throttle note and the runbook link | `src/docs/documentation.spec.ts` guards the invariants so the drift cannot silently return |

### Documentation contract test

`src/docs/documentation.spec.ts` is a unit test over the repository files. It asserts that
`README.md` no longer claims transactions are a future feature, no longer says commissions
and wallets are absent, links `docs/RUNBOOK.md`, and that the runbook keeps its backup,
restore, failover, index-bootstrap, readiness-probe and log-collection sections.

### Verification

| Check | Result |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | exit 0 |
| `npm run build` | exit 0 |
| `npm test` | 35 suites, 212 tests passed (was 33 / 192) |
| `npm run test:e2e` | 20 suites, 234 tests passed (was 19 / 230) |
| `npm run test:all` | exit 0 |
| Frontend `npx tsc --noEmit` / `npm run build` | exit 0 / exit 0 (frontend untouched) |

All LOW findings are **CLOSED** at the application and documentation layer. The remaining
items are operational (log rotation/collection, backup schedule and restore rehearsal,
failover drill, least-privileged MongoDB roles, `TRUST_PROXY`, shared edge limiter) and are
listed in the runbook's pre-go-live checklist.