import { ConfigService } from '@nestjs/config';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildLoggerParams } from './logger.config';

type PinoHttpOptions = {
 level?: string;
 transport?: unknown;
 redact?: { paths?: string[]; censor?: string };
 autoLogging?: { ignore?: (req: IncomingMessage) => boolean };
 genReqId?: (req: IncomingMessage, res: ServerResponse) => string;
};

const paramsFor = (values: Record<string, unknown>): PinoHttpOptions =>
 buildLoggerParams(new ConfigService(values)).pinoHttp as PinoHttpOptions;

/**
 * Phase 10.4 (L-1): the logging contract relied on for production log
 * collection. Production writes single-line JSON to stdout only — there is no
 * in-process file transport and therefore no append guard inside the process;
 * rotation/retention is delegated to the container runtime or log collector.
 * These assertions lock that contract in place.
 */
describe('buildLoggerParams', () => {
 it('writes plain single-line JSON to stdout in production (no file transport, no rotation in-process)', () => {
 const pinoHttp = paramsFor({ 'app.env': 'production', 'logging.level': 'info' });

 expect(pinoHttp.level).toBe('info');
 // No transport and no destination key: pino writes JSON records to stdout,
 // one object per line, and the platform owns rotation/retention.
 expect(pinoHttp.transport).toBeUndefined();
 expect(pinoHttp).not.toHaveProperty('destination');
 expect(pinoHttp).not.toHaveProperty('file');
 });

 it('uses pino-pretty only outside production when the level is not silent', () => {
 const development = paramsFor({ 'app.env': 'development', 'logging.level': 'debug' });
 expect(development.transport).toEqual({
 target: 'pino-pretty',
 options: expect.objectContaining({ singleLine: true }),
 });

 const silent = paramsFor({ 'app.env': 'test', 'logging.level': 'silent' });
 expect(silent.transport).toBeUndefined();
 });

 it('redacts credentials, cookies and API keys', () => {
 const pinoHttp = paramsFor({ 'app.env': 'production' });

 expect(pinoHttp.redact?.paths).toEqual(
 expect.arrayContaining([
 'req.headers.authorization',
 'req.headers.cookie',
 'req.headers["x-api-key"]',
 'res.headers["set-cookie"]',
 ]),
 );
 expect(pinoHttp.redact?.censor).toBe('[redacted]');
 });

 it('excludes health probe traffic from automatic request logging', () => {
 const ignore = paramsFor({ 'app.env': 'production' }).autoLogging?.ignore;
 expect(ignore).toBeDefined();

 expect(ignore?.({ url: '/api/v1/health' } as IncomingMessage)).toBe(true);
 expect(ignore?.({ url: '/api/v1/health/ready' } as IncomingMessage)).toBe(true);
 expect(ignore?.({ url: '/api/v1/payments/me' } as IncomingMessage)).toBe(false);
 });

 it('reuses a sane caller supplied request id and generates one otherwise', () => {
 const genReqId = paramsFor({ 'app.env': 'production' }).genReqId;
 const headers: Record<string, string> = {};
 const response = { setHeader: (name: string, value: string) => (headers[name] = value) };

 expect(
 genReqId?.({ headers: { 'x-request-id': 'caller-id' } } as unknown as IncomingMessage, response as unknown as ServerResponse),
 ).toBe('caller-id');
 expect(headers['x-request-id']).toBe('caller-id');

 const generated = genReqId?.({ headers: {} } as IncomingMessage, response as unknown as ServerResponse);
 expect(generated).toMatch(/^[0-9a-f-]{36}$/);
 expect(headers['x-request-id']).toBe(generated);

 const tooLong = 'x'.repeat(129);
 expect(
 genReqId?.({ headers: { 'x-request-id': tooLong } } as unknown as IncomingMessage, response as unknown as ServerResponse),
 ).not.toBe(tooLong);
 });
});