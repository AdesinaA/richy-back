import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import type {
  AdminInvestmentPackageListQueryDto,
  CreateInvestmentPackageDto,
} from './dto/investment-query.dto';
import type {
  InvestmentPackageAdminListResponseDto,
  InvestmentPackageAdminResponseDto,
  InvestmentPackageListResponseDto,
  InvestmentPackageResponseDto,
} from './dto/investment-response.dto';
import { InvestmentPackageStatus } from './enums/investment-package-status.enum';
import { InvestmentEventsService } from './investment-events.service';
import {
  toInvestmentPackageAdminResponse,
  toInvestmentPackageResponse,
} from './investments.mapper';
import { InvestmentEntityType } from './schemas/investment-event.schema';
import {
  InvestmentPackage,
  InvestmentPackageDocument,
} from './schemas/investment-package.schema';
import { INVESTMENT_PACKAGE_CURRENCY } from './seed/investment-package-catalogue';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Investment package catalogue. Amounts are immutable once created: the only
 * administrative mutations are creation of new packages and activation /
 * deactivation. Deactivating a package never touches existing investments,
 * which keep their own snapshot of the package.
 */
@Injectable()
export class InvestmentPackagesService {
  constructor(
    @InjectModel(InvestmentPackage.name)
    private readonly packageModel: Model<InvestmentPackageDocument>,
    private readonly events: InvestmentEventsService,
    private readonly audit: AuditService,
  ) {}

  // ---- Member-facing catalogue -------------------------------------------

  /** Active packages only, in catalogue order. */
  async listActive(): Promise<InvestmentPackageListResponseDto> {
    const items = await this.packageModel
      .find({ status: InvestmentPackageStatus.Active })
      .sort({ displayOrder: 1, amountMinor: 1 })
      .exec();
    return { items: items.map(toInvestmentPackageResponse), total: items.length };
  }

  /** Active package detail; inactive or unknown packages are a 404 for members. */
  async getActive(packageId: string): Promise<InvestmentPackageResponseDto> {
    const doc = await this.packageModel.findOne({ packageId: packageId.trim().toUpperCase() }).exec();
    if (!doc || doc.status !== InvestmentPackageStatus.Active) {
      // Inactive packages are simply not visible on member-facing routes.
      throw new AppException(
        'INVESTMENT_PACKAGE_NOT_FOUND',
        'Investment package not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return toInvestmentPackageResponse(doc);
  }

  /** Active package document used by investment initiation. */
  async findActiveDocument(packageId: string): Promise<InvestmentPackageDocument> {
    const normalized = packageId.trim().toUpperCase();
    const doc = await this.packageModel.findOne({ packageId: normalized }).exec();
    if (!doc) {
      throw new AppException('INVESTMENT_PACKAGE_NOT_FOUND', 'Investment package not found', HttpStatus.NOT_FOUND);
    }
    if (doc.status !== InvestmentPackageStatus.Active) {
      throw new AppException(
        'INVESTMENT_PACKAGE_INACTIVE',
        'This investment package is no longer available',
        HttpStatus.CONFLICT,
      );
    }
    return doc;
  }

  // ---- Administration -----------------------------------------------------

  /** All packages, including inactive ones (administrative view). */
  async adminList(query: AdminInvestmentPackageListQueryDto = {}): Promise<InvestmentPackageAdminListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.currency?.trim()) {
      filter.currency = query.currency.trim().toUpperCase();
    }
    const items = await this.packageModel.find(filter).sort({ displayOrder: 1, amountMinor: 1 }).exec();
    return { items: items.map(toInvestmentPackageAdminResponse), total: items.length };
  }

  async adminGet(packageId: string): Promise<InvestmentPackageAdminResponseDto> {
    return toInvestmentPackageAdminResponse(await this.findDocument(packageId));
  }

  /**
   * Creates a new package. Duplicate identifiers and duplicate active amounts
   * in the same currency are rejected; a deactivated package can be replaced
   * by a new package (and new version) with the same amount.
   */
  async create(
    actor: AuthenticatedMember,
    dto: CreateInvestmentPackageDto,
  ): Promise<InvestmentPackageAdminResponseDto> {
    const packageId = dto.packageId.trim().toUpperCase();
    const currency = (dto.currency ?? INVESTMENT_PACKAGE_CURRENCY).trim().toUpperCase();

    const existing = await this.packageModel.findOne({ packageId }).exec();
    if (existing) {
      throw new AppException(
        'INVESTMENT_PACKAGE_EXISTS',
        'An investment package with this identifier already exists',
        HttpStatus.CONFLICT,
      );
    }
    const amountTaken = await this.packageModel
      .findOne({ currency, amountMinor: dto.amountMinor, status: InvestmentPackageStatus.Active })
      .exec();
    if (amountTaken) {
      throw new AppException(
        'INVESTMENT_PACKAGE_AMOUNT_EXISTS',
        'An active investment package with this amount and currency already exists',
        HttpStatus.CONFLICT,
      );
    }

    try {
      const created = await this.packageModel.create({
        packageId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
        amountMinor: dto.amountMinor,
        currency,
        status: InvestmentPackageStatus.Active,
        // A new package for an amount that was already used starts a new version.
        version: (await this.latestVersionForAmount(currency, dto.amountMinor)) + 1,
        displayOrder: dto.displayOrder ?? 0,
        deactivatedAt: null,
        deactivatedBy: null,
        createdBy: actor.memberId,
      });

      await this.events.record({
        entityType: InvestmentEntityType.Package,
        entityId: created.packageId,
        entityRef: created._id,
        action: 'package.created',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        previousStatus: null,
        newStatus: InvestmentPackageStatus.Active,
        metadata: { amountMinor: created.amountMinor, currency: created.currency, version: created.version },
      });
      this.audit.record({
        action: 'investment_package.created',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: {
          packageId: created.packageId,
          amountMinor: created.amountMinor,
          currency: created.currency,
          version: created.version,
        },
      });
      return toInvestmentPackageAdminResponse(created);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppException(
          'INVESTMENT_PACKAGE_EXISTS',
          'An investment package with the same identifier or active amount already exists',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async setStatus(
    actor: AuthenticatedMember,
    packageId: string,
    status: InvestmentPackageStatus,
  ): Promise<InvestmentPackageAdminResponseDto> {
    const doc = await this.findDocument(packageId);
    if (doc.status === status) {
      return toInvestmentPackageAdminResponse(doc);
    }

    if (status === InvestmentPackageStatus.Active) {
      const clash = await this.packageModel
        .findOne({
          _id: { $ne: doc._id },
          currency: doc.currency,
          amountMinor: doc.amountMinor,
          status: InvestmentPackageStatus.Active,
        })
        .exec();
      if (clash) {
        throw new AppException(
          'INVESTMENT_PACKAGE_AMOUNT_EXISTS',
          'Another active package already offers this amount and currency',
          HttpStatus.CONFLICT,
        );
      }
    }

    const previous = doc.status;
    doc.status = status;
    doc.deactivatedAt = status === InvestmentPackageStatus.Inactive ? new Date() : null;
    doc.deactivatedBy = status === InvestmentPackageStatus.Inactive ? actor.memberId : null;
    try {
      await doc.save();
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppException(
          'INVESTMENT_PACKAGE_AMOUNT_EXISTS',
          'Another active package already offers this amount and currency',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }

    const action = status === InvestmentPackageStatus.Active ? 'package.activated' : 'package.deactivated';
    await this.events.record({
      entityType: InvestmentEntityType.Package,
      entityId: doc.packageId,
      entityRef: doc._id,
      action,
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      previousStatus: previous,
      newStatus: status,
    });
    this.audit.record({
      action: `investment_package.${status === InvestmentPackageStatus.Active ? 'activated' : 'deactivated'}`,
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { packageId: doc.packageId, previousStatus: previous, status },
    });
    return toInvestmentPackageAdminResponse(doc);
  }

  // ---- Helpers ------------------------------------------------------------

  private async findDocument(packageId: string): Promise<InvestmentPackageDocument> {
    const doc = await this.packageModel.findOne({ packageId: packageId.trim().toUpperCase() }).exec();
    if (!doc) {
      throw new AppException('INVESTMENT_PACKAGE_NOT_FOUND', 'Investment package not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  private async latestVersionForAmount(currency: string, amountMinor: number): Promise<number> {
    const latest = await this.packageModel
      .findOne({ currency, amountMinor })
      .sort({ version: -1, createdAt: -1 })
      .exec();
    return latest?.version ?? 0;
  }
}