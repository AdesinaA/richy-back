import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { runWithAuditContext } from '../../audit/audit-context';

export const REQUEST_ID_HEADER = 'x-request-id';

type RequestWithId = Request & { id?: string };

/**
 * Guarantees every HTTP request carries a correlation id (reusing the value
 * assigned by pino-http when present) and echoes it back on the response.
 */
@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();

    if (!request.id) {
      request.id = randomUUID();
    }

    if (!response.getHeader(REQUEST_ID_HEADER)) {
      response.setHeader(REQUEST_ID_HEADER, request.id);
    }

  // Bind the correlation id to the async scope so audit events persisted
  // deeper in the call stack carry the same request id (Phase 10.2).
  return new Observable((subscriber) => {
    runWithAuditContext({ correlationId: request.id }, () => {
      next.handle().subscribe(subscriber);
    });
  });
  }
}