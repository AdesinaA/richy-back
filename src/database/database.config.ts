import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { MongooseModuleOptions } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

const logger = new Logger('MongoDB');

/**
 * Attaches connection lifecycle logging. Only non-sensitive metadata (database
 * name, error message) is logged — the URI and credentials never are.
 */
export function attachConnectionLogging(connection: Connection): Connection {
  const database = connection.name || 'default';

  connection.on('connected', () => logger.log(`Connected to MongoDB database "${database}"`));
  connection.on('reconnected', () => logger.log(`Reconnected to MongoDB database "${database}"`));
  connection.on('disconnected', () => logger.warn(`Disconnected from MongoDB database "${database}"`));
  connection.on('error', (error: Error) => logger.error(`MongoDB connection error: ${error.message}`));

  return connection;
}

/**
 * Builds the Mongoose connection options from validated configuration.
 * A replica-set URI (e.g. `...?replicaSet=rs0`) enables multi-document
 * transactions; the connection keeps default session support so future
 * transactional features require no connection changes.
 */
export function createMongooseOptions(config: ConfigService): MongooseModuleOptions {
  const database = config.getOrThrow<{
    uri: string;
    dbName?: string;
    serverSelectionTimeoutMs: number;
    retryAttempts: number;
    retryDelayMs: number;
    maxPoolSize: number;
    autoIndex: boolean;
  }>('database');

  return {
    uri: database.uri,
    ...(database.dbName ? { dbName: database.dbName } : {}),
    serverSelectionTimeoutMS: database.serverSelectionTimeoutMs,
    retryAttempts: database.retryAttempts,
    retryDelay: database.retryDelayMs,
    maxPoolSize: database.maxPoolSize,
    autoIndex: database.autoIndex,
    connectionFactory: (connection: Connection) => attachConnectionLogging(connection),
  };
}