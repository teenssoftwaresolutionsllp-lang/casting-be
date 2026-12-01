import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { StoriesService } from './stories.service';

describe('StoriesService', () => {
  let service: StoriesService;
  let repository: {
    create: jest.Mock;
    getFeed: jest.Mock;
    findById: jest.Mock;
    markViewed: jest.Mock;
    deleteById: jest.Mock;
    isBlockedEitherWay: jest.Mock;
    createStoryReply: jest.Mock;
  };
  let mediaService: {
    uploadFile: jest.Mock;
    deleteFile: jest.Mock;
    resolveUrl: jest.Mock;
  };
  let notificationService: {
    createNotification: jest.Mock;
  };

  beforeEach(() => {
    repository = {
      create: jest.fn(),
      getFeed: jest.fn(),
      findById: jest.fn(),
      markViewed: jest.fn(),
      deleteById: jest.fn(),
      isBlockedEitherWay: jest.fn().mockResolvedValue(false),
      createStoryReply: jest.fn().mockResolvedValue({ id: 'reply-id' }),
    };
    mediaService = {
      uploadFile: jest.fn().mockResolvedValue({
        key: 'stories/test.jpg',
        url: 'https://cdn.example/story.jpg',
      }),
      deleteFile: jest.fn().mockResolvedValue(undefined),
      resolveUrl: jest.fn().mockImplementation(async (u) => u),
    };
    notificationService = {
      createNotification: jest.fn().mockResolvedValue({}),
    };
    service = new StoriesService(
      repository as any,
      mediaService as any,
      notificationService as any,
    );
  });

  it('uploads image stories and assigns a 24-hour expiration', async () => {
    const file = { mimetype: 'image/jpeg' } as Express.Multer.File;
    const now = Date.now();
    repository.create.mockImplementation(async (story) => story);

    const result = await service.create('creator-id', file);

    expect(mediaService.uploadFile).toHaveBeenCalledWith(file, 'stories');
    expect(result.creatorId).toBe('creator-id');
    expect(result.mediaType).toBe('image');
    expect(result.moderationStatus).toBe('approved');
    expect(result.mediaUrl).toBe('https://cdn.example/story.jpg');
    expect(result.key).toBe('stories/test.jpg');
    expect(result.expiresAt.getTime()).toBeGreaterThanOrEqual(now + 24 * 60 * 60 * 1000);
    expect(result.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000);
  });

  it('identifies video uploads and clamps feed pagination', async () => {
    repository.create.mockImplementation(async (story) => story);
    repository.getFeed.mockResolvedValue({ stories: [], pagination: {} });

    await service.create('creator-id', { mimetype: 'video/mp4' } as Express.Multer.File);
    await service.getFeed('viewer-id', 500, -4);

    expect(repository.create.mock.calls[0][0].mediaType).toBe('video');
    expect(repository.create.mock.calls[0][0].moderationStatus).toBe('approved');
    expect(repository.getFeed).toHaveBeenCalledWith('viewer-id', 50, 0);
  });

  it('marks an active story as viewed', async () => {
    repository.findById.mockResolvedValue({ expiresAt: new Date(Date.now() + 60_000) });

    await expect(service.markViewed('story-id', 'viewer-id')).resolves.toEqual({ viewed: true });
    expect(repository.markViewed).toHaveBeenCalledWith('story-id', 'viewer-id');
  });

  it('publishes ordinary story replies without admin moderation', async () => {
    repository.findById.mockResolvedValue({
      creatorId: 'story-owner',
      expiresAt: new Date(Date.now() + 60_000),
      moderationStatus: 'approved',
      creatorAccountStatus: 'active',
      creatorProfileModerationStatus: 'approved',
    });

    await service.replyToStory('story-id', 'viewer-id', 'Nice story');

    expect(repository.createStoryReply).toHaveBeenCalledWith(
      'story-id',
      'viewer-id',
      'Nice story',
      'approved',
    );
    expect(notificationService.createNotification).toHaveBeenCalledWith(
      'story-owner',
      'Story reply 💬',
      'Someone replied to your story.',
      expect.objectContaining({ type: 'STORY_REPLIED' }),
    );
  });

  it('rejects missing or expired stories when marking them viewed', async () => {
    repository.findById.mockResolvedValue(null);
    await expect(service.markViewed('missing', 'viewer-id')).rejects.toBeInstanceOf(NotFoundException);

    repository.findById.mockResolvedValue({ expiresAt: new Date(Date.now() - 1) });
    await expect(service.markViewed('expired', 'viewer-id')).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.markViewed).not.toHaveBeenCalled();
  });

  it('allows only the story owner to delete a story', async () => {
    repository.findById.mockResolvedValue({ creatorId: 'other-user', mediaUrl: 'stories/s1.jpg' });
    await expect(service.delete('story-id', 'viewer-id')).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.deleteById).not.toHaveBeenCalled();

    repository.findById.mockResolvedValue({ creatorId: 'owner-id', mediaUrl: 'stories/s1.jpg' });
    await expect(service.delete('story-id', 'owner-id')).resolves.toEqual({ deleted: true });
    expect(mediaService.deleteFile).toHaveBeenCalledWith('stories/s1.jpg');
    expect(repository.deleteById).toHaveBeenCalledWith('story-id');
  });

  it('blocks direct-ID access to stories from banned creators', async () => {
    repository.findById.mockResolvedValue({
      id: 'story-id',
      creatorId: 'banned-user',
      expiresAt: new Date(Date.now() + 60_000),
      moderationStatus: 'approved',
      creatorAccountStatus: 'banned',
      creatorProfileModerationStatus: 'approved',
    });

    await expect(service.markViewed('story-id', 'viewer-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
