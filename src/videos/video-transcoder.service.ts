import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MediaConvertClient,
  CreateJobCommand,
} from '@aws-sdk/client-mediaconvert';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { S3Service } from '../storage/s3.service';
import { VideoRepository } from './video.repository';

const execFileAsync = promisify(execFile);

export interface VideoProbeInfo {
  width: number;
  height: number;
  durationSec: number | null;
  hasAudio: boolean;
}

export interface TranscodeResult {
  mode: 'mediaconvert' | 'ffmpeg' | 'skipped';
  hlsUrl?: string;
  optimizedUrl?: string;
  thumb?: string;
  jobId?: string;
}

function resolveFfmpegPath(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const bin = require('ffmpeg-static');
    if (typeof bin === 'string' && existsSync(bin)) return bin;
  } catch {
    // Fall back to system PATH
  }
  return 'ffmpeg';
}

function resolveFfprobePath(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pkg = require('ffprobe-static');
    const bin = typeof pkg === 'string' ? pkg : pkg?.path;
    if (typeof bin === 'string' && existsSync(bin)) return bin;
  } catch {
    // Fall back to system PATH
  }
  return 'ffprobe';
}

@Injectable()
export class VideoTranscoderService implements OnModuleDestroy {
  private readonly logger = new Logger(VideoTranscoderService.name);
  private readonly ffmpegPath = resolveFfmpegPath();
  private readonly ffprobePath = resolveFfprobePath();
  private readonly inFlight = new Set<string>();
  private queueTail: Promise<void> = Promise.resolve();
  private destroyed = false;

  constructor(
    private readonly config: ConfigService,
    private readonly s3: S3Service,
    private readonly videoRepo: VideoRepository,
  ) {}

  onModuleDestroy() {
    this.destroyed = true;
  }

  isEnabled(): boolean {
    return (
      this.config.get<string>('VIDEO_TRANSCODING_ENABLED', 'true').toLowerCase() !==
      'false'
    );
  }

  isMediaConvertConfigured(): boolean {
    const endpoint = this.config.get<string>('AWS_MEDIACONVERT_ENDPOINT')?.trim();
    const roleArn = this.config.get<string>('AWS_MEDIACONVERT_ROLE_ARN')?.trim();
    return Boolean(endpoint && roleArn);
  }

  getProcessedPrefix(videoId: string): string {
    return `${this.s3.getKeyPrefix()}videos/processed/${videoId}`;
  }

  getWebhookSecret(): string | undefined {
    return this.config.get<string>('MEDIACONVERT_WEBHOOK_SECRET')?.trim() || undefined;
  }

  /**
   * Queue a background video optimization job without blocking the HTTP response.
   */
  enqueue(videoId: string, options?: { force?: boolean }): void {
    if (!this.isEnabled() || this.destroyed) return;
    if (this.inFlight.has(videoId) && !options?.force) return;

    this.inFlight.add(videoId);

    const runTask = async () => {
      try {
        await this.processVideo(videoId, options);
      } catch (err) {
        this.logger.warn(
          `Background transcoding failed for video=${videoId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      } finally {
        this.inFlight.delete(videoId);
      }
    };

    if (this.isMediaConvertConfigured()) {
      void runTask();
      return;
    }

    // Serialize local FFmpeg work (concurrency=1) to stay safely within 1 GiB EC2 RAM.
    this.queueTail = this.queueTail.then(runTask, runTask);
  }

  async processVideo(
    videoId: string,
    options?: { force?: boolean },
  ): Promise<TranscodeResult> {
    const video = await this.videoRepo.findById(videoId);
    if (!video || video.category === 'Photos') {
      return { mode: 'skipped' };
    }

    if (
      !options?.force &&
      video.processingStatus === 'ready' &&
      video.hlsUrl &&
      video.optimizedUrl
    ) {
      return {
        mode: 'skipped',
        hlsUrl: video.hlsUrl,
        optimizedUrl: video.optimizedUrl,
        thumb: video.thumb,
      };
    }

    await this.videoRepo.updateProcessingStatus(videoId, 'processing');

    try {
      if (this.isMediaConvertConfigured()) {
        const jobId = await this.submitMediaConvertJob(videoId, video.url);
        return { mode: 'mediaconvert', jobId };
      }

      const result = await this.transcodeWithFfmpeg(videoId, video.url);
      return { mode: 'ffmpeg', ...result };
    } catch (err) {
      await this.videoRepo.updateProcessingStatus(videoId, 'failed').catch(() => undefined);
      throw err;
    }
  }

  async submitMediaConvertJob(videoId: string, sourceKeyOrUrl: string): Promise<string> {
    const endpoint = this.config.get<string>('AWS_MEDIACONVERT_ENDPOINT')!.trim();
    const roleArn = this.config.get<string>('AWS_MEDIACONVERT_ROLE_ARN')!.trim();
    const queueArn = this.config.get<string>('AWS_MEDIACONVERT_QUEUE')?.trim();
    const bucket = this.s3.getBucket();
    const prefix = this.getProcessedPrefix(videoId);

    const fileInput = this.s3.isS3Key(sourceKeyOrUrl)
      ? `s3://${bucket}/${sourceKeyOrUrl}`
      : sourceKeyOrUrl;

    const client = new MediaConvertClient({
      region: this.s3.getRegion(),
      endpoint,
    });

    const command = new CreateJobCommand({
      Role: roleArn,
      ...(queueArn ? { Queue: queueArn } : {}),
      UserMetadata: { videoId },
      Settings: {
        Inputs: [
          {
            FileInput: fileInput,
            AudioSelectors: {
              'Audio Selector 1': { DefaultSelection: 'DEFAULT' },
            },
            VideoSelector: { Rotate: 'AUTO' },
          },
        ],
        OutputGroups: [
          {
            Name: 'HLS',
            OutputGroupSettings: {
              Type: 'HLS_GROUP_SETTINGS',
              HlsGroupSettings: {
                SegmentLength: 2,
                MinSegmentLength: 1,
                Destination: `s3://${bucket}/${prefix}/hls/master`,
                ManifestDurationFormat: 'INTEGER',
                SegmentControl: 'SEGMENTED_FILES',
                OutputSelection: 'MANIFESTS_AND_SEGMENTS',
              },
            },
            Outputs: [
              {
                NameModifier: '_360p',
                VideoDescription: {
                  Width: 640,
                  ScalingBehavior: 'FIT',
                  CodecSettings: {
                    Codec: 'H_264',
                    H264Settings: {
                      RateControlMode: 'QVBR',
                      MaxBitrate: 650000,
                      QvbrSettings: { QvbrQualityLevel: 7 },
                      GopSize: 48,
                      GopSizeUnits: 'FRAMES',
                    },
                  },
                },
                AudioDescriptions: [
                  {
                    AudioSourceName: 'Audio Selector 1',
                    CodecSettings: {
                      Codec: 'AAC',
                      AacSettings: { Bitrate: 64000, CodingMode: 'CODING_MODE_2_0', SampleRate: 44100 },
                    },
                  },
                ],
                ContainerSettings: { Container: 'M3U8' },
              },
              {
                NameModifier: '_720p',
                VideoDescription: {
                  Width: 1280,
                  ScalingBehavior: 'FIT',
                  CodecSettings: {
                    Codec: 'H_264',
                    H264Settings: {
                      RateControlMode: 'QVBR',
                      MaxBitrate: 1700000,
                      QvbrSettings: { QvbrQualityLevel: 8 },
                      GopSize: 48,
                      GopSizeUnits: 'FRAMES',
                    },
                  },
                },
                AudioDescriptions: [
                  {
                    AudioSourceName: 'Audio Selector 1',
                    CodecSettings: {
                      Codec: 'AAC',
                      AacSettings: { Bitrate: 96000, CodingMode: 'CODING_MODE_2_0', SampleRate: 44100 },
                    },
                  },
                ],
                ContainerSettings: { Container: 'M3U8' },
              },
            ],
          },
          {
            Name: 'MP4',
            OutputGroupSettings: {
              Type: 'FILE_GROUP_SETTINGS',
              FileGroupSettings: {
                Destination: `s3://${bucket}/${prefix}/optimized`,
              },
            },
            Outputs: [
              {
                VideoDescription: {
                  Width: 1280,
                  ScalingBehavior: 'FIT',
                  CodecSettings: {
                    Codec: 'H_264',
                    H264Settings: {
                      RateControlMode: 'QVBR',
                      MaxBitrate: 1800000,
                      QvbrSettings: { QvbrQualityLevel: 7 },
                      GopSize: 48,
                      GopSizeUnits: 'FRAMES',
                    },
                  },
                },
                AudioDescriptions: [
                  {
                    AudioSourceName: 'Audio Selector 1',
                    CodecSettings: {
                      Codec: 'AAC',
                      AacSettings: { Bitrate: 96000, CodingMode: 'CODING_MODE_2_0', SampleRate: 44100 },
                    },
                  },
                ],
                ContainerSettings: {
                  Container: 'MP4',
                  Mp4Settings: { MoovPlacement: 'PROGRESSIVE_DOWNLOAD' },
                },
              },
            ],
          },
          {
            Name: 'Thumb',
            OutputGroupSettings: {
              Type: 'FILE_GROUP_SETTINGS',
              FileGroupSettings: {
                Destination: `s3://${bucket}/${prefix}/thumb`,
              },
            },
            Outputs: [
              {
                VideoDescription: {
                  Width: 640,
                  ScalingBehavior: 'FIT',
                  CodecSettings: {
                    Codec: 'FRAME_CAPTURE',
                    FrameCaptureSettings: {
                      FramerateNumerator: 1,
                      FramerateDenominator: 5,
                      MaxCaptures: 1,
                      Quality: 80,
                    },
                  },
                },
                ContainerSettings: { Container: 'RAW' },
              },
            ],
          },
        ],
      },
    });

    const response = await client.send(command);
    const jobId = response.Job?.Id || 'unknown';
    this.logger.log(`Submitted MediaConvert job=${jobId} for video=${videoId}`);
    return jobId;
  }

  async handleMediaConvertWebhook(payload: Record<string, any>) {
    const detail = payload?.detail ?? payload;
    const status = String(detail?.status || '').toUpperCase();
    const videoId = detail?.userMetadata?.videoId;

    if (!videoId || typeof videoId !== 'string') {
      return { updated: false, reason: 'missing_video_id' };
    }

    if (status === 'COMPLETE') {
      const prefix = this.getProcessedPrefix(videoId);
      const hlsUrl = `${prefix}/hls/master.m3u8`;
      const optimizedUrl = `${prefix}/optimized.mp4`;
      const thumb = `${prefix}/thumb.0000000.jpg`;

      await this.videoRepo.updateProcessingResult(videoId, {
        processingStatus: 'ready',
        hlsUrl,
        optimizedUrl,
        thumb,
      });

      this.logger.log(`MediaConvert completed for video=${videoId}`);
      return { updated: true, videoId, status: 'ready' };
    }

    if (status === 'ERROR' || status === 'CANCELED') {
      await this.videoRepo.updateProcessingStatus(videoId, 'failed');
      this.logger.warn(
        `MediaConvert ${status} for video=${videoId}: ${detail?.errorMessage || 'unknown error'}`,
      );
      return { updated: true, videoId, status: 'failed' };
    }

    return { updated: false, videoId, status };
  }

  async transcodeWithFfmpeg(
    videoId: string,
    sourceKeyOrUrl: string,
  ): Promise<{ hlsUrl: string; optimizedUrl: string; thumb: string }> {
    const workDir = mkdtempSync(join(tmpdir(), `casting-vid-${videoId}-`));
    const inputPath = join(workDir, 'source');
    const optimizedPath = join(workDir, 'optimized.mp4');
    const thumbPath = join(workDir, 'thumb.jpg');
    const hlsDir = join(workDir, 'hls');
    const dir360 = join(hlsDir, '360p');
    const dir720 = join(hlsDir, '720p');

    try {
      await this.s3.downloadToFile(sourceKeyOrUrl, inputPath);
      const probe = await this.probeVideo(inputPath);
      const size720 = this.computeTargetDimensions(probe.width, probe.height, 720, 1280);
      const size360 = this.computeTargetDimensions(probe.width, probe.height, 360, 640);

      // 1. Fast progressive 720p H.264 MP4 with moov atom at front (+faststart)
      await this.runFfmpeg([
        '-y',
        '-i',
        inputPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        `scale=${size720.width}:${size720.height},format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-maxrate',
        '1800k',
        '-bufsize',
        '3600k',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-movflags',
        '+faststart',
        '-threads',
        '2',
        optimizedPath,
      ]);

      // 2. Real JPEG poster thumbnail
      const seekSec =
        probe.durationSec && probe.durationSec > 1.5
          ? Math.min(1.0, probe.durationSec * 0.25).toFixed(2)
          : '0';
      await this.runFfmpeg([
        '-y',
        '-ss',
        seekSec,
        '-i',
        optimizedPath,
        '-frames:v',
        '1',
        '-vf',
        `scale=${Math.min(size720.width, 640)}:-2`,
        '-q:v',
        '4',
        thumbPath,
      ]);

      // 3. Adaptive 2-second HLS variants (360p fast-start + 720p HD)
      const { mkdirSync } = await import('fs');
      mkdirSync(dir360, { recursive: true });
      await this.runFfmpeg([
        '-y',
        '-i',
        optimizedPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        `scale=${size360.width}:${size360.height},format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-b:v',
        '550k',
        '-maxrate',
        '650k',
        '-bufsize',
        '1100k',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-ac',
        '2',
        '-hls_time',
        '2',
        '-hls_playlist_type',
        'vod',
        '-hls_flags',
        'independent_segments',
        '-hls_segment_filename',
        join(dir360, 'seg_%04d.ts'),
        '-threads',
        '2',
        join(dir360, 'index.m3u8'),
      ]);

      const variants: Array<{
        dir: string;
        uri: string;
        bandwidth: number;
        width: number;
        height: number;
      }> = [
        {
          dir: dir360,
          uri: '360p/index.m3u8',
          bandwidth: 680000,
          width: size360.width,
          height: size360.height,
        },
      ];

      if (Math.min(size720.width, size720.height) > Math.min(size360.width, size360.height)) {
        mkdirSync(dir720, { recursive: true });
        await this.runFfmpeg([
          '-y',
          '-i',
          optimizedPath,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-b:v',
          '1500k',
          '-maxrate',
          '1750k',
          '-bufsize',
          '3000k',
          '-g',
          '48',
          '-keyint_min',
          '48',
          '-sc_threshold',
          '0',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-ac',
          '2',
          '-hls_time',
          '2',
          '-hls_playlist_type',
          'vod',
          '-hls_flags',
          'independent_segments',
          '-hls_segment_filename',
          join(dir720, 'seg_%04d.ts'),
          '-threads',
          '2',
          join(dir720, 'index.m3u8'),
        ]);

        variants.push({
          dir: dir720,
          uri: '720p/index.m3u8',
          bandwidth: 1700000,
          width: size720.width,
          height: size720.height,
        });
      }

      const masterPlaylist = this.buildMasterPlaylist(variants);
      const masterPath = join(hlsDir, 'master.m3u8');
      writeFileSync(masterPath, masterPlaylist, 'utf8');

      // 4. Upload all optimized outputs to S3 with immutable caching
      const prefix = this.getProcessedPrefix(videoId);
      const optimizedKey = `${prefix}/optimized.mp4`;
      const thumbKey = `${prefix}/thumb.jpg`;
      const masterKey = `${prefix}/hls/master.m3u8`;

      await Promise.all([
        this.s3.uploadFileAtKey(optimizedKey, optimizedPath, 'video/mp4'),
        this.s3.uploadFileAtKey(thumbKey, thumbPath, 'image/jpeg'),
        this.s3.uploadFileAtKey(
          masterKey,
          masterPath,
          'application/vnd.apple.mpegurl',
        ),
      ]);

      for (const variant of variants) {
        const subFolder = variant.uri.split('/')[0];
        const files = readdirSync(variant.dir);
        for (const file of files) {
          const contentType = file.endsWith('.m3u8')
            ? 'application/vnd.apple.mpegurl'
            : 'video/mp2t';
          await this.s3.uploadFileAtKey(
            `${prefix}/hls/${subFolder}/${file}`,
            join(variant.dir, file),
            contentType,
          );
        }
      }

      await this.videoRepo.updateProcessingResult(videoId, {
        processingStatus: 'ready',
        hlsUrl: masterKey,
        optimizedUrl: optimizedKey,
        thumb: thumbKey,
        width: size720.width,
        height: size720.height,
        durationSec: probe.durationSec,
      });

      this.logger.log(
        `Transcoded video=${videoId} (${size720.width}x${size720.height}, ${variants.length} HLS tiers)`,
      );

      return {
        hlsUrl: masterKey,
        optimizedUrl: optimizedKey,
        thumb: thumbKey,
      };
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  buildMasterPlaylist(
    variants: Array<{
      uri: string;
      bandwidth: number;
      width: number;
      height: number;
    }>,
  ): string {
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
    for (const v of variants) {
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${v.bandwidth},RESOLUTION=${v.width}x${v.height}`,
      );
      lines.push(v.uri);
    }
    return `${lines.join('\n')}\n`;
  }

  computeTargetDimensions(
    srcWidth: number,
    srcHeight: number,
    maxShortSide: number,
    maxLongSide: number,
  ): { width: number; height: number } {
    const w = srcWidth > 0 ? srcWidth : 720;
    const h = srcHeight > 0 ? srcHeight : 1280;
    const shortSide = Math.min(w, h);
    const longSide = Math.max(w, h);
    const scale = Math.min(1, maxShortSide / shortSide, maxLongSide / longSide);
    const even = (n: number) => Math.max(2, Math.floor((n * scale) / 2) * 2);
    return { width: even(w), height: even(h) };
  }

  async probeVideo(filePath: string): Promise<VideoProbeInfo> {
    const { stdout } = await execFileAsync(this.ffprobePath, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);

    const parsed = JSON.parse(stdout || '{}');
    const streams: any[] = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    let width = Number(videoStream?.width || 720);
    let height = Number(videoStream?.height || 1280);

    const rotation = this.extractRotationDegrees(videoStream);
    if (Math.abs(rotation) === 90 || Math.abs(rotation) === 270) {
      [width, height] = [height, width];
    }

    const durationRaw = Number(
      videoStream?.duration ?? parsed?.format?.duration ?? NaN,
    );

    return {
      width,
      height,
      durationSec: Number.isFinite(durationRaw) ? durationRaw : null,
      hasAudio: Boolean(audioStream),
    };
  }

  private extractRotationDegrees(videoStream: any): number {
    const tagRot = Number(videoStream?.tags?.rotate);
    if (Number.isFinite(tagRot) && tagRot !== 0) return tagRot % 360;

    const sideData: any[] = Array.isArray(videoStream?.side_data_list)
      ? videoStream.side_data_list
      : [];
    const displayMatrix = sideData.find((d) => d?.rotation !== undefined);
    const rot = Number(displayMatrix?.rotation);
    return Number.isFinite(rot) ? rot % 360 : 0;
  }

  private async runFfmpeg(args: string[]): Promise<void> {
    await execFileAsync(this.ffmpegPath, args, {
      maxBuffer: 10 * 1024 * 1024,
    });
  }
}
