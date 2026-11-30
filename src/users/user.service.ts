import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { UserRepository } from './user.repository';
import { NotificationService } from '../notifications/notification.service';
import { S3Service } from '../storage/s3.service.js';
import { screenUgcText } from '../moderation/content-screening.js';

@Injectable()
export class UserService {
  private readonly defaultProfilePic = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80';

  private readonly profileFields = [
    'username', 'email', 'mobile', 'gender', 'age', 'fullName', 'stageName',
    'country', 'state', 'city', 'profilePhoto', 'category', 'experience',
    'skills', 'languages', 'preferredLanguage', 'qualification', 'institute',
    'occupation', 'availableFor', 'union', 'relocate', 'height', 'weight',
    'bodyType', 'skinTone', 'hairColor', 'eyeColor', 'preferredRole',
    'travelAvailability', 'nightShoots', 'headshot', 'fullBody', 'introVideo',
    'previousWork', 'instagram', 'youtube', 'imdb', 'website', 'resume',
    'awards', 'bio',
  ] as const;

  constructor(
    private readonly userRepository: UserRepository,
    private readonly notificationService: NotificationService,
    @Optional() private readonly s3?: S3Service,
  ) {}

  private async resolveUserMedia(user: any) {
    if (!user || !this.s3) return user;
    return {
      ...user,
      profilePhoto: (await this.s3.resolveUrl(user.profilePhoto)) || this.defaultProfilePic,
      headshot: await this.s3.resolveUrl(user.headshot),
      fullBody: await this.s3.resolveUrl(user.fullBody),
      introVideo: await this.s3.resolveUrl(user.introVideo),
      resume: await this.s3.resolveUrl(user.resume),
    };
  }

  async findById(id: string) {
    const user = await this.userRepository.findById(id);
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return this.resolveUserMedia(user);
  }

  async findByEmail(email: string) {
    return this.userRepository.findByEmail(email);
  }

  async updateProfile(id: string, updateData: any) {
    if (!updateData || typeof updateData !== 'object' || Array.isArray(updateData)) {
      throw new BadRequestException('Profile update must be a JSON object.');
    }
    const updates: Record<string, unknown> = {};
    for (const field of this.profileFields) {
      if (Object.prototype.hasOwnProperty.call(updateData, field)) {
        updates[field] = updateData[field];
      }
    }
    if (!Object.keys(updates).length) {
      throw new BadRequestException('No supported profile fields were supplied.');
    }

    for (const field of ['username', 'bio', 'fullName', 'stageName'] as const) {
      const value = updates[field];
      if (value !== undefined && value !== null) {
        if (typeof value !== 'string') {
          throw new BadRequestException(`${field} must be a string.`);
        }
        const cleaned = value.trim();
        const maxLength = field === 'bio' ? 5000 : 100;
        if (!cleaned || cleaned.length > maxLength) {
          throw new BadRequestException(
            `${field} must contain between 1 and ${maxLength} characters.`,
          );
        }
        updates[field] = cleaned;
      }
    }

    const needsReview = ['username', 'bio', 'fullName', 'stageName'].some((field) =>
      Object.prototype.hasOwnProperty.call(updates, field),
    );
    const screening = needsReview
      ? screenUgcText(
          updates.username as string | undefined,
          updates.bio as string | undefined,
          updates.fullName as string | undefined,
          updates.stageName as string | undefined,
        )
      : null;
    const updated = needsReview
      ? await this.userRepository.updateProfileWithReview(
          id,
          updates,
          ...(screening?.flagged ? [screening.reason] : []),
        )
      : await this.userRepository.update(id, updates);
    if (!updated) throw new NotFoundException('User not found.');
    return updated;
  }

  async getProfileCompletion(id: string) {
    const user = await this.findById(id);
    const completedFields = this.profileFields.filter((field) => {
      const value = user[field];
      return value !== null && value !== undefined && value !== '' &&
        (!Array.isArray(value) || value.length > 0);
    });
    
    const totalFields = this.profileFields.length;
    const completed = completedFields.length;

    return {
      percentage: Math.round((completed / totalFields) * 100),
      completed,
      total: totalFields,
      completedFields,
      remainingFields: this.profileFields.filter((field) => !completedFields.includes(field)),
    };
  }

  async getPublicProfile(currentUserId: string | undefined, targetUserId: string) {
    const user = await this.findById(targetUserId);
    if (
      user.accountStatus !== 'active' ||
      user.profileModerationStatus !== 'approved'
    ) {
      throw new NotFoundException('User profile not found.');
    }
    if (
      currentUserId &&
      (await this.userRepository.isBlockedEitherWay(
        currentUserId,
        targetUserId,
      ))
    ) {
      throw new NotFoundException('User profile not found.');
    }

    const [followers, following, videosCount, isFollowing] = await Promise.all([
      this.userRepository.getFollowersCount(targetUserId),
      this.userRepository.getFollowingCount(targetUserId),
      this.userRepository.getVideosCount(targetUserId),
      currentUserId
        ? this.userRepository.isFollowing(currentUserId, targetUserId)
        : Promise.resolve(false),
    ]);

    const userMedia = await this.resolveUserMedia(user);
    const details = {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      age: user.age,
      stageName: user.stageName,
      gender: user.gender,
      country: user.country,
      state: user.state,
      city: user.city,
      profilePhoto: userMedia.profilePhoto,
      role: user.role,
      category: user.category,
      experience: user.experience,
      skills: user.skills,
      languages: user.languages,
      preferredLanguage: user.preferredLanguage,
      qualification: user.qualification,
      institute: user.institute,
      occupation: user.occupation,
      availableFor: user.availableFor,
      union: user.union,
      relocate: user.relocate,
      height: user.height,
      weight: user.weight,
      bodyType: user.bodyType,
      skinTone: user.skinTone,
      hairColor: user.hairColor,
      eyeColor: user.eyeColor,
      preferredRole: user.preferredRole,
      travelAvailability: user.travelAvailability,
      nightShoots: user.nightShoots,
      headshot: userMedia.headshot,
      fullBody: userMedia.fullBody,
      introVideo: userMedia.introVideo,
      previousWork: user.previousWork,
      instagram: user.instagram,
      youtube: user.youtube,
      facebookUrl: user.facebookUrl,
      imdb: user.imdb,
      website: user.website,
      awards: user.awards,
      bio: user.bio,
    };

    return {
      id: user.id,
      name: user.fullName,
      stageName: user.stageName,
      category: user.category,
      bio: user.bio,
      pic: userMedia?.profilePhoto || this.defaultProfilePic,
      followers: this.formatCount(followers),
      followingCount: this.formatCount(following),
      videosCount,
      following: isFollowing,
      role: user.role,
      details,
    };
  }

  async exploreCreators(currentUserId: string | undefined, query?: string, category?: string) {
    const blockedIds = currentUserId
      ? await this.userRepository.getBlockedUserIds(currentUserId)
      : [];
    const creators = await this.userRepository.exploreTalent(
      query,
      category,
      blockedIds,
    );

    if (!creators.length) {
      return [];
    }

    const creatorIds = creators.map((creator) => creator.id);

    const [followersMap, followingMap, videosMap] = await Promise.all([
      this.userRepository.getFollowersCountByUserIds(creatorIds),
      currentUserId
        ? this.userRepository.getFollowStatusMap(currentUserId, creatorIds)
        : Promise.resolve({}),
      this.userRepository.getVideosCountByUserIds(creatorIds),
    ]);

    return Promise.all(
      creators.map(async (creator) => {
        const followers = followersMap[creator.id] ?? 0;
        const following = !!followingMap[creator.id];
        const videosCount = videosMap[creator.id] ?? 0;

        return {
          id: creator.id,
          name: creator.fullName,
          category: creator.category || 'Actor',
          bio: creator.bio || 'Talent Casting artist.',
          pic: (await this.s3?.resolveUrl(creator.profilePhoto)) || this.defaultProfilePic,
          followers: this.formatCount(followers),
          videosCount,
          handle: creator.stageName
            ? `@${creator.stageName.toLowerCase().replace(/\s+/g, '')}`
            : `@user${creator.id.substring(0, 5)}`,
          following,
        };
      }),
    );
  }

  async toggleFollow(followerId: string, followingId: string) {
    if (followerId === followingId) {
      throw new BadRequestException('You cannot follow yourself');
    }
    if (await this.userRepository.isBlockedEitherWay(followerId, followingId)) {
      throw new ForbiddenException('You cannot follow a blocked account.');
    }
    const alreadyFollowing = await this.userRepository.isFollowing(followerId, followingId);
    if (alreadyFollowing) {
      await this.userRepository.unfollowUser(followerId, followingId);
      return { following: false };
    } else {
      await this.userRepository.followUser(followerId, followingId);

      // Notify the followed user
      this.notificationService
        .createNotification(
          followingId,
          'New follower',
          'Someone started following you.',
          {
            actorId: followerId,
            type: 'NEW_FOLLOWER',
            entityType: 'USER',
            entityId: followerId,
          },
        )
        .catch(() => undefined); // non-blocking, don't fail the follow action

      return { following: true };
    }
  }

  async blockUser(blockerId: string, blockedUserId: string) {
    if (blockerId === blockedUserId) {
      throw new BadRequestException('You cannot block yourself.');
    }
    const blockedUser = await this.userRepository.findById(blockedUserId);
    if (!blockedUser) throw new NotFoundException('User not found.');
    await this.userRepository.blockUser(blockerId, blockedUserId);
    return { blocked: true, userId: blockedUserId };
  }

  async unblockUser(blockerId: string, blockedUserId: string) {
    const removed = await this.userRepository.unblockUser(
      blockerId,
      blockedUserId,
    );
    return { blocked: false, userId: blockedUserId, changed: removed };
  }

  async getBlockedUsers(userId: string) {
    return Promise.all(
      (await this.userRepository.listBlockedUsers(userId)).map(
        async (blocked) => ({
          ...blocked,
          profilePhoto:
            (await this.s3?.resolveUrl(blocked.profilePhoto)) ||
            blocked.profilePhoto,
        }),
      ),
    );
  }

  private formatCount(num: number): string {
    if (num >= 1000) {
      return (num / 1000).toFixed(1) + 'K';
    }
    return num.toString();
  }
}
