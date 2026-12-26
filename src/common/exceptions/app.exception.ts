import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Typed HTTP exception with a stable machine-readable `code`.
 * Business modules should throw this (or a Nest HttpException) so that
 * `AllExceptionsFilter` can render the standard error envelope.
 */
export class AppException extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    public readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }
}