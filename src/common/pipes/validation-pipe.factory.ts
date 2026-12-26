import { ValidationPipe } from '@nestjs/common';

export const VALIDATION_PIPE_OPTIONS = {
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
} as const;

/** Single source of truth for global request validation behaviour. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({ ...VALIDATION_PIPE_OPTIONS });
}