import { Injectable, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, desc, sql, inArray, ne, notInArray, or } from 'drizzle-orm';
import { DRIZZLE_DB } from '../db/db.module';
import * as schema from '../db/schema';

@Injectable()
export class VideoRepository {
  constructor(
    @Inject(DRIZZLE_DB)
    private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async create(
    video: typeof schema.videos.$inferInsert,
    moderationReason = 'manual_review_required',
  ) {
    return this.db.transaction(async (tx) => {
      const [created] = await tx.insert(schema.videos).values(video).returning();
      if (video.moderationStatus === 'pending') {
        await tx.insert(schema.moderationRecords).values({
          targetType: 'video',
          targetId: created.id,
          submitterId: created.creatorId,
          status: 'pending',
          reason: moderationReason,
        });
      }
      return created;
    });
  }

  async findById(id: string) {
    const results = await this.db
      .select({
        id: schema.videos.id,
        category: schema.videos.category,
        creatorId: schema.videos.creatorId,
        title: schema.videos.title,
        desc: schema.videos.desc,
        url: schema.videos.url,
        thumb: schema.videos.thumb,
        hlsUrl: schema.videos.hlsUrl,
        optimizedUrl: schema.videos.optimizedUrl,
        processingStatus: schema.videos.processingStatus,
        width: schema.videos.width,
        height: schema.videos.height,
        durationSec: schema.videos.durationSec,
        viewsCount: schema.videos.viewsCount,
        likesCount: schema.videos.likesCount,
        moderationStatus: schema.videos.moderationStatus,
        createdAt: schema.videos.createdAt,
        creatorName: schema.users.fullName,
        creatorPic: schema.users.profilePhoto,
        creatorCategory: schema.users.category,
        creatorAccountStatus: schema.users.accountStatus,
        creatorProfileModerationStatus: schema.users.profileModerationStatus,
      })
      .from(schema.videos)
      .leftJoin(schema.users, eq(schema.videos.creatorId, schema.users.id))
      .where(eq(schema.videos.id, id))
      .limit(1);
    return results[0] || null;
  }

  async deleteByIdAndCreator(id: string, creatorId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(schema.videos)
      .where(and(eq(schema.videos.id, id), eq(schema.videos.creatorId, creatorId)))
      .returning({ id: schema.videos.id });
    return deleted.length > 0;
  }

  async findAll(category?: string) {
    const query = this.db
      .select({
        id: schema.videos.id,
        category: schema.videos.category,
        creatorId: schema.videos.creatorId,
        title: schema.videos.title,
        desc: schema.videos.desc,
        url: schema.videos.url,
        thumb: schema.videos.thumb,
        hlsUrl: schema.videos.hlsUrl,
        optimizedUrl: schema.videos.optimizedUrl,
        processingStatus: schema.videos.processingStatus,
        width: schema.videos.width,
        height: schema.videos.height,
        durationSec: schema.videos.durationSec,
        viewsCount: schema.videos.viewsCount,
        likesCount: schema.videos.likesCount,
        createdAt: schema.videos.createdAt,
        creatorName: schema.users.fullName,
        creatorPic: schema.users.profilePhoto,
        creatorCategory: schema.users.category,
      })
      .from(schema.videos)
      .leftJoin(schema.users, eq(schema.videos.creatorId, schema.users.id));

    if (category && category !== 'All') {
      query.where(eq(schema.videos.category, category));
    }

    return query.orderBy(desc(schema.videos.createdAt));
  }

  async findAllWithUserLike(
    userId: string | undefined,
    category?: string,
    pagination?: { limit: number; offset: number },
    excludePhotos = false,
    blockedUserIds: string[] = [],
  ) {
    const query = this.db
      .select({
        id: schema.videos.id,
        category: schema.videos.category,
        creatorId: schema.videos.creatorId,
        title: schema.videos.title,
        desc: schema.videos.desc,
        url: schema.videos.url,
        thumb: schema.videos.thumb,
        hlsUrl: schema.videos.hlsUrl,
        optimizedUrl: schema.videos.optimizedUrl,
        processingStatus: schema.videos.processingStatus,
        width: schema.videos.width,
        height: schema.videos.height,
        durationSec: schema.videos.durationSec,
        viewsCount: schema.videos.viewsCount,
        likesCount: schema.videos.likesCount,
        createdAt: schema.videos.createdAt,
        creatorName: schema.users.fullName,
        creatorPic: schema.users.profilePhoto,
        creatorCategory: schema.users.category,
        likedUserId: schema.videoLikes.userId,
      })
      .from(schema.videos)
      .leftJoin(schema.users, eq(schema.videos.creatorId, schema.users.id))
      .leftJoin(
        schema.videoLikes,
        and(
          eq(schema.videos.id, schema.videoLikes.videoId),
          userId ? eq(schema.videoLikes.userId, userId) : sql`false`,
        ),
      );

    const conditions = [
      eq(schema.videos.moderationStatus, 'approved'),
      eq(schema.users.accountStatus, 'active'),
      eq(schema.users.profileModerationStatus, 'approved'),
    ];
    if (excludePhotos) conditions.push(ne(schema.videos.category, 'Photos'));
    if (category && category !== 'All') {
      conditions.push(eq(schema.videos.category, category));
    }
    if (blockedUserIds.length) {
      conditions.push(notInArray(schema.videos.creatorId, blockedUserIds));
    }
    query.where(and(...conditions));

    const orderedQuery = query.orderBy(desc(schema.videos.createdAt));
    if (pagination) {
      orderedQuery.limit(pagination.limit).offset(pagination.offset);
    }
    return orderedQuery;
  }

  async updateProcessingStatus(
    id: string,
    processingStatus: 'pending' | 'processing' | 'ready' | 'failed',
  ) {
    await this.db
      .update(schema.videos)
      .set({ processingStatus })
      .where(eq(schema.videos.id, id));
  }

  async updateProcessingResult(
    id: string,
    data: {
      processingStatus: 'pending' | 'processing' | 'ready' | 'failed';
      hlsUrl?: string | null;
      optimizedUrl?: string | null;
      thumb?: string;
      width?: number | null;
      height?: number | null;
      durationSec?: number | null;
    },
  ) {
    const patch: Partial<typeof schema.videos.$inferInsert> = {
      processingStatus: data.processingStatus,
    };
    if (data.hlsUrl !== undefined) patch.hlsUrl = data.hlsUrl;
    if (data.optimizedUrl !== undefined) patch.optimizedUrl = data.optimizedUrl;
    if (data.thumb !== undefined) patch.thumb = data.thumb;
    if (data.width !== undefined) patch.width = data.width;
    if (data.height !== undefined) patch.height = data.height;
    if (data.durationSec !== undefined) patch.durationSec = data.durationSec;

    const [updated] = await this.db
      .update(schema.videos)
      .set(patch)
      .where(eq(schema.videos.id, id))
      .returning();
    return updated || null;
  }

  async findPendingForTranscoding(options?: { force?: boolean; limit?: number }) {
    const conditions = [ne(schema.videos.category, 'Photos')];
    if (!options?.force) {
      conditions.push(
        or(
          inArray(schema.videos.processingStatus, ['pending', 'failed']),
          sql`${schema.videos.optimizedUrl} is null`,
        )!,
      );
    }

    const query = this.db
      .select({
        id: schema.videos.id,
        category: schema.videos.category,
        url: schema.videos.url,
        thumb: schema.videos.thumb,
        hlsUrl: schema.videos.hlsUrl,
        optimizedUrl: schema.videos.optimizedUrl,
        processingStatus: schema.videos.processingStatus,
      })
      .from(schema.videos)
      .where(and(...conditions))
      .orderBy(desc(schema.videos.createdAt));

    if (options?.limit && options.limit > 0) {
      query.limit(options.limit);
    }
    return query;
  }

  async incrementViews(id: string) {
    await this.db
      .update(schema.videos)
      .set({
        viewsCount: sql`${schema.videos.viewsCount} + 1`,
      })
      .where(eq(schema.videos.id, id));
  }

  // Like operations
  async hasLiked(videoId: string, userId: string): Promise<boolean> {
    const results = await this.db
      .select()
      .from(schema.videoLikes)
      .where(
        and(
          eq(schema.videoLikes.videoId, videoId),
          eq(schema.videoLikes.userId, userId),
        ),
      )
      .limit(1);
    return results.length > 0;
  }

  async getLikedVideoIdsByUser(userId: string, videoIds: string[]): Promise<Record<string, boolean>> {
    if (!videoIds.length) return {};

    const rows = await this.db
      .select({ videoId: schema.videoLikes.videoId })
      .from(schema.videoLikes)
      .where(
        and(
          eq(schema.videoLikes.userId, userId),
          inArray(schema.videoLikes.videoId, videoIds),
        ),
      );

    return rows.reduce((acc, row) => {
      acc[row.videoId as string] = true;
      return acc;
    }, {} as Record<string, boolean>);
  }

  async addLike(videoId: string, userId: string) {
    return this.db.transaction(async (transaction) => {
      const [created] = await transaction
        .insert(schema.videoLikes)
        .values({ videoId, userId })
        .onConflictDoNothing()
        .returning({ userId: schema.videoLikes.userId });

      if (!created) {
        return false;
      }

      await transaction
        .update(schema.videos)
        .set({
          likesCount: sql`${schema.videos.likesCount} + 1`,
        })
        .where(eq(schema.videos.id, videoId));

      return true;
    });
  }

  async removeLike(videoId: string, userId: string) {
    await this.db
      .delete(schema.videoLikes)
      .where(
        and(
          eq(schema.videoLikes.videoId, videoId),
          eq(schema.videoLikes.userId, userId),
        ),
      );
    await this.db
      .update(schema.videos)
      .set({
        likesCount: sql`GREATEST(0, ${schema.videos.likesCount} - 1)`,
      })
      .where(eq(schema.videos.id, videoId));
  }

  // Comments
  async getComments(videoId: string) {
    return this.db
      .select({
        id: schema.comments.id,
        videoId: schema.comments.videoId,
        userId: schema.comments.userId,
        text: schema.comments.text,
        likesCount: schema.comments.likesCount,
        createdAt: schema.comments.createdAt,
        author: schema.users.fullName,
        authorPic: schema.users.profilePhoto,
      })
      .from(schema.comments)
      .leftJoin(schema.users, eq(schema.comments.userId, schema.users.id))
      .where(eq(schema.comments.videoId, videoId))
      .orderBy(desc(schema.comments.createdAt));
  }

  async getCommentsWithUserLike(
    videoId: string,
    userId?: string,
    blockedUserIds: string[] = [],
  ) {
    return this.db
      .select({
        id: schema.comments.id,
        videoId: schema.comments.videoId,
        userId: schema.comments.userId,
        text: schema.comments.text,
        likesCount: schema.comments.likesCount,
        createdAt: schema.comments.createdAt,
        author: schema.users.fullName,
        authorPic: schema.users.profilePhoto,
        likedUserId: schema.commentLikes.userId,
      })
      .from(schema.comments)
      .leftJoin(schema.users, eq(schema.comments.userId, schema.users.id))
      .leftJoin(
        schema.commentLikes,
        and(
          eq(schema.comments.id, schema.commentLikes.commentId),
          userId ? eq(schema.commentLikes.userId, userId) : sql`false`,
        ),
      )
      .where(
        and(
          eq(schema.comments.videoId, videoId),
          eq(schema.comments.moderationStatus, 'approved'),
          eq(schema.users.accountStatus, 'active'),
          ...(blockedUserIds.length
            ? [notInArray(schema.comments.userId, blockedUserIds)]
            : []),
        ),
      )
      .orderBy(desc(schema.comments.createdAt));
  }

  async createComment(
    comment: typeof schema.comments.$inferInsert,
    moderationReason = 'manual_review_required',
  ) {
    return this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(schema.comments)
        .values(comment)
        .returning();
      if (comment.moderationStatus === 'pending') {
        await tx.insert(schema.moderationRecords).values({
          targetType: 'comment',
          targetId: created.id,
          submitterId: created.userId,
          status: 'pending',
          reason: moderationReason,
        });
      }
      return created;
    });
  }

  async getCommentById(commentId: string) {
    const results = await this.db
      .select({
        id: schema.comments.id,
        videoId: schema.comments.videoId,
        userId: schema.comments.userId,
        text: schema.comments.text,
        moderationStatus: schema.comments.moderationStatus,
        likesCount: schema.comments.likesCount,
        createdAt: schema.comments.createdAt,
        authorAccountStatus: schema.users.accountStatus,
        videoModerationStatus: schema.videos.moderationStatus,
      })
      .from(schema.comments)
      .leftJoin(schema.users, eq(schema.comments.userId, schema.users.id))
      .leftJoin(schema.videos, eq(schema.comments.videoId, schema.videos.id))
      .where(eq(schema.comments.id, commentId))
      .limit(1);
    return results[0] || null;
  }

  async getBlockedUserIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({
        blockerId: schema.userBlocks.blockerId,
        blockedUserId: schema.userBlocks.blockedUserId,
      })
      .from(schema.userBlocks)
      .where(
        or(
          eq(schema.userBlocks.blockerId, userId),
          eq(schema.userBlocks.blockedUserId, userId),
        ),
      );
    return rows.map((row) =>
      row.blockerId === userId ? row.blockedUserId : row.blockerId,
    );
  }

  async isBlockedEitherWay(userId: string, otherUserId: string) {
    const [block] = await this.db
      .select({ blockerId: schema.userBlocks.blockerId })
      .from(schema.userBlocks)
      .where(
        or(
          and(
            eq(schema.userBlocks.blockerId, userId),
            eq(schema.userBlocks.blockedUserId, otherUserId),
          ),
          and(
            eq(schema.userBlocks.blockerId, otherUserId),
            eq(schema.userBlocks.blockedUserId, userId),
          ),
        ),
      )
      .limit(1);
    return Boolean(block);
  }

  async hasLikedComment(commentId: string, userId: string): Promise<boolean> {
    const results = await this.db
      .select()
      .from(schema.commentLikes)
      .where(
        and(
          eq(schema.commentLikes.commentId, commentId),
          eq(schema.commentLikes.userId, userId),
        ),
      )
      .limit(1);
    return results.length > 0;
  }

  async getLikedCommentIdsByUser(userId: string, commentIds: string[]): Promise<Record<string, boolean>> {
    if (!commentIds.length) return {};

    const rows = await this.db
      .select({ commentId: schema.commentLikes.commentId })
      .from(schema.commentLikes)
      .where(
        and(
          eq(schema.commentLikes.userId, userId),
          inArray(schema.commentLikes.commentId, commentIds),
        ),
      );

    return rows.reduce((acc, row) => {
      acc[row.commentId as string] = true;
      return acc;
    }, {} as Record<string, boolean>);
  }

  async addCommentLike(commentId: string, userId: string) {
    await this.db.insert(schema.commentLikes).values({ commentId, userId });
    await this.db
      .update(schema.comments)
      .set({
        likesCount: sql`${schema.comments.likesCount} + 1`,
      })
      .where(eq(schema.comments.id, commentId));
  }

  async removeCommentLike(commentId: string, userId: string) {
    await this.db
      .delete(schema.commentLikes)
      .where(
        and(
          eq(schema.commentLikes.commentId, commentId),
          eq(schema.commentLikes.userId, userId),
        ),
      );
    await this.db
      .update(schema.comments)
      .set({
        likesCount: sql`GREATEST(0, ${schema.comments.likesCount} - 1)`,
      })
      .where(eq(schema.comments.id, commentId));
  }
}
