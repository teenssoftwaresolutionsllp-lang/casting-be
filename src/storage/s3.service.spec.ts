import { ConfigService } from '@nestjs/config';
import { S3Service, createS3Storage } from './s3.service';
import { Readable } from 'stream';

jest.mock('@aws-sdk/client-s3', () => {
  return {
    S3Client: jest.fn().mockImplementation(() => ({
      send: jest.fn().mockResolvedValue({}),
    })),
    DeleteObjectCommand: jest.fn().mockImplementation((args) => args),
    DeleteObjectsCommand: jest.fn().mockImplementation((args) => args),
    GetObjectCommand: jest.fn().mockImplementation((args) => args),
    ListObjectsV2Command: jest.fn().mockImplementation((args) => args),
    PutBucketCorsCommand: jest.fn().mockImplementation((args) => args),
    PutObjectCommand: jest.fn().mockImplementation((args) => args),
  };
});

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest
    .fn()
    .mockImplementation(async (_client, cmd, opts) => `https://s3.signed.url/${cmd.Key}?ttl=${opts.expiresIn}`),
}));

jest.mock('@aws-sdk/lib-storage', () => {
  return {
    Upload: jest.fn().mockImplementation(({ params }) => ({
      done: jest.fn().mockResolvedValue({
        Key: params.Key,
        Bucket: params.Bucket,
      }),
    })),
  };
});

describe('S3Service', () => {
  let service: S3Service;
  let configService: ConfigService;

  beforeEach(() => {
    configService = new ConfigService({
      AWS_REGION: 'ap-southeast-2',
      S3_BUCKET: 'casting-app-s3',
      S3_KEY_PREFIX: 'casting/',
      S3_SIGNED_URL_TTL: '1800',
    });
    service = new S3Service(configService);
  });

  describe('isS3Key', () => {
    it('returns false for null or undefined', () => {
      expect(service.isS3Key(null)).toBe(false);
      expect(service.isS3Key(undefined)).toBe(false);
      expect(service.isS3Key('')).toBe(false);
    });

    it('returns false for legacy Cloudinary HTTP(S) URLs', () => {
      expect(service.isS3Key('https://res.cloudinary.com/demo/image/upload/sample.jpg')).toBe(false);
      expect(service.isS3Key('http://res.cloudinary.com/demo/video/upload/sample.mp4')).toBe(false);
    });

    it('returns true for S3 object keys', () => {
      expect(service.isS3Key('casting/videos/abc-123.mp4')).toBe(true);
      expect(service.isS3Key('general/def-456.jpg')).toBe(true);
    });
  });

  describe('resolveUrl', () => {
    it('leaves legacy Cloudinary URLs untouched', async () => {
      const legacyUrl = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';
      const resolved = await service.resolveUrl(legacyUrl);
      expect(resolved).toBe(legacyUrl);
    });

    it('returns null for empty values', async () => {
      expect(await service.resolveUrl(null)).toBeNull();
      expect(await service.resolveUrl(undefined)).toBeNull();
    });

    it('generates presigned URLs for S3 keys with configured TTL', async () => {
      const s3Key = 'casting/photos/test-image.jpg';
      const resolved = await service.resolveUrl(s3Key);
      expect(resolved).toContain('https://s3.signed.url/casting/photos/test-image.jpg');
      expect(resolved).toContain('ttl=1800');
    });

    it('uses CloudFront domain when CLOUDFRONT_DOMAIN is set', async () => {
      const cfConfig = new ConfigService({
        AWS_REGION: 'ap-southeast-2',
        S3_BUCKET: 'casting-app-s3',
        CLOUDFRONT_DOMAIN: 'cdn.casting.example.com',
      });
      const cfService = new S3Service(cfConfig);
      const resolved = await cfService.resolveUrl('videos/test.mp4');
      expect(resolved).toBe('https://cdn.casting.example.com/videos/test.mp4');
    });

    it('replaces expired S3 presigned URLs with the configured CloudFront URL', async () => {
      const cfConfig = new ConfigService({
        AWS_REGION: 'ap-southeast-2',
        S3_BUCKET: 'casting-app-s3',
        CLOUDFRONT_DOMAIN: 'cdn.casting.example.com',
      });
      const cfService = new S3Service(cfConfig);

      await expect(
        cfService.resolveUrl(
          'https://casting-app-s3.s3.ap-southeast-2.amazonaws.com/casting/photos/avatar.jpg?X-Amz-Expires=3600&X-Amz-Signature=expired',
        ),
      ).resolves.toBe(
        'https://cdn.casting.example.com/casting/photos/avatar.jpg',
      );
    });

    it('does not rewrite URLs hosted outside the configured S3 bucket', async () => {
      const externalUrl = 'https://images.example.com/avatar.jpg';

      await expect(service.resolveUrl(externalUrl)).resolves.toBe(externalUrl);
    });
  });

  describe('upload', () => {
    it('uploads a stream to S3 under the configured prefix', async () => {
      const stream = Readable.from(Buffer.from('dummy video chunk data'));
      const result = await service.upload(stream, 'videos', 'video/mp4', 'audition.mp4');

      expect(result.key).toMatch(/^casting\/videos\/[a-f0-9-]+\.mp4$/);
      expect(result.url).toContain(result.key);
    });

    it('uploads a Multer file with buffer and infers extension from mime', async () => {
      const file = {
        buffer: Buffer.from('image content'),
        mimetype: 'image/jpeg',
        originalname: 'headshot.jpeg',
      } as Express.Multer.File;

      const result = await service.upload(file, 'photos');
      expect(result.key).toMatch(/^casting\/photos\/[a-f0-9-]+\.jpeg$/);
    });
  });

  describe('delete', () => {
    it('sends DeleteObjectCommand with bucket and key', async () => {
      await expect(service.delete('casting/photos/sample.jpg')).resolves.not.toThrow();
    });
  });

  describe('S3StorageEngine', () => {
    it('streams files directly to S3 without buffering', (done) => {
      const storage = createS3Storage('videos');
      const fakeStream = Readable.from(Buffer.from('chunk1 chunk2'));
      const fakeFile = {
        stream: fakeStream,
        mimetype: 'video/mp4',
        originalname: 'large-video.mp4',
      } as any;

      storage._handleFile({} as any, fakeFile, (err, info) => {
        expect(err).toBeNull();
        expect(fakeFile.key).toBeDefined();
        expect(fakeFile.key).toMatch(/^casting\/videos\//);
        expect(fakeFile.url).toBeDefined();
        expect(info?.path).toBe(fakeFile.url);
        done();
      });
    });
  });

  describe('immutable cache, presigned PUT, prefix delete & CORS', () => {
    it('sets long-lived immutable CacheControl on uploaded objects', async () => {
      const { Upload } = require('@aws-sdk/lib-storage');
      const stream = Readable.from(Buffer.from('video-bytes'));
      await service.upload(stream, 'videos', 'video/mp4', 'clip.mp4');

      expect(Upload).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            CacheControl: 'public, max-age=31536000, immutable',
            ContentType: 'video/mp4',
          }),
        }),
      );
    });

    it('re-resolves URLs hosted on configured CLOUDFRONT_DOMAIN cleanly', async () => {
      const cfService = new S3Service(
        new ConfigService({
          AWS_REGION: 'ap-southeast-2',
          S3_BUCKET: 'casting-app-s3',
          CLOUDFRONT_DOMAIN: 'cdn.casting.example.com',
        }),
      );
      await expect(
        cfService.resolveUrl('https://cdn.casting.example.com/casting/videos/clip.mp4'),
      ).resolves.toBe('https://cdn.casting.example.com/casting/videos/clip.mp4');
    });

    it('creates presigned PUT URLs for direct client video uploads', async () => {
      const res = await service.createPresignedPutUrl({
        folder: 'videos',
        mimeType: 'video/quicktime',
        filename: 'reel.mov',
      });

      expect(res.key).toMatch(/^casting\/videos\/[a-f0-9-]+\.mov$/);
      expect(res.uploadUrl).toContain(res.key);
      expect(res.requiredHeaders).toEqual({
        'Content-Type': 'video/quicktime',
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
    });

    it('deletes objects under a prefix in batches', async () => {
      const mockSend = (service as any).client.send as jest.Mock;
      mockSend
        .mockResolvedValueOnce({
          Contents: [
            { Key: 'casting/videos/processed/v1/optimized.mp4' },
            { Key: 'casting/videos/processed/v1/hls/master.m3u8' },
          ],
          IsTruncated: false,
        })
        .mockResolvedValueOnce({});

      await expect(
        service.deletePrefix('casting/videos/processed/v1'),
      ).resolves.toBe(2);
    });

    it('applies S3 bucket CORS configuration exposing Range headers', async () => {
      const { PutBucketCorsCommand } = require('@aws-sdk/client-s3');
      await service.ensureBucketCors(['https://treeko.in']);
      expect(PutBucketCorsCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Bucket: 'casting-app-s3',
          CORSConfiguration: expect.objectContaining({
            CORSRules: [
              expect.objectContaining({
                AllowedMethods: ['GET', 'HEAD', 'PUT', 'POST'],
                AllowedOrigins: ['https://treeko.in'],
                ExposeHeaders: expect.arrayContaining([
                  'Accept-Ranges',
                  'Content-Range',
                  'Content-Length',
                ]),
              }),
            ],
          }),
        }),
      );
    });
  });

  describe('USE_LOCAL_STORAGE=true dev fallback', () => {
    it('writes, downloads, resolves, and deletes files locally without AWS credentials', async () => {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's3-local-test-'));

      try {
        const localService = new S3Service(
          new ConfigService({
            USE_LOCAL_STORAGE: 'true',
            LOCAL_STORAGE_DIR: dir,
            PUBLIC_BASE_URL: 'http://localhost:3000',
            CLOUDFRONT_DOMAIN: 'cdn.ignored.example.com',
            S3_KEY_PREFIX: 'casting/',
          }),
        );
        localService.onModuleInit();

        expect(localService.isLocalStorageEnabled()).toBe(true);
        const uploaded = await localService.upload(
          Buffer.from('hello-local-video'),
          'videos',
          'video/mp4',
          'demo.mp4',
        );

        expect(uploaded.key).toMatch(/^casting\/videos\/[a-f0-9-]+\.mp4$/);
        expect(uploaded.url).toBe(`http://localhost:3000/media-local/${uploaded.key}`);
        await expect(
          localService.resolveUrl(`http://10.0.2.2:3000/media-local/${uploaded.key}`),
        ).resolves.toBe(uploaded.url);

        const copyDest = path.join(dir, 'downloaded.mp4');
        await localService.downloadToFile(uploaded.key, copyDest);
        expect(fs.readFileSync(copyDest, 'utf8')).toBe('hello-local-video');

        await expect(localService.deletePrefix('casting/videos')).resolves.toBe(1);
        expect(fs.existsSync(path.join(dir, uploaded.key))).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
