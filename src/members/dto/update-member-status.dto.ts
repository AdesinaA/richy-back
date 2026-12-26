import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AccountStatus } from '../../common/enums/account-status.enum';

export const ADMIN_SETTABLE_STATUSES = [
  AccountStatus.Active,
  AccountStatus.Suspended,
  AccountStatus.Deactivated,
] as const;

export type AdminSettableStatus = (typeof ADMIN_SETTABLE_STATUSES)[number];

export class UpdateMemberStatusDto {
  @ApiProperty({ enum: ADMIN_SETTABLE_STATUSES, example: AccountStatus.Suspended })
  @IsIn(ADMIN_SETTABLE_STATUSES, {
    message: `status must be one of ${ADMIN_SETTABLE_STATUSES.join(', ')}`,
  })
  status!: AdminSettableStatus;

  @ApiPropertyOptional({ example: 'Repeated policy violations', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ example: '2026-02-01T00:00:00.000Z', format: 'date-time' })
  @IsOptional()
  @IsDateString()
  suspendedUntil?: string;
}