import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { useContainer } from 'class-validator';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import { join } from 'path';
import { S3Service } from './storage/s3.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  // Enable CORS
  app.enableCors();

  // Enable validation pipe
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Serve Swagger static assets from the public folder in production deployments like Vercel
  app.use(
    '/api/docs',
    express.static(join(process.cwd(), 'public', 'api', 'docs')),
  );

  const s3Service = app.get(S3Service);
  if (s3Service.isLocalStorageEnabled()) {
    app.use(
      '/media-local',
      express.static(s3Service.getLocalStorageDir(), {
        acceptRanges: true,
        setHeaders: (res, filePath) => {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader(
            'Access-Control-Expose-Headers',
            'Content-Length, Content-Range, Accept-Ranges',
          );
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          if (filePath.endsWith('.m3u8')) {
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          } else if (filePath.endsWith('.ts')) {
            res.setHeader('Content-Type', 'video/mp2t');
          } else if (filePath.endsWith('.m4s')) {
            res.setHeader('Content-Type', 'video/iso.segment');
          }
        },
      }),
    );
  }

  // Swagger Configuration
  const config = new DocumentBuilder()
    .setTitle('Talent Casting Expo API')
    .setDescription('The complete backend API for the talent casting platform.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  // Use PORT from env or default to 3000
  const port = process.env.PORT || 3000;
  await app.listen(port);
  console.log(`Application is running on: http://localhost:${port}`);
  console.log(
    `Swagger documentation is available at: http://localhost:${port}/api/docs`,
  );
}
void bootstrap();
