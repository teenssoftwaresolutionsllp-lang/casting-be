import * as dotenv from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { S3Service } from './s3.service';

dotenv.config();

async function main() {
  const config = new ConfigService(process.env);
  const s3 = new S3Service(config);

  const originsEnv = process.env.S3_CORS_ORIGINS || '*';
  const allowedOrigins = originsEnv
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  console.log(
    `Applying S3 CORS policy to bucket "${s3.getBucket()}" (region=${s3.getRegion()}) for origins: ${allowedOrigins.join(', ')}`,
  );

  await s3.ensureBucketCors(allowedOrigins.length > 0 ? allowedOrigins : ['*']);
  console.log('S3 CORS configuration updated successfully.');
}

main().catch((err) => {
  console.error('Failed to configure S3 CORS:', err);
  process.exit(1);
});
