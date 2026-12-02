import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { InferenceSchedulerService } from './../src/spaces/inference-scheduler.service';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // the camera cycle is not part of these tests and would keep the app from closing
      .overrideProvider(InferenceSchedulerService)
      .useValue({})
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/health (GET) answers without a login', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('/ (GET) needs a login', () => {
    return request(app.getHttpServer()).get('/').expect(401);
  });

  afterAll(async () => {
    await app.close();
  });
});
