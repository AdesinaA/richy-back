import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DEFAULT_INVESTMENT_PACKAGES } from './seed/investment-package-catalogue';
import { InvestmentPackage, InvestmentPackageDocument } from './schemas/investment-package.schema';

export interface InvestmentPackageSeedResult {
  created: number;
  existing: number;
  total: number;
}

/**
 * Idempotent seed of the twelve predefined USD investment packages. Uses
 * `$setOnInsert` keyed by the stable `packageId`, so re-running never creates
 * duplicates and never overwrites an existing (possibly deactivated) package.
 */
@Injectable()
export class InvestmentPackagesSeeder {
  constructor(
    @InjectModel(InvestmentPackage.name)
    private readonly packageModel: Model<InvestmentPackageDocument>,
  ) {}

  async seed(): Promise<InvestmentPackageSeedResult> {
    const operations = DEFAULT_INVESTMENT_PACKAGES.map((definition) => ({
      updateOne: {
        filter: { packageId: definition.packageId },
        update: {
          $setOnInsert: {
            packageId: definition.packageId,
            name: definition.name,
            description: definition.description,
            amountMinor: definition.amountMinor,
            currency: definition.currency,
            status: definition.status,
            version: definition.version,
            displayOrder: definition.displayOrder,
            deactivatedAt: null,
            deactivatedBy: null,
            createdBy: null,
          },
        },
        upsert: true,
      },
    }));

    const result = await this.packageModel.bulkWrite(operations, { ordered: false });
    const created = result.upsertedCount ?? 0;
    return {
      created,
      existing: DEFAULT_INVESTMENT_PACKAGES.length - created,
      total: DEFAULT_INVESTMENT_PACKAGES.length,
    };
  }
}