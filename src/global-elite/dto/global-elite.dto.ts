import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  GLOBAL_ELITE_CURRENCY,
  GlobalEliteApplicationStatus,
  GlobalEliteConstructionCategory,
  GlobalEliteDocumentAccess,
  GlobalEliteDocumentPublicationStatus,
  GlobalEliteDocumentType,
  GlobalEliteProgressReportStatus,
  GlobalEliteProjectStatus,
} from '../enums/global-elite.enum';

const CURRENCY = /^[A-Za-z]{3}$/;
/** Storage/document reference: no dot-segments, no leading slash, no whitespace. */
const SAFE_REFERENCE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._:/-]{0,1023}$/;

export class GlobalElitePaginationQueryDto {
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

// ---- Projects ------------------------------------------------------------

export class CreateGlobalEliteProjectDto {
  @ApiProperty({ example: 'Elite Tower — Phase 1 Construction' })
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({ example: 'Mixed-use construction offering overview' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional({ example: 'Construction of a 24-storey mixed-use tower in Nairobi.' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  investmentOverview?: string;

  @ApiProperty({ enum: GlobalEliteConstructionCategory })
  @IsEnum(GlobalEliteConstructionCategory)
  constructionCategory!: GlobalEliteConstructionCategory;

  @ApiPropertyOptional({ example: 'Nairobi, Kenya' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  location?: string;

  @ApiPropertyOptional({ description: 'Administrative-only notes; never returned to members.' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  internalNotes?: string;

  @ApiPropertyOptional({ type: [String], description: 'Stored image references' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(SAFE_REFERENCE, { each: true, message: 'imageReferences must be safe storage references' })
  imageReferences?: string[];
}

export class UpdateGlobalEliteProjectDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  investmentOverview?: string;

  @ApiPropertyOptional({ enum: GlobalEliteConstructionCategory })
  @IsOptional()
  @IsEnum(GlobalEliteConstructionCategory)
  constructionCategory?: GlobalEliteConstructionCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(240)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  internalNotes?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(SAFE_REFERENCE, { each: true, message: 'imageReferences must be safe storage references' })
  imageReferences?: string[];
}

export class ChangeGlobalEliteProjectStatusDto {
  @ApiProperty({ enum: GlobalEliteProjectStatus })
  @IsEnum(GlobalEliteProjectStatus)
  status!: GlobalEliteProjectStatus;

  @ApiPropertyOptional({ example: 'Approved by investment committee' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PublishGlobalEliteProjectDto {
  @ApiProperty({ example: true, description: 'Publish or unpublish the project information' })
  @IsBoolean()
  published!: boolean;
}

export class ListGlobalEliteProjectsQueryDto extends GlobalElitePaginationQueryDto {
  @ApiPropertyOptional({ enum: GlobalEliteProjectStatus })
  @IsOptional()
  @IsEnum(GlobalEliteProjectStatus)
  status?: GlobalEliteProjectStatus;

  @ApiPropertyOptional({ enum: GlobalEliteConstructionCategory })
  @IsOptional()
  @IsEnum(GlobalEliteConstructionCategory)
  constructionCategory?: GlobalEliteConstructionCategory;

  @ApiPropertyOptional({ description: 'Filter by published flag (admin only)' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  published?: boolean;
}

/** Public/member project discovery: only published projects in listable states. */
export class ListPublishedGlobalEliteProjectsQueryDto extends GlobalElitePaginationQueryDto {
  @ApiPropertyOptional({ enum: GlobalEliteConstructionCategory })
  @IsOptional()
  @IsEnum(GlobalEliteConstructionCategory)
  constructionCategory?: GlobalEliteConstructionCategory;
}

// ---- Applications --------------------------------------------------------

export class CreateGlobalEliteApplicationDto {
  @ApiProperty({ example: 'GEP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({
    example: 25_000,
    description: 'Requested investment amount in major units (USD), e.g. 25000 = $25,000',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMajor!: number;

  @ApiProperty({ example: GLOBAL_ELITE_CURRENCY, description: 'Only USD is currently accepted' })
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  memberNotes?: string;
}

export class UpdateGlobalEliteApplicationDto {
  @ApiPropertyOptional({ example: 50_000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMajor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  memberNotes?: string;
}

export class ReviewGlobalEliteApplicationDto {
  @ApiProperty({ enum: [GlobalEliteApplicationStatus.Approved, GlobalEliteApplicationStatus.Rejected] })
  @IsEnum(GlobalEliteApplicationStatus)
  decision!: GlobalEliteApplicationStatus;

  @ApiPropertyOptional({ description: 'Administrative review notes' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewNotes?: string;

  @ApiPropertyOptional({ description: 'Required when decision is REJECTED' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  rejectionReason?: string;
}

export class AdminUpdateGlobalEliteApplicationDto {
  @ApiPropertyOptional({ description: 'Add or replace administrative review notes' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewNotes?: string;
}

export class ListGlobalEliteApplicationsQueryDto extends GlobalElitePaginationQueryDto {
  @ApiPropertyOptional({ enum: GlobalEliteApplicationStatus })
  @IsOptional()
  @IsEnum(GlobalEliteApplicationStatus)
  status?: GlobalEliteApplicationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional({ description: 'Admin only: filter by member public id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;
}

// ---- Documents -----------------------------------------------------------

export class CreateGlobalEliteDocumentDto {
  @ApiProperty({ example: 'GEP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({ enum: GlobalEliteDocumentType })
  @IsEnum(GlobalEliteDocumentType)
  documentType!: GlobalEliteDocumentType;

  @ApiProperty({ example: 'Structural construction plan' })
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiProperty({ example: 's3://richkris-global-elite/plans/tower-phase1-v1.pdf' })
  @IsString()
  @MaxLength(1024)
  @Matches(SAFE_REFERENCE, { message: 'storageReference must be a safe storage reference' })
  storageReference!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  mimeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sizeBytes?: number;

  @ApiProperty({ enum: GlobalEliteDocumentAccess })
  @IsEnum(GlobalEliteDocumentAccess)
  accessClassification!: GlobalEliteDocumentAccess;

  @ApiPropertyOptional({ description: 'Document reference this version replaces' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  supersedesReference?: string;
}

export class UpdateGlobalEliteDocumentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: GlobalEliteDocumentAccess })
  @IsOptional()
  @IsEnum(GlobalEliteDocumentAccess)
  accessClassification?: GlobalEliteDocumentAccess;
}

export class WithdrawGlobalEliteDocumentDto {
  @ApiProperty({ example: 'Superseded by corrected drawing set' })
  @IsString()
  @MaxLength(1000)
  reason!: string;
}

export class ListGlobalEliteDocumentsQueryDto extends GlobalElitePaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional({ enum: GlobalEliteDocumentType })
  @IsOptional()
  @IsEnum(GlobalEliteDocumentType)
  documentType?: GlobalEliteDocumentType;

  @ApiPropertyOptional({ enum: GlobalEliteDocumentPublicationStatus })
  @IsOptional()
  @IsEnum(GlobalEliteDocumentPublicationStatus)
  publicationStatus?: GlobalEliteDocumentPublicationStatus;

  @ApiPropertyOptional({ enum: GlobalEliteDocumentAccess })
  @IsOptional()
  @IsEnum(GlobalEliteDocumentAccess)
  accessClassification?: GlobalEliteDocumentAccess;
}

// ---- Progress reports ----------------------------------------------------

export class GlobalEliteMilestoneDto {
  @ApiProperty({ example: 'Foundation completed' })
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  completed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  completedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateGlobalEliteProgressReportDto {
  @ApiProperty({ example: 'GEP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({ example: 'March 2026 construction progress update' })
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: '2026-03-31T00:00:00.000Z' })
  @IsDateString()
  reportingDate!: string;

  @ApiPropertyOptional({ example: 'March 2026' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reportingPeriod?: string;

  @ApiProperty({ example: 'Piling and foundation works reached 70% completion.' })
  @IsString()
  @MaxLength(6000)
  progressDescription!: string;

  @ApiProperty({ enum: GlobalEliteProjectStatus })
  @IsEnum(GlobalEliteProjectStatus)
  projectStatusAtReport!: GlobalEliteProjectStatus;

  @ApiPropertyOptional({ type: [GlobalEliteMilestoneDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => GlobalEliteMilestoneDto)
  milestones?: GlobalEliteMilestoneDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(SAFE_REFERENCE, { each: true, message: 'documentReferences must be safe references' })
  documentReferences?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(SAFE_REFERENCE, { each: true, message: 'imageReferences must be safe storage references' })
  imageReferences?: string[];
}

export class UpdateGlobalEliteProgressReportDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  reportingDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reportingPeriod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(6000)
  progressDescription?: string;

  @ApiPropertyOptional({ enum: GlobalEliteProjectStatus })
  @IsOptional()
  @IsEnum(GlobalEliteProjectStatus)
  projectStatusAtReport?: GlobalEliteProjectStatus;

  @ApiPropertyOptional({ type: [GlobalEliteMilestoneDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => GlobalEliteMilestoneDto)
  milestones?: GlobalEliteMilestoneDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(SAFE_REFERENCE, { each: true })
  documentReferences?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(SAFE_REFERENCE, { each: true })
  imageReferences?: string[];
}

export class WithdrawGlobalEliteProgressReportDto {
  @ApiProperty({ example: 'Incorrect milestone dates' })
  @IsString()
  @MaxLength(1000)
  reason!: string;
}

export class PublishGlobalEliteProgressReportDto {
  @ApiPropertyOptional({
    description: 'Reference of the earlier published report this version supersedes',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  supersedesReference?: string;
}

export class ListGlobalEliteProgressReportsQueryDto extends GlobalElitePaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional({ enum: GlobalEliteProgressReportStatus })
  @IsOptional()
  @IsEnum(GlobalEliteProgressReportStatus)
  status?: GlobalEliteProgressReportStatus;
}
