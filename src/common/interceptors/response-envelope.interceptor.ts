import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import { map, type Observable } from 'rxjs';

export interface SuccessEnvelope<T> {
  success: true;
  data: T;
}

/**
 * Wraps successful JSON responses in the standard `{ success: true, data }`
 * envelope, mirroring the error envelope produced by `AllExceptionsFilter`.
 * 204 No Content responses and already-enveloped payloads are passed through.
 */
@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<unknown, unknown> {
  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const response = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((payload) => {
        if (response.statusCode === 204 || payload === undefined) {
          return payload;
        }
        if (
          typeof payload === 'object' &&
          payload !== null &&
          'success' in payload &&
          (payload as { success?: unknown }).success === true
        ) {
          return payload;
        }
        const envelope: SuccessEnvelope<unknown> = { success: true, data: payload };
        return envelope;
      }),
    );
  }
}