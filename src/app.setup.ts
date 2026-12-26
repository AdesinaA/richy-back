import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

/**
 * Applies the HTTP-level configuration (security headers, payload limits, CORS,
 * global prefix, Swagger) to an application instance. Kept separate from
 * `main.ts` so integration tests exercise exactly the production wiring.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);
  const env = config.getOrThrow<string>('app.env');
  const isProduction = env === 'production';
  const bodyLimit = config.getOrThrow<string>('http.bodyLimit');
  const corsOrigins = config.getOrThrow<string[]>('http.corsOrigins');
  const apiPrefix = config.getOrThrow<string>('http.apiPrefix');
  const swagger = config.getOrThrow<{ enabled: boolean; path: string }>('swagger');
 const trustProxy = config.getOrThrow<false | number | string>('rateLimit.trustProxy');

 // Client-IP identification behind a reverse proxy (H-1). `trust proxy` is set
 // explicitly from validated configuration and never defaults to `true`:
 // Express then resolves `req.ip` from `X-Forwarded-For` only as far as the
 // trusted hops/addresses allow, so a client-supplied forwarded header from an
 // untrusted source is ignored. Without a trusted proxy (the default) the
 // socket address is used, which is the only safe choice when the API is
 // exposed directly.
 const httpAdapter = app.getHttpAdapter();
 const instance = httpAdapter.getInstance?.() as { set?: (name: string, value: unknown) => void } | undefined;
 if (instance && typeof instance.set === 'function') {
   instance.set('trust proxy', trustProxy);
 }

 // Defensive: reject a forwarded header that a trusted proxy would otherwise
 // honour when the deployment trusts no proxy at all. This keeps spoofed
 // `X-Forwarded-For` values from ever reaching `req.ip` consumers.
 if (trustProxy === false) {
   app.use((req: Request, _res: Response, next: NextFunction) => {
     if (req.headers['x-forwarded-for'] !== undefined) {
       delete req.headers['x-forwarded-for'];
     }
     if (req.headers['x-real-ip'] !== undefined) {
       delete req.headers['x-real-ip'];
     }
     next();
   });
 }

  // Security headers. Swagger UI needs inline scripts, so CSP is relaxed outside production.
  app.use(
    helmet({
      contentSecurityPolicy: isProduction ? undefined : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );

  // Request payload limits. The raw body is retained (as a string) so payment
  // webhook signatures can be verified against the exact bytes received.
  app.use(
    json({
      limit: bodyLimit,
      verify: (req, _res, buffer) => {
        (req as { rawBody?: string }).rawBody = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : '';
      },
    }),
  );
  app.use(urlencoded({ extended: true, limit: bodyLimit }));

// Explicit CORS origins (wildcards are rejected by configuration validation in
// production; `*` is also rejected for credentialed requests by the browser).
// `credentials: true` is required so the HttpOnly refresh cookie (Phase 11.6.2)
// is sent on login/refresh/logout. Only the configured origins are allowed —
// the origin list is never reflected from the request.
  app.enableCors({
    origin: corsOrigins,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
credentials: true,
    maxAge: 600,
  });

  app.setGlobalPrefix(apiPrefix);

  if (swagger.enabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('RICHKRIS API')
        .setDescription(
        'RICHKRIS backend API. Health, authentication, member management, sponsor genealogy, binary placement, provider-independent membership payments and the investment package catalogue with investment records. No live payment gateway is integrated in this phase.',
        )
        .setVersion(config.getOrThrow<string>('app.version'))
        .build(),
    );
    SwaggerModule.setup(swagger.path, app, document, {
      customSiteTitle: 'RICHKRIS API — Documentation',
    });
  }
}