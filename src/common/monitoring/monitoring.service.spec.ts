import { Logger } from '@nestjs/common';
import { ERROR_MONITORING_SINKS, MonitoringService, type ErrorMonitoringEvent } from './monitoring.service';

const event = (overrides: Partial<ErrorMonitoringEvent> = {}): ErrorMonitoringEvent => ({
  code: 'INTERNAL_SERVER_ERROR',
  statusCode: 500,
  errorName: 'Error',
  errorMessage: 'boom',
  path: '/api/v1/health',
  method: 'GET',
  requestId: 'req-1',
  timestamp: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('MonitoringService (M-8)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('emits a structured log record even with no adapters registered', () => {
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const service = new MonitoringService();

    service.captureError(event());

    expect(errorLog).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(errorLog.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(payload).toMatchObject({
      monitoring: true,
      code: 'INTERNAL_SERVER_ERROR',
      statusCode: 500,
      path: '/api/v1/health',
      method: 'GET',
      requestId: 'req-1',
    });
  });

  it('fans the event out to every registered adapter', () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const first = { captureError: jest.fn() };
    const second = { captureError: jest.fn() };
    const service = new MonitoringService([first, second]);

    service.captureError(event());

    expect(first.captureError).toHaveBeenCalledWith(expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR' }));
    expect(second.captureError).toHaveBeenCalledWith(expect.objectContaining({ code: 'INTERNAL_SERVER_ERROR' }));
  });

  it('isolates a failing adapter so error handling is never broken', () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const warnLog = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failing = {
      captureError: jest.fn(() => {
        throw new Error('sdk exploded');
      }),
    };
    const healthy = { captureError: jest.fn() };
    const service = new MonitoringService([failing, healthy]);

    expect(() => service.captureError(event())).not.toThrow();
    expect(healthy.captureError).toHaveBeenCalledTimes(1);
    expect(warnLog).toHaveBeenCalledWith(expect.stringContaining('Error'));
  });

  it('truncates an over-long error message and keeps the event JSON-safe', () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const sink = { captureError: jest.fn() };
    const service = new MonitoringService([sink]);

    service.captureError(event({ errorMessage: 'x'.repeat(2_000) }));

    const captured = sink.captureError.mock.calls[0][0] as ErrorMonitoringEvent;
    expect(captured.errorMessage.length).toBeLessThanOrEqual(501);
    expect(captured.errorMessage.endsWith('…')).toBe(true);
  });

  it('exposes a stable multi-provider token for APM adapters', () => {
    expect(ERROR_MONITORING_SINKS).toBe('ERROR_MONITORING_SINKS');
  });
});