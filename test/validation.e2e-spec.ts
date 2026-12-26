import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Type } from 'class-transformer';
import { IsEmail, IsInt, IsNotEmpty, IsString, Min } from 'class-validator';
import request from 'supertest';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RequestIdInterceptor } from '../src/common/interceptors/request-id.interceptor';
import { createValidationPipe } from '../src/common/pipes/validation-pipe.factory';

class ProbeDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsEmail()
  email!: string;

  @Type(() => Number)
  @IsInt()
  @Min(18)
  age!: number;
}

@Controller('probe')
class ProbeController {
  @Post()
  create(@Body() dto: ProbeDto): { success: true; data: ProbeDto } {
    return { success: true, data: dto };
  }
}

describe('Global validation behaviour (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [ProbeController] }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new RequestIdInterceptor());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts and transforms a valid payload', async () => {
    const response = await request(app.getHttpServer())
      .post('/probe')
      .send({ name: 'Ada Lovelace', email: 'ada@example.com', age: '36' })
      .expect(201);

    expect(response.body).toEqual({
      success: true,
      data: { name: 'Ada Lovelace', email: 'ada@example.com', age: 36 },
    });
  });

  it('rejects unknown properties', async () => {
    const response = await request(app.getHttpServer())
      .post('/probe')
      .send({ name: 'Ada', email: 'ada@example.com', age: 36, isAdmin: true })
      .expect(400);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: expect.arrayContaining([expect.stringContaining('isAdmin')]),
      },
      path: '/probe',
      method: 'POST',
    });
  });

  it('rejects missing and invalid fields', async () => {
    const response = await request(app.getHttpServer())
      .post('/probe')
      .send({ email: 'not-an-email', age: 12 })
      .expect(400);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toEqual(
      expect.arrayContaining([
        expect.stringContaining('name'),
        expect.stringContaining('email'),
        expect.stringContaining('age'),
      ]),
    );
  });
});