import type { CookieOptions, Request, Response } from 'express';
import type { RefreshCookieConfiguration } from '../config/configuration';

/**
 * HttpOnly refresh-token cookie (Phase 11.6.2).
 *
 * The refresh token is delivered exclusively through this cookie: it is never
 * returned in a JSON body, never readable from JavaScript and never stored in
 * any browser storage. The cookie is host-only (no Domain) unless one is
 * configured explicitly, and is scoped to the authentication routes so it is
 * not attached to ordinary API calls.
 */
export const REFRESH_COOKIE_OPTIONS = {
httpOnly: true,
} as const;

/** Parses the raw `Cookie` header without pulling in an extra dependency. */
export function parseCookies(header: string | undefined | null): Record<string, string> {
const result: Record<string, string> = {};
if (!header) return result;
for (const part of header.split(';')) {
const separator = part.indexOf('=');
if (separator <= 0) continue;
const name = part.slice(0, separator).trim();
if (name === '') continue;
const raw = part.slice(separator + 1).trim();
try {
result[name] = decodeURIComponent(raw);
} catch {
result[name] = raw;
}
}
return result;
}

export interface CookieReader {
headers: { cookie?: string };
}

/** Reads the refresh cookie from an incoming request, if present. */
export function readRefreshCookie(request: CookieReader, name: string): string | null {
const value = parseCookies(request.headers.cookie)[name];
return value && value.trim() !== '' ? value : null;
}

/** Cookie attributes used for both issuing and clearing the refresh cookie. */
export function refreshCookieOptions(
settings: RefreshCookieConfiguration,
maxAgeSeconds: number,
): CookieOptions {
return {
httpOnly: true,
secure: settings.secure,
sameSite: settings.sameSite,
path: settings.path,
...(settings.domain ? { domain: settings.domain } : {}),
maxAge: maxAgeSeconds * 1000,
};
}

/** Sets the refresh cookie with an expiry matching the backend session. */
export function setRefreshCookie(
response: Response,
settings: RefreshCookieConfiguration,
token: string,
maxAgeSeconds: number,
): void {
response.cookie(settings.name, token, refreshCookieOptions(settings, maxAgeSeconds));
}

/**
 * Clears the refresh cookie with the same Path/Domain/attribute set it was
 * issued with, so browsers actually remove it.
 */
export function clearRefreshCookie(response: Response, settings: RefreshCookieConfiguration): void {
const options = refreshCookieOptions(settings, 0);
delete options.maxAge;
response.clearCookie(settings.name, options);
}

/**
 * Origin allowlist check used as the CSRF control for the cookie-authenticated
 * endpoints (refresh, logout). Browsers always send `Origin` on cross-origin
 * POSTs; a request whose `Origin` (or, when absent, `Referer`) origin is not
 * on the configured allowlist is rejected. Requests with neither header come
 * from non-browser clients that have no ambient cookie to abuse and are
 * allowed; the cookie's SameSite=Lax policy already blocks cross-site sends.
 */
export function isTrustedOrigin(
request: { headers: { origin?: string; referer?: string } },
allowedOrigins: readonly string[],
): boolean {
const normalise = (value: string): string | null => {
try {
return new URL(value).origin.toLowerCase();
} catch {
return null;
}
};
const allowed = new Set(
allowedOrigins.map((origin) => normalise(origin)).filter((origin): origin is string => origin !== null),
);

const originHeader = request.headers.origin;
if (typeof originHeader === 'string' && originHeader !== '') {
const origin = normalise(originHeader);
return origin !== null && allowed.has(origin);
}

const referer = request.headers.referer;
if (typeof referer === 'string' && referer !== '') {
const origin = normalise(referer);
return origin !== null && allowed.has(origin);
}

return true;
}

export type AuthRequest = Request;