import { ConfigService } from '@nestjs/config';
import { VideoTranscoderService } from './video-transcoder.service';

describe('VideoTranscoderService', () => {
  let service: VideoTranscoderService;
  let config: ConfigService;
  let s3: {
    getKeyPrefix: jest.Mock;
    getBucket: jest.Mock;
    getRegion: jest.Mock;
    isS3Key: jest.Mock;
    downloadToFile: jest.Mock;
    uploadFileAtKey: jest.Mock;
  };
  let videoRepo: {
    findById: jest.Mock;
    updateProcessingStatus: jest.Mock;
    updateProcessingResult: jest.Mock;
  };

  beforeEach(() => {
    config = new ConfigService({
      VIDEO_TRANSCODING_ENABLED: 'true',
    });
    s3 = {
      getKeyPrefix: jest.fn().mockReturnValue('casting/'),
      getBucket: jest.fn().mockReturnValue('casting-app-s3'),
      getRegion: jest.fn().mockReturnValue('ap-southeast-2'),
      isS3Key: jest.fn().mockImplementation((v) => Boolean(v && !v.startsWith('http'))),
      downloadToFile: jest.fn(),
      uploadFileAtKey: jest.fn(),
    };
    videoRepo = {
      findById: jest.fn(),
      updateProcessingStatus: jest.fn().mockResolvedValue(undefined),
      updateProcessingResult: jest.fn().mockResolvedValue(undefined),
    };
    service = new VideoTranscoderService(config, s3 as any, videoRepo as any);
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('computes even portrait and landscape target dimensions', () => {
    // 1080x1920 portrait capped at 720 short side -> 720x1280
    expect(service.computeTargetDimensions(1080, 1920, 720, 1280)).toEqual({
      width: 720,
      height: 1280,
    });
    // 1920x1080 landscape capped at 360 short side -> 640x360
    expect(service.computeTargetDimensions(1920, 1080, 360, 640)).toEqual({
      width: 640,
      height: 360,
    });
    // Small video is not upscaled and odd dimensions round down to even
    expect(service.computeTargetDimensions(481, 641, 720, 1280)).toEqual({
      width: 480,
      height: 640,
    });
  });

  it('builds a valid HLS master playlist starting with the low-bitrate tier', () => {
    const m3u8 = service.buildMasterPlaylist([
      { uri: '360p/index.m3u8', bandwidth: 680000, width: 360, height: 640 },
      { uri: '720p/index.m3u8', bandwidth: 1700000, width: 720, height: 1280 },
    ]);

    expect(m3u8).toContain('#EXTM3U');
    expect(m3u8).toContain('#EXT-X-INDEPENDENT-SEGMENTS');
    expect(m3u8).toContain('#EXT-X-STREAM-INF:BANDWIDTH=680000,RESOLUTION=360x640\n360p/index.m3u8');
    expect(m3u8).toContain('#EXT-X-STREAM-INF:BANDWIDTH=1700000,RESOLUTION=720x1280\n720p/index.m3u8');
  });

  it('skips photo posts and already-ready videos unless forced', async () => {
    videoRepo.findById.mockResolvedValue({
      id: 'photo-1',
      category: 'Photos',
      url: 'casting/photos/p1.jpg',
    });
    await expect(service.processVideo('photo-1')).resolves.toEqual({ mode: 'skipped' });

    videoRepo.findById.mockResolvedValue({
      id: 'vid-1',
      category: 'Films',
      url: 'casting/videos/v1.mov',
      thumb: 'casting/videos/processed/vid-1/thumb.jpg',
      hlsUrl: 'casting/videos/processed/vid-1/hls/master.m3u8',
      optimizedUrl: 'casting/videos/processed/vid-1/optimized.mp4',
      processingStatus: 'ready',
    });
    await expect(service.processVideo('vid-1')).resolves.toEqual({
      mode: 'skipped',
      hlsUrl: 'casting/videos/processed/vid-1/hls/master.m3u8',
      optimizedUrl: 'casting/videos/processed/vid-1/optimized.mp4',
      thumb: 'casting/videos/processed/vid-1/thumb.jpg',
    });
    expect(videoRepo.updateProcessingStatus).not.toHaveBeenCalled();
  });

  it('handles MediaConvert webhook COMPLETE and ERROR events', async () => {
    const completeRes = await service.handleMediaConvertWebhook({
      detail: {
        status: 'COMPLETE',
        userMetadata: { videoId: 'vid-123' },
      },
    });
    expect(completeRes).toEqual({ updated: true, videoId: 'vid-123', status: 'ready' });
    expect(videoRepo.updateProcessingResult).toHaveBeenCalledWith('vid-123', {
      processingStatus: 'ready',
      hlsUrl: 'casting/videos/processed/vid-123/hls/master.m3u8',
      optimizedUrl: 'casting/videos/processed/vid-123/optimized.mp4',
      thumb: 'casting/videos/processed/vid-123/thumb.0000000.jpg',
    });

    const errRes = await service.handleMediaConvertWebhook({
      detail: {
        status: 'ERROR',
        errorMessage: 'Corrupt input stream',
        userMetadata: { videoId: 'vid-456' },
      },
    });
    expect(errRes).toEqual({ updated: true, videoId: 'vid-456', status: 'failed' });
    expect(videoRepo.updateProcessingStatus).toHaveBeenCalledWith('vid-456', 'failed');
  });

  it('respects VIDEO_TRANSCODING_ENABLED=false and MediaConvert config detection', () => {
    expect(service.isEnabled()).toBe(true);
    expect(service.isMediaConvertConfigured()).toBe(false);

    const mcConfig = new ConfigService({
      VIDEO_TRANSCODING_ENABLED: 'false',
      AWS_MEDIACONVERT_ENDPOINT: 'https://mc.example.com',
      AWS_MEDIACONVERT_ROLE_ARN: 'arn:aws:iam::123:role/mc',
    });
    const mcService = new VideoTranscoderService(mcConfig, s3 as any, videoRepo as any);
    expect(mcService.isEnabled()).toBe(false);
    expect(mcService.isMediaConvertConfigured()).toBe(true);
  });
});
