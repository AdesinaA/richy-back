import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, bodyParser: false });
  const logger = app.get(PinoLogger);
  app.useLogger(logger);

  configureApp(app);
  app.enableShutdownHooks();

  const config = app.get(ConfigService);
  const port = config.getOrThrow<number>('app.port');
  const env = config.getOrThrow<string>('app.env');
  const apiPrefix = config.getOrThrow<string>('http.apiPrefix');
  const swagger = config.getOrThrow<{ enabled: boolean; path: string }>('swagger');

  await app.listen(port);
  logger.log(
    `RICHKRIS API listening on port ${port} (env: ${env}, prefix: /${apiPrefix}${swagger.enabled ? `, docs: /${swagger.path}` : ''})`,
    'Bootstrap',
  );
}

void bootstrap();