import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { AdminBootstrapService } from './admin-bootstrap.service';
import { AdminBootstrapError, readAdminBootstrapConfig } from './admin-bootstrap.config';

/**
 * Creates the first SUPER_ADMIN account.
 *
 * Run with `npm run bootstrap:admin` while
 * RK_BOOTSTRAP_ADMIN_EMAIL / _PASSWORD / _FIRST_NAME / _LAST_NAME are exported
 * in the operator's shell (never passed as arguments, never committed). The
 * command refuses to run when an ADMIN or SUPER_ADMIN already exists.
 */
async function main(): Promise<void> {
  const logger = new Logger('BootstrapAdmin');
  const config = readAdminBootstrapConfig();
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const result = await app.get(AdminBootstrapService).bootstrap(config);
    logger.log(`Initial administrator created: ${result.memberId}`);
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message =
      error instanceof AdminBootstrapError
        ? `[${error.code}] ${error.message}`
        : error instanceof Error
          ? error.message
          : 'unknown error';
    // eslint-disable-next-line no-console
    console.error(`Administrator bootstrap failed: ${message}`);
    process.exit(1);
  });
}

export { main as bootstrapAdministrator };