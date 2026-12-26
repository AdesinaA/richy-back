import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MemberRole } from '../common/enums/member-role.enum';
import {
 AdminPaymentListQueryDto,
 SettlementRedriveDto,
 VerifiedSettlementListQueryDto,
} from './dto/payment-query.dto';
import {
  PaymentDetailResponseDto,
  PaymentListResponseDto,
  ReconciliationActionDto,
  ReconciliationReportDto,
  SettlementRedriveResultDto,
  VerifiedSettlementListResponseDto,
} from './dto/payment-response.dto';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentsService } from './payments.service';

/**
 * Administrative access to payment records and reconciliation. Reads are open
 * to support staff; reconciliation repairs are restricted to administrators
 * and every action is audited.
 */
@ApiTags('Payments (admin)')
@Controller('payments/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class PaymentsAdminController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly reconciliation: PaymentReconciliationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List payment records with optional filters' })
  @ApiOkResponse({ type: PaymentListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  list(@Query() query: AdminPaymentListQueryDto): Promise<PaymentListResponseDto> {
    return this.payments.adminListPayments(query);
  }

  @Get('reconciliation')
  @ApiOperation({
    summary: 'Run the payment reconciliation report',
    description:
      'Detects stuck payments, settled payments without paid membership, paid memberships without a payment, duplicate provider references and refund inconsistencies.',
  })
  @ApiOkResponse({ type: ReconciliationReportDto })
  @ApiErrorResponses(401, 403, 429)
  reconciliationReport(
    @CurrentMember() actor: AuthenticatedMember,
  ): Promise<ReconciliationReportDto> {
    return this.reconciliation.report(actor);
  }

 @Get('settlements')
 @ApiOperation({
 summary: 'List verified settlements by application state (verified ≠ applied)',
 description:
 'Provider verification and settlement application are distinct states. This listing reports the settlement application state (`UNAPPLIED` by default: verified by the provider but not yet applied, including failed attempts and their reasons), with pagination, status, age and identifier filters.',
 })
 @ApiOkResponse({ type: VerifiedSettlementListResponseDto })
 @ApiErrorResponses(400, 401, 403, 429)
 verifiedSettlements(
 @Query() query: VerifiedSettlementListQueryDto,
 ): Promise<VerifiedSettlementListResponseDto> {
 return this.reconciliation.listVerifiedSettlements(query);
 }

  @Get(':reference')
  @ApiOperation({ summary: 'Inspect a payment record and its event timeline' })
  @ApiOkResponse({ type: PaymentDetailResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  detail(@Param('reference') reference: string): Promise<PaymentDetailResponseDto> {
    return this.payments.adminGetPayment(reference);
  }

  @Post(':reference/reconcile')
  @HttpCode(HttpStatus.OK)
  @Roles(MemberRole.SuperAdmin, MemberRole.Admin)
  @ApiOperation({
    summary: 'Reconcile a single payment record (audited)',
    description:
      'Aligns derived membership eligibility with the payment record. Never fabricates a successful payment.',
  })
  @ApiOkResponse({ type: ReconciliationActionDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  reconcile(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<ReconciliationActionDto> {
    return this.reconciliation.reconcile(actor, reference);
  }

 @Post(':reference/redrive-settlement')
 @HttpCode(HttpStatus.OK)
 @Roles(MemberRole.SuperAdmin, MemberRole.Admin)
 @Throttle({ default: { limit: 20, ttl: 60_000 } })
 @ApiOperation({
 summary: 'Re-drive a verified-but-unapplied settlement (audited)',
 description:
 'Applies the provider evidence already captured on the payment record; the provider is not contacted. Idempotent: an already-applied settlement is reported as `already_applied` with no further financial effect, and concurrent retries are serialized by an atomic claim.',
 })
 @ApiOkResponse({ type: SettlementRedriveResultDto })
 @ApiErrorResponses(400, 401, 403, 404, 409, 429, 503)
 redriveSettlement(
 @CurrentMember() actor: AuthenticatedMember,
 @Param('reference') reference: string,
 @Body() dto: SettlementRedriveDto,
 ): Promise<SettlementRedriveResultDto> {
 return this.reconciliation.redriveSettlement(actor, reference, dto?.note);
 }
}