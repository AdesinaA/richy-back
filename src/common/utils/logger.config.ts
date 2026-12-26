import type { ConfigService } from '@nestjs/config';
import type { Params } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const REQUEST_ID_HEADER = 'x-request-id';

function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const header = req.headers[REQUEST_ID_HEADER];
  const incoming = Array.isArray(header) ? header[0] : header;
  const id = incoming && incoming.length > 0 && incoming.length <= 128 ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}

/**
 * Structured logging configuration.
 * - Pretty, verbose logs in development; single-line JSON in production.
 * - Credentials, cookies and tokens are redacted and never logged.
 * - Health probes are excluded from automatic request logging.
 */
export function buildLoggerParams(config: ConfigService): Params {
  const env = config.get<string>('app.env') ?? process.env.NODE_ENV ?? 'development';
  const level = config.get<string>('logging.level') ?? 'info';
  const isProduction = env === 'production';
  const isSilent = level === 'silent';

  return {
    pinoHttp: {
      level,
      genReqId: resolveRequestId,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-api-key"]',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
      serializers: {
        req: (req: { id?: string; method?: string; url?: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: {
        ignore: (req: IncomingMessage) => (req.url ?? '').startsWith('/api/v1/health'),
      },
      transport:
        isProduction || isSilent
          ? undefined
          : {
              target: 'pino-pretty',
              options: {
                singleLine: true,
                translateTime: 'SYS:standard',
                colorize: true,
                ignore: 'pid,hostname',
              },
            },
    },
  };
}