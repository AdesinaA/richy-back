import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Public } from '../common/decorators/public.decorator';
import { InitiateRegistrationPaymentDto, PaymentListQueryDto } from './dto/payment-query.dto';
import {
  PaymentDetailResponseDto,
  PaymentInitiationResponseDto,
  PaymentListResponseDto,
} from './dto/payment-response.dto';
import { PaymentWebhookService } from './payment-webhook.service';
import { PaymentVerificationService } from './payment-verification.service';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly verification: PaymentVerificationService,
    private readonly webhooks: PaymentWebhookService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'List the authenticated member payment records' })
  @ApiOkResponse({ type: PaymentListResponseDto })
  @ApiErrorResponses(401, 429)
  listOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: PaymentListQueryDto,
  ): Promise<PaymentListResponseDto> {
    return this.payments.listOwnPayments(member, query);
  }

  @Post('me/registration-fee')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Initiate (or reuse) the mandatory registration fee payment',
    description:
      'The server determines the amount (USD 30 = 3000 minor units) and currency. Clients cannot submit a price. Initiation never activates a membership.',
  })
  @ApiCreatedResponse({ type: PaymentInitiationResponseDto })
  @ApiErrorResponses(400, 401, 403, 409, 429)
  initiateRegistrationFee(
    @CurrentMember() member: AuthenticatedMember,
    @Body() dto: InitiateRegistrationPaymentDto,
  ): Promise<PaymentInitiationResponseDto> {
    return this.payments.initiateRegistrationPayment(member, dto);
  }

  @Get('me/:reference')
  @ApiOperation({ summary: 'Get one of the authenticated member payment records' })
  @ApiOkResponse({ type: PaymentDetailResponseDto })
  @ApiErrorResponses(401, 404, 429)
  getOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<PaymentDetailResponseDto> {
    return this.payments.getOwnPayment(member, reference);
  }

  @Post('me/:reference/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Ask the configured provider to verify a pending payment',
    description:
      'Only a trusted provider verification can mark a payment SUCCEEDED. Browser redirects are never accepted as confirmation.',
  })
  @ApiOkResponse({ type: PaymentDetailResponseDto })
  @ApiErrorResponses(401, 404, 409, 429, 503)
  verifyOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<PaymentDetailResponseDto> {
    return this.verification.verifyOwnPayment(member, reference);
  }

  /**
   * Provider-independent webhook ingestion. Disabled (404) until a live
   * provider adapter is configured; signature verification is delegated to
   * the adapter. Never accepts a browser-supplied success flag.
 *
 * Phase 10.4 (L-2): the route is `@Public()` (the provider cannot
 * authenticate), so it carries its own per-IP throttle instead of riding only
 * the global limit. A provider retrying a delivery stays well inside
 * 30 requests/minute; an enumeration/spam burst is rejected with 429 before
 * any adapter code runs.
   */
  @Public()
  @Post('webhooks/:provider')
  @HttpCode(HttpStatus.OK)
 @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Receive a signed payment provider webhook',
    description:
      'Disabled until a live payment provider adapter is configured. The adapter verifies authenticity; duplicate deliveries are ignored safely.',
  })
  @ApiOkResponse({ description: 'Webhook accepted', schema: { example: { message: 'Webhook received' } } })
  @ApiErrorResponses(400, 404, 429)
  webhook(
    @Param('provider') provider: string,
    @Req() request: Request & { rawBody?: string },
  ): Promise<{ message: string }> {
    return this.webhooks
      .handle(provider, { rawBody: request.rawBody ?? '', headers: request.headers })
      .then(() => ({ message: 'Webhook received' }));
  }
}