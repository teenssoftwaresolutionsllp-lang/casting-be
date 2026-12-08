import { Injectable, Logger, OnModuleInit, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  promises as fsPromises,
  readdirSync,
  rmSync,
} from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { randomUUID } from 'crypto';
import { dirname, extname, join, relative, resolve, sep } from 'path';
import type { StorageEngine } from 'multer';

export interface UploadResult {
  key: string;
  url: string;
}

@Injectable()
export class S3Service implements OnModuleInit {
  private static instance: S3Service;
  private readonly logger = new Logger(S3Service.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly region: string;
  private readonly keyPrefix: string;
  private readonly signedUrlTtl: number;
  private readonly cloudfrontDomain: string | undefined;
  private readonly useLocalStorage: boolean;
  private readonly localStorageDir: string;
  private readonly localBaseUrl: string;

  public static getInstance(): S3Service {
    return S3Service.instance;
  }

  constructor(private readonly config: ConfigService) {
    this.region = this.config.get<string>('AWS_REGION', 'ap-southeast-2');
    this.bucket = this.config.get<string>('S3_BUCKET', 'casting-app-s3');
    const rawPrefix = (this.config.get<string>('S3_KEY_PREFIX') || '').trim();
    this.keyPrefix = rawPrefix && !rawPrefix.endsWith('/') ? `${rawPrefix}/` : rawPrefix;
    this.signedUrlTtl = Number(
      this.config.get<string>('S3_SIGNED_URL_TTL', '3600'),
    );
    this.cloudfrontDomain = this.config.get<string>('CLOUDFRONT_DOMAIN');
    this.useLocalStorage =
      this.config.get<string>('USE_LOCAL_STORAGE', 'false').toLowerCase() ===
      'true';
    this.localStorageDir = resolve(
      this.config.get<string>(
        'LOCAL_STORAGE_DIR',
        join(process.cwd(), 'local-uploads'),
      ),
    );
    const port = this.config.get<string>('PORT', '3000');
    this.localBaseUrl = (
      this.config.get<string>('PUBLIC_BASE_URL') || `http://localhost:${port}`
    ).replace(/\/+$/, '');

    // Uses the default credential chain (instance role on EC2, env vars locally)
    this.client = new S3Client({ region: this.region });
    S3Service.instance = this;
  }

  isLocalStorageEnabled(): boolean {
    return this.useLocalStorage;
  }

  getLocalStorageDir(): string {
    return this.localStorageDir;
  }

  private resolveLocalPath(key: string): string {
    const cleanKey = key.replace(/^\/+/, '').replace(/\\/g, '/');
    const target = resolve(this.localStorageDir, cleanKey);
    const rel = relative(this.localStorageDir, target);
    if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`)) {
      throw new BadRequestException('Invalid storage key path');
    }
    return target;
  }

  getRegion(): string {
    return this.region;
  }

  getBucket(): string {
    return this.bucket;
  }

  getKeyPrefix(): string {
    return this.keyPrefix;
  }

  getCloudFrontDomain(): string | undefined {
    return this.cloudfrontDomain;
  }

  buildObjectKey(folder: string, filenameOrExt: string): string {
    const ext = filenameOrExt.startsWith('.')
      ? filenameOrExt
      : extname(filenameOrExt);
    return `${this.keyPrefix}${folder}/${randomUUID()}${ext}`;
  }

  onModuleInit() {
    S3Service.instance = this;
    if (this.useLocalStorage) {
      mkdirSync(this.localStorageDir, { recursive: true });
      this.logger.warn(
        `S3Service running in LOCAL storage mode (USE_LOCAL_STORAGE=true) – dir=${this.localStorageDir}, baseUrl=${this.localBaseUrl}`,
      );
      return;
    }
    this.logger.log(
      `S3Service ready – bucket=${this.bucket}, prefix="${this.keyPrefix}", ` +
        `ttl=${this.signedUrlTtl}s, cloudfront=${this.cloudfrontDomain ?? 'off'}`,
    );
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Upload (streams via @aws-sdk/lib-storage – no full-buffer in memory)
  // ──────────────────────────────────────────────────────────────────────────

  async upload(
    fileOrStream: Express.Multer.File | Readable | Buffer,
    folder: string,
    mimeType?: string,
    originalName?: string,
  ): Promise<UploadResult> {
    let body: Readable;
    let contentType = mimeType || 'application/octet-stream';
    let filename = originalName || '';

    if (Buffer.isBuffer(fileOrStream)) {
      body = Readable.from(fileOrStream);
    } else if (fileOrStream && typeof (fileOrStream as any).pipe === 'function') {
      body = fileOrStream as Readable;
    } else if (fileOrStream && typeof fileOrStream === 'object') {
      const mFile = fileOrStream as Express.Multer.File;
      if (mFile.buffer && Buffer.isBuffer(mFile.buffer)) {
        body = Readable.from(mFile.buffer);
      } else if (mFile.stream && typeof (mFile.stream as any).pipe === 'function') {
        body = mFile.stream;
      } else if ((mFile as any).path) {
        const fs = await import('fs');
        body = fs.createReadStream((mFile as any).path);
      } else {
        throw new BadRequestException('Invalid file upload payload');
      }
      contentType = mimeType || mFile.mimetype || contentType;
      filename = originalName || mFile.originalname || filename;
    } else {
      throw new BadRequestException('No file provided for upload');
    }

    const ext = extname(filename) || this.extFromMime(contentType);
    const key = `${this.keyPrefix}${folder}/${randomUUID()}${ext}`;

    return this.uploadAtKey(
      key,
      body,
      contentType,
      'public, max-age=31536000, immutable',
    );
  }

  async uploadAtKey(
    key: string,
    body: Readable | Buffer,
    contentType: string,
    cacheControl = 'public, max-age=31536000, immutable',
  ): Promise<UploadResult> {
    if (this.useLocalStorage) {
      const destPath = this.resolveLocalPath(key);
      mkdirSync(dirname(destPath), { recursive: true });
      if (Buffer.isBuffer(body)) {
        await fsPromises.writeFile(destPath, body);
      } else {
        await pipeline(body, createWriteStream(destPath));
      }
      this.logger.log(`Saved locally: ${destPath}`);
      return { key, url: await this.getUrl(key) };
    }

    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      },
      // 5 MiB parts, max 4 concurrent uploads
      queueSize: 4,
      partSize: 5 * 1024 * 1024,
      leavePartsOnError: false,
    });

    await upload.done();
    this.logger.log(`Uploaded s3://${this.bucket}/${key}`);

    const url = await this.getUrl(key);
    return { key, url };
  }

  async uploadFileAtKey(
    key: string,
    filePath: string,
    contentType: string,
    cacheControl = 'public, max-age=31536000, immutable',
  ): Promise<UploadResult> {
    return this.uploadAtKey(
      key,
      createReadStream(filePath),
      contentType,
      cacheControl,
    );
  }

  async createPresignedPutUrl(params: {
    folder?: string;
    mimeType: string;
    filename?: string;
    key?: string;
    expiresIn?: number;
  }): Promise<{
    key: string;
    uploadUrl: string;
    publicUrl: string;
    expiresIn: number;
    requiredHeaders: Record<string, string>;
  }> {
    const folder = params.folder || 'videos';
    if (this.useLocalStorage) {
      throw new BadRequestException(
        'Direct S3 presigned URLs are disabled when USE_LOCAL_STORAGE=true; use POST /videos/upload instead.',
      );
    }
    const ext =
      (params.filename ? extname(params.filename) : '') ||
      this.extFromMime(params.mimeType) ||
      '.mp4';
    const key = params.key || `${this.keyPrefix}${folder}/${randomUUID()}${ext}`;
    const expiresIn = params.expiresIn ?? 900;
    const cacheControl = 'public, max-age=31536000, immutable';

    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: params.mimeType,
        CacheControl: cacheControl,
      }),
      { expiresIn },
    );

    const publicUrl = await this.getUrl(key);
    return {
      key,
      uploadUrl,
      publicUrl,
      expiresIn,
      requiredHeaders: {
        'Content-Type': params.mimeType,
        'Cache-Control': cacheControl,
      },
    };
  }

  async downloadToFile(keyOrUrl: string, destPath: string): Promise<void> {
    let key: string | null = null;
    if (this.isS3Key(keyOrUrl)) {
      key = keyOrUrl;
    } else {
      key = this.getS3KeyFromUrl(keyOrUrl);
    }

    if (key) {
      if (this.useLocalStorage) {
        const srcPath = this.resolveLocalPath(key);
        await fsPromises.copyFile(srcPath, destPath);
        return;
      }
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!response.Body) {
        throw new Error(`Empty response body for s3://${this.bucket}/${key}`);
      }
      await pipeline(response.Body as Readable, createWriteStream(destPath));
      return;
    }

    const res = await fetch(keyOrUrl);
    if (!res.ok || !res.body) {
      throw new Error(`Failed to fetch media URL (${res.status}): ${keyOrUrl}`);
    }
    await pipeline(
      Readable.fromWeb(res.body as any),
      createWriteStream(destPath),
    );
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Get URL (CloudFront or presigned)
  // ──────────────────────────────────────────────────────────────────────────

  async getUrl(key: string): Promise<string> {
    if (this.useLocalStorage) {
      const cleanKey = key.replace(/^\/+/, '');
      return `${this.localBaseUrl}/media-local/${cleanKey}`;
    }
    if (this.cloudfrontDomain) {
      const domain = this.cloudfrontDomain.replace(/\/+$/, '');
      return `https://${domain}/${key}`;
    }
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: this.signedUrlTtl },
    );
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Delete
  // ──────────────────────────────────────────────────────────────────────────

  async delete(key: string): Promise<void> {
    if (this.useLocalStorage) {
      const target = this.resolveLocalPath(key);
      rmSync(target, { force: true });
      this.logger.log(`Deleted local file ${target}`);
      return;
    }
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    this.logger.log(`Deleted s3://${this.bucket}/${key}`);
  }

  async deletePrefix(prefix: string): Promise<number> {
    const cleanPrefix = prefix.replace(/^\/+/, '');
    if (!cleanPrefix) return 0;

    if (this.useLocalStorage) {
      const targetDir = this.resolveLocalPath(cleanPrefix);
      const countFiles = (dir: string): number => {
        try {
          let total = 0;
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) total += countFiles(join(dir, entry.name));
            else total += 1;
          }
          return total;
        } catch {
          return 0;
        }
      };
      const deletedCount = countFiles(targetDir);
      rmSync(targetDir, { recursive: true, force: true });
      return deletedCount;
    }

    let deleted = 0;
    let continuationToken: string | undefined;

    do {
      const listRes = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: cleanPrefix,
          ContinuationToken: continuationToken,
        }),
      );
      const objects = (listRes.Contents ?? [])
        .map((obj) => obj.Key)
        .filter((k): k is string => Boolean(k));

      if (objects.length > 0) {
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: {
              Objects: objects.map((Key) => ({ Key })),
              Quiet: true,
            },
          }),
        );
        deleted += objects.length;
      }

      continuationToken = listRes.IsTruncated
        ? listRes.NextContinuationToken
        : undefined;
    } while (continuationToken);

    if (deleted > 0) {
      this.logger.log(
        `Deleted ${deleted} objects under s3://${this.bucket}/${cleanPrefix}`,
      );
    }
    return deleted;
  }

  async ensureBucketCors(allowedOrigins: string[] = ['*']): Promise<void> {
    if (this.useLocalStorage) {
      this.logger.log('Local storage mode enabled; skipping S3 CORS update.');
      return;
    }
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: this.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedHeaders: ['*'],
              AllowedMethods: ['GET', 'HEAD', 'PUT', 'POST'],
              AllowedOrigins: allowedOrigins,
              ExposeHeaders: [
                'ETag',
                'Accept-Ranges',
                'Content-Range',
                'Content-Length',
                'Content-Type',
              ],
              MaxAgeSeconds: 86400,
            },
          ],
        },
      }),
    );
    this.logger.log(
      `Configured S3 CORS on bucket=${this.bucket} for origins=${allowedOrigins.join(',')}`,
    );
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Helpers
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Resolve a media value that may be a legacy Cloudinary URL (starts with
   * "http") or an S3 key. Returns a usable URL in both cases.
   */
  async resolveUrl(value: string | null | undefined): Promise<string | null> {
    if (!value) return null;
    try {
      // Re-sign old S3 URLs so persisted presigned URLs do not expire permanently.
      if (value.startsWith('http://') || value.startsWith('https://')) {
        const key = this.getS3KeyFromUrl(value);
        if (key) return await this.getUrl(key);
        return value;
      }
      // It's an S3 key – build a URL
      return await this.getUrl(value);
    } catch (error) {
      this.logger.warn(
        `Unable to resolve S3 media URL: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Legacy HTTP URLs remain usable even if signing credentials are unavailable.
      if (value.startsWith('http://') || value.startsWith('https://')) {
        return value;
      }
      return null;
    }
  }

  private getS3KeyFromUrl(value: string): string | null {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }

    const host = url.hostname.toLowerCase();
    const bucket = this.bucket.toLowerCase();
    const awsDomain = /(?:^|\.)amazonaws\.com(?:\.cn)?$/;
    let pathname = url.pathname.replace(/^\/+/, '');
    if (this.useLocalStorage && pathname.startsWith('media-local/')) {
      try {
        const key = decodeURIComponent(pathname.slice('media-local/'.length));
        return key || null;
      } catch {
        return null;
      }
    }
    const cfHost = this.cloudfrontDomain
      ?.replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '')
      .toLowerCase();

    const cloudfrontUrl = Boolean(cfHost && host === cfHost);
    const virtualHostedUrl =
      host.startsWith(`${bucket}.s3.`) && awsDomain.test(host);
    if (!cloudfrontUrl && !virtualHostedUrl) {
      const pathHostedUrl =
        /^s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:\.cn)?$/.test(host);
      if (!pathHostedUrl || !pathname.startsWith(`${this.bucket}/`)) {
        return null;
      }
      pathname = pathname.slice(this.bucket.length + 1);
    }

    try {
      const key = decodeURIComponent(pathname);
      return key || null;
    } catch {
      return null;
    }
  }

  /** Returns true if the value looks like an S3 key (not a URL). */
  isS3Key(value: string | null | undefined): boolean {
    if (!value) return false;
    return !value.startsWith('http://') && !value.startsWith('https://');
  }

  private extFromMime(mime: string): string {
    const map: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'video/mp4': '.mp4',
      'video/quicktime': '.mov',
      'video/webm': '.webm',
      'video/x-matroska': '.mkv',
      'video/x-msvideo': '.avi',
      'video/3gpp': '.3gp',
      'application/vnd.apple.mpegurl': '.m3u8',
      'application/x-mpegurl': '.m3u8',
      'video/mp2t': '.ts',
      'video/iso.segment': '.m4s',
      'application/pdf': '.pdf',
    };
    return map[mime] ?? '';
  }
}

/**
 * Custom Multer StorageEngine that streams incoming files directly to S3 via S3Service.
 * This ensures large video files (up to 500 MiB) are streamed in 5 MiB chunks without
 * buffering into RAM on a 1 GiB memory machine.
 */
export class S3StorageEngine implements StorageEngine {
  constructor(private readonly folder: string) {}

  _handleFile(
    _req: any,
    file: Express.Multer.File,
    cb: (error?: any, info?: Partial<Express.Multer.File>) => void,
  ): void {
    const s3 = S3Service.getInstance();
    if (!s3) {
      return cb(new Error('S3Service has not been initialized yet'));
    }

    s3.upload(file.stream, this.folder, file.mimetype, file.originalname)
      .then((result) => {
        (file as any).key = result.key;
        (file as any).url = result.url;
        cb(null, {
          path: result.url,
          size: (file as any).size,
        });
      })
      .catch((err) => cb(err));
  }

  _removeFile(
    _req: any,
    file: Express.Multer.File,
    cb: (error: Error | null) => void,
  ): void {
    const key = (file as any)?.key;
    const s3 = S3Service.getInstance();
    if (s3 && key && s3.isS3Key(key)) {
      s3.delete(key).then(() => cb(null)).catch(cb);
    } else {
      cb(null);
    }
  }
}

export function createS3Storage(folder = 'general'): StorageEngine {
  return new S3StorageEngine(folder);
}
