import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'node:events';
import type { Connection } from 'mongoose';
import { attachConnectionLogging, createMongooseOptions } from './database.config';

const config = new ConfigService({
  database: {
    uri: 'mongodb://127.0.0.1:27017/richkris',
    dbName: 'richkris',
    serverSelectionTimeoutMs: 2500,
    retryAttempts: 2,
    retryDelayMs: 500,
    maxPoolSize: 15,
    autoIndex: false,
  },
});

describe('createMongooseOptions', () => {
  it('maps validated configuration to Mongoose options', () => {
    const options = createMongooseOptions(config);

    expect(options).toMatchObject({
      uri: 'mongodb://127.0.0.1:27017/richkris',
      dbName: 'richkris',
      serverSelectionTimeoutMS: 2500,
      retryAttempts: 2,
      retryDelay: 500,
      maxPoolSize: 15,
      autoIndex: false,
    });
    expect(typeof options.connectionFactory).toBe('function');
  });

  it('omits dbName when it is not configured', () => {
    const options = createMongooseOptions(
      new ConfigService({
        database: {
          uri: 'mongodb://127.0.0.1:27017/richkris',
          serverSelectionTimeoutMs: 100,
          retryAttempts: 0,
          retryDelayMs: 100,
          maxPoolSize: 1,
          autoIndex: true,
        },
      }),
    );

    expect(options.dbName).toBeUndefined();
    expect('dbName' in options).toBe(false);
  });
});

describe('attachConnectionLogging', () => {
  it('attaches lifecycle listeners and tolerates connection errors without throwing', () => {
    const emitter = new EventEmitter() as unknown as Connection;
    (emitter as unknown as { name: string }).name = 'richkris';

    expect(attachConnectionLogging(emitter)).toBe(emitter);
    expect(emitter.listenerCount('connected')).toBe(1);
    expect(emitter.listenerCount('disconnected')).toBe(1);
    expect(emitter.listenerCount('error')).toBe(1);

    expect(() => emitter.emit('connected')).not.toThrow();
    expect(() => emitter.emit('error', new Error('connection refused'))).not.toThrow();
    expect(() => emitter.emit('disconnected')).not.toThrow();
  });
});