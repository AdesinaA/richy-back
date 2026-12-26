import { Controller, Get, HttpStatus } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AppException } from '../common/exceptions/app.exception';
import { HealthResponseDto, ReadinessResponseDto } from './dto/health-response.dto';
import { HealthService } from './health.service';

@ApiTags('Health')
@Controller('health')
@Public()
// Phase 10.6 (F-2): infrastructure probes must answer the load balancer /
// orchestrator even when ordinary client traffic from the same address has
// exhausted the global rate limit. Both routes are read-only, expose only the
// connection state/version/timestamp, are `@Public()` and are excluded from
// request logging, so removing them from the throttler is not an abuse channel.
@SkipThrottle()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({
    summary: 'Application liveness and dependency status',
    description: 'Reports API liveness, database connection state, application version and the server timestamp.',
  })
  @ApiOkResponse({ type: HealthResponseDto, description: 'Service status snapshot' })
  @ApiErrorResponses(429, 500)
  getHealth(): HealthResponseDto {
    return this.healthService.getHealth();
  }

  /**
   * Dedicated readiness probe (Phase 10.3, M-7). 200 while the database
   * connection is ready, 503 otherwise, so a load balancer or orchestrator
   * drains an instance that has lost its database instead of routing traffic
   * to it. `/health` remains the combined liveness/dependency snapshot.
   */
  @Get('ready')
  @ApiOperation({
    summary: 'Readiness probe',
    description:
      'Returns 200 when the API is ready to serve requests (database connected) and 503 when it is not ready to receive traffic.',
  })
  @ApiOkResponse({ type: ReadinessResponseDto, description: 'Service is ready' })
  @ApiErrorResponses(429, 503)
  getReadiness(): ReadinessResponseDto {
    const readiness = this.healthService.getReadiness();
    if (readiness.status !== 'ready') {
      throw new AppException(
        'NOT_READY',
        'Service is not ready: the database connection is unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return readiness;
  }
}