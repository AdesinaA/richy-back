import { ApiProperty } from '@nestjs/swagger';

export type OverallStatus = 'ok' | 'degraded';
export type DatabaseStatus = 'connected' | 'connecting' | 'disconnecting' | 'disconnected';

export class ApplicationStatusDto {
  @ApiProperty({ example: 'richkris-api' })
  name!: string;

  @ApiProperty({ example: 'running' })
  status!: 'running';

  @ApiProperty({ example: '0.1.0' })
  version!: string;
}

export class ApiStatusDto {
  @ApiProperty({ example: 'up' })
  status!: 'up';

  @ApiProperty({ example: '/api/v1' })
  prefix!: string;
}

export class DatabaseStatusDto {
  @ApiProperty({ enum: ['connected', 'connecting', 'disconnecting', 'disconnected'], example: 'connected' })
  status!: DatabaseStatus;
}

export class HealthResponseDto {
  @ApiProperty({ enum: ['ok', 'degraded'], example: 'ok' })
  status!: OverallStatus;

  @ApiProperty({ type: ApplicationStatusDto })
  application!: ApplicationStatusDto;

  @ApiProperty({ type: ApiStatusDto })
  api!: ApiStatusDto;

  @ApiProperty({ type: DatabaseStatusDto })
  database!: DatabaseStatusDto;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  timestamp!: string;
}

export type ReadinessStatus = 'ready' | 'not_ready';

/**
 * Readiness response (Phase 10.3, M-7). A load balancer / orchestrator uses
 * this to decide whether the instance should receive traffic: the endpoint
 * answers 200 only while the database connection is usable and 503 otherwise.
 */
export class ReadinessResponseDto {
  @ApiProperty({ enum: ['ready', 'not_ready'], example: 'ready' })
  status!: ReadinessStatus;

  @ApiProperty({ type: DatabaseStatusDto })
  database!: DatabaseStatusDto;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  timestamp!: string;
}