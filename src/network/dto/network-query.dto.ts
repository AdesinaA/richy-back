import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const NETWORK_TREE_MAX_DEPTH = 10;

export class ReferralsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class TreeQueryDto {
  @ApiPropertyOptional({
    default: 3,
    minimum: 1,
    maximum: NETWORK_TREE_MAX_DEPTH,
    description: 'Maximum relative depth traversed below the member',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(NETWORK_TREE_MAX_DEPTH)
  depth?: number = 3;
}

export class GenealogyQueryDto extends ReferralsQueryDto {
  @ApiPropertyOptional({
    default: 3,
    minimum: 1,
    maximum: NETWORK_TREE_MAX_DEPTH,
    description: 'Maximum relative generation depth included in the summary',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(NETWORK_TREE_MAX_DEPTH)
  depth?: number = 3;
}

export class AdminSearchQueryDto extends ReferralsQueryDto {
  @ApiPropertyOptional({ example: 'RF7F3KQ2M9AB', description: 'Exact referral code' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  referralCode?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Exact public member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  memberId?: string;
}

export class AdminGenealogyQueryDto extends TreeQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}