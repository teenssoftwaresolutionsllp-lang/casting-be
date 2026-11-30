import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DRIZZLE_DB } from '../db/db.module';
import * as schema from '../db/schema';

export type ReportTargetType =
  | 'video'
  | 'comment'
  | 'story'
  | 'story_reply'
  | 'profile'
  | 'message';
export type ModerationTargetType = ReportTargetType;

export interface ReportFilters {
  status?: string;
  startDate?: Date;
  endDate?: Date;
  limit: number;
  offset: number;
}

@Injectable()
export class ModerationRepository {
  constructor(
    @Inject(DRIZZLE_DB)
    private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async findTarget(targetType: ReportTargetType, targetId: string) {
    switch (targetType) {
      case 'video': {
        const [row] = await this.db
          .select({
            id: schema.videos.id,
            ownerId: schema.videos.creatorId,
            moderationStatus: schema.videos.moderationStatus,
          })
          .from(schema.videos)
          .where(eq(schema.videos.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'comment': {
        const [row] = await this.db
          .select({
            id: schema.comments.id,
            ownerId: schema.comments.userId,
            moderationStatus: schema.comments.moderationStatus,
          })
          .from(schema.comments)
          .where(eq(schema.comments.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'story': {
        const [row] = await this.db
          .select({
            id: schema.stories.id,
            ownerId: schema.stories.creatorId,
            moderationStatus: schema.stories.moderationStatus,
          })
          .from(schema.stories)
          .where(eq(schema.stories.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'story_reply': {
        const [row] = await this.db
          .select({
            id: schema.storyReplies.id,
            ownerId: schema.storyReplies.userId,
            moderationStatus: schema.storyReplies.moderationStatus,
          })
          .from(schema.storyReplies)
          .where(eq(schema.storyReplies.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'profile': {
        const [row] = await this.db
          .select({
            id: schema.users.id,
            ownerId: schema.users.id,
            moderationStatus: schema.users.profileModerationStatus,
          })
          .from(schema.users)
          .where(eq(schema.users.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'message': {
        const [row] = await this.db
          .select({
            id: schema.messages.id,
            ownerId: schema.messages.senderId,
            chatId: schema.messages.chatId,
            moderationStatus: schema.messages.moderationStatus,
          })
          .from(schema.messages)
          .where(eq(schema.messages.id, targetId))
          .limit(1);
        return row || null;
      }
    }
  }

  async isChatParticipant(chatId: string, userId: string) {
    const [row] = await this.db
      .select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(
        and(
          eq(schema.chatParticipants.chatId, chatId),
          eq(schema.chatParticipants.userId, userId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async getMessageRecipients(messageId: string, senderId: string) {
    const [message] = await this.db
      .select({ chatId: schema.messages.chatId })
      .from(schema.messages)
      .where(eq(schema.messages.id, messageId))
      .limit(1);
    if (!message) return [];
    const rows = await this.db
      .select({ userId: schema.chatParticipants.userId })
      .from(schema.chatParticipants)
      .where(eq(schema.chatParticipants.chatId, message.chatId));
    return rows
      .map(({ userId }) => userId)
      .filter((userId) => userId !== senderId);
  }

  async getContentApprovalNotification(
    targetType: 'comment' | 'story_reply',
    targetId: string,
  ) {
    if (targetType === 'comment') {
      const [comment] = await this.db
        .select({
          actorId: schema.comments.userId,
          recipientId: schema.videos.creatorId,
          entityId: schema.videos.id,
        })
        .from(schema.comments)
        .innerJoin(
          schema.videos,
          eq(schema.comments.videoId, schema.videos.id),
        )
        .where(eq(schema.comments.id, targetId))
        .limit(1);
      if (!comment || comment.actorId === comment.recipientId) return null;
      return {
        ...comment,
        title: 'New comment',
        body: 'Someone commented on your post.',
        type: 'POST_COMMENTED' as const,
        entityType: 'VIDEO' as const,
      };
    }

    const [reply] = await this.db
      .select({
        actorId: schema.storyReplies.userId,
        recipientId: schema.stories.creatorId,
        entityId: schema.stories.id,
      })
      .from(schema.storyReplies)
      .innerJoin(
        schema.stories,
        eq(schema.storyReplies.storyId, schema.stories.id),
      )
      .where(eq(schema.storyReplies.id, targetId))
      .limit(1);
    if (!reply || reply.actorId === reply.recipientId) return null;
    return {
      ...reply,
      title: 'Story reply',
      body: 'Someone replied to your story.',
      type: 'STORY_REPLIED' as const,
      entityType: 'STORY' as const,
    };
  }

  async reviewTargetWithAudit(input: {
    adminId: string;
    targetType: ModerationTargetType;
    targetId: string;
    status: 'approved' | 'removed';
    action: string;
    reason?: string;
    reportId?: string;
  }) {
    return this.db.transaction(async (tx) => {
      await tx
        .insert(schema.moderationRecords)
        .values({
          targetType: input.targetType,
          targetId: input.targetId,
          status: input.status,
          reason: input.reason ?? null,
          reviewedByAdminId: input.adminId,
          reviewedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            schema.moderationRecords.targetType,
            schema.moderationRecords.targetId,
          ],
          set: {
            status: input.status,
            reason: input.reason ?? null,
            reviewedByAdminId: input.adminId,
            reviewedAt: new Date(),
            updatedAt: new Date(),
          },
        });
      await this.updateTargetStatus(
        tx,
        input.targetType,
        input.targetId,
        input.status,
      );
      if (input.reportId) {
        await tx
          .update(schema.contentReports)
          .set({ status: 'actioned', updatedAt: new Date() })
          .where(eq(schema.contentReports.id, input.reportId));
      }
      await tx.insert(schema.moderationActions).values({
        adminId: input.adminId,
        targetType: input.targetType,
        targetId: input.targetId,
        reportId: input.reportId ?? null,
        action: input.action,
        reason: input.reason ?? null,
      });
    });
  }

  async updateReportStatusWithAudit(input: {
    adminId: string;
    reportId: string;
    targetType: string;
    targetId: string;
    status: 'reviewing' | 'dismissed';
    reason?: string;
  }) {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.contentReports)
        .set({ status: input.status, updatedAt: new Date() })
        .where(eq(schema.contentReports.id, input.reportId))
        .returning();
      if (!updated) return null;
      await tx.insert(schema.moderationActions).values({
        adminId: input.adminId,
        targetType: input.targetType,
        targetId: input.targetId,
        reportId: input.reportId,
        action:
          input.status === 'dismissed' ? 'report_dismissed' : 'report_reviewing',
        reason: input.reason ?? null,
      });
      return updated;
    });
  }

  async applyAccountAction(input: {
    adminId: string;
    userId: string;
    action: 'warn' | 'suspend' | 'ban' | 'restore';
    reason: string;
    suspendedUntil?: Date | null;
    details?: Record<string, unknown>;
  }) {
    return this.db.transaction(async (tx) => {
      const updates =
        input.action === 'suspend'
          ? {
              accountStatus: 'suspended',
              suspendedUntil: input.suspendedUntil ?? null,
              statusReason: input.reason,
            }
          : input.action === 'ban'
            ? {
                accountStatus: 'banned',
                suspendedUntil: null,
                statusReason: input.reason,
              }
            : input.action === 'restore'
              ? {
                  accountStatus: 'active',
                  suspendedUntil: null,
                  statusReason: null,
                }
              : null;
      const [user] = updates
        ? await tx
            .update(schema.users)
            .set({ ...updates, updatedAt: new Date() })
            .where(eq(schema.users.id, input.userId))
            .returning({ id: schema.users.id })
        : await tx
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(eq(schema.users.id, input.userId))
            .limit(1);
      if (!user) return false;
      await tx.insert(schema.moderationActions).values({
        adminId: input.adminId,
        targetType: 'profile',
        targetId: input.userId,
        action:
          input.action === 'restore'
            ? 'account_restored'
            : `user_${input.action}`,
        reason: input.reason,
        details: input.details,
      });
      return true;
    });
  }

  async createReport(
    report: typeof schema.contentReports.$inferInsert,
    since: Date,
    maxRecentReports: number,
  ) {
    return this.db.transaction(async (tx) => {
      await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, report.reporterId))
        .for('update');
      const [recent] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.contentReports)
        .where(
          and(
            eq(schema.contentReports.reporterId, report.reporterId),
            gte(schema.contentReports.createdAt, since),
          ),
        );
      if (Number(recent?.count ?? 0) >= maxRecentReports) {
        throw new ConflictException(
          'Report limit reached. Try again after 24 hours.',
        );
      }

      const [created] = await tx
        .insert(schema.contentReports)
        .values(report)
        .returning();
      return created;
    });
  }

  async getOwnReport(id: string, reporterId: string) {
    const [report] = await this.db
      .select({
        id: schema.contentReports.id,
        reporterId: schema.contentReports.reporterId,
        targetType: schema.contentReports.targetType,
        targetId: schema.contentReports.targetId,
        reason: schema.contentReports.reason,
        description: schema.contentReports.description,
        status: schema.contentReports.status,
        createdAt: schema.contentReports.createdAt,
        updatedAt: schema.contentReports.updatedAt,
      })
      .from(schema.contentReports)
      .where(
        and(
          eq(schema.contentReports.id, id),
          eq(schema.contentReports.reporterId, reporterId),
        ),
      )
      .limit(1);
    return report || null;
  }

  async getReport(id: string) {
    const reporter = alias(schema.users, 'reporter');
    const [report] = await this.db
      .select({
        id: schema.contentReports.id,
        reporterId: schema.contentReports.reporterId,
        reporterName: reporter.fullName,
        reporterUsername: reporter.username,
        reporterEmail: reporter.email,
        targetType: schema.contentReports.targetType,
        targetId: schema.contentReports.targetId,
        reason: schema.contentReports.reason,
        description: schema.contentReports.description,
        status: schema.contentReports.status,
        createdAt: schema.contentReports.createdAt,
        updatedAt: schema.contentReports.updatedAt,
      })
      .from(schema.contentReports)
      .innerJoin(reporter, eq(schema.contentReports.reporterId, reporter.id))
      .where(eq(schema.contentReports.id, id))
      .limit(1);
    return report || null;
  }

  async listReports(filters: ReportFilters) {
    const conditions: SQL[] = [];
    if (filters.status) {
      conditions.push(eq(schema.contentReports.status, filters.status));
    }
    if (filters.startDate) {
      conditions.push(gte(schema.contentReports.createdAt, filters.startDate));
    }
    if (filters.endDate) {
      conditions.push(lte(schema.contentReports.createdAt, filters.endDate));
    }

    const reporter = alias(schema.users, 'reporter');
    return this.db
      .select({
        id: schema.contentReports.id,
        reporterId: schema.contentReports.reporterId,
        reporterName: reporter.fullName,
        reporterUsername: reporter.username,
        targetType: schema.contentReports.targetType,
        targetId: schema.contentReports.targetId,
        reason: schema.contentReports.reason,
        status: schema.contentReports.status,
        createdAt: schema.contentReports.createdAt,
        updatedAt: schema.contentReports.updatedAt,
      })
      .from(schema.contentReports)
      .innerJoin(reporter, eq(schema.contentReports.reporterId, reporter.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(schema.contentReports.createdAt))
      .limit(filters.limit)
      .offset(filters.offset);
  }

  async getReportedContent(targetType: ReportTargetType, targetId: string) {
    switch (targetType) {
      case 'video': {
        const [row] = await this.db
          .select({
            id: schema.videos.id,
            targetType: sql<string>`'video'`,
            ownerId: schema.users.id,
            ownerName: schema.users.fullName,
            ownerUsername: schema.users.username,
            ownerEmail: schema.users.email,
            ownerAccountStatus: schema.users.accountStatus,
            title: schema.videos.title,
            description: schema.videos.desc,
            url: schema.videos.url,
            thumb: schema.videos.thumb,
            status: schema.videos.moderationStatus,
          })
          .from(schema.videos)
          .innerJoin(schema.users, eq(schema.videos.creatorId, schema.users.id))
          .where(eq(schema.videos.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'comment': {
        const [row] = await this.db
          .select({
            id: schema.comments.id,
            targetType: sql<string>`'comment'`,
            ownerId: schema.users.id,
            ownerName: schema.users.fullName,
            ownerUsername: schema.users.username,
            ownerEmail: schema.users.email,
            ownerAccountStatus: schema.users.accountStatus,
            text: schema.comments.text,
            status: schema.comments.moderationStatus,
          })
          .from(schema.comments)
          .innerJoin(schema.users, eq(schema.comments.userId, schema.users.id))
          .where(eq(schema.comments.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'story': {
        const [row] = await this.db
          .select({
            id: schema.stories.id,
            targetType: sql<string>`'story'`,
            ownerId: schema.users.id,
            ownerName: schema.users.fullName,
            ownerUsername: schema.users.username,
            ownerEmail: schema.users.email,
            ownerAccountStatus: schema.users.accountStatus,
            mediaUrl: schema.stories.mediaUrl,
            mediaType: schema.stories.mediaType,
            status: schema.stories.moderationStatus,
          })
          .from(schema.stories)
          .innerJoin(schema.users, eq(schema.stories.creatorId, schema.users.id))
          .where(eq(schema.stories.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'story_reply': {
        const [row] = await this.db
          .select({
            id: schema.storyReplies.id,
            targetType: sql<string>`'story_reply'`,
            ownerId: schema.users.id,
            ownerName: schema.users.fullName,
            ownerUsername: schema.users.username,
            ownerEmail: schema.users.email,
            ownerAccountStatus: schema.users.accountStatus,
            text: schema.storyReplies.text,
            status: schema.storyReplies.moderationStatus,
          })
          .from(schema.storyReplies)
          .innerJoin(
            schema.users,
            eq(schema.storyReplies.userId, schema.users.id),
          )
          .where(eq(schema.storyReplies.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'profile': {
        const [row] = await this.db
          .select({
            id: schema.users.id,
            targetType: sql<string>`'profile'`,
            ownerId: schema.users.id,
            ownerName: schema.users.fullName,
            ownerUsername: schema.users.username,
            ownerEmail: schema.users.email,
            ownerAccountStatus: schema.users.accountStatus,
            username: schema.users.username,
            bio: schema.users.bio,
            status: schema.users.profileModerationStatus,
          })
          .from(schema.users)
          .where(eq(schema.users.id, targetId))
          .limit(1);
        return row || null;
      }
      case 'message': {
        const [row] = await this.db
          .select({
            id: schema.messages.id,
            targetType: sql<string>`'message'`,
            ownerId: schema.users.id,
            ownerName: schema.users.fullName,
            ownerUsername: schema.users.username,
            ownerEmail: schema.users.email,
            ownerAccountStatus: schema.users.accountStatus,
            chatId: schema.messages.chatId,
            text: schema.messages.text,
            status: schema.messages.moderationStatus,
          })
          .from(schema.messages)
          .innerJoin(schema.users, eq(schema.messages.senderId, schema.users.id))
          .where(eq(schema.messages.id, targetId))
          .limit(1);
        return row || null;
      }
    }
  }

  async getModerationQueue(
    limit: number,
    offset: number,
    status: 'pending' | 'approved' | 'removed' = 'pending',
    targetType?: ModerationTargetType,
  ) {
    const conditions: SQL[] = [eq(schema.moderationRecords.status, status)];
    if (targetType) {
      conditions.push(eq(schema.moderationRecords.targetType, targetType));
    }
    return this.db
      .select()
      .from(schema.moderationRecords)
      .where(and(...conditions))
      .orderBy(schema.moderationRecords.createdAt)
      .limit(limit)
      .offset(offset);
  }

  async getUserViolationCount(userId: string): Promise<number> {
    const [removedResult] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.moderationRecords)
      .where(
        and(
          eq(schema.moderationRecords.submitterId, userId),
          eq(schema.moderationRecords.status, 'removed'),
        ),
      );
    const [actionResult] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.moderationActions)
      .where(
        and(
          eq(schema.moderationActions.targetType, 'profile'),
          eq(schema.moderationActions.targetId, userId),
          sql`${schema.moderationActions.action} in ('user_warn', 'user_suspend', 'user_ban')`,
        ),
      );
    return Number(removedResult?.count ?? 0) + Number(actionResult?.count ?? 0);
  }

  async updateTargetStatus(
    executor: Pick<NodePgDatabase<typeof schema>, 'update'>,
    targetType: ReportTargetType | 'profile',
    targetId: string,
    status: 'approved' | 'removed',
  ) {
    switch (targetType) {
      case 'video':
        await executor
          .update(schema.videos)
          .set({ moderationStatus: status })
          .where(eq(schema.videos.id, targetId));
        break;
      case 'comment':
        await executor
          .update(schema.comments)
          .set({ moderationStatus: status })
          .where(eq(schema.comments.id, targetId));
        break;
      case 'story':
        await executor
          .update(schema.stories)
          .set({ moderationStatus: status })
          .where(eq(schema.stories.id, targetId));
        break;
      case 'story_reply':
        await executor
          .update(schema.storyReplies)
          .set({ moderationStatus: status })
          .where(eq(schema.storyReplies.id, targetId));
        break;
      case 'profile':
        await executor
          .update(schema.users)
          .set({ profileModerationStatus: status, updatedAt: new Date() })
          .where(eq(schema.users.id, targetId));
        break;
      case 'message':
        await executor
          .update(schema.messages)
          .set({ moderationStatus: status })
          .where(eq(schema.messages.id, targetId));
        break;
    }
  }

  async getAdminEmails() {
    return this.db
      .select({ email: schema.adminUsers.email })
      .from(schema.adminUsers)
      .where(eq(schema.adminUsers.isActive, true));
  }

  async listActions(
    targetType: string | undefined,
    targetId: string | undefined,
    limit: number,
    offset: number,
  ) {
    const admin = alias(schema.adminUsers, 'moderation_admin');
    const conditions: SQL[] = [];
    if (targetType) {
      conditions.push(eq(schema.moderationActions.targetType, targetType));
    }
    if (targetId) {
      conditions.push(eq(schema.moderationActions.targetId, targetId));
    }
    return this.db
      .select({
        id: schema.moderationActions.id,
        adminId: schema.moderationActions.adminId,
        adminName: admin.fullName,
        adminEmail: admin.email,
        targetType: schema.moderationActions.targetType,
        targetId: schema.moderationActions.targetId,
        reportId: schema.moderationActions.reportId,
        action: schema.moderationActions.action,
        reason: schema.moderationActions.reason,
        details: schema.moderationActions.details,
        createdAt: schema.moderationActions.createdAt,
      })
      .from(schema.moderationActions)
      .innerJoin(admin, eq(schema.moderationActions.adminId, admin.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(schema.moderationActions.createdAt))
      .limit(limit)
      .offset(offset);
  }
}
