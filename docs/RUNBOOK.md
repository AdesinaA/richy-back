# RICHKRIS API — Operations runbook

**Scope:** deployment, database maintenance, backup/restore, disaster recovery and
monitoring for the `backend/` NestJS service. Added in Phase 10.4 (audit finding L-4).

> **Status:** this runbook documents the procedures the repository *supports*; no
> production operation (backup job, snapshot policy, failover drill, collector wiring,
> APM adapter) has been executed or verified as part of the code remediation. Each item is
> an operational action owned by whoever runs the deployment.

---

## 1. Deployment topology assumptions

| Assumption | Why it matters | Where it is enforced |
|---|---|---|
| MongoDB runs as a **replica set** (`replicaSet=…` in `MONGODB_URI`) | Every financial write uses a transaction; there is no non-transactional fallback | `payment-verification`, `wallets`, `commissions`, `accounting`, `global-elite`, `network` services |
| The API is behind a proxy that sets `X-Forwarded-For` | Client IP for throttling and `lastLoginIpHash` | `TRUST_PROXY` env var (see `.env.example` / README §Phase 10.1) |
| Throttling is **process-local** (in-memory store, no Redis) | Effective limit = `limit × instances`; use a single instance or a shared edge/WAF limiter | `app.module.ts` throttler configuration |
| Index creation is either automatic (`MONGODB_AUTO_INDEX=true`) or a release job (`npm run db:indexes`) | The unique indexes are the idempotency and concurrency guarantee | `src/database/bootstrap-indexes.ts` |
| Runtime MongoDB role is least-privileged | Financial collections must reject `update`/`remove`/`drop` at the database level where possible | see §2 |

---

## 2. Database roles

| Role | Used by | Permissions |
|---|---|---|
| `richkris-app` (runtime) | API processes | `find`, `insert`, `createIndex` (only if `MONGODB_AUTO_INDEX=true`) on the application database; **no** `dropCollection`, **no** `dropDatabase`, **no** `update`/`remove` on the protected append-only collections (`financial_audit_events`, `wallet_transactions`, `rewards_transactions`, `commission_events`, `payment_events`, `investment_events`) |
| `richkris-migrate` (release) | `npm run db:indexes`, index maintenance | `createIndex`, `listCollections`, `listIndexes` |
| `richkris-backup` | dump/restore tooling | `read` on all collections, plus restore privileges on the target instance |

Creating or verifying these roles is a **deployment task**; the repository only documents
the required shape.

---

## 3. Release procedure

1. Build and deploy the application code (schema definitions change only forward).
2. If `MONGODB_AUTO_INDEX=false`, run the index bootstrap as a one-off release job:

   ```bash
   MONGODB_URI='mongodb://…/richkris?replicaSet=rs0' npm run db:indexes
   ```

   - The command calls `Model.createIndexes()` for every model with declared indexes.
   - It is **idempotent** and **non-destructive**: it never calls `syncIndexes()`,
     `dropIndex()` or `dropIndexes()`, and never drops data.
   - Every model is attempted; failures are collected into an `IndexBootstrapError` and
     the process exits non-zero so the release fails loudly.
   - Large collections can take minutes to index — run in a low-traffic window with a
     generous job timeout.
3. Start the API instances.
4. Verify:
   - `GET /api/v1/health/ready` → `200` on every instance;
   - `GET /api/v1/health` → `"status":"ok"`;
   - one authenticated request succeeds, and its log line carries an `x-request-id`.

Rollback: redeploy the previous application build. Schema changes are additive (no field
removals or renames in Phase 10); indexes may be left in place. Never run
`syncIndexes()`/`dropIndexes()` against production to "clean up".

---

## 4. Probes

| Probe | Path | Expectation |
|---|---|---|
| Liveness | `GET /api/v1/health` | Always `200` while the process is alive; `data.status` is `ok` or `degraded` |
| Readiness | `GET /api/v1/health/ready` | `200 {status:'ready'}` only while MongoDB is connected; `503 NOT_READY` otherwise |

- Point the load balancer / orchestrator readiness probe at `/api/v1/health/ready`; on 503
  drain the instance from the pool rather than restarting it (the driver reconnects).
- Keep liveness on `/api/v1/health` so a temporary database outage does not cause a restart
  storm.
- Both probes are `@Public()` (a load balancer cannot authenticate) and return only the
  connection state, version and a timestamp — never the URI, credentials or host names.
  They are excluded from request logging.
- **Probes are not rate limited** (Phase 10.6, F-2): both routes carry
  `@SkipThrottle()`, so an orchestrator that polls every few seconds, or a probe that
  shares a NAT address with heavy client traffic, always receives a real
  `200`/`503` instead of a `429`. Every other route keeps the global limit
  (`RATE_LIMIT_TTL_MS` / `RATE_LIMIT_LIMIT`). Point the readiness probe at
  `/api/v1/health/ready` with a period well below the throttler window and treat
  only `503` as "not ready".

---

## 5. Logging and rotation (audit finding L-1)

The API writes **single-line JSON to stdout** in production (`logger.config.ts`:
no `transport`, no file destination, no in-process rotation). This is deliberate: the
process never opens log files, so an in-process append guard or logrotate is neither
needed nor correct.

Operational requirements:

- **Container runtime rotation** (when not shipping logs): cap the log file, e.g. the
  Docker `json-file` driver with `max-size=100m` and `max-file=5`, or the Kubernetes
  equivalent (`containerLogMaxSize`, `containerLogMaxFiles`).
- **Ship stdout to a collector** (CloudWatch, Datadog, Loki, Fluent Bit …). `requestId`
  (from `x-request-id`) correlates lines for one request; `monitoring: true` marks the
  structured error-monitoring records from `MonitoringService`.
- **Redaction is in-process:** `authorization`, `cookie`, `x-api-key` and `set-cookie`
  headers are censored as `[redacted]`; `MonitoringService` redacts `mongodb://` and
  `mongodb+srv://` URIs from error messages. Never add a log line that prints a
  connection string or a token.
- Retention (how long audit and request logs are kept) is a collector-side policy.
  Durable financial audit events live in MongoDB (`financial_audit_events`), not in logs.

---

## 6. Backup

Preconditions: a replica-set deployment; a `richkris-backup` role; an off-host target
(object storage or a separate host).

Recommended approach:

1. **Continuous / point-in-time (preferred):** use the managed provider's automated
   snapshots with PITR (Atlas: continuous cloud backups with oplog). Retention ≥ the
   business backup policy.
2. **Self-hosted:** a consistent logical dump taken from a **secondary** member so the
   primary is not loaded:

   ```bash
   mongodump --uri='mongodb://richkris-backup@…/richkris?replicaSet=rs0&readPreference=secondary' \
             --gzip --archive='/backups/richkris-$(date +%Y%m%dT%H%M%S).archive.gz'
   ```

   Run on a schedule (e.g. hourly incremental logical dump, daily full) and copy the
   archive off-host immediately.
3. **Physical snapshots** of the data directory are only safe together with the oplog
   range; prefer logical dumps or provider snapshots unless you can capture the whole
   replica set consistently.

Verification (mandatory, otherwise a backup is a guess):

- Every backup run must report success/failure to the same monitoring path used for API
  errors.
- Restore the latest backup into a scratch instance **on a schedule** and compare
  document counts for the key collections (`members`, `payments`, `payment_events`,
  `wallet_transactions`, `commission_events`, `investment_events`, `project_financial_entries`,
  `financial_audit_events`) against the source.
- Confirm unique indexes exist in the restored scratch instance
  (`db.<collection>.getIndexes()`); a restore that loses indexes is not a valid backup.

---

## 7. Restore

1. **Declare the incident and stop writes.** Scale the API to zero (or put it in
   maintenance) so no new transaction commits against the damaged data set.
2. **Restore into a new database/replica set first** (`richkris_restore`), never over the
   live one:

   ```bash
   mongorestore --uri='mongodb://…/richkris_restore?replicaSet=rs0' \
--gzip --archive='/backups/richkris-<timestamp>.archive.gz' \
--nsInclude='richkris.*' --nsFrom='richkris.*' --nsTo='richkris_restore.*'
   ```

`--nsInclude` is **mandatory** with an `--archive` dump (Phase 10.6, F-6): without it
`mongorestore` prints `0 document(s) restored successfully` and **still exits `0`**.
Verified against `mongorestore` 100.9.4: restoring a 3-document archive with only
`--nsFrom`/`--nsTo` left the target database empty; adding
`--nsInclude='<sourceDb>.*'` restored all 3 documents into `<db>_restore` and left the
source database untouched. `--nsFrom`/`--nsTo` only rename the namespaces that
`--nsInclude` selects, so the three options must always be used together.

Note the asymmetry: `mongorestore` accepts `--nsInclude`, `mongodump` does **not**
(it rejects the option with `unknown option "nsInclude"`); `mongodump` is scoped by the
database/collection in the `--uri` or by `--db`/`--collection`. The source database in
the archive is the one named in the dump (`richkris` below; `richkris_staging` for the
staging naming convention), never the target of the restore.

Copy the archive into the target first, or pass a path readable by the restore host.
The restore must never be pointed at the live database name — the isolation into
`<db>_restore` is what makes the rehearsal safe.

**Verify the restore before using it:**

```bash
# 1. Collections and document counts must match the source
mongosh 'mongodb://…/richkris_restore?replicaSet=rs0' --eval '
  const names = db.getCollectionNames().sort();
  printjson(names.map((n) => ({ collection: n, count: db.getCollection(n).countDocuments({}) })));
'

# 2. Every unique index must exist in the restored database
mongosh 'mongodb://…/richkris_restore?replicaSet=rs0' --eval '
  db.getCollectionNames().sort().forEach((n) => {
    const unique = db.getCollection(n).getIndexes().filter((i) => i.unique);
    if (unique.length > 0) printjson({ collection: n, uniqueIndexes: unique.map((i) => i.name) });
  });
'

# 3. Or in one step with the release job (idempotent, non-destructive)
MONGODB_URI='mongodb://…/richkris_restore?replicaSet=rs0' npm run db:indexes
```

Compare the printed counts against the source database for at least `members`,
`payments`, `payment_events`, `wallet_transactions`, `commission_events`,
`investment_events`, `project_financial_entries` and `financial_audit_events`, and
confirm the unique indexes (`uniq_email`, `uniq_memberId`, `uniq_referralCode`,
`uniq_public_payment_reference`, `uniq_provider_transaction_reference`,
`uniq_wallet_transaction_idempotency`, `uniq_financial_audit_reference`,
`uniq_provider_event`) are present. A restore that loses documents or indexes is not a
valid backup.

Tested example (staging naming convention, disposable database):

```bash
mongodump --uri='mongodb://richkris-backup@…/richkris_staging?replicaSet=rs0' \
  --gzip --archive='/backups/richkris_staging-<timestamp>.archive.gz' --db='richkris_staging'

mongorestore --uri='mongodb://richkris-backup@…/richkris_staging_restore?replicaSet=rs0' \
  --gzip --archive='/backups/richkris_staging-<timestamp>.archive.gz' \
  --nsInclude='richkris_staging.*' \
  --nsFrom='richkris_staging.*' --nsTo='richkris_staging_restore.*'
```

Once restored, the target `<db>_restore` holds exactly the source documents: recount
both databases with the commands above — the count per collection must match and the
unique index list must be identical (a logical dump that was taken without indexes still
needs `npm run db:indexes`). Never restore into the live database name: the isolation of
`<db>_restore` is what makes the rehearsal safe.

   With a provider snapshot, restore to a new cluster and point a staging API at it.
3. **Run the index bootstrap** on the restored database if indexes are missing:

   ```bash
   MONGODB_URI='mongodb://…/richkris_restore?replicaSet=rs0' npm run db:indexes
   ```

   Then verify the unique indexes exist before accepting traffic.
4. **Verify financial integrity before cutover** with the read-only reconciliation
   tools:
   - `GET /api/v1/wallets/admin/reconciliation` — ledger vs stored wallet balances
     (cursor-streamed; reports `truncated: true` + `interruptionReason` if a scan was cut
     short);
   - `GET /api/v1/payments/admin/reconciliation` — stuck payments, settled payments without
     paid membership, duplicate provider references;
- `GET /api/v1/accounting/admin/reconciliation/distribution` (also `/reconciliation/project`,
     `/reconciliation/period`, `/reconciliation/wallet`) — project financial entries vs
     distribution entitlements/batches (cursor-streamed).
5. **Cut over:** repoint `MONGODB_URI` to the restored database, restart the API, confirm
   `/api/v1/health/ready` is `200`, then re-enable traffic.
6. **Record what was lost:** the restore point is the backup timestamp; transactions after
   it must be recovered from provider records and re-applied through the documented
   admin actions (audited settlement re-drive, adjustments with mandatory reasons), never
   by editing collections directly.

The API performs **no** automatic data correction on startup: a restored database is not
repaired silently.

---

## 8. Replica-set failover

- **Automatic failover** is the normal path: when the primary becomes unavailable the
  driver discovers the new primary and the API reconnects. Expect a short period of
  errors — `/api/v1/health/ready` answers `503 NOT_READY` so the load balancer stops
  routing to the instance; liveness (`/api/v1/health`) stays `200`.
- **Verify after failover:** `GET /api/v1/health` shows `"database":{"status":"connected"}`,
  and `rs.status()` shows exactly one `PRIMARY` and healthy secondaries.
- **Planned maintenance** (e.g. index build, version upgrade): step down the primary
  (`rs.stepDown(60,…)`) and wait for the new primary before running the job; run index
  builds on a maintenance window.
- **Driver settings:** `serverSelectionTimeoutMS`, `retryAttempts` and `maxPoolSize` come
  from the environment (`MONGODB_SERVER_SELECTION_TIMEOUT_MS`, `MONGODB_RETRY_ATTEMPTS`,
  `MONGODB_MAX_POOL_SIZE`). Startup aborts if MongoDB is unreachable after the configured
  retries rather than serving in a broken state.
- **Full data loss** (corrupt replica set): follow §7 with the latest verified backup as
  the base.

---

## 9. Monitoring and alerting

- `MonitoringService` reports every **5xx** response with a `monitoring: true` log record
  (code, status, error name/message with URIs redacted, path, method, request id,
  timestamp) and forwards it to every adapter registered on the `ERROR_MONITORING_SINKS`
  token. 4xx client errors are not reported.
- Shipping stdout to a collector is sufficient to alert on 5xx volume. Registering an
  APM/Sentry adapter is optional and additive.
- Suggested alert thresholds (operational policy, not code): sustained 5xx rate,
  `NOT_READY` readiness responses, `PAYMENT_SETTLEMENT_PENDING` occurrences, and any
  reconciliation report with `ok: false` or `truncated: true`.

---

## 10. Scheduled integrity checks

| Check | Endpoint | Cadence (suggested) |
|---|---|---|
| Wallet ledger reconciliation | `GET /api/v1/wallets/admin/reconciliation` | daily, low-write window |
| Payment reconciliation | `GET /api/v1/payments/admin/reconciliation` | daily |
| Accounting/distribution reconciliation | `GET /api/v1/accounting/admin/reconciliation/distribution` (also `/project`, `/period`, `/wallet`) | weekly and after each distribution |
| Unapplied settlements pending operator action | `GET /api/v1/payments/admin/settlements` | hourly |

All are read-only and audited. Run them outside peak write windows: they stream cursors
and are not cross-collection snapshots, so a concurrent write can produce a transient
warning (covered by tests).

---

## 11. Pre-go-live checklist

- [ ] Replica set confirmed (`replicaSet=…`) in the production `MONGODB_URI`
- [ ] Least-privileged runtime role created and tested (no `drop`, no direct updates on
      protected financial collections)
- [ ] `TRUST_PROXY` set to the real proxy hop count / addresses
- [ ] Shared edge/WAF rate limiter in place, or single-instance deployment
- [ ] Index bootstrap run as a release job (or `MONGODB_AUTO_INDEX=true` accepted)
- [ ] Readiness probe wired to `/api/v1/health/ready`; liveness to `/api/v1/health`
- [ ] stdout JSON shipped to a collector; container log rotation configured
- [ ] Backup schedule running, and **one restore rehearsed** into a scratch instance with
      counts and indexes verified
- [ ] Failover drill performed
- [ ] Reconciliation endpoints scheduled; `GET /payments/admin/settlements` watched
- [ ] Alert thresholds configured
- [ ] Secrets injected by the platform (never committed); `CORS_ORIGINS` HTTPS allow-list
      set
- [ ] First administrator provisioned with `npm run bootstrap:admin` (§13) and the
      bootstrap environment variables removed from the shell/host afterwards
- [ ] `SWAGGER_ENABLED` left unset (production default is disabled, §12)

Items in this checklist are **not** satisfied by this repository; they must be completed
by the deployment owner before go-live.

---

## 12. API documentation exposure (Phase 10.6, F-1)

Swagger is **disabled by default in production** (`SWAGGER_ENABLED` unset → no
`/api/docs` and no `/api/docs-json`). Outside production it stays enabled for
convenience. Enabling it in production is a two-part, explicit decision:

```bash
SWAGGER_ENABLED=true SWAGGER_ALLOW_PRODUCTION=true   # intentional, temporary exposure
```

`SWAGGER_ENABLED=true` in production **without** `SWAGGER_ALLOW_PRODUCTION=true` is
rejected at startup by environment validation, so documentation can never be exposed
by a single stray variable. Both endpoints (`/api/docs` UI and `/api/docs-json`) follow
the same flag. Enabling Swagger does not change authentication: every administrative
route still requires a bearer token and the corresponding role.

Recommended production posture: leave Swagger off; generate the OpenAPI document from a
staging/non-production instance instead.

---

## 13. First-administrator bootstrap (Phase 10.6, F-4)

There is **no HTTP endpoint** for administrator registration. The first `SUPER_ADMIN`
is created by an operator-invoked CLI that runs with the same database credentials as
the API:

```bash
export RK_BOOTSTRAP_ADMIN_EMAIL='<operator-chosen address>'
export RK_BOOTSTRAP_ADMIN_PASSWORD='<12–128 chars, upper/lower/digit/symbol>'
export RK_BOOTSTRAP_ADMIN_FIRST_NAME='<given name>'
export RK_BOOTSTRAP_ADMIN_LAST_NAME='<family name>'
npm run bootstrap:admin
unset RK_BOOTSTRAP_ADMIN_PASSWORD RK_BOOTSTRAP_ADMIN_EMAIL \
      RK_BOOTSTRAP_ADMIN_FIRST_NAME RK_BOOTSTRAP_ADMIN_LAST_NAME
```

Behaviour:

- values are read from the **environment only** (never CLI arguments, so they do not
  appear in the process list or shell history) and are never logged;
- email, password and names are validated with the same rules as member registration;
- the account is created with the existing Argon2id hashing and member-creation code,
  then set to `SUPER_ADMIN` / `ACTIVE` / email-verified;
- the command **refuses to run if any `ADMIN` or `SUPER_ADMIN` already exists**
  (`ADMIN_ALREADY_EXISTS`, exit code 1), so a second invocation can never add another
  administrator;
- an audit event is written: `admin.bootstrap.completed` (log) and a persisted
  `admin.bootstrapped` record in `financial_audit_events` with the member reference
  only — no password, hash or token;
- failures print a short code/message (`INVALID_CONFIGURATION`, `INVALID_INPUT`,
  `ADMIN_ALREADY_EXISTS`, `BOOTSTRAP_FAILED`) and exit `1`.

Recovery: if the first administrator account is lost or must be replaced, promote
another member through the authenticated administrative API
(`PATCH /api/v1/members/:id` with `role: SUPER_ADMIN`, executed by an existing
`SUPER_ADMIN`); the CLI is intentionally not a general promotion tool. Running it
against a database that already has an administrator is a safe no-op (exit 1).

---

## 14. Malformed financial ledger rows (Phase 10.6, F-5 — intentional)

`GET /api/v1/wallets/admin/reconciliation` fails **closed**: if a `wallet_transactions`
row cannot be interpreted (missing/unknown `type`, missing amount, wrong shape), the
scan stops and the report returns `ok: false` with
`truncated: true` and `interruptionReason: LEDGER_SCAN_INTERRUPTED:<Error>` instead of a
balance comparison.

Why: a reconciliation is evidence. Summing around a row the code cannot interpret would
produce a balance that silently omits money movements, so a real discrepancy could be
reported as balanced. The same reasoning forbids skipping, repairing or deleting ledger
rows automatically — `wallet_transactions` is append-only at the database-role level and
must stay the audit of record.

Operator procedure:

1. Reproduce with the same endpoint and capture `interruptionReason` and the request id.
2. Identify the offending rows read-only with the operator account, e.g.
   `db.wallet_transactions.find({ $or: [ { type: { $nin: [ …known types… ] } }, { amountMinor: { $exists: false } } ] }).limit(20)`
   (or scan for rows with an unparseable amount). Record their `_id`s and references.
3. Corrections are **new compensating entries** produced by the documented, audited
   operations (wallet adjustment / reversal with a mandatory reason, or a re-drive of a
   settlement), never an in-place edit or deletion. Attach the offending references to
   the operation's reason/evidence so the correction is traceable to the cause.
4. Re-run the reconciliation and confirm `ok: true` and `truncated: false`.

If a row must be physically removed (only possible for a non-financial test fixture),
that is a database-operator action performed with the administrative account and
documented in the incident record.