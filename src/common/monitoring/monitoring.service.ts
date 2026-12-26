import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

/**
 * Error monitoring hook (Phase 10.3, M-8).
 *
 * The audit found no integration point for an APM / error-tracking system:
 * structured pino logs written to stdout were the only sink. This service is
 * that integration point:
 *
 * - it always emits one structured log record (`monitoring: true`) through
 *   the application logger, which is the single-line JSON stream on stdout that
 *   the platform log collector ships (see README §observability);
 * - external adapters (Sentry, APM agents, webhook forwarders) register
 *   through the `ERROR_MONITORING_SINKS` multi-provider token, so wiring one in
 *   is a provider registration, not a change to error handling.
 *
 * Sink failures are isolated: monitoring must never break error handling.
 */

/** Sanitised description of an unexpected server error. Never carries payloads. */
export interface ErrorMonitoringEvent {
  code: string;
  statusCode: number;
  errorName: string;
  errorMessage: string;
  path: string;
  method: string;
  requestId?: string;
  timestamp: string;
}

/** Adapter contract implemented by an APM / error-tracking integration. */
export interface ErrorMonitoringSink {
  captureError(event: ErrorMonitoringEvent): void;
}

/**
 * Multi-provider token: `{ provide: ERROR_MONITORING_SINKS, useValue: [sink], multi: true }`
 * registers an adapter without changing any other wiring.
 */
export const ERROR_MONITORING_SINKS = 'ERROR_MONITORING_SINKS';

const MAX_MESSAGE_LENGTH = 500;

/** Connection strings can appear in driver error messages; never emit them. */
const CONNECTION_STRING_PATTERN = /mongodb(\+srv)?:\/\/[^\s"']+/gi;

function sanitiseMessage(message: string): string {
  const withoutCredentials = message.replace(CONNECTION_STRING_PATTERN, 'mongodb://[redacted]');
  return withoutCredentials.length > MAX_MESSAGE_LENGTH
    ? `${withoutCredentials.slice(0, MAX_MESSAGE_LENGTH)}…`
    : withoutCredentials;
}

@Injectable()
export class MonitoringService {
  private readonly logger = new Logger('Monitoring');

  constructor(
    @Optional() @Inject(ERROR_MONITORING_SINKS) private readonly sinks: ErrorMonitoringSink[] = [],
  ) {}

  captureError(event: ErrorMonitoringEvent): void {
    const sanitised: ErrorMonitoringEvent = {
      ...event,
      errorMessage: sanitiseMessage(event.errorMessage),
    };

    // Always-on sink: a dedicated structured log line for the log collector.
    this.logger.error(JSON.stringify({ monitoring: true, ...sanitised }));

    for (const sink of this.sinks ?? []) {
      try {
        sink.captureError(sanitised);
      } catch (error) {
        this.logger.warn(`Error monitoring sink failed: ${(error as Error).name}`);
      }
    }
  }
}