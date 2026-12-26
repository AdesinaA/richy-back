import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { MAIL_TRANSPORT, MailDeliveryResult, MailTransport } from './mail.types';

export interface VerificationEmailInput {
  to: string;
  firstName: string;
  token: string;
}

export interface PasswordResetEmailInput {
  to: string;
  firstName: string;
  token: string;
}

/**
 * Transactional email abstraction. Authentication logic depends on this service,
 * never on a concrete provider. Links contain single-use tokens and are never
 * logged; the transport result records whether a provider actually accepted the
 * message.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    private readonly config: ConfigService,
  ) {}

  private publicUrl(): string {
    return this.config.getOrThrow<string>('mail.appPublicUrl').replace(/\/+$/, '');
  }

  async sendVerificationEmail(input: VerificationEmailInput): Promise<MailDeliveryResult> {
    const link = `${this.publicUrl()}/verify-email?token=${encodeURIComponent(input.token)}`;
 const result = await this.transport.send({
 to: input.to,
 subject: 'Verify your RICHKRIS email address',
 idempotencyKey: this.operationKey('verification', input.token),
      text: [
        `Hello ${input.firstName},`,
        '',
        'Please confirm your email address to activate your RICHKRIS account:',
        link,
        '',
        'If you did not create this account you can ignore this message.',
      ].join('\n'),
    });
    this.logResult('verification', result);
    return result;
  }

  async sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<MailDeliveryResult> {
    const link = `${this.publicUrl()}/reset-password?token=${encodeURIComponent(input.token)}`;
 const result = await this.transport.send({
 to: input.to,
 subject: 'Reset your RICHKRIS password',
 idempotencyKey: this.operationKey('password-reset', input.token),
      text: [
        `Hello ${input.firstName},`,
        '',
        'A password reset was requested for your RICHKRIS account:',
        link,
        '',
        'If you did not request this, no action is needed and your password stays unchanged.',
      ].join('\n'),
    });
    this.logResult('password reset', result);
    return result;
  }

 private operationKey(kind: string, token: string): string {
 return createHash('sha256').update(`${kind}:${token}`).digest('hex');
 }

 private logResult(kind: string, result: MailDeliveryResult): void {
    if (!result.delivered) {
      this.logger.warn(`The ${kind} email was NOT delivered (provider=${result.provider}).`);
    }
  }
}