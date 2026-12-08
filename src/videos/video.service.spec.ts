import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { VideoService } from './video.service';

describe('VideoService', () => {
  let service: VideoService;
  let repository: {
    create: jest.Mock;
    findAllWithUserLike: jest.Mock;
    findById: jest.Mock;
    deleteByIdAndCreator: jest.Mock;
    hasLiked: jest.Mock;
    addLike: jest.Mock;
    removeLike: jest.Mock;
    createComment: jest.Mock;
    getBlockedUserIds: jest.Mock;
    isBlockedEitherWay: jest.Mock;
  };
  let notificationService: {
    createNotification: jest.Mock;
  };
  let s3: {
    upload: jest.Mock;
    delete: jest.Mock;
    getUrl: jest.Mock;
    resolveUrl: jest.Mock;
    isS3Key: jest.Mock;
  };

  beforeEach(() => {
    repository = {
      create: jest.fn(),
      findAllWithUserLike: jest.fn().mockResolvedValue([]),
      findById: jest.fn(),
      deleteByIdAndCreator: jest.fn(),
      hasLiked: jest.fn(),
      addLike: jest.fn(),
      removeLike: jest.fn(),
      createComment: jest.fn(),
      getBlockedUserIds: jest.fn().mockResolvedValue([]),
      isBlockedEitherWay: jest.fn().mockResolvedValue(false),
    };
    notificationService = {
      createNotification: jest.fn().mockResolvedValue({}),
    };
    s3 = {
      upload: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
      getUrl: jest.fn().mockImplementation(async (k) => `https://s3.example.com/${k}`),
      resolveUrl: jest.fn().mockImplementation(async (k) => (k ? `https://s3.example.com/${k}` : null)),
      isS3Key: jest.fn().mockImplementation((k) => Boolean(k && !k.startsWith('http'))),
    };
    service = new VideoService(
      repository as any,
      notificationService as any,
      s3 as any,
    );
  });

  it('publishes ordinary video and photo posts immediately', async () => {
    repository.create.mockImplementation(async (post) => post);

    await service.createVideo('creator-id', {
      category: 'Films',
      title: 'My short film',
      desc: 'A new scene',
      url: 'videos/film.mp4',
      thumb: 'videos/film.jpg',
    });

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ moderationStatus: 'approved' }),
    );
  });

  it('holds only suspicious video/photo text for administrator review', async () => {
    repository.create.mockImplementation(async (post) => post);

    await service.createVideo('creator-id', {
      category: 'Photos',
      title: 'Earn $500 daily',
      desc: 'Contact me',
      url: 'photos/promo.jpg',
      thumb: 'photos/promo.jpg',
    });

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ moderationStatus: 'pending' }),
      'flagged_text_review',
    );
  });

  it('paginates the video feed using the requested limit and offset', async () => {
    await expect(
      service.findAll('viewer-id', undefined, { limit: 4, offset: 8 }),
    ).resolves.toEqual([]);

    expect(repository.findAllWithUserLike).toHaveBeenCalledWith(
      'viewer-id',
      undefined,
      { limit: 4, offset: 8 },
      true,
      [],
    );
  });

  it('keeps photo posts available to the dedicated photos feed', async () => {
    await service.findAll('viewer-id', 'Photos', undefined, false);

    expect(repository.findAllWithUserLike).toHaveBeenCalledWith(
      'viewer-id',
      'Photos',
      undefined,
      false,
      [],
    );
  });

  it('returns public video details without looking up an anonymous like state', async () => {
    repository.findById.mockResolvedValue({
      id: 'post-id',
      creatorId: 'owner-id',
      likesCount: 2,
      viewsCount: 5,
    });

    const result = await service.findOne('post-id');

    expect(result.liked).toBe(false);
    expect(repository.hasLiked).not.toHaveBeenCalled();
  });

  it('rejects invalid video feed pagination values', async () => {
    await expect(
      service.findAll('viewer-id', undefined, { limit: 0, offset: 0 }),
    ).rejects.toThrow('limit must be between 1 and 100');
    await expect(
      service.findAll('viewer-id', undefined, { limit: 4, offset: -1 }),
    ).rejects.toThrow('limit must be between 1 and 100');
    await expect(
      service.findAll('viewer-id', undefined, { limit: 101, offset: 0 }),
    ).rejects.toThrow('limit must be between 1 and 100');
  });

  it('allows the post creator to delete a video or photo post', async () => {
    repository.findById.mockResolvedValue({ creatorId: 'owner-id', url: 'videos/v1.mp4', thumb: 'videos/v1.mp4' });
    repository.deleteByIdAndCreator.mockResolvedValue(true);

    await expect(service.deleteVideo('post-id', 'owner-id')).resolves.toEqual({ deleted: true });
    expect(repository.deleteByIdAndCreator).toHaveBeenCalledWith('post-id', 'owner-id');
    expect(s3.delete).toHaveBeenCalledWith('videos/v1.mp4');
  });

  it('prevents anyone other than the creator from deleting a post', async () => {
    repository.findById.mockResolvedValue({ creatorId: 'owner-id' });

    await expect(service.deleteVideo('post-id', 'other-user')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repository.deleteByIdAndCreator).not.toHaveBeenCalled();
  });

  it('returns not found for a missing post', async () => {
    repository.findById.mockResolvedValue(null);

    await expect(service.deleteVideo('missing-id', 'user-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.deleteByIdAndCreator).not.toHaveBeenCalled();
  });

  it('notifies the post owner when a new like is added', async () => {
    repository.findById.mockResolvedValue({
      creatorId: 'owner-id',
      likesCount: 4,
    });
    repository.hasLiked.mockResolvedValue(false);
    repository.addLike.mockResolvedValue(true);

    await expect(service.toggleLikeVideo('post-id', 'actor-id')).resolves.toEqual({
      liked: true,
      likesCount: 5,
    });
    expect(repository.addLike).toHaveBeenCalledWith('post-id', 'actor-id');
    expect(notificationService.createNotification).toHaveBeenCalledWith(
      'owner-id',
      'New like',
      'Someone liked your post.',
      {
        actorId: 'actor-id',
        type: 'POST_LIKED',
        entityType: 'VIDEO',
        entityId: 'post-id',
      },
    );
  });

  it('does not notify for an unlike', async () => {
    repository.findById.mockResolvedValue({
      creatorId: 'owner-id',
      likesCount: 1,
    });
    repository.hasLiked.mockResolvedValue(true);

    await service.toggleLikeVideo('post-id', 'actor-id');

    expect(repository.addLike).not.toHaveBeenCalled();
  });

  it('passes block exclusions to the feed query', async () => {
    repository.getBlockedUserIds.mockResolvedValue(['blocked-user']);

    await service.findAll('viewer-id');

    expect(repository.findAllWithUserLike).toHaveBeenCalledWith(
      'viewer-id',
      undefined,
      undefined,
      true,
      ['blocked-user'],
    );
  });

  it('hides a post when either account has blocked the other', async () => {
    repository.findById.mockResolvedValue({
      id: 'post-id',
      creatorId: 'blocked-user',
      moderationStatus: 'approved',
    });
    repository.isBlockedEitherWay.mockResolvedValue(true);

    await expect(service.findOne('post-id', 'viewer-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('publishes a new comment and notifies the post owner', async () => {
    repository.findById.mockResolvedValue({ creatorId: 'owner-id' });
    repository.createComment.mockResolvedValue({ id: 'comment-id' });

    await service.postComment('post-id', 'actor-id', { text: 'Nice work' });

    expect(repository.createComment).toHaveBeenCalledWith({
      videoId: 'post-id',
      userId: 'actor-id',
      text: 'Nice work',
      moderationStatus: 'approved',
    });
    expect(notificationService.createNotification).toHaveBeenCalledWith(
      'owner-id',
      'New comment',
      'Someone commented on your post.',
      expect.objectContaining({ type: 'POST_COMMENTED' }),
    );
  });

  it('does not notify when a concurrent like was already inserted', async () => {
    repository.findById.mockResolvedValue({
      creatorId: 'owner-id',
      likesCount: 4,
    });
    repository.hasLiked.mockResolvedValue(false);
    repository.addLike.mockResolvedValue(false);

    await expect(service.toggleLikeVideo('post-id', 'actor-id')).resolves.toEqual({
      liked: true,
      likesCount: 4,
    });
    expect(repository.addLike).toHaveBeenCalledWith('post-id', 'actor-id');
    expect(notificationService.createNotification).not.toHaveBeenCalled();
  });

  it('hides removed posts and banned creators on direct-ID access', async () => {
    repository.findById.mockResolvedValue({
      id: 'post-id',
      creatorId: 'banned-user',
      moderationStatus: 'approved',
      creatorAccountStatus: 'banned',
      creatorProfileModerationStatus: 'approved',
    });

    await expect(service.findOne('post-id', 'viewer-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    repository.findById.mockResolvedValue({
      id: 'post-id',
      creatorId: 'owner-id',
      moderationStatus: 'removed',
      creatorAccountStatus: 'active',
      creatorProfileModerationStatus: 'approved',
    });

    await expect(service.findOne('post-id', 'owner-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects liking a comment belonging to a removed video or banned author', async () => {
    repository.getCommentById = jest.fn().mockResolvedValue({
      id: 'comment-id',
      userId: 'banned-user',
      videoId: 'post-id',
      moderationStatus: 'approved',
      authorAccountStatus: 'banned',
      videoModerationStatus: 'approved',
    });

    await expect(
      service.toggleLikeComment('comment-id', 'viewer-id'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('video optimization and direct upload', () => {
    it('enqueues transcoding for uploaded videos and skips photos', async () => {
      const transcoder = {
        enqueue: jest.fn(),
        getProcessedPrefix: jest.fn((id) => `casting/videos/processed/${id}`),
        handleMediaConvertWebhook: jest.fn(),
      };
      const svcWithTranscoder = new VideoService(
        repository as any,
        notificationService as any,
        s3 as any,
        transcoder as any,
      );
      repository.create.mockImplementation(async (post) => ({
        id: 'new-video-id',
        ...post,
      }));

      await svcWithTranscoder.createVideo('creator-id', {
        category: 'Films',
        title: 'Reel',
        desc: 'Desc',
        url: 'videos/raw.mov',
        thumb: 'videos/raw.mov',
      });
      expect(transcoder.enqueue).toHaveBeenCalledWith('new-video-id');

      transcoder.enqueue.mockClear();
      await svcWithTranscoder.createVideo('creator-id', {
        category: 'Photos',
        title: 'Headshot',
        desc: 'Photo',
        url: 'photos/p.jpg',
        thumb: 'photos/p.jpg',
      });
      expect(transcoder.enqueue).not.toHaveBeenCalled();
    });

    it('prefers optimizedUrl for playback url while exposing hlsUrl and rawUrl', async () => {
      repository.findById.mockResolvedValue({
        id: 'vid-1',
        creatorId: 'owner-id',
        category: 'Films',
        title: 'Scene',
        desc: 'Monologue',
        url: 'videos/raw.mov',
        thumb: 'videos/processed/vid-1/thumb.jpg',
        hlsUrl: 'videos/processed/vid-1/hls/master.m3u8',
        optimizedUrl: 'videos/processed/vid-1/optimized.mp4',
        processingStatus: 'ready',
        width: 720,
        height: 1280,
        durationSec: 12.5,
        likesCount: 3,
        viewsCount: 10,
      });

      const res = await service.findOne('vid-1');
      expect(res.url).toBe('https://s3.example.com/videos/processed/vid-1/optimized.mp4');
      expect(res.rawUrl).toBe('https://s3.example.com/videos/raw.mov');
      expect(res.optimizedUrl).toBe('https://s3.example.com/videos/processed/vid-1/optimized.mp4');
      expect(res.hlsUrl).toBe('https://s3.example.com/videos/processed/vid-1/hls/master.m3u8');
      expect(res.processingStatus).toBe('ready');
    });

    it('validates MIME type on requestUploadUrl', async () => {
      (s3 as any).createPresignedPutUrl = jest.fn().mockResolvedValue({
        key: 'videos/direct.mp4',
        uploadUrl: 'https://s3.put/videos/direct.mp4',
        publicUrl: 'https://cdn/videos/direct.mp4',
        expiresIn: 900,
        requiredHeaders: { 'Content-Type': 'video/mp4' },
      });

      await expect(service.requestUploadUrl('image/png', 'pic.png')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      await expect(service.requestUploadUrl('video/mp4', 'reel.mp4')).resolves.toEqual(
        expect.objectContaining({ key: 'videos/direct.mp4' }),
      );
    });
  });
});
