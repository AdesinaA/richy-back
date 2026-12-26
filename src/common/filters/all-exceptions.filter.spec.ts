import { HttpStatus, NotFoundException } from '@nestjs/common';
import { AppException } from '../exceptions/app.exception';
import type { ErrorMonitoringEvent } from '../monitoring/monitoring.service';
import { AllExceptionsFilter } from './all-exceptions.filter';

const createHost = () => {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const response = {
    status,
    json,
    headersSent: false,
    getHeader: jest.fn().mockReturnValue('req-1'),
    setHeader: jest.fn(),
  };
  const request = { method: 'GET', url: '/api/v1/health', originalUrl: '/api/v1/health', id: 'req-1' };
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  };
  return { host, status, json };
};

const hostArg = (host: unknown) => host as unknown as Parameters<AllExceptionsFilter['catch']>[1];

describe('AllExceptionsFilter', () => {
  it('renders the standard envelope for HttpExceptions', () => {
    const filter = new AllExceptionsFilter();
    const { host, status, json } = createHost();

    filter.catch(new NotFoundException('Route not found'), hostArg(host));

    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Route not found', requestId: 'req-1' },
        path: '/api/v1/health',
        method: 'GET',
      }),
    );
  });

  it('uses the AppException code and hides details in production', () => {
    const filter = new AllExceptionsFilter({
      get: () => 'production',
    } as unknown as ConstructorParameters<typeof AllExceptionsFilter>[0]);
    const { host, json } = createHost();

    filter.catch(new AppException('MEMBERSHIP_REQUIRED', 'Membership required', 403, { field: 'tier' }), hostArg(host));

    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({ code: 'MEMBERSHIP_REQUIRED', message: 'Membership required' }),
      }),
    );
    expect(JSON.stringify(json.mock.calls[0][0])).not.toContain('field');
  });

  it('hides internal error details for unexpected exceptions', () => {
    const filter = new AllExceptionsFilter();
    const { host, status, json } = createHost();

    filter.catch(new Error('mongo password was hunter2'), hostArg(host));

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json.mock.calls[0][0].error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(json.mock.calls[0][0].error.message).toBe('Internal server error');
    expect(JSON.stringify(json.mock.calls[0][0])).not.toContain('hunter2');
  });

  describe('error monitoring hook (M-8)', () => {
    const monitoringWith = () => {
      const events: ErrorMonitoringEvent[] = [];
      return { events, service: { captureError: (event: ErrorMonitoringEvent) => events.push(event) } };
    };

    it('reports every 5xx to the monitoring hook with correlation details', () => {
      const monitoring = monitoringWith();
      const filter = new AllExceptionsFilter(undefined, monitoring.service as never);
      const { host } = createHost();

      filter.catch(new Error('ledger write failed'), hostArg(host));

      expect(monitoring.events).toHaveLength(1);
      expect(monitoring.events[0]).toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        statusCode: 500,
        errorName: 'Error',
        errorMessage: 'ledger write failed',
        path: '/api/v1/health',
        method: 'GET',
        requestId: 'req-1',
      });
      expect(new Date(monitoring.events[0].timestamp).toISOString()).toBe(monitoring.events[0].timestamp);
    });

    it('reports 503 service-unavailable conditions (e.g. readiness failures)', () => {
      const monitoring = monitoringWith();
      const filter = new AllExceptionsFilter(undefined, monitoring.service as never);
      const { host, status } = createHost();

      filter.catch(new AppException('NOT_READY', 'not ready', 503), hostArg(host));

      expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
      expect(monitoring.events[0]).toMatchObject({ code: 'NOT_READY', statusCode: 503 });
    });

    it('never reports 4xx client errors', () => {
      const monitoring = monitoringWith();
      const filter = new AllExceptionsFilter(undefined, monitoring.service as never);
      const { host } = createHost();

      filter.catch(new NotFoundException('Route not found'), hostArg(host));
      filter.catch(new AppException('VALIDATION_ERROR', 'bad input', 400), hostArg(host));
      filter.catch(new AppException('FORBIDDEN', 'no access', 403), hostArg(host));

      expect(monitoring.events).toHaveLength(0);
    });

    it('still renders the error envelope when the monitoring hook is absent', () => {
      const filter = new AllExceptionsFilter();
      const { host, status, json } = createHost();

      filter.catch(new Error('boom'), hostArg(host));

      expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(json).toHaveBeenCalled();
    });
  });
});