import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { PASSWORD_PATTERN, PASSWORD_RULE_MESSAGE } from '../auth/dto/register.dto';
import { AccountStatus } from '../common/enums/account-status.enum';
import { MemberRole } from '../common/enums/member-role.enum';
import { MembersService } from '../members/members.service';
import { Member, type MemberDocument } from '../members/schemas/member.schema';
import { AdminBootstrapError } from './admin-bootstrap.config';

export interface AdminBootstrapInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

export interface AdminBootstrapResult {
  memberId: string;
  email: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BOOTSTRAP_ACTOR_SERVICE = 'richkris-bootstrap-admin';

/**
 * Operator-controlled provisioning of the **first** administrator
 * (Phase 10.6, F-4).
 *
 * There is deliberately no HTTP endpoint: the only caller is the
 * `npm run bootstrap:admin` CLI, which runs with operator-supplied database
 * credentials. The operation refuses to run as soon as an ADMIN or SUPER_ADMIN
 * exists, so it can never be used to create additional administrators later.
 */
@Injectable()
export class AdminBootstrapService {
  constructor(
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    private readonly members: MembersService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async bootstrap(input: AdminBootstrapInput): Promise<AdminBootstrapResult> {
    const email = this.assertValidEmail(input.email);
    this.assertValidPassword(input.password);
    const firstName = this.assertName(input.firstName, 'firstName');
    const lastName = this.assertName(input.lastName, 'lastName');

    const existingAdministrator = await this.findExistingAdministrator();
    if (existingAdministrator) {
      this.audit.record({
        action: 'admin.bootstrap.refused',
        outcome: 'failure',
        metadata: { reason: 'administrator already exists' },
      });
      throw new AdminBootstrapError(
        'ADMIN_ALREADY_EXISTS',
        'An administrator already exists; initial bootstrap is only allowed once',
      );
    }

    const passwordHash = await this.passwords.hash(input.password);
    let created;
    try {
      created = await this.members.createMember({ firstName, lastName, email, passwordHash });
    } catch {
      this.audit.record({ action: 'admin.bootstrap.failed', outcome: 'failure' });
      throw new AdminBootstrapError(
        'BOOTSTRAP_FAILED',
        'The administrator account could not be created',
      );
    }

    const promoted = await this.memberModel
      .findByIdAndUpdate(
        created._id,
        {
          $set: {
            role: MemberRole.SuperAdmin,
            status: AccountStatus.Active,
            emailVerified: true,
            emailVerifiedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();

    const memberId = created.memberId;
    this.audit.record({
      action: 'admin.bootstrap.completed',
      outcome: 'success',
      actorRole: 'SYSTEM',
      targetMemberId: memberId,
      metadata: { role: MemberRole.SuperAdmin, source: 'cli' },
    });
    await this.audit.recordFinancial({
      module: 'auth',
      entityType: 'MEMBER',
      entityReference: memberId,
      eventType: 'admin.bootstrapped',
      outcome: 'success',
      actorService: BOOTSTRAP_ACTOR_SERVICE,
      reason: 'initial administrator provisioning (operator CLI)',
      newState: {
        role: promoted?.role ?? MemberRole.SuperAdmin,
        status: promoted?.status ?? AccountStatus.Active,
        emailVerified: true,
      },
      metadata: { source: 'cli', bootstrapEmail: email },
    });

    return { memberId, email };
  }

  private async findExistingAdministrator() {
    return this.memberModel
      .findOne({ role: { $in: [MemberRole.SuperAdmin, MemberRole.Admin] } })
      .select('_id memberId role')
      .lean()
      .exec();
  }

  private assertValidEmail(raw: string): string {
    const email = (raw ?? '').trim().toLowerCase();
    if (email.length === 0 || email.length > 254 || !EMAIL_PATTERN.test(email)) {
      throw new AdminBootstrapError('INVALID_INPUT', 'A valid administrator email address is required');
    }
    return email;
  }

  private assertValidPassword(password: string): void {
    if (typeof password !== 'string' || !PASSWORD_PATTERN.test(password)) {
      throw new AdminBootstrapError('INVALID_INPUT', PASSWORD_RULE_MESSAGE);
    }
  }

  private assertName(raw: string, field: 'firstName' | 'lastName'): string {
    const value = (raw ?? '').trim();
    if (value.length === 0 || value.length > 80) {
      throw new AdminBootstrapError('INVALID_INPUT', `${field} is required (1-80 characters)`);
    }
    return value;
  }
}