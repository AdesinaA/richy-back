import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WalletTransactionType } from '../enums/wallet-transaction-type.enum';
import { PayoutStatus } from '../enums/payout-status.enum';
import { RewardTransactionType } from '../enums/reward-transaction-type.enum';

export class WalletDto {
  @ApiProperty({ example: 'WL7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: 12500, description: 'Available balance in integer minor units' })
  availableMinor!: number;

  @ApiProperty({ example: 0, description: 'Reserved balance in integer minor units' })
  reservedMinor!: number;

  @ApiProperty({ example: 15000, description: 'Lifetime credited in integer minor units' })
  totalCreditedMinor!: number;

  @ApiProperty({ example: 2500, description: 'Lifetime debited in integer minor units' })
  totalDebitedMinor!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class WalletListResponseDto {
  @ApiProperty({ type: [WalletDto] })
  items!: WalletDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class WalletTransactionDto {
  @ApiProperty({ example: 'WT7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'WL7F3KQ2M9AB4TZ8XW6VC5NDH' })
  walletReference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ enum: WalletTransactionType })
  type!: WalletTransactionType;

  @ApiProperty({ example: 'CREDIT' })
  direction!: string;

  @ApiProperty({ example: 2500, description: 'Positive integer minor units' })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: 0 })
  previousAvailableMinor!: number;

  @ApiProperty({ example: 2500 })
  newAvailableMinor!: number;

  @ApiProperty({ example: 0 })
  previousReservedMinor!: number;

  @ApiProperty({ example: 0 })
  newReservedMinor!: number;

  @ApiProperty({ example: 'CM7F3KQ2M9AB4TZ8XW6VC5NDH' })
  sourceReference!: string;

  @ApiProperty({ example: 'COMMISSION' })
  sourceType!: string;

  @ApiProperty({ example: 'Commission credit for CM7F3KQ2M9AB4TZ8XW6VC5NDH' })
  description!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  reason?: string | null;

  @ApiPropertyOptional({ example: 'RKADMIN000000', nullable: true })
  actorMemberId?: string | null;

  @ApiPropertyOptional({ example: 'ADMIN', nullable: true })
  actorRole?: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  recordedAt!: string;
}

export class WalletTransactionListResponseDto {
  @ApiProperty({ type: [WalletTransactionDto] })
  items!: WalletTransactionDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class PayoutDto {
  @ApiProperty({ example: 'PO7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'BANK-TXN-2026-0001' })
  settlementReference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'WL7F3KQ2M9AB4TZ8XW6VC5NDH' })
  walletReference!: string;

  @ApiProperty({ example: 2500 })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ enum: PayoutStatus, example: PayoutStatus.Settled })
  status!: PayoutStatus;

  @ApiProperty({ example: '2026-02-01T12:00:00.000Z' })
  settlementDate!: string;

  @ApiPropertyOptional({ example: 'RKADMIN000000', nullable: true })
  recordedBy?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  description?: string | null;

  @ApiProperty({ type: [String], example: ['CM7F3KQ2M9AB4TZ8XW6VC5NDH'] })
  commissionReferences!: string[];

  @ApiPropertyOptional({ type: [String], example: [], nullable: true })
  distributionEntitlementReferences?: string[];

  @ApiProperty({ example: '2026-02-01T12:05:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-02-01T12:05:00.000Z' })
  updatedAt!: string | null;
}

export class PayoutListResponseDto {
  @ApiProperty({ type: [PayoutDto] })
  items!: PayoutDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class RewardsAccountDto {
  @ApiProperty({ example: 'RA7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 120, description: 'Points balance (integer, never cash)' })
  pointsBalance!: number;

  @ApiProperty({ example: 150 })
  totalCreditedPoints!: number;

  @ApiProperty({ example: 30 })
  totalDebitedPoints!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class RewardsAccountListResponseDto {
  @ApiProperty({ type: [RewardsAccountDto] })
  items!: RewardsAccountDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class RewardsTransactionDto {
  @ApiProperty({ example: 'RW7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'RA7F3KQ2M9AB4TZ8XW6VC5NDH' })
  accountReference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ enum: RewardTransactionType })
  type!: RewardTransactionType;

  @ApiProperty({ example: 'CREDIT' })
  direction!: string;

  @ApiProperty({ example: 50 })
  points!: number;

  @ApiProperty({ example: 0 })
  previousBalancePoints!: number;

  @ApiProperty({ example: 50 })
  newBalancePoints!: number;

  @ApiProperty({ example: 'ADJ:pts-2026-0001' })
  sourceReference!: string;

  @ApiProperty({ example: 'ADMIN' })
  sourceType!: string;

  @ApiProperty({ example: 'Manual points adjustment' })
  description!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  reason?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  referenceTransactionReference?: string | null;

  @ApiPropertyOptional({ example: 'RKADMIN000000', nullable: true })
  actorMemberId?: string | null;

  @ApiPropertyOptional({ example: 'ADMIN', nullable: true })
  actorRole?: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  recordedAt!: string;
}

export class RewardsTransactionListResponseDto {
  @ApiProperty({ type: [RewardsTransactionDto] })
  items!: RewardsTransactionDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class WalletReconciliationIssueDto {
  @ApiProperty({ example: 'BALANCE_MISMATCH' })
  code!: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', nullable: true })
  memberId!: string | null;

  @ApiPropertyOptional({ example: 'WL7F3KQ2M9AB4TZ8XW6VC5NDH', nullable: true })
  walletReference!: string | null;

  @ApiProperty({ example: 'Wallet balances do not match the transaction ledger' })
  detail!: string;
}

export class WalletReconciliationReportDto {
  @ApiProperty({ example: true })
  ok!: boolean;

 @ApiProperty({
  example: false,
  description:
   'True when the scan could not complete (e.g. the database became unreachable mid-scan). A truncated report never asserts a definitive balance mismatch: `ok` is false and `issues` may be partial.',
 })
 truncated!: boolean;

  @ApiProperty({ example: 3 })
  checkedWallets!: number;

  @ApiProperty({ example: 12 })
  checkedTransactions!: number;

  @ApiProperty({ example: 2 })
  checkedPayouts!: number;

 @ApiProperty({ example: 4, description: 'Cursor read batches processed (memory bound, not a row cap)' })
 processedBatches!: number;

 @ApiPropertyOptional({
  example: 'LEDGER_SCAN_INTERRUPTED:MongoServerSelectionError',
  nullable: true,
  description: 'Machine-readable reason the scan was interrupted; present only when `truncated` is true',
 })
 interruptionReason?: string;

  @ApiProperty({ type: [WalletReconciliationIssueDto] })
  issues!: WalletReconciliationIssueDto[];
}

export class RewardsAdjustmentResponseDto {
  @ApiProperty({ type: RewardsTransactionDto })
  transaction!: RewardsTransactionDto;

  @ApiProperty({ type: RewardsAccountDto })
  account!: RewardsAccountDto;
}

export class RewardsReconciliationReportDto {
  @ApiProperty({ example: true })
  ok!: boolean;

  @ApiProperty({ example: 2 })
  checkedAccounts!: number;

  @ApiProperty({ example: 5 })
  checkedTransactions!: number;

  @ApiProperty({ type: [WalletReconciliationIssueDto] })
  issues!: WalletReconciliationIssueDto[];
}