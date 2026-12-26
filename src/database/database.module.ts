import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule, MongooseModuleOptions } from '@nestjs/mongoose';
import { createMongooseOptions } from './database.config';

/**
 * Owns the single Mongoose connection for the application.
 * Feature modules will register their own schemas with
 * `MongooseModule.forFeature([...])` and rely on this connection.
 */
@Module({
  imports: [
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): MongooseModuleOptions => createMongooseOptions(config),
    }),
  ],
  exports: [MongooseModule],
})
export class DatabaseModule {}