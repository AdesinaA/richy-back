import { ConfigService } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { HealthService } from './health.service';

const configValues: Record<string, unknown> = {
  'app.name': 'richkris-api',
  'app.version': '0.1.0-test',
  'http.apiPrefix': 'api/v1',
};

const config = new ConfigService(configValues);

const connectionWith = (readyState: number): Connection => ({ readyState }) as unknown as Connection;

describe('HealthService', () => {
  it('reports ok when MongoDB is connected', () => {
    const service = new HealthService(connectionWith(1), config);
    const health = service.getHealth();

    expect(health.status).toBe('ok');
    expect(health.database.status).toBe('connected');
    expect(health.api).toEqual({ status: 'up', prefix: '/api/v1' });
    expect(health.application).toEqual({ name: 'richkris-api', status: 'running', version: '0.1.0-test' });
    expect(new Date(health.timestamp).toISOString()).toBe(health.timestamp);
  });

  it.each([
    [0, 'disconnected'],
    [2, 'connecting'],
    [3, 'disconnecting'],
  ])('reports degraded when readyState is %i (%s)', (readyState, expected) => {
    const service = new HealthService(connectionWith(readyState), config);
    const health = service.getHealth();

    expect(health.status).toBe('degraded');
    expect(health.database.status).toBe(expected);
    expect(health.api.status).toBe('up');
  });

  it('never exposes the connection string or credentials', () => {
    const service = new HealthService(connectionWith(1), config);
    const serialised = JSON.stringify(service.getHealth());

    expect(serialised).not.toMatch(/mongodb(\+srv)?:\/\//);
  });

  describe('readiness (M-7)', () => {
    it('reports ready only when MongoDB is connected', () => {
      const service = new HealthService(connectionWith(1), config);
      const readiness = service.getReadiness();

      expect(readiness.status).toBe('ready');
      expect(readiness.database.status).toBe('connected');
      expect(new Date(readiness.timestamp).toISOString()).toBe(readiness.timestamp);
    });

    it.each([
      [0, 'disconnected'],
      [2, 'connecting'],
      [3, 'disconnecting'],
    ])('reports not_ready when readyState is %i (%s)', (readyState, expected) => {
      const service = new HealthService(connectionWith(readyState), config);
      const readiness = service.getReadiness();

      expect(readiness.status).toBe('not_ready');
      expect(readiness.database.status).toBe(expected);
    });

    it('reports not_ready for a missing connection without throwing', () => {
      const service = new HealthService(undefined as unknown as Connection, config);

      expect(service.getReadiness().status).toBe('not_ready');
    });

    it('never exposes the connection string or credentials', () => {
      const service = new HealthService(connectionWith(1), config);

      expect(JSON.stringify(service.getReadiness())).not.toMatch(/mongodb(\+srv)?:\/\//);
    });
  });
});