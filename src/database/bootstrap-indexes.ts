import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppModule } from '../app.module';
import { bootstrapIndexes } from './index-bootstrap.util';

/**
 * Ensures the schema-declared MongoDB indexes exist.
 * Run with `npm run db:indexes`. Idempotent and non-destructive: declared
 * indexes are created if missing, existing indexes are kept and no index is
 * ever dropped (see `index-bootstrap.util.ts`).
 */
async function main(): Promise<void> {
  const logger = new Logger('BootstrapIndexes');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const connection = app.get<Connection>(getConnectionToken());
    const report = await bootstrapIndexes(connection);
    logger.log(
      `Index bootstrap complete: ${report.collections.length} collections, ${report.totalIndexes} declared indexes ensured`,
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error('Index bootstrap failed:', error);
    process.exit(1);
  });
}

export { main as bootstrapDatabaseIndexes };