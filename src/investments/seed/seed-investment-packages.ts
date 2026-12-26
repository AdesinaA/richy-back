import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { InvestmentPackagesSeeder } from '../investment-packages.seeder';

/**
 * Idempotent seed of the twelve predefined USD investment packages.
 * Run with `npm run seed:investment-packages`. Re-running never duplicates a
 * package and never overwrites an existing (possibly deactivated) one.
 */
async function main(): Promise<void> {
  const logger = new Logger('SeedInvestmentPackages');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const result = await app.get(InvestmentPackagesSeeder).seed();
    logger.log(
      `Investment package seed complete: ${result.created} created, ${result.existing} already present (${result.total} total)`,
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error('Investment package seed failed:', error);
    process.exit(1);
  });
}

export { main as seedInvestmentPackages };