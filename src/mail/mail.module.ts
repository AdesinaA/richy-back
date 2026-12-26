import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailProviderKind } from '../config/env.validation';
import { MailService } from './mail.service';
import { MAIL_TRANSPORT, MailTransport } from './mail.types';
import { ResendMailTransport } from './transports/resend-mail.transport';

@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): MailTransport => {
 const kind = config.getOrThrow<EmailProviderKind>('mail.provider');
 if (kind !== EmailProviderKind.Resend) {
   throw new Error(`Unsupported email provider: ${String(kind)}`);
 }
 const apiKey = config.getOrThrow<string>('mail.resendApiKey');
 const replyTo = config.get<string>('mail.replyTo');
 return new ResendMailTransport({
   apiKey,
   from: config.getOrThrow<string>('mail.from'),
   ...(replyTo ? { replyTo } : {}),
 });
      },
    },
    MailService,
  ],
  exports: [MailService, MAIL_TRANSPORT],
})
export class MailModule {}