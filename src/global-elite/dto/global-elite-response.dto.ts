import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  GlobalEliteApplicationStatus,
  GlobalEliteConstructionCategory,
  GlobalEliteDocumentAccess,
  GlobalEliteDocumentPublicationStatus,
  GlobalEliteDocumentType,
  GlobalEliteProgressReportStatus,
  GlobalEliteProjectStatus,
} from '../enums/global-elite.enum';

export class GlobalEliteProjectStatusChangeDto {
  @ApiPropertyOptional({ enum: GlobalEliteProjectStatus, nullable: true })
  from!: GlobalEliteProjectStatus | null;
  @ApiProperty({ enum: GlobalEliteProjectStatus })
  to!: GlobalEliteProjectStatus;
  @ApiProperty() at!: string;
  @ApiProperty() by!: string;
  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;
}

/** Admin project view — includes internal notes and audit fields. */
export class GlobalEliteProjectAdminDto {
  @ApiProperty() reference!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiPropertyOptional({ nullable: true }) investmentOverview!: string | null;
  @ApiProperty({ enum: GlobalEliteConstructionCategory }) constructionCategory!: GlobalEliteConstructionCategory;
  @ApiPropertyOptional({ nullable: true }) location!: string | null;
  @ApiProperty({ enum: GlobalEliteProjectStatus }) status!: GlobalEliteProjectStatus;
  @ApiProperty() published!: boolean;
  @ApiPropertyOptional({ nullable: true }) publishedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) internalNotes!: string | null;
  @ApiProperty({ type: [String] }) imageReferences!: string[];
  @ApiProperty({ type: [String] }) documentReferences!: string[];
  @ApiPropertyOptional() createdBy?: string;
  @ApiPropertyOptional({ type: [GlobalEliteProjectStatusChangeDto] })
  statusHistory?: GlobalEliteProjectStatusChangeDto[];
  @ApiPropertyOptional({ nullable: true }) createdAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) updatedAt!: string | null;
}

/** Member-facing published project view — never includes internal notes. */
export class GlobalEliteProjectPublicDto {
  @ApiProperty() reference!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiPropertyOptional({ nullable: true }) investmentOverview!: string | null;
  @ApiProperty({ enum: GlobalEliteConstructionCategory }) constructionCategory!: GlobalEliteConstructionCategory;
  @ApiPropertyOptional({ nullable: true }) location!: string | null;
  @ApiProperty({ enum: GlobalEliteProjectStatus }) status!: GlobalEliteProjectStatus;
  @ApiProperty() published!: boolean;
  @ApiPropertyOptional({ nullable: true }) publishedAt!: string | null;
  @ApiProperty({ type: [String] }) imageReferences!: string[];
  @ApiPropertyOptional({ nullable: true }) createdAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) updatedAt!: string | null;
}

export class GlobalEliteProjectListResponseDto {
  @ApiProperty({ type: [GlobalEliteProjectAdminDto] }) items!: GlobalEliteProjectAdminDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class GlobalElitePublicProjectListResponseDto {
  @ApiProperty({ type: [GlobalEliteProjectPublicDto] }) items!: GlobalEliteProjectPublicDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class GlobalEliteApplicationStatusChangeDto {
  @ApiPropertyOptional({ enum: GlobalEliteApplicationStatus, nullable: true })
  from!: GlobalEliteApplicationStatus | null;
  @ApiProperty({ enum: GlobalEliteApplicationStatus })
  to!: GlobalEliteApplicationStatus;
  @ApiProperty() at!: string;
  @ApiProperty() by!: string;
  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;
}

export class GlobalEliteApplicationDto {
  @ApiProperty() reference!: string;
  @ApiProperty() memberId!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty() requestedAmountMinor!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: GlobalEliteApplicationStatus }) status!: GlobalEliteApplicationStatus;
  @ApiPropertyOptional({ nullable: true }) memberNotes!: string | null;
  @ApiPropertyOptional({ nullable: true }) reviewNotes?: string | null;
  @ApiPropertyOptional({ nullable: true }) rejectionReason?: string | null;
  @ApiPropertyOptional({ nullable: true }) submittedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) approvedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) rejectedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) withdrawnAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) reviewedBy?: string | null;
  @ApiPropertyOptional({ nullable: true }) reviewedAt?: string | null;
  @ApiPropertyOptional({ type: [GlobalEliteApplicationStatusChangeDto] })
  statusHistory?: GlobalEliteApplicationStatusChangeDto[];
  @ApiPropertyOptional({ nullable: true }) createdAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) updatedAt!: string | null;
}

export class GlobalEliteApplicationListResponseDto {
  @ApiProperty({ type: [GlobalEliteApplicationDto] }) items!: GlobalEliteApplicationDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class GlobalEliteDocumentDto {
  @ApiProperty() reference!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty({ enum: GlobalEliteDocumentType }) documentType!: GlobalEliteDocumentType;
  @ApiProperty() title!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiProperty() version!: number;
  @ApiProperty() storageReference!: string;
  @ApiPropertyOptional({ nullable: true }) fileName!: string | null;
  @ApiPropertyOptional({ nullable: true }) mimeType!: string | null;
  @ApiPropertyOptional({ nullable: true }) sizeBytes!: number | null;
  @ApiProperty({ enum: GlobalEliteDocumentPublicationStatus })
  publicationStatus!: GlobalEliteDocumentPublicationStatus;
  @ApiProperty({ enum: GlobalEliteDocumentAccess }) accessClassification!: GlobalEliteDocumentAccess;
  @ApiPropertyOptional({ nullable: true }) supersedesReference!: string | null;
  @ApiPropertyOptional({ nullable: true }) withdrawalReason?: string | null;
  @ApiPropertyOptional({ nullable: true }) publishedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) uploadedAt!: string | null;
  @ApiPropertyOptional() uploadedBy?: string;
  @ApiPropertyOptional() publishedBy?: string | null;
  @ApiPropertyOptional({ nullable: true }) createdAt!: string | null;
}

export class GlobalEliteDocumentListResponseDto {
  @ApiProperty({ type: [GlobalEliteDocumentDto] }) items!: GlobalEliteDocumentDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class GlobalEliteMilestoneDto {
  @ApiProperty() name!: string;
  @ApiProperty() completed!: boolean;
  @ApiPropertyOptional({ nullable: true }) completedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) notes!: string | null;
}

export class GlobalEliteProgressReportDto {
  @ApiProperty() reference!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty() version!: number;
  @ApiProperty() title!: string;
  @ApiProperty() reportingDate!: string;
  @ApiPropertyOptional({ nullable: true }) reportingPeriod!: string | null;
  @ApiProperty() progressDescription!: string;
  @ApiProperty({ enum: GlobalEliteProjectStatus }) projectStatusAtReport!: GlobalEliteProjectStatus;
  @ApiProperty({ type: [GlobalEliteMilestoneDto] }) milestones!: GlobalEliteMilestoneDto[];
  @ApiProperty({ type: [String] }) documentReferences!: string[];
  @ApiProperty({ type: [String] }) imageReferences!: string[];
  @ApiProperty({ enum: GlobalEliteProgressReportStatus }) status!: GlobalEliteProgressReportStatus;
  @ApiPropertyOptional({ nullable: true }) publishedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) withdrawnAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) withdrawalReason?: string | null;
  @ApiPropertyOptional({ nullable: true }) supersedesReference!: string | null;
  @ApiPropertyOptional() createdBy?: string;
  @ApiPropertyOptional({ nullable: true }) createdAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) updatedAt!: string | null;
}

export class GlobalEliteProgressReportListResponseDto {
  @ApiProperty({ type: [GlobalEliteProgressReportDto] }) items!: GlobalEliteProgressReportDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}