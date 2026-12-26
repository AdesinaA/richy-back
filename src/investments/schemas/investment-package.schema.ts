import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { InvestmentPackageStatus } from '../enums/investment-package-status.enum';

export type InvestmentPackageDocument = HydratedDocument<InvestmentPackage>;

/**
 * Investment package definition. Amounts are integer minor units and are
 * immutable once created: there is no endpoint that edits an amount, so a
 * package that has been used for an investment can never change under it.
 * Packages are deactivated, never deleted, and investment records keep their
 * own snapshot (packageId, version, name, amountMinor, currency).
 */
@Schema({ timestamps: true, collection: 'investment_packages', versionKey: false })
export class InvestmentPackage {
  /** Stable public identifier, e.g. `PKG-USD-250`. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  packageId!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  description!: string | null;

  /** Amount in integer minor units (USD 250.00 = 25000). */
  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  /** ISO 4217 currency code (upper-case). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({
    type: String,
    enum: Object.values(InvestmentPackageStatus),
    default: InvestmentPackageStatus.Active,
    required: true,
  })
  status!: InvestmentPackageStatus;

  /** Snapshot version; a replacement amount is a new package/version, never an edit. */
  @Prop({ type: Number, required: true, min: 1, default: 1 })
  version!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  displayOrder!: number;

  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;

  /** Public member id of the administrator who deactivated the package. */
  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  deactivatedBy!: string | null;

  /** Public member id of the administrator who created the package (null for seed). */
  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  createdBy!: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentPackageSchema = SchemaFactory.createForClass(InvestmentPackage);

// Stable identifier is globally unique: the seed and API creation both rely on it.
InvestmentPackageSchema.index({ packageId: 1 }, { unique: true, name: 'uniq_public_package_id' });

// Duplicate amounts are only rejected among ACTIVE packages of the same
// currency, so a deactivated package can be replaced by a new version.
InvestmentPackageSchema.index(
  { currency: 1, amountMinor: 1 },
  {
    unique: true,
    partialFilterExpression: { status: InvestmentPackageStatus.Active },
    name: 'uniq_active_package_amount',
  },
);

// Member-facing catalogue listing (active packages, ordered).
InvestmentPackageSchema.index(
  { status: 1, currency: 1, displayOrder: 1 },
  { name: 'package_catalogue' },
);