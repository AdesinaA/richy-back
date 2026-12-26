import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (relative: string): string => readFileSync(resolve(__dirname, relative), 'utf8');

const README = read('../../README.md');
const RUNBOOK = read('../../docs/RUNBOOK.md');

/**
 * Phase 10.4 (L-5, L-1, L-3, L-4): documentation invariants. The audit found the
 * README still carrying Phase 1 statements that later phases contradict, and no
 * operations runbook. These assertions keep the corrections from silently
 * regressing and keep the logging and probe contracts documented.
 */
describe('Documentation invariants', () => {
 describe('README.md (L-5)', () => {
 it('no longer claims transactions are a future feature', () => {
 expect(README).not.toMatch(/Transactions \(future phases\)/);
 expect(README).toMatch(/Transactions:\*\* required since Phase 3/);
 });

 it('no longer lists commissions, wallets, distributions or profit as absent', () => {
 expect(README).not.toMatch(/Commissions, wallets, vouchers, quarterly distributions and/);
 expect(README).toMatch(/Phase 9 \(Richkris Global\s+Elite/);
 expect(README).toMatch(/Phase 10 \(production-readiness hardening/);
 });

 it('marks the Phase 1 boundaries section as historical', () => {
 expect(README).toMatch(/## Phase 1 boundaries\n\n> \*\*Historical note:\*\*/);
 });

 it('lists each architecture file once (no duplicated tree lines)', () => {
 expect(README.match(/database\.config\.ts/g) ?? []).toHaveLength(1);
 expect(README.match(/health\.controller\.ts/g) ?? []).toHaveLength(1);
 });

 it('documents the webhook throttle and the runbook', () => {
 expect(README).toMatch(/30 requests \/ 60 s/);
 expect(README).toMatch(/throttled to 30\/min per client/);
 expect(README).toContain('docs/RUNBOOK.md');
 expect(README).toMatch(/log collection and rotation are deployment responsibilities/i);
 });
 });

 describe('docs/RUNBOOK.md (L-4, L-1, L-3)', () => {
 it.each([
 ['release and index bootstrap', /npm run db:indexes/],
 ['liveness and readiness probes', /\/api\/v1\/health\/ready/],
 ['log collection and container rotation', /max-size=100m/],
 ['backup procedure', /## 6\. Backup\n\n[\s\S]*mongodump[\s\S]*--archive/],
 ['restore procedure', /## 7\. Restore\n\n[\s\S]*mongorestore/],
 ['replica-set failover', /## 8\. Replica-set failover\n\n[\s\S]*rs\.status\(\)/],
 ['monitoring hook', /ERROR_MONITORING_SINKS/],
 ['pre-go-live checklist', /## 11\. Pre-go-live checklist/],
 ])('documents the %s', (_label, pattern) => {
 expect(RUNBOOK).toMatch(pattern);
 });

 it('does not claim that operational steps have been executed', () => {
 expect(RUNBOOK).toMatch(/has been executed or verified/);
 expect(RUNBOOK).toMatch(/backup job, snapshot policy, failover drill/);
 expect(RUNBOOK).toMatch(/Items in this checklist are \*\*not\*\* satisfied by this repository/);
 });

 it('never contains a real connection string or credential', () => {
 expect(RUNBOOK).not.toMatch(/mongodb(\+srv)?:\/\/[^\s'"]*:[^\s'"]*@(?!…)/);
 expect(RUNBOOK).not.toMatch(/password=(?!…)/);
 });
 });

describe('Phase 10.6 documentation (F-1, F-2, F-4, F-5, F-6)', () => {
 it('documents the production Swagger policy and the explicit acknowledgement', () => {
 expect(RUNBOOK).toMatch(/## 12\. API documentation exposure/);
 expect(RUNBOOK).toContain('SWAGGER_ALLOW_PRODUCTION=true');
 expect(README).toContain('SWAGGER_ALLOW_PRODUCTION');
 });

 it('documents that probes are exempt from the throttler', () => {
 expect(RUNBOOK).toMatch(/Probes are not rate limited/);
 expect(RUNBOOK).toContain('@SkipThrottle()');
 });

 it('documents the operator-only first-administrator bootstrap', () => {
 expect(RUNBOOK).toMatch(/## 13\. First-administrator bootstrap/);
 expect(RUNBOOK).toContain('npm run bootstrap:admin');
 expect(RUNBOOK).toContain('RK_BOOTSTRAP_ADMIN_EMAIL');
 expect(README).toContain('bootstrap:admin');
 });

 it('documents the fail-closed malformed-ledger policy', () => {
 expect(RUNBOOK).toMatch(/## 14\. Malformed financial ledger rows/);
 expect(RUNBOOK).toMatch(/fails \*\*closed\*\*/);
 });

 it('keeps --nsInclude in the mongorestore procedure', () => {
 expect(RUNBOOK).toMatch(/mongorestore[\s\S]*--nsInclude=/);
 expect(RUNBOOK).toMatch(/0 document\(s\) restored successfully/);
 });
});
});