import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { DatabaseStatus, HealthResponseDto, ReadinessResponseDto } from './dto/health-response.dto';

/** Mongoose `Connection.readyState` values mapped to a stable vocabulary. */
const READY_STATE: Record<number, DatabaseStatus> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

@Injectable()
export class HealthService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
  ) {}

  getHealth(): HealthResponseDto {
    const database: DatabaseStatus = READY_STATE[this.connection?.readyState ?? 0] ?? 'disconnected';

    return {
      status: database === 'connected' ? 'ok' : 'degraded',
      application: {
        name: this.config.get<string>('app.name') ?? 'richkris-api',
        status: 'running',
        version: this.config.get<string>('app.version') ?? '0.0.0',
      },
      api: {
        status: 'up',
        prefix: `/${this.config.get<string>('http.apiPrefix') ?? 'api/v1'}`,
      },
      database: {
        status: database,
      },
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Readiness snapshot (Phase 10.3, M-7): the instance is ready to serve
   * traffic only while the MongoDB connection is fully connected. Deliberately
   * reports only the connection state — never the URI or any credential.
   */
  getReadiness(): ReadinessResponseDto {
    const database: DatabaseStatus = READY_STATE[this.connection?.readyState ?? 0] ?? 'disconnected';

    return {
      status: database === 'connected' ? 'ready' : 'not_ready',
      database: {
        status: database,
      },
      timestamp: new Date().toISOString(),
    };
  }
}