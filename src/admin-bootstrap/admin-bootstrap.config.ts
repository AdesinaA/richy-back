/**
 * Configuration for the operator-run first-administrator bootstrap
 * (Phase 10.6, F-4).
 *
 * The values are read from the process environment only, never from request
 * data, CLI arguments or committed files: an argument would be visible in the
 * process list and shell history. No default identity or password is ever
 * supplied — every field must be provided by the operator.
 */

export interface AdminBootstrapConfig {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

export const ADMIN_BOOTSTRAP_ENV = {
  email: 'RK_BOOTSTRAP_ADMIN_EMAIL',
  password: 'RK_BOOTSTRAP_ADMIN_PASSWORD',
  firstName: 'RK_BOOTSTRAP_ADMIN_FIRST_NAME',
  lastName: 'RK_BOOTSTRAP_ADMIN_LAST_NAME',
} as const;

export class AdminBootstrapError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_CONFIGURATION'
      | 'INVALID_INPUT'
      | 'ADMIN_ALREADY_EXISTS'
      | 'BOOTSTRAP_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'AdminBootstrapError';
  }
}

/**
 * Reads and shape-checks the bootstrap configuration. Throws
 * `AdminBootstrapError` with code `INVALID_CONFIGURATION` when a required
 * value is missing; the message names the variable but never its value.
 */
export function readAdminBootstrapConfig(env: NodeJS.ProcessEnv = process.env): AdminBootstrapConfig {
  const missing = (Object.keys(ADMIN_BOOTSTRAP_ENV) as Array<keyof typeof ADMIN_BOOTSTRAP_ENV>)
    .map((key) => ADMIN_BOOTSTRAP_ENV[key])
    .filter((name) => (env[name] ?? '').trim() === '');

  if (missing.length > 0) {
    throw new AdminBootstrapError(
      'INVALID_CONFIGURATION',
      `Missing bootstrap configuration: ${missing.join(', ')} must be set in the environment`,
    );
  }

  return {
    email: env[ADMIN_BOOTSTRAP_ENV.email]!.trim(),
    password: env[ADMIN_BOOTSTRAP_ENV.password]!,
    firstName: env[ADMIN_BOOTSTRAP_ENV.firstName]!.trim(),
    lastName: env[ADMIN_BOOTSTRAP_ENV.lastName]!.trim(),
  };
}