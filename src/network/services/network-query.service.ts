import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PipelineStage } from 'mongoose';
import { AuditService } from '../../audit/audit.service';
import type { AuthenticatedMember } from '../../auth/interfaces/authenticated-member.interface';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { AppException } from '../../common/exceptions/app.exception';
import { Member, MemberDocument } from '../../members/schemas/member.schema';
import { MembersService } from '../../members/members.service';
import type {
  AdminGenealogyQueryDto,
  AdminSearchQueryDto,
  GenealogyQueryDto,
  ReferralsQueryDto,
  TreeQueryDto,
} from '../dto/network-query.dto';
import type {
  AdminBinaryResponseDto,
  AdminGenealogyResponseDto,
  AdminHistoryResponseDto,
  AdminMemberListDto,
  AdminNetworkMemberDto,
  AncestorInfoDto,
  BinaryLegSummaryDto,
  BinarySubtreeDto,
  GenerationCountDto,
  IntegrityFindingDto,
  IntegrityReportDto,
  NetworkBinaryResponseDto,
  NetworkGenealogyResponseDto,
  NetworkReferralItemDto,
  NetworkReferralListDto,
  NetworkSponsorResponseDto,
  NetworkSummaryDto,
  PlacementHistoryDto,
  PlacementInfoDto,
  ReferralLookupResponseDto,
  SponsorInfoDto,
  SponsorLinkHistoryDto,
} from '../dto/network-response.dto';
import { RelationshipStatus } from '../enums/relationship-status.enum';
import { normalizeReferralCode } from '../referral-code.util';
import { BinaryPlacement, BinaryPlacementDocument } from '../schemas/binary-placement.schema';
import { SponsorLink, SponsorLinkDocument } from '../schemas/sponsor-link.schema';
import { BinaryPlacementService, type BinarySubtree } from './binary-placement.service';
import { SponsorGenealogyService } from './sponsor-genealogy.service';

const SUMMARY_MAX_GENERATIONS = 10;
const AUDIT_ROW_LIMIT = 100;

const maskedName = (member: MemberDocument): string => {
  const last = (member.lastName ?? '').trim();
  return `${member.firstName} ${last ? `${last.charAt(0).toUpperCase()}.` : ''}`.trim();
};

const iso = (value?: Date | null): string => (value ? value.toISOString() : new Date(0).toISOString());

const pagesOf = (total: number, limit: number): number => (total === 0 ? 0 : Math.ceil(total / limit));

type AggregateCapable = {
  aggregate: <T>(pipeline: PipelineStage[]) => { exec: () => Promise<T[]> };
};

/**
 * Read side of the network module: member-facing summaries, the public
 * referral lookup and administrative inspection. Every response is built from
 * explicit whitelists of public fields (public member ids and masked names);
 * internal ids never leave this service.
 */
@Injectable()
export class NetworkQueryService {
  constructor(
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    @InjectModel(SponsorLink.name) private readonly sponsorLinkModel: Model<SponsorLinkDocument>,
    @InjectModel(BinaryPlacement.name) private readonly placementModel: Model<BinaryPlacementDocument>,
    private readonly members: MembersService,
    private readonly sponsors: SponsorGenealogyService,
    private readonly placements: BinaryPlacementService,
    private readonly audit: AuditService,
  ) {}

  // ---- Member-facing -------------------------------------------------------

  async getOwnSummary(actor: AuthenticatedMember): Promise<NetworkSummaryDto> {
    return this.buildSummary(await this.requireMember(actor.id));
  }

  async getOwnSponsor(actor: AuthenticatedMember): Promise<NetworkSponsorResponseDto> {
    const member = await this.requireMember(actor.id);
    const link = await this.sponsors.getActiveLink(String(member._id));
    return { sponsor: await this.buildSponsorInfo(link) };
  }

  async getOwnReferrals(actor: AuthenticatedMember, query: ReferralsQueryDto): Promise<NetworkReferralListDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const member = await this.requireMember(actor.id);
    const result = await this.sponsors.listDirectReferrals(String(member._id), page, limit);
    const members = await this.loadMembers(result.items.map((link) => link.memberRef));
    const items = result.items.map((link) => {
      const doc = members.get(String(link.memberRef));
      return {
        memberId: link.memberPublicId,
        displayName: doc ? maskedName(doc) : link.memberPublicId,
        status: doc?.status ?? AccountStatus.PendingVerification,
        joinedAt: iso(link.createdAt),
        generation: 1,
      };
    });
    return { items, total: result.total, page, limit, pages: pagesOf(result.total, limit) };
  }

  async getOwnBinary(actor: AuthenticatedMember, query: TreeQueryDto): Promise<NetworkBinaryResponseDto> {
    const depth = query.depth ?? 3;
    const member = await this.requireMember(actor.id);
    return this.buildBinaryView(member, depth);
  }

  async getOwnGenealogy(actor: AuthenticatedMember, query: GenealogyQueryDto): Promise<NetworkGenealogyResponseDto> {
    const member = await this.requireMember(actor.id);
    const depth = query.depth ?? 3;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const memberId = String(member._id);
    const [link, directReferrals, totalDescendants, generations, descendantResult] = await Promise.all([
      this.sponsors.getActiveLink(memberId),
      this.sponsors.countDirectReferrals(memberId),
      this.sponsors.countDescendants(memberId, depth),
      this.sponsors.countGenerations(memberId, depth),
      this.sponsors.listDescendants(memberId, { maxRelativeDepth: depth, page, limit }),
    ]);

    return {
      memberId: member.memberId,
      referralCode: member.referralCode ?? null,
      generation: link?.depth ?? 0,
      sponsor: await this.buildSponsorInfo(link),
      ancestors: await this.buildAncestors(link, member),
      generations: this.toGenerationCounts(generations),
      directReferrals,
      totalDescendants,
      descendants: await this.toDescendantList(descendantResult.items, descendantResult.total, descendantResult.memberGeneration, page, limit),
    };
  }

  /** Public referral validation: returns only a masked sponsor identity. */
  async lookupReferral(code: string): Promise<ReferralLookupResponseDto> {
    const { sponsor } = await this.sponsors.resolveSponsor(code);
    return { valid: true, sponsor: { memberId: sponsor.memberId, displayName: maskedName(sponsor) } };
  }

  // ---- Administrative ------------------------------------------------------

  async searchMembers(query: AdminSearchQueryDto): Promise<AdminMemberListDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const filter: Record<string, unknown> = {};
    if (query.referralCode?.trim()) {
      filter.referralCode = normalizeReferralCode(query.referralCode);
    }
    if (query.memberId?.trim()) {
      filter.memberId = query.memberId.trim().toUpperCase();
    }
    if (Object.keys(filter).length === 0) {
      throw new AppException(
        'VALIDATION_ERROR',
        'Provide a referralCode or memberId to search for',
        HttpStatus.BAD_REQUEST,
      );
    }

    const [docs, total] = await Promise.all([
      this.memberModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.memberModel.countDocuments(filter).exec(),
    ]);

    return {
      items: await this.buildAdminBriefs(docs),
      total,
      page,
      limit,
      pages: pagesOf(total, limit),
    };
  }

  async inspectGenealogy(identifier: string, query: AdminGenealogyQueryDto): Promise<AdminGenealogyResponseDto> {
    const member = await this.requireMember(identifier);
    const depth = query.depth ?? 3;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const memberId = String(member._id);

    const [link, generations, descendantResult] = await Promise.all([
      this.sponsors.getActiveLink(memberId),
      this.sponsors.countGenerations(memberId, depth),
      this.sponsors.listDescendants(memberId, { maxRelativeDepth: depth, page, limit }),
    ]);

    return {
      member: (await this.buildAdminBriefs([member]))[0],
      sponsor: await this.buildSponsorInfo(link),
      ancestors: await this.buildAncestors(link, member),
      generations: this.toGenerationCounts(generations),
      descendants: await this.toDescendantList(
        descendantResult.items,
        descendantResult.total,
        descendantResult.memberGeneration,
        page,
        limit,
      ),
    };
  }

  async inspectBinary(identifier: string, query: TreeQueryDto): Promise<AdminBinaryResponseDto> {
    const member = await this.requireMember(identifier);
    const depth = query.depth ?? 3;
    const view = await this.buildBinaryView(member, depth);
    return {
      member: (await this.buildAdminBriefs([member]))[0],
      placement: view.placement,
      left: view.left,
      right: view.right,
      subtree: view.subtree,
    };
  }

  async getRelationshipHistory(actor: AuthenticatedMember, identifier: string): Promise<AdminHistoryResponseDto> {
    const member = await this.requireMember(identifier);
    const [briefs, links, placements] = await Promise.all([
      this.buildAdminBriefs([member]),
      this.sponsors.getLinkHistory(String(member._id)),
      this.placements.getPlacementHistory(String(member._id)),
    ]);

    this.audit.record({
      action: 'network.admin.history.viewed',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      targetMemberId: member.memberId,
      metadata: { sponsorLinks: links.length, placements: placements.length },
    });

    return {
      member: briefs[0],
      sponsorLinks: links.map((link) => ({
        memberId: link.memberPublicId,
        sponsorMemberId: link.sponsorPublicId,
        sponsorCode: link.sponsorCode,
        ancestors: link.ancestors.map((ancestor) => String(ancestor)),
        depth: link.depth,
        status: link.status,
        createdAt: iso(link.createdAt),
        endedAt: link.endedAt ? link.endedAt.toISOString() : null,
        endedByMemberId: link.endedByMemberId ?? null,
        endReason: link.endReason ?? null,
      })),
      placements: placements.map((placement) => ({
        memberId: placement.memberPublicId,
        parentMemberId: placement.parentPublicId,
        side: placement.side,
        method: placement.method,
        ancestors: placement.ancestors.map((ancestor) => String(ancestor)),
        depth: placement.depth,
        status: placement.status,
        placedAt: iso(placement.placedAt),
        createdAt: iso(placement.createdAt),
        endedAt: placement.endedAt ? placement.endedAt.toISOString() : null,
        endedByMemberId: placement.endedByMemberId ?? null,
        endReason: placement.endReason ?? null,
      })),
    };
  }

  /**
   * Audits relationship collections for records no correct write path could
   * produce: self references, cycles, duplicate slots, path/depth mismatches
   * and dangling references. Read-only.
   */
  async runIntegrityAudit(actor: AuthenticatedMember): Promise<IntegrityReportDto> {
    const active = { status: RelationshipStatus.Active };
    const findings: IntegrityFindingDto[] = [
      ...(await this.collectFindings(
        this.sponsorLinkModel,
        'SPONSOR_SELF_REFERENCE',
        [
          { $match: { ...active, $expr: { $eq: ['$memberRef', '$sponsorRef'] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, sponsorPublicId: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { sponsorMemberId: String(row.sponsorPublicId ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.placementModel,
        'PLACEMENT_SELF_REFERENCE',
        [
          { $match: { ...active, $expr: { $eq: ['$memberRef', '$parentRef'] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, parentPublicId: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { parentMemberId: String(row.parentPublicId ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.sponsorLinkModel,
        'SPONSOR_CYCLE',
        [
          { $match: { ...active, $expr: { $in: ['$memberRef', '$ancestors'] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, sponsorPublicId: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { sponsorMemberId: String(row.sponsorPublicId ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.placementModel,
        'PLACEMENT_CYCLE',
        [
          { $match: { ...active, $expr: { $in: ['$memberRef', '$ancestors'] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, parentPublicId: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { parentMemberId: String(row.parentPublicId ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.placementModel,
        'DUPLICATE_BINARY_SLOT',
        [
          { $match: active },
          {
            $group: {
              _id: { parentRef: '$parentRef', side: '$side' },
              count: { $sum: 1 },
              members: { $push: '$memberPublicId' },
            },
          },
          { $match: { count: { $gt: 1 } } },
          { $limit: AUDIT_ROW_LIMIT },
        ],
        (row) => ({
          details: {
            parentRef: String((row._id as { parentRef?: unknown })?.parentRef ?? ''),
            side: String((row._id as { side?: unknown })?.side ?? ''),
            count: Number(row.count ?? 0),
            members: Array.isArray(row.members) ? row.members.map(String).join(',') : '',
          },
        }),
      )),
      ...(await this.collectFindings(
        this.sponsorLinkModel,
        'SPONSOR_PATH_MISMATCH',
        [
          { $match: active },
          {
            $match: {
              $expr: {
                $or: [
                  { $ne: [{ $size: '$ancestors' }, '$depth'] },
                  { $ne: [{ $arrayElemAt: ['$ancestors', -1] }, '$sponsorRef'] },
                ],
              },
            },
          },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, depth: 1, sponsorPublicId: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { depth: Number(row.depth ?? 0), sponsorMemberId: String(row.sponsorPublicId ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.placementModel,
        'PLACEMENT_PATH_MISMATCH',
        [
          { $match: active },
          {
            $match: {
              $expr: {
                $or: [
                  { $ne: [{ $size: '$ancestors' }, '$depth'] },
                  { $ne: [{ $arrayElemAt: ['$ancestors', -1] }, '$parentRef'] },
                ],
              },
            },
          },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, depth: 1, parentPublicId: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { depth: Number(row.depth ?? 0), parentMemberId: String(row.parentPublicId ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.sponsorLinkModel,
        'SPONSOR_DANGLING_MEMBER',
        [
          { $match: active },
          { $lookup: { from: 'members', localField: 'memberRef', foreignField: '_id', as: 'linked' } },
          { $match: { $expr: { $eq: [{ $size: '$linked' }, 0] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, memberRef: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { memberRef: String(row.memberRef ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.sponsorLinkModel,
        'SPONSOR_DANGLING_SPONSOR',
        [
          { $match: active },
          { $lookup: { from: 'members', localField: 'sponsorRef', foreignField: '_id', as: 'linked' } },
          { $match: { $expr: { $eq: [{ $size: '$linked' }, 0] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, sponsorRef: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { sponsorRef: String(row.sponsorRef ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.placementModel,
        'PLACEMENT_DANGLING_MEMBER',
        [
          { $match: active },
          { $lookup: { from: 'members', localField: 'memberRef', foreignField: '_id', as: 'linked' } },
          { $match: { $expr: { $eq: [{ $size: '$linked' }, 0] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, memberRef: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { memberRef: String(row.memberRef ?? '') },
        }),
      )),
      ...(await this.collectFindings(
        this.placementModel,
        'PLACEMENT_DANGLING_PARENT',
        [
          { $match: active },
          { $lookup: { from: 'members', localField: 'parentRef', foreignField: '_id', as: 'linked' } },
          { $match: { $expr: { $eq: [{ $size: '$linked' }, 0] } } },
          { $limit: AUDIT_ROW_LIMIT },
          { $project: { _id: 0, memberPublicId: 1, parentRef: 1 } },
        ],
        (row) => ({
          memberId: String(row.memberPublicId ?? ''),
          details: { parentRef: String(row.parentRef ?? '') },
        }),
      )),
    ];

    this.audit.record({
      action: 'network.admin.integrity_audit',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { findingCount: findings.length },
    });

    return { checkedAt: new Date().toISOString(), findingCount: findings.length, findings };
  }

  // ---- Builders ------------------------------------------------------------

  private async requireMember(identifier: string): Promise<MemberDocument> {
    const member = await this.members.findByIdentifier(identifier);
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    return member;
  }

  private async loadMembers(refs: Array<Types.ObjectId | string>): Promise<Map<string, MemberDocument>> {
    const ids = refs.map((ref) => String(ref)).filter((id) => Types.ObjectId.isValid(id));
    if (ids.length === 0) {
      return new Map();
    }
    const docs = await this.memberModel.find({ _id: { $in: ids } }).exec();
    return new Map(docs.map((doc) => [String(doc._id), doc]));
  }

  private async buildSummary(member: MemberDocument): Promise<NetworkSummaryDto> {
    const memberId = String(member._id);
    const [link, directReferrals, totalDescendants, generations, placement, children, binaryDescendants] =
      await Promise.all([
        this.sponsors.getActiveLink(memberId),
        this.sponsors.countDirectReferrals(memberId),
        this.sponsors.countDescendants(memberId),
        this.sponsors.countGenerations(memberId, SUMMARY_MAX_GENERATIONS),
        this.placements.getActivePlacement(memberId),
        this.placements.getChildren(memberId),
        this.placements.countDescendants(memberId),
      ]);

    const [left, right] = await Promise.all([
      this.buildLeg(children.left),
      this.buildLeg(children.right),
    ]);

    return {
      memberId: member.memberId,
      referralCode: member.referralCode ?? null,
      generation: link?.depth ?? 0,
      sponsor: await this.buildSponsorInfo(link),
      directReferrals,
      totalDescendants,
      generations: this.toGenerationCounts(generations),
      binary: {
        placement: this.toPlacementInfo(placement),
        depth: placement?.depth ?? 0,
        left,
        right,
        totalDescendants: binaryDescendants,
      },
    };
  }

  private async buildBinaryView(member: MemberDocument, depth: number): Promise<NetworkBinaryResponseDto> {
    const memberId = String(member._id);
    const [placement, children, subtree, totalDescendants] = await Promise.all([
      this.placements.getActivePlacement(memberId),
      this.placements.getChildren(memberId),
      this.placements.getSubtree(memberId, depth),
      this.placements.countDescendants(memberId),
    ]);
    const [left, right] = await Promise.all([
      this.buildLeg(children.left),
      this.buildLeg(children.right),
    ]);
    return {
      memberId: member.memberId,
      placement: this.toPlacementInfo(placement),
      depth: placement?.depth ?? 0,
      left,
      right,
      totalDescendants,
      subtree: this.toSubtree(subtree, placement?.depth ?? 0),
    };
  }

  private async buildSponsorInfo(link: SponsorLinkDocument | null): Promise<SponsorInfoDto | null> {
    if (!link) {
      return null;
    }
    const sponsor = await this.memberModel.findById(link.sponsorRef).exec();
    return {
      memberId: link.sponsorPublicId,
      displayName: sponsor ? maskedName(sponsor) : link.sponsorPublicId,
      sponsorCode: link.sponsorCode,
      generation: link.depth,
      since: iso(link.createdAt),
    };
  }

  private async buildAncestors(link: SponsorLinkDocument | null, member: MemberDocument): Promise<AncestorInfoDto[]> {
    if (!link || link.ancestors.length === 0) {
      return [];
    }
    const ancestorIds = link.ancestors.map((ancestor) => new Types.ObjectId(String(ancestor)));
    const [members, ancestorLinks] = await Promise.all([
      this.loadMembers(ancestorIds),
      this.sponsorLinkModel
        .find({ memberRef: { $in: ancestorIds }, status: RelationshipStatus.Active })
        .exec(),
    ]);
    const linksByMember = new Map(ancestorLinks.map((ancestorLink) => [String(ancestorLink.memberRef), ancestorLink]));
    return ancestorIds.map((ancestorId, index) => {
      const ancestor = members.get(String(ancestorId));
      const ancestorLink = linksByMember.get(String(ancestorId));
      return {
        memberId: ancestor?.memberId ?? String(ancestorId),
        displayName: ancestor ? maskedName(ancestor) : String(ancestorId),
        generation: index + 1,
        since: iso(ancestorLink?.createdAt ?? ancestor?.registeredAt ?? member.registeredAt),
      };
    });
  }

  private toPlacementInfo(placement: BinaryPlacementDocument | null): PlacementInfoDto | null {
    if (!placement) {
      return null;
    }
    return {
      parentMemberId: placement.parentPublicId,
      side: placement.side,
      method: placement.method,
      depth: placement.depth,
      placedAt: iso(placement.placedAt),
    };
  }

  private async buildLeg(child: BinaryPlacementDocument | null): Promise<BinaryLegSummaryDto> {
    if (!child) {
      return { child: null, size: 0 };
    }
    const members = await this.loadMembers([child.memberRef]);
    const member = members.get(String(child.memberRef));
    const size = 1 + (await this.placements.countDescendants(String(child.memberRef)));
    return {
      child: {
        memberId: child.memberPublicId,
        displayName: member ? maskedName(member) : child.memberPublicId,
        side: child.side,
        method: child.method,
        depth: child.depth,
        placedAt: iso(child.placedAt),
      },
      size,
    };
  }

  private toSubtree(subtree: BinarySubtree, baseDepth: number): BinarySubtreeDto {
    return {
      maxDepth: subtree.maxDepth,
      truncated: subtree.truncated,
      nodes: subtree.nodes.map((node) => ({
        memberId: node.memberPublicId,
        parentMemberId: node.parentPublicId,
        side: node.side,
        method: node.method,
        depth: node.depth - baseDepth,
        placedAt: iso(node.placedAt),
      })),
    };
  }

  private toGenerationCounts(rows: Array<{ generation: number; count: number }>): GenerationCountDto[] {
    return rows.map((row) => ({ generation: row.generation, count: row.count }));
  }

  private async toDescendantList(
    links: SponsorLinkDocument[],
    total: number,
    memberGeneration: number,
    page: number,
    limit: number,
  ): Promise<NetworkReferralListDto> {
    const members = await this.loadMembers(links.map((link) => link.memberRef));
    const items: NetworkReferralItemDto[] = links.map((link) => {
      const doc = members.get(String(link.memberRef));
      return {
        memberId: link.memberPublicId,
        displayName: doc ? maskedName(doc) : link.memberPublicId,
        status: doc?.status ?? AccountStatus.PendingVerification,
        joinedAt: iso(link.createdAt),
        generation: link.depth - memberGeneration,
      };
    });
    return { items, total, page, limit, pages: pagesOf(total, limit) };
  }

  private async buildAdminBriefs(docs: MemberDocument[]): Promise<AdminNetworkMemberDto[]> {
    if (docs.length === 0) {
      return [];
    }
    const refs = docs.map((doc) => new Types.ObjectId(String(doc._id)));
    const [links, placements] = await Promise.all([
      this.sponsorLinkModel.find({ memberRef: { $in: refs }, status: RelationshipStatus.Active }).exec(),
      this.placementModel.find({ memberRef: { $in: refs }, status: RelationshipStatus.Active }).exec(),
    ]);
    const linkByMember = new Map(links.map((link) => [String(link.memberRef), link]));
    const placementByMember = new Map(placements.map((placement) => [String(placement.memberRef), placement]));
    const sponsorDocs = await this.loadMembers(links.map((link) => link.sponsorRef));

    return docs.map((doc) => {
      const link = linkByMember.get(String(doc._id)) ?? null;
      const placement = placementByMember.get(String(doc._id)) ?? null;
      const sponsorDoc = link ? sponsorDocs.get(String(link.sponsorRef)) : undefined;
      return {
        memberId: doc.memberId,
        firstName: doc.firstName,
        lastName: doc.lastName,
        email: doc.email,
        role: doc.role,
        status: doc.status,
        referralCode: doc.referralCode ?? null,
        generation: link?.depth ?? 0,
        sponsor: link
          ? {
              memberId: link.sponsorPublicId,
              displayName: sponsorDoc ? maskedName(sponsorDoc) : link.sponsorPublicId,
            }
          : null,
        placement: this.toPlacementInfo(placement),
      };
    });
  }

  private async collectFindings(
    model: AggregateCapable,
    type: string,
    pipeline: PipelineStage[],
    describe: (row: Record<string, unknown>) => {
      memberId?: string;
      details: Record<string, string | number | boolean | null>;
    },
  ): Promise<IntegrityFindingDto[]> {
    const rows = await model.aggregate<Record<string, unknown>>(pipeline).exec();
    return rows.map((row) => {
      const { memberId, details } = describe(row);
      return {
        type,
        severity: 'ERROR' as const,
        ...(memberId ? { memberId } : {}),
        details,
      };
    });
  }
}