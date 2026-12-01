import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, notInArray, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE_DB } from '../db/db.module';
import * as schema from '../db/schema';

@Injectable()
export class StoriesRepository {
  constructor(
    @Inject(DRIZZLE_DB)
    private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async create(story: typeof schema.stories.$inferInsert) {
    return this.db.transaction(async (tx) => {
      const [created] = await tx.insert(schema.stories).values(story).returning();
      if (story.moderationStatus === 'pending') {
        await tx.insert(schema.moderationRecords).values({
          targetType: 'story',
          targetId: created.id,
          submitterId: created.creatorId,
          status: 'pending',
          reason: 'manual_review_required',
        });
      }
      return created;
    });
  }

  async getFeed(viewerId: string | undefined, limit: number, offset: number) {
    const now = new Date();
    const blockedUserIds = viewerId
      ? await this.getBlockedUserIds(viewerId)
      : [];
    const creatorConditions = [
      gt(schema.stories.expiresAt, now),
      eq(schema.stories.moderationStatus, 'approved'),
      eq(schema.users.accountStatus, 'active'),
      eq(schema.users.profileModerationStatus, 'approved'),
    ];
    if (blockedUserIds.length) {
      creatorConditions.push(notInArray(schema.stories.creatorId, blockedUserIds));
    }
    const creators = await this.db
      .select({ creatorId: schema.stories.creatorId })
      .from(schema.stories)
      .innerJoin(schema.users, eq(schema.stories.creatorId, schema.users.id))
      .where(and(...creatorConditions))
      .groupBy(schema.stories.creatorId)
      .orderBy(desc(sql`max(${schema.stories.createdAt})`))
      .limit(limit + 1)
      .offset(offset);

    const hasMore = creators.length > limit;
    const creatorIds = creators.slice(0, limit).map(({ creatorId }) => creatorId);
    if (creatorIds.length === 0) {
      return { stories: [], pagination: { limit, offset, hasMore: false } };
    }

    const rows = await this.db
      .select({
        id: schema.stories.id,
        creatorId: schema.stories.creatorId,
        mediaUrl: schema.stories.mediaUrl,
        mediaType: schema.stories.mediaType,
        createdAt: schema.stories.createdAt,
        expiresAt: schema.stories.expiresAt,
        creatorName: schema.users.fullName,
        creatorUsername: schema.users.username,
        creatorPic: schema.users.profilePhoto,
        viewedAt: schema.storyViews.viewedAt,
      })
      .from(schema.stories)
      .innerJoin(schema.users, eq(schema.stories.creatorId, schema.users.id))
      .leftJoin(
        schema.storyViews,
        and(
          eq(schema.storyViews.storyId, schema.stories.id),
          viewerId ? eq(schema.storyViews.viewerId, viewerId) : sql`false`,
        ),
      )
      .where(
        and(
          gt(schema.stories.expiresAt, now),
          eq(schema.stories.moderationStatus, 'approved'),
          eq(schema.users.accountStatus, 'active'),
          eq(schema.users.profileModerationStatus, 'approved'),
          inArray(schema.stories.creatorId, creatorIds),
          ...(blockedUserIds.length
            ? [notInArray(schema.stories.creatorId, blockedUserIds)]
            : []),
        ),
      )
      .orderBy(desc(schema.stories.createdAt));

    const grouped = new Map<string, {
      creatorId: string;
      creatorName: string;
      creatorUsername: string | null;
      creatorPic: string | null;
      hasUnviewed: boolean;
      items: Array<{
        id: string;
        mediaUrl: string;
        mediaType: string;
        createdAt: Date;
        expiresAt: Date;
        viewed: boolean;
      }>;
    }>();

    for (const row of rows) {
      let group = grouped.get(row.creatorId);
      if (!group) {
        group = {
          creatorId: row.creatorId,
          creatorName: row.creatorName,
          creatorUsername: row.creatorUsername,
          creatorPic: row.creatorPic,
          hasUnviewed: false,
          items: [],
        };
        grouped.set(row.creatorId, group);
      }
      const viewed = row.viewedAt !== null;
      group.items.push({
        id: row.id,
        mediaUrl: row.mediaUrl,
        mediaType: row.mediaType,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        viewed,
      });
      group.hasUnviewed ||= !viewed;
    }

    return {
      stories: creatorIds.map((creatorId) => grouped.get(creatorId)).filter(Boolean),
      pagination: { limit, offset, hasMore },
    };
  }

  async findById(id: string) {
    const [story] = await this.db
      .select({
        id: schema.stories.id,
        creatorId: schema.stories.creatorId,
        mediaUrl: schema.stories.mediaUrl,
        mediaType: schema.stories.mediaType,
        expiresAt: schema.stories.expiresAt,
        moderationStatus: schema.stories.moderationStatus,
        createdAt: schema.stories.createdAt,
        creatorAccountStatus: schema.users.accountStatus,
        creatorProfileModerationStatus: schema.users.profileModerationStatus,
      })
      .from(schema.stories)
      .leftJoin(schema.users, eq(schema.stories.creatorId, schema.users.id))
      .where(eq(schema.stories.id, id))
      .limit(1);
    return story || null;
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

  async markViewed(storyId: string, viewerId: string) {
    await this.db
      .insert(schema.storyViews)
      .values({ storyId, viewerId })
      .onConflictDoNothing();
  }

  async deleteById(id: string) {
    await this.db.delete(schema.stories).where(eq(schema.stories.id, id));
  }

  // ── Story Likes ────────────────────────────────────────────────────────────

  async hasLikedStory(storyId: string, userId: string): Promise<boolean> {
    const results = await this.db
      .select()
      .from(schema.storyLikes)
      .where(and(eq(schema.storyLikes.storyId, storyId), eq(schema.storyLikes.userId, userId)))
      .limit(1);
    return results.length > 0;
  }

  async addStoryLike(storyId: string, userId: string) {
    await this.db
      .insert(schema.storyLikes)
      .values({ storyId, userId })
      .onConflictDoNothing();
  }

  async removeStoryLike(storyId: string, userId: string) {
    await this.db
      .delete(schema.storyLikes)
      .where(and(eq(schema.storyLikes.storyId, storyId), eq(schema.storyLikes.userId, userId)));
  }

  // ── Story Replies ──────────────────────────────────────────────────────────

  async createStoryReply(
    storyId: string,
    userId: string,
    text: string,
    moderationStatus: 'pending' | 'approved' = 'approved',
    moderationReason = 'manual_review_required',
  ) {
    return this.db.transaction(async (tx) => {
      const [reply] = await tx
        .insert(schema.storyReplies)
        .values({ storyId, userId, text, moderationStatus })
        .returning();
      if (moderationStatus === 'pending') {
        await tx.insert(schema.moderationRecords).values({
          targetType: 'story_reply',
          targetId: reply.id,
          submitterId: userId,
          status: 'pending',
          reason: moderationReason,
        });
      }
      return reply;
    });
  }

  async getStoryReplies(storyId: string) {
    return this.db
      .select({
        id: schema.storyReplies.id,
        storyId: schema.storyReplies.storyId,
        userId: schema.storyReplies.userId,
        text: schema.storyReplies.text,
        createdAt: schema.storyReplies.createdAt,
        authorName: schema.users.fullName,
        authorPic: schema.users.profilePhoto,
      })
      .from(schema.storyReplies)
      .leftJoin(schema.users, eq(schema.storyReplies.userId, schema.users.id))
      .where(
        and(
          eq(schema.storyReplies.storyId, storyId),
          eq(schema.storyReplies.moderationStatus, 'approved'),
          eq(schema.users.accountStatus, 'active'),
        ),
      )
      .orderBy(desc(schema.storyReplies.createdAt));
  }
}
