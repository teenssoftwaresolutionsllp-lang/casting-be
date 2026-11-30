import { BadRequestException } from '@nestjs/common';
import { UserService } from './user.service';

describe('UserService', () => {
  it('exploreCreators returns the expected payload with batched metrics', async () => {
    const repository = {
      exploreTalent: jest.fn().mockResolvedValue([
        {
          id: 'user-1',
          fullName: 'Alice Jones',
          category: 'Actor',
          bio: 'Talent profile',
          profilePhoto: 'photo.jpg',
          stageName: 'Alice',
        },
      ]),
      getBlockedUserIds: jest.fn().mockResolvedValue([]),
      getFollowersCountByUserIds: jest.fn().mockResolvedValue({ 'user-1': 1200 }),
      getFollowStatusMap: jest.fn().mockResolvedValue({ 'user-1': true }),
      getVideosCountByUserIds: jest.fn().mockResolvedValue({ 'user-1': 7 }),
    } as any;

    const notificationService = {
      createNotification: jest.fn(),
    } as any;
    const service = new UserService(
      repository,
      notificationService,
    );

    const result = await service.exploreCreators('current-user', 'Actor');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'user-1',
      name: 'Alice Jones',
      category: 'Actor',
      following: true,
      videosCount: 7,
      followers: '1.2K',
      handle: '@alice',
    });
  });

  it('returns a public profile to anonymous visitors without private account fields', async () => {
    const repository = {
      findById: jest.fn().mockResolvedValue({
        id: 'target-user',
        accountStatus: 'active',
        profileModerationStatus: 'approved',
        fullName: 'Alice Jones',
        email: 'alice@example.com',
        mobile: '1234567890',
        password: 'hashed-password',
        address: 'Private address',
        postalCode: '12345',
        fcmToken: 'private-token',
        profilePhoto: 'photo.jpg',
        bio: 'Talent profile',
      }),
      getFollowersCount: jest.fn().mockResolvedValue(10),
      getFollowingCount: jest.fn().mockResolvedValue(4),
      getVideosCount: jest.fn().mockResolvedValue(2),
      isFollowing: jest.fn(),
      isBlockedEitherWay: jest.fn().mockResolvedValue(false),
    } as any;
    const service = new UserService(
      repository,
      { createNotification: jest.fn() } as any,
      { resolveUrl: jest.fn().mockResolvedValue('https://cdn.example.com/photo.jpg') } as any,
    );

    const result = await service.getPublicProfile(undefined, 'target-user');

    expect(result.following).toBe(false);
    expect(result.details).toMatchObject({
      id: 'target-user',
      fullName: 'Alice Jones',
      profilePhoto: 'https://cdn.example.com/photo.jpg',
      bio: 'Talent profile',
    });
    expect(result.details).not.toHaveProperty('email');
    expect(result.details).not.toHaveProperty('mobile');
    expect(result.details).not.toHaveProperty('password');
    expect(result.details).not.toHaveProperty('address');
    expect(result.details).not.toHaveProperty('fcmToken');
    expect(repository.isFollowing).not.toHaveBeenCalled();
  });

  it('does not query follow status when exploring anonymously', async () => {
    const repository = {
      exploreTalent: jest.fn().mockResolvedValue([
        { id: 'user-1', fullName: 'Alice Jones', profilePhoto: null },
      ]),
      getBlockedUserIds: jest.fn().mockResolvedValue([]),
      getFollowersCountByUserIds: jest.fn().mockResolvedValue({}),
      getFollowStatusMap: jest.fn(),
      getVideosCountByUserIds: jest.fn().mockResolvedValue({}),
    } as any;
    const service = new UserService(
      repository,
      { createNotification: jest.fn() } as any,
    );

    const result = await service.exploreCreators(undefined);

    expect(result[0].following).toBe(false);
    expect(repository.getFollowStatusMap).not.toHaveBeenCalled();
  });

  it('prevents a user from blocking themselves', async () => {
    const repository = {
      findById: jest.fn(),
      blockUser: jest.fn(),
    } as any;
    const service = new UserService(
      repository,
      { createNotification: jest.fn() } as any,
    );

    await expect(service.blockUser('user-1', 'user-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.blockUser).not.toHaveBeenCalled();
  });

  it('blocks an existing account through the repository', async () => {
    const repository = {
      findById: jest.fn().mockResolvedValue({ id: 'target-user' }),
      blockUser: jest.fn().mockResolvedValue(undefined),
    } as any;
    const service = new UserService(
      repository,
      { createNotification: jest.fn() } as any,
    );

    await expect(
      service.blockUser('current-user', 'target-user'),
    ).resolves.toEqual({ blocked: true, userId: 'target-user' });
    expect(repository.blockUser).toHaveBeenCalledWith(
      'current-user',
      'target-user',
    );
  });

  it('queues profile for moderation when stageName is updated', async () => {
    const repository = {
      updateProfileWithReview: jest.fn().mockResolvedValue({
        id: 'user-1',
        stageName: 'New Stage Name',
        profileModerationStatus: 'pending',
      }),
      update: jest.fn(),
    } as any;
    const service = new UserService(
      repository,
      { createNotification: jest.fn() } as any,
    );

    const updated = await service.updateProfile('user-1', {
      stageName: 'New Stage Name',
    });
    expect(updated.profileModerationStatus).toBe('pending');
    expect(repository.updateProfileWithReview).toHaveBeenCalledWith('user-1', {
      stageName: 'New Stage Name',
    });
    expect(repository.update).not.toHaveBeenCalled();
  });
});
