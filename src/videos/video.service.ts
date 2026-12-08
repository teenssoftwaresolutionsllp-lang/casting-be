import { Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
import { VideoRepository } from './video.repository.js';
import { NotificationService } from '../notifications/notification.service.js';
import { CreateVideoDto } from './dto/create-video.dto.js';
import { CreateCommentDto } from './dto/create-comment.dto.js';
import { S3Service } from '../storage/s3.service.js';
import { screenUgcText } from '../moderation/content-screening.js';
import { VideoTranscoderService } from './video-transcoder.service.js';

@Injectable()
export class VideoService {
  private readonly logger = new Logger(VideoService.name);
  private readonly defaultProfilePic = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80';

  constructor(
    private readonly videoRepository: VideoRepository,
    private readonly notificationService: NotificationService,
    private readonly s3: S3Service,
    @Optional() private readonly transcoder?: VideoTranscoderService,
  ) {}

  async createVideo(creatorId: string, dto: CreateVideoDto) {
    const screening = screenUgcText(dto.title, dto.desc);
    const created = await this.videoRepository.create(
      {
        creatorId,
        category: dto.category,
        title: dto.title,
        desc: dto.desc,
        url: dto.url,
        thumb: dto.thumb,
        processingStatus: dto.category === 'Photos' ? 'ready' : 'pending',
        moderationStatus: screening.flagged ? 'pending' : 'approved',
      },
      ...(screening.flagged ? [screening.reason] : []),
    );

    if (created.id && dto.category !== 'Photos') {
      this.transcoder?.enqueue(created.id);
    }

    return {
      ...created,
      key: created.url,
    };
  }

  private async formatVideoItem(v: any, liked: boolean) {
    const [creatorPic, rawUrl, hlsUrl, optimizedUrl, thumb] = await Promise.all([
      this.s3.resolveUrl(v.creatorPic),
      this.s3.resolveUrl(v.url),
      v.hlsUrl ? this.s3.resolveUrl(v.hlsUrl) : Promise.resolve(null),
      v.optimizedUrl ? this.s3.resolveUrl(v.optimizedUrl) : Promise.resolve(null),
      this.s3.resolveUrl(v.thumb),
    ]);

    const resolvedRaw = rawUrl ?? v.url;
    const resolvedOptimized = optimizedUrl ?? null;

    return {
      id: v.id,
      category: v.category,
      creatorId: v.creatorId,
      creatorName: v.creatorName || 'Anonymous',
      creatorPic: creatorPic || this.defaultProfilePic,
      creatorCategory: v.creatorCategory || 'Actor',
      title: v.title,
      desc: v.desc,
      url: resolvedOptimized ?? resolvedRaw,
      rawUrl: resolvedRaw,
      optimizedUrl: resolvedOptimized,
      hlsUrl: hlsUrl ?? null,
      thumb: thumb ?? v.thumb,
      key: v.url,
      processingStatus: v.processingStatus ?? 'pending',
      width: v.width ?? null,
      height: v.height ?? null,
      durationSec: v.durationSec ?? null,
      likesCount: v.likesCount,
      viewsCount: v.viewsCount,
      liked,
      createdAt: v.createdAt,
    };
  }

  async findAll(
    userId: string | undefined,
    category?: string,
    pagination?: { limit: number; offset: number },
    excludePhotos = true,
  ) {
    if (
      pagination &&
      (pagination.limit < 1 ||
        pagination.offset < 0 ||
        pagination.limit > 100)
    ) {
      throw new BadRequestException(
        'limit must be between 1 and 100 and offset must be zero or greater',
      );
    }

    const blockedUserIds = userId
      ? await this.videoRepository.getBlockedUserIds(userId)
      : [];
    const list = await this.videoRepository.findAllWithUserLike(
      userId,
      category,
      pagination,
      excludePhotos,
      blockedUserIds,
    );

    return Promise.all(
      list.map((v) => this.formatVideoItem(v, !!v.likedUserId)),
    );
  }

  async findOne(id: string, userId?: string) {
    const v = await this.videoRepository.findById(id);
    if (!v) {
      throw new NotFoundException(`Video with ID ${id} not found.`);
    }
    if (v.moderationStatus === 'removed') {
      throw new NotFoundException(`Video with ID ${id} not found.`);
    }
    if (v.moderationStatus === 'pending' && v.creatorId !== userId) {
      throw new NotFoundException(`Video with ID ${id} not found.`);
    }
    if (
      (v.creatorAccountStatus !== undefined &&
        v.creatorAccountStatus !== 'active') ||
      (v.creatorProfileModerationStatus !== undefined &&
        v.creatorProfileModerationStatus !== 'approved' &&
        v.creatorId !== userId)
    ) {
      throw new NotFoundException(`Video with ID ${id} not found.`);
    }
    if (
      userId &&
      (await this.videoRepository.isBlockedEitherWay(userId, v.creatorId))
    ) {
      throw new NotFoundException(`Video with ID ${id} not found.`);
    }
    const liked = userId
      ? await this.videoRepository.hasLiked(v.id, userId)
      : false;
    return this.formatVideoItem(v, liked);
  }

  async deleteVideo(videoId: string, userId: string) {
    const video = await this.videoRepository.findById(videoId);
    if (!video) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (video.moderationStatus === 'removed') {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (video.creatorId !== userId) {
      throw new ForbiddenException('You can only delete your own posts.');
    }

    // Delete S3 objects (skips legacy Cloudinary URLs)
    if (this.s3.isS3Key(video.url)) {
      await this.s3.delete(video.url).catch(() => undefined);
    }
    if (video.thumb !== video.url && this.s3.isS3Key(video.thumb)) {
      await this.s3.delete(video.thumb).catch(() => undefined);
    }
    if (this.transcoder && this.s3.deletePrefix) {
      const processedPrefix = this.transcoder.getProcessedPrefix(videoId);
      await this.s3.deletePrefix(processedPrefix).catch(() => undefined);
    }

    const deleted = await this.videoRepository.deleteByIdAndCreator(videoId, userId);
    if (!deleted) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    return { deleted: true };
  }

  async requestUploadUrl(mimeType: string, filename?: string) {
    const normalizedMime = (mimeType || '').trim().toLowerCase();
    if (
      !normalizedMime.startsWith('video/') &&
      normalizedMime !== 'application/octet-stream'
    ) {
      throw new BadRequestException(
        'mimeType must be a valid video MIME type (e.g. video/mp4)',
      );
    }
    return this.s3.createPresignedPutUrl({
      folder: 'videos',
      mimeType: normalizedMime,
      filename,
    });
  }

  async triggerProcessing(videoId: string, userId: string, force = false) {
    const video = await this.videoRepository.findById(videoId);
    if (!video || video.moderationStatus === 'removed') {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (video.creatorId !== userId) {
      throw new ForbiddenException('You can only process your own videos.');
    }
    if (video.category === 'Photos') {
      throw new BadRequestException('Photos do not require video transcoding.');
    }
    this.transcoder?.enqueue(videoId, { force });
    return { id: videoId, processingStatus: 'processing' };
  }

  async handleMediaConvertWebhook(payload: Record<string, any>) {
    if (!this.transcoder) {
      return { updated: false, reason: 'transcoder_unavailable' };
    }
    return this.transcoder.handleMediaConvertWebhook(payload);
  }

  async toggleLikeVideo(videoId: string, userId: string) {
    const video = await this.videoRepository.findById(videoId);
    if (!video) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (
      (video.moderationStatus !== undefined &&
        video.moderationStatus !== 'approved') ||
      (video.creatorAccountStatus !== undefined &&
        video.creatorAccountStatus !== 'active') ||
      (video.creatorProfileModerationStatus !== undefined &&
        video.creatorProfileModerationStatus !== 'approved')
    ) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (await this.videoRepository.isBlockedEitherWay(userId, video.creatorId)) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }

    const liked = await this.videoRepository.hasLiked(videoId, userId);
    if (liked) {
      await this.videoRepository.removeLike(videoId, userId);
      return { liked: false, likesCount: Math.max(0, video.likesCount - 1) };
    } else {
      const created = await this.videoRepository.addLike(videoId, userId);

      if (created && video.creatorId !== userId) {
        // POST_LIKED notification + FCM push
        this.notificationService
          .createNotification(video.creatorId, 'New like', 'Someone liked your post.', {
            actorId: userId,
            type: 'POST_LIKED',
            entityType: 'VIDEO',
            entityId: videoId,
          })
          .catch((error: unknown) => {
            console.error(
              'Video like notification failed:',
              error instanceof Error ? error.message : String(error),
            );
          });
      }

      return {
        liked: true,
        likesCount: video.likesCount + (created ? 1 : 0),
      };
    }
  }

  async incrementViews(videoId: string, userId?: string) {
    const video = await this.videoRepository.findById(videoId);
    if (!video) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (
      (video.moderationStatus !== undefined &&
        video.moderationStatus !== 'approved') ||
      (video.creatorAccountStatus !== undefined &&
        video.creatorAccountStatus !== 'active') ||
      (video.creatorProfileModerationStatus !== undefined &&
        video.creatorProfileModerationStatus !== 'approved')
    ) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (
      userId &&
      (await this.videoRepository.isBlockedEitherWay(userId, video.creatorId))
    ) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    await this.videoRepository.incrementViews(videoId);
    return { success: true, viewsCount: video.viewsCount + 1 };
  }

  // Comments business logic
  async getComments(videoId: string, userId?: string) {
    const video = await this.videoRepository.findById(videoId);
    if (
      !video ||
      video.moderationStatus === 'removed' ||
      (video.moderationStatus === 'pending' && video.creatorId !== userId) ||
      (video.creatorAccountStatus !== undefined &&
        video.creatorAccountStatus !== 'active') ||
      (video.creatorProfileModerationStatus !== undefined &&
        video.creatorProfileModerationStatus !== 'approved' &&
        video.creatorId !== userId)
    ) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    const blockedUserIds = userId
      ? await this.videoRepository.getBlockedUserIds(userId)
      : [];
    if (userId && blockedUserIds.includes(video.creatorId)) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    const commentsList = await this.videoRepository.getCommentsWithUserLike(
      videoId,
      userId,
      blockedUserIds,
    );

    return Promise.all(
      commentsList.map(async (c) => ({
        id: c.id,
        videoId: c.videoId,
        userId: c.userId,
        text: c.text,
        likes: c.likesCount,
        time: 'Just now',
        author: c.author || 'Anonymous',
        authorPic: (await this.s3.resolveUrl(c.authorPic)) || this.defaultProfilePic,
        liked: !!c.likedUserId,
        createdAt: c.createdAt,
      })),
    );
  }

  async postComment(videoId: string, userId: string, dto: CreateCommentDto) {
    const video = await this.videoRepository.findById(videoId);
    if (!video) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (
      (video.moderationStatus !== undefined &&
        video.moderationStatus !== 'approved') ||
      (video.creatorAccountStatus !== undefined &&
        video.creatorAccountStatus !== 'active') ||
      (video.creatorProfileModerationStatus !== undefined &&
        video.creatorProfileModerationStatus !== 'approved')
    ) {
      throw new NotFoundException(`Video with ID ${videoId} not found.`);
    }
    if (
      await this.videoRepository.isBlockedEitherWay(userId, video.creatorId)
    ) {
      throw new ForbiddenException('You cannot interact with a blocked account.');
    }

    const comment = await this.videoRepository.createComment(
      {
        videoId,
        userId,
        text: dto.text,
        moderationStatus: 'approved',
      },
    );
    if (video.creatorId !== userId) {
      this.notificationService
        .createNotification(
          video.creatorId,
          'New comment',
          'Someone commented on your post.',
          {
            actorId: userId,
            type: 'POST_COMMENTED',
            entityType: 'VIDEO',
            entityId: videoId,
          },
        )
        .catch((error: unknown) =>
          this.logger.error(
            `Failed to notify post owner: ${
              error instanceof Error ? error.message : String(error)
            }`,
          ),
        );
    }
    return comment;
  }

  async toggleLikeComment(commentId: string, userId: string) {
    const comment = await this.videoRepository.getCommentById(commentId);
    if (!comment) {
      throw new NotFoundException(`Comment with ID ${commentId} not found.`);
    }
    if (
      comment.moderationStatus !== 'approved' ||
      (comment.authorAccountStatus !== undefined &&
        comment.authorAccountStatus !== 'active') ||
      (comment.videoModerationStatus !== undefined &&
        comment.videoModerationStatus !== 'approved')
    ) {
      throw new NotFoundException(`Comment with ID ${commentId} not found.`);
    }
    if (
      await this.videoRepository.isBlockedEitherWay(userId, comment.userId)
    ) {
      throw new ForbiddenException('You cannot interact with a blocked account.');
    }

    const liked = await this.videoRepository.hasLikedComment(commentId, userId);
    if (liked) {
      await this.videoRepository.removeCommentLike(commentId, userId);
      return { liked: false, likes: Math.max(0, comment.likesCount - 1) };
    } else {
      await this.videoRepository.addCommentLike(commentId, userId);

      if (comment.userId !== userId) {
        // COMMENT_LIKED notification + FCM push
        this.notificationService
          .createNotification(comment.userId, 'New like on comment', 'Someone liked your comment.', {
            actorId: userId,
            type: 'COMMENT_LIKED',
            entityType: 'VIDEO',
            entityId: comment.videoId,
          })
          .catch(() => undefined);
      }

      return { liked: true, likes: comment.likesCount + 1 };
    }
  }
}
