import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { InvestmentApproval, InvestmentApprovalDocument } from '../commissions/schemas/investment-approval.schema';
import { InvestmentStatus } from '../investments/enums/investment-status.enum';
import { Investment, InvestmentDocument } from '../investments/schemas/investment.schema';
import { paged, toAllocationDto } from './accounting.mapper';
import type { CreateAllocationDto, ListAllocationsQueryDto } from './dto/accounting.dto';
import type { AllocationDto, AllocationListResponseDto } from './dto/accounting-response.dto';
import { AllocationStatus, ProjectStatus } from './enums/project.enum';
import { InvestmentAllocation, InvestmentAllocationDocument } from './schemas/investment-allocation.schema';
import { generateAllocationReference } from './util/accounting-reference.util';
import { ProjectsService } from './projects.service';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Explicit investment-to-project allocations (Phase 8). Verified investments
 * are never allocated automatically. Partial allocations are not permitted
 * until an approved allocation policy defines them: one investment can be
 * allocated once, for its full amount, to an ACTIVE project of matching
 * currency, and requires an existing investment-cycle approval.
 */
@Injectable()
export class AllocationsService {
  private readonly logger = new Logger(AllocationsService.name);

  constructor(
    @InjectModel(InvestmentAllocation.name)
    private readonly allocationModel: Model<InvestmentAllocationDocument>,
    @InjectModel(Investment.name)
    private readonly investmentModel: Model<InvestmentDocument>,
    @InjectModel(InvestmentApproval.name)
    private readonly approvalModel: Model<InvestmentApprovalDocument>,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async create(actor: AuthenticatedMember, dto: CreateAllocationDto): Promise<AllocationDto> {
    const investmentReference = dto.investmentReference.trim().toUpperCase();
    const projectReference = dto.projectReference.trim().toUpperCase();
    const allocationDate = new Date(dto.allocationDate);
    if (Number.isNaN(allocationDate.getTime())) {
      throw new AppException('INVALID_ALLOCATION_DATE', 'allocationDate must be a valid date', HttpStatus.BAD_REQUEST);
    }
    const idempotencyKey = dto.idempotencyKey?.trim().toUpperCase() || null;

    const session = await this.connection.startSession();
    try {
      let created: InvestmentAllocationDocument | null = null;
      await session.withTransaction(async () => {
        if (idempotencyKey) {
          const replay = await this.allocationModel
            .findOne({ idempotencyKey })
            .session(session)
            .exec();
          if (replay) {
            created = replay;
            return;
          }
        }

        const project = await this.projects.findByReference(projectReference);
        if (!project) {
          throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
        }
        if (project.status !== ProjectStatus.Active) {
          throw new AppException(
            'PROJECT_NOT_ELIGIBLE_FOR_ALLOCATION',
            `Project ${project.reference} is ${project.status}; only ACTIVE projects accept allocations`,
            HttpStatus.CONFLICT,
          );
        }

        const investment = await this.investmentModel
          .findOne({ reference: investmentReference })
          .session(session)
          .exec();
        if (!investment) {
          throw new AppException('INVESTMENT_NOT_FOUND', 'Investment not found', HttpStatus.NOT_FOUND);
        }
        if (investment.status !== InvestmentStatus.Active) {
          throw new AppException(
            'INVESTMENT_NOT_ACTIVE',
            `Investment ${investment.reference} is ${investment.status}; only ACTIVE investments can be allocated`,
            HttpStatus.CONFLICT,
          );
        }
        if (investment.currency !== project.currency) {
          throw new AppException(
            'ALLOCATION_CURRENCY_MISMATCH',
            `Investment currency ${investment.currency} does not match project currency ${project.currency}`,
            HttpStatus.CONFLICT,
          );
        }
        if (dto.amountMinor !== undefined && dto.amountMinor !== investment.amountMinor) {
          throw new AppException(
            'PARTIAL_ALLOCATION_NOT_PERMITTED',
            'Partial allocations require an approved allocation policy; the full investment amount must be allocated',
            HttpStatus.CONFLICT,
          );
        }

        const approval = await this.approvalModel
          .findOne({ investmentReference: investment.reference })
          .session(session)
          .exec();
        if (!approval) {
          throw new AppException(
            'INVESTMENT_NOT_APPROVED',
            'The investment has no investment-cycle approval and cannot be allocated',
            HttpStatus.CONFLICT,
          );
        }

        // One allocation per investment (partial allocations are not enabled).
        const existing = await this.allocationModel
          .findOne({ investmentReference: investment.reference, status: AllocationStatus.Active })
          .session(session)
          .exec();
        if (existing) {
          throw new AppException(
            'DUPLICATE_ALLOCATION',
            `Investment ${investment.reference} is already allocated by ${existing.reference}`,
            HttpStatus.CONFLICT,
          );
        }

        const [doc] = await this.allocationModel.create(
          [
            {
              reference: generateAllocationReference(),
              investmentReference: investment.reference,
              investmentRef: investment._id,
              investmentApprovalReference: approval.approvalReference,
              projectReference: project.reference,
              projectRef: project._id,
              cycleId: approval.cycleId,
              memberId: investment.memberPublicId,
              packageId: investment.packageId ?? null,
              amountMinor: investment.amountMinor,
              currency: investment.currency,
              allocationDate,
              status: AllocationStatus.Active,
              policyVersion: null,
              authorizedBy: actor.memberId,
              idempotencyKey,
            },
          ],
          { session },
        );
        created = doc;
      });
      if (!created) {
        throw new AppException('ALLOCATION_NOT_RECORDED', 'The allocation could not be recorded', HttpStatus.SERVICE_UNAVAILABLE);
      }
      const result = created as InvestmentAllocationDocument;
      this.audit.record({
        action: 'allocation.created',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: result.memberId,
        metadata: {
          allocationReference: result.reference,
          investmentReference: result.investmentReference,
          projectReference: result.projectReference,
          amountMinor: result.amountMinor,
          currency: result.currency,
        },
      });
      return toAllocationDto(result, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (isDuplicateKeyError(error)) {
        throw new AppException('DUPLICATE_ALLOCATION', 'A duplicate allocation was rejected', HttpStatus.CONFLICT);
      }
      this.logger.error(`Allocation failed for ${investmentReference}: ${(error as Error).message}`);
      throw new AppException('ALLOCATION_NOT_RECORDED', 'The allocation could not be recorded; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      await session.endSession();
    }
  }

  async list(query: ListAllocationsQueryDto): Promise<AllocationListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.investment?.trim()) filter.investmentReference = query.investment.trim().toUpperCase();
    if (query.member?.trim()) filter.memberId = query.member.trim();
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.allocationModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.allocationModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toAllocationDto(item, true)), total, page, limit);
  }

  async get(reference: string): Promise<AllocationDto> {
    const doc = await this.allocationModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc) {
      throw new AppException('ALLOCATION_NOT_FOUND', 'Allocation not found', HttpStatus.NOT_FOUND);
    }
    return toAllocationDto(doc, true);
  }

  async historyForInvestment(investmentReference: string): Promise<AllocationListResponseDto> {
    return this.list({ investment: investmentReference, page: 1, limit: 100 });
  }
}