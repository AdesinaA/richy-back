import type { RefreshCookieConfiguration } from '../config/configuration';
import {
isTrustedOrigin,
parseCookies,
readRefreshCookie,
refreshCookieOptions,
} from './refresh-cookie';

const settings: RefreshCookieConfiguration = {
name: 'richkris_refresh',
path: '/api/v1/auth',
sameSite: 'lax',
secure: true,
};

describe('refresh cookie helpers', () => {
describe('parseCookies / readRefreshCookie', () => {
it('returns an empty map for a missing header', () => {
expect(parseCookies(undefined)).toEqual({});
expect(parseCookies('')).toEqual({});
});

it('parses multiple cookies and URL-decoded values', () => {
expect(parseCookies('a=1; richkris_refresh=tok%2Fen; other=x')).toEqual({
a: '1',
richkris_refresh: 'tok/en',
other: 'x',
});
});

it('reads only the configured cookie name', () => {
expect(readRefreshCookie({ headers: { cookie: 'richkris_refresh=abc' } }, 'richkris_refresh')).toBe('abc');
expect(readRefreshCookie({ headers: { cookie: 'other=abc' } }, 'richkris_refresh')).toBeNull();
expect(readRefreshCookie({ headers: {} }, 'richkris_refresh')).toBeNull();
expect(readRefreshCookie({ headers: { cookie: 'richkris_refresh=' } }, 'richkris_refresh')).toBeNull();
});
});

describe('refreshCookieOptions', () => {
it('is HttpOnly, Secure, SameSite and path-scoped, host-only by default', () => {
const options = refreshCookieOptions(settings, 2592000);
expect(options.httpOnly).toBe(true);
expect(options.secure).toBe(true);
expect(options.sameSite).toBe('lax');
expect(options.path).toBe('/api/v1/auth');
expect(options.maxAge).toBe(2592000 * 1000);
expect(options.domain).toBeUndefined();
});

it('includes an explicitly configured Domain', () => {
const options = refreshCookieOptions({ ...settings, domain: '.example.com' }, 60);
expect(options.domain).toBe('.example.com');
});

it('reflects a non-production insecure setting for local development', () => {
const options = refreshCookieOptions({ ...settings, secure: false }, 60);
expect(options.secure).toBe(false);
});
});

describe('isTrustedOrigin (CSRF control)', () => {
const allowed = ['http://localhost:3000', 'https://app.richkris.example'];

it('accepts a configured Origin', () => {
expect(isTrustedOrigin({ headers: { origin: 'http://localhost:3000' } }, allowed)).toBe(true);
expect(isTrustedOrigin({ headers: { origin: 'https://app.richkris.example' } }, allowed)).toBe(true);
});

it('rejects an unconfigured Origin', () => {
expect(isTrustedOrigin({ headers: { origin: 'https://evil.example' } }, allowed)).toBe(false);
expect(isTrustedOrigin({ headers: { origin: 'http://localhost:3001' } }, allowed)).toBe(false);
});

it('falls back to the Referer origin when Origin is absent', () => {
expect(isTrustedOrigin({ headers: { referer: 'https://app.richkris.example/portal' } }, allowed)).toBe(true);
expect(isTrustedOrigin({ headers: { referer: 'https://evil.example/attack' } }, allowed)).toBe(false);
});

it('allows non-browser requests that send neither header', () => {
expect(isTrustedOrigin({ headers: {} }, allowed)).toBe(true);
});
});
});