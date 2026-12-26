import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AppException } from '../exceptions/app.exception';
import { REQUEST_ID_HEADER } from '../interceptors/request-id.interceptor';
import { MonitoringService } from '../monitoring/monitoring.service';

interface ErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
  path: string;
  method: string;
  timestamp: string;
}

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/**
 * Renders every error as the standard RICHKRIS API envelope.
 * Stack traces and internal exception messages are logged, never returned in
 * production responses.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const http = host.switchToHttp();
    const request = http.getRequest<Request & { id?: string }>();
    const response = http.getResponse<Response>();

    const isProduction = (this.config?.get<string>('app.env') ?? process.env.NODE_ENV) === 'production';
    // Middleware-level failures (e.g. payload too large) bypass interceptors, so the
    // correlation id is created here if it does not exist yet.
    const requestId =
      request.id ?? (response.getHeader(REQUEST_ID_HEADER) as string | undefined) ?? randomUUID();
    response.setHeader(REQUEST_ID_HEADER, requestId);

    const { status, code, message, details } = this.resolve(exception, isProduction);

    const body: ErrorEnvelope = {
      success: false,
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        ...(requestId ? { requestId } : {}),
      },
      path: request.originalUrl ?? request.url ?? '',
      method: request.method ?? '',
      timestamp: new Date().toISOString(),
    };

    const logLine = `${request.method} ${body.path} -> ${status} ${code} (${requestId ?? 'no-request-id'})`;
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(logLine, exception instanceof Error ? exception.stack : String(exception));
      // Error monitoring hook (M-8): every 5xx is reported to the always-on
      // structured log sink and to any registered APM adapter. 4xx client
      // errors are never reported.
      this.monitoring?.captureError({
        code,
        statusCode: status,
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
        errorMessage: exception instanceof Error ? exception.message : String(exception),
        path: body.path,
        method: body.method,
        ...(requestId ? { requestId } : {}),
        timestamp: body.timestamp,
      });
    } else {
      this.logger.warn(logLine);
    }

    if (!response.headersSent) {
      response.status(status).json(body);
    }
  }

  private resolve(
    exception: unknown,
    isProduction: boolean,
  ): { status: number; code: string; message: string; details?: unknown } {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        details: isProduction ? undefined : exception.details,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const rawMessage =
        typeof payload === 'string'
          ? payload
          : Array.isArray((payload as { message?: unknown }).message)
            ? ((payload as { message: unknown[] }).message as unknown[])
            : ((payload as { message?: unknown }).message as string | undefined);

      if (Array.isArray(rawMessage)) {
        return {
          status,
          code: STATUS_CODES[status] === 'BAD_REQUEST' ? 'VALIDATION_ERROR' : (STATUS_CODES[status] ?? 'HTTP_ERROR'),
          message: 'Request validation failed',
          details: rawMessage,
        };
      }

      return {
        status,
        code: STATUS_CODES[status] ?? `HTTP_${status}`,
        message: typeof rawMessage === 'string' ? rawMessage : exception.message,
      };
    }

    // Framework-level HTTP errors (e.g. body-parser payload too large) carry a status code.
    const frameworkStatus = (exception as { status?: number; statusCode?: number } | null)?.status ??
      (exception as { statusCode?: number } | null)?.statusCode;
    if (typeof frameworkStatus === 'number' && frameworkStatus >= 400 && frameworkStatus < 500) {
      return {
        status: frameworkStatus,
        code: STATUS_CODES[frameworkStatus] ?? `HTTP_${frameworkStatus}`,
        message: frameworkStatus === 413 ? 'Request payload too large' : 'Request could not be processed',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      details: undefined,
    };
  }
}