import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuditModule } from '../audit/audit.module';
import { MailModule } from '../mail/mail.module';
import { MembersModule } from '../members/members.module';
import { NetworkModule } from '../network/network.module';
import { PaymentsModule } from '../payments/payments.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { SessionsModule } from './sessions.module';
import { TokenService } from './token.service';

@Module({
  imports: [
    ConfigModule,
    AuditModule,
    MailModule,
    MembersModule,
    NetworkModule,
    PaymentsModule,
    SessionsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('auth.jwtSecret'),
        signOptions: {
          issuer: config.getOrThrow<string>('auth.jwtIssuer'),
          audience: config.getOrThrow<string>('auth.jwtAudience'),
          algorithm: 'HS256',
        },
        verifyOptions: {
          issuer: config.getOrThrow<string>('auth.jwtIssuer'),
          audience: config.getOrThrow<string>('auth.jwtAudience'),
          algorithms: ['HS256'],
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, PasswordService, TokenService],
  exports: [PasswordService, TokenService, SessionsModule],
})
export class AuthModule {}