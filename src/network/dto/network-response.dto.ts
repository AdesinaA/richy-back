import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { MemberRole } from '../../common/enums/member-role.enum';
import { PlacementMethod } from '../enums/placement-method.enum';
import { PlacementSide } from '../enums/placement-side.enum';
import { RelationshipStatus } from '../enums/relationship-status.enum';

export class MemberDisplayDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'Ada L.' })
  displayName!: string;
}

export class GenerationCountDto {
  @ApiProperty({ example: 1, description: 'Generation relative to the member' })
  generation!: number;

  @ApiProperty({ example: 4 })
  count!: number;
}

export class SponsorInfoDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'Ada L.' })
  displayName!: string;

  @ApiProperty({ example: 'RF7F3KQ2M9AB', description: 'Referral code used for the relationship' })
  sponsorCode!: string;

  @ApiProperty({ example: 1, description: 'Sponsor generation of the member' })
  generation!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  since!: string;
}

export class PlacementInfoDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  parentMemberId!: string;

  @ApiProperty({ enum: PlacementSide, example: PlacementSide.Left })
  side!: PlacementSide;

  @ApiProperty({ enum: PlacementMethod, example: PlacementMethod.Direct })
  method!: PlacementMethod;

  @ApiProperty({ example: 2, description: 'Binary tree depth' })
  depth!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  placedAt!: string;
}

export class BinaryChildDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'Ada L.' })
  displayName!: string;

  @ApiProperty({ enum: PlacementSide, example: PlacementSide.Left })
  side!: PlacementSide;

  @ApiProperty({ enum: PlacementMethod, example: PlacementMethod.Direct })
  method!: PlacementMethod;

  @ApiProperty({ example: 2 })
  depth!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  placedAt!: string;
}

export class BinaryLegSummaryDto {
  @ApiPropertyOptional({ type: BinaryChildDto, nullable: true })
  child!: BinaryChildDto | null;

  @ApiProperty({ example: 3, description: 'Members in this leg, including the direct child' })
  size!: number;
}

export class BinarySubtreeNodeDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'RKPARENT001' })
  parentMemberId!: string;

  @ApiProperty({ enum: PlacementSide })
  side!: PlacementSide;

  @ApiProperty({ enum: PlacementMethod })
  method!: PlacementMethod;

  @ApiProperty({ example: 2, description: 'Depth relative to the queried member' })
  depth!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  placedAt!: string;
}

export class BinarySubtreeDto {
  @ApiProperty({ example: 3 })
  maxDepth!: number;

  @ApiProperty({ example: false, description: 'True when deeper members exist beyond maxDepth' })
  truncated!: boolean;

  @ApiProperty({ type: [BinarySubtreeNodeDto] })
  nodes!: BinarySubtreeNodeDto[];
}

export class NetworkSummaryDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiPropertyOptional({ example: 'RF7F3KQ2M9AB', nullable: true })
  referralCode!: string | null;

  @ApiProperty({ example: 0, description: 'Sponsor generation (0 = root member)' })
  generation!: number;

  @ApiPropertyOptional({ type: SponsorInfoDto, nullable: true })
  sponsor!: SponsorInfoDto | null;

  @ApiProperty({ example: 2 })
  directReferrals!: number;

  @ApiProperty({ example: 5 })
  totalDescendants!: number;

  @ApiProperty({ type: [GenerationCountDto] })
  generations!: GenerationCountDto[];

  @ApiProperty({
    example: {
      placement: null,
      depth: 0,
      left: { child: null, size: 0 },
      right: { child: null, size: 0 },
      totalDescendants: 0,
    },
    description: 'Binary placement summary (depth 0 = binary root with no placement record)',
  })
  binary!: {
    placement: PlacementInfoDto | null;
    depth: number;
    left: BinaryLegSummaryDto;
    right: BinaryLegSummaryDto;
    totalDescendants: number;
  };
}

export class NetworkSponsorResponseDto {
  @ApiPropertyOptional({ type: SponsorInfoDto, nullable: true })
  sponsor!: SponsorInfoDto | null;
}

export class NetworkReferralItemDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'Ada L.' })
  displayName!: string;

  @ApiProperty({ enum: AccountStatus })
  status!: AccountStatus;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  joinedAt!: string;

  @ApiPropertyOptional({ example: 1, description: 'Generation relative to the queried member' })
  generation?: number;
}

export class NetworkReferralListDto {
  @ApiProperty({ type: [NetworkReferralItemDto] })
  items!: NetworkReferralItemDto[];

  @ApiProperty({ example: 2 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class NetworkBinaryResponseDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiPropertyOptional({ type: PlacementInfoDto, nullable: true })
  placement!: PlacementInfoDto | null;

  @ApiProperty({ example: 0 })
  depth!: number;

  @ApiProperty({ type: BinaryLegSummaryDto })
  left!: BinaryLegSummaryDto;

  @ApiProperty({ type: BinaryLegSummaryDto })
  right!: BinaryLegSummaryDto;

  @ApiProperty({ example: 4 })
  totalDescendants!: number;

  @ApiProperty({ type: BinarySubtreeDto })
  subtree!: BinarySubtreeDto;
}

export class AncestorInfoDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'Ada L.' })
  displayName!: string;

  @ApiProperty({ example: 1, description: 'Generation of the ancestor from the tree root' })
  generation!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  since!: string;
}

export class NetworkGenealogyResponseDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiPropertyOptional({ example: 'RF7F3KQ2M9AB', nullable: true })
  referralCode!: string | null;

  @ApiProperty({ example: 1 })
  generation!: number;

  @ApiPropertyOptional({ type: SponsorInfoDto, nullable: true })
  sponsor!: SponsorInfoDto | null;

  @ApiProperty({ type: [AncestorInfoDto], description: 'Ancestry from the tree root to the direct sponsor' })
  ancestors!: AncestorInfoDto[];

  @ApiProperty({ type: [GenerationCountDto] })
  generations!: GenerationCountDto[];

  @ApiProperty({ example: 2 })
  directReferrals!: number;

  @ApiProperty({ example: 5 })
  totalDescendants!: number;

  @ApiProperty({ type: NetworkReferralListDto, description: 'Bounded, paginated descendants' })
  descendants!: NetworkReferralListDto;
}

export class ReferralLookupResponseDto {
  @ApiProperty({ example: true })
  valid!: boolean;

  @ApiProperty({ type: MemberDisplayDto })
  sponsor!: MemberDisplayDto;
}

export class AdminNetworkMemberDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'Ada' })
  firstName!: string;

  @ApiProperty({ example: 'Lovelace' })
  lastName!: string;

  @ApiProperty({ example: 'ada@example.com' })
  email!: string;

  @ApiProperty({ enum: MemberRole })
  role!: MemberRole;

  @ApiProperty({ enum: AccountStatus })
  status!: AccountStatus;

  @ApiPropertyOptional({ example: 'RF7F3KQ2M9AB', nullable: true })
  referralCode!: string | null;

  @ApiProperty({ example: 1 })
  generation!: number;

  @ApiPropertyOptional({ type: MemberDisplayDto, nullable: true })
  sponsor!: MemberDisplayDto | null;

  @ApiPropertyOptional({ type: PlacementInfoDto, nullable: true })
  placement!: PlacementInfoDto | null;
}

export class AdminMemberListDto {
  @ApiProperty({ type: [AdminNetworkMemberDto] })
  items!: AdminNetworkMemberDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class AdminGenealogyResponseDto {
  @ApiProperty({ type: AdminNetworkMemberDto })
  member!: AdminNetworkMemberDto;

  @ApiPropertyOptional({ type: SponsorInfoDto, nullable: true })
  sponsor!: SponsorInfoDto | null;

  @ApiProperty({ type: [AncestorInfoDto] })
  ancestors!: AncestorInfoDto[];

  @ApiProperty({ type: [GenerationCountDto] })
  generations!: GenerationCountDto[];

  @ApiProperty({ type: NetworkReferralListDto })
  descendants!: NetworkReferralListDto;
}

export class AdminBinaryResponseDto {
  @ApiProperty({ type: AdminNetworkMemberDto })
  member!: AdminNetworkMemberDto;

  @ApiPropertyOptional({ type: PlacementInfoDto, nullable: true })
  placement!: PlacementInfoDto | null;

  @ApiProperty({ type: BinaryLegSummaryDto })
  left!: BinaryLegSummaryDto;

  @ApiProperty({ type: BinaryLegSummaryDto })
  right!: BinaryLegSummaryDto;

  @ApiProperty({ type: BinarySubtreeDto })
  subtree!: BinarySubtreeDto;
}

export class SponsorLinkHistoryDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'RKSPONSOR01' })
  sponsorMemberId!: string;

  @ApiProperty({ example: 'RF7F3KQ2M9AB' })
  sponsorCode!: string;

  @ApiProperty({ type: [String], example: ['RKTREE00001'] })
  ancestors!: string[];

  @ApiProperty({ example: 1 })
  depth!: number;

  @ApiProperty({ enum: RelationshipStatus })
  status!: RelationshipStatus;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  endedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  endedByMemberId!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  endReason!: string | null;
}

export class PlacementHistoryDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'RKPARENT001' })
  parentMemberId!: string;

  @ApiProperty({ enum: PlacementSide })
  side!: PlacementSide;

  @ApiProperty({ enum: PlacementMethod })
  method!: PlacementMethod;

  @ApiProperty({ type: [String], example: ['RKTREE00001'] })
  ancestors!: string[];

  @ApiProperty({ example: 1 })
  depth!: number;

  @ApiProperty({ enum: RelationshipStatus })
  status!: RelationshipStatus;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  placedAt!: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  endedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  endedByMemberId!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  endReason!: string | null;
}

export class AdminHistoryResponseDto {
  @ApiProperty({ type: AdminNetworkMemberDto })
  member!: AdminNetworkMemberDto;

  @ApiProperty({ type: [SponsorLinkHistoryDto] })
  sponsorLinks!: SponsorLinkHistoryDto[];

  @ApiProperty({ type: [PlacementHistoryDto] })
  placements!: PlacementHistoryDto[];
}

export class IntegrityFindingDto {
  @ApiProperty({ example: 'SPONSOR_SELF_REFERENCE' })
  type!: string;

  @ApiProperty({ enum: ['ERROR', 'WARNING'], example: 'ERROR' })
  severity!: 'ERROR' | 'WARNING';

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB' })
  memberId?: string;

  @ApiProperty({ example: { sponsorMemberId: 'RK7F3KQ2M9AB' }, type: Object })
  details!: Record<string, string | number | boolean | null>;
}

export class IntegrityReportDto {
  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  checkedAt!: string;

  @ApiProperty({ example: 0 })
  findingCount!: number;

  @ApiProperty({ type: [IntegrityFindingDto] })
  findings!: IntegrityFindingDto[];
}