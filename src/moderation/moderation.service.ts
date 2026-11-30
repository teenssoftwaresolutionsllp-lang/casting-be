import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  NotificationService,
  type CreateNotificationMeta,
} from '../notifications/notification.service';
import { EmailService } from '../notifications/email.service';
import { S3Service } from '../storage/s3.service';
import { isUUID } from 'class-validator';
import { CreateReportDto } from './dto/create-report.dto';
import {
  ModerationRepository,
  ModerationTargetType,
  ReportTargetType,
} from './moderation.repository';

const reportReasons = new Set([
  'harassment_bullying',
  'hate_speech',
  'sexual_content',
  'violence',
  'spam',
  'impersonation',
  'other',
]);

@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly repository: ModerationRepository,
    private readonly emailService: EmailService,
    private readonly notificationService: NotificationService,
    private readonly s3Service: S3Service,
  ) {}

  async createReport(reporterId: string, dto: CreateReportDto) {
    if (!reportReasons.has(dto.reason)) {
      throw new BadRequestException('Unsupported report reason.');
    }

    const target = await this.repository.findTarget(dto.targetType, dto.targetId);
    if (!target || target.moderationStatus === 'removed') {
      throw new NotFoundException('Reportable content not found.');
    }
    if (target.ownerId === reporterId) {
      throw new BadRequestException('You cannot report your own content.');
    }
    if (
      dto.targetType === 'message' &&
      'chatId' in target &&
      typeof target.chatId === 'string' &&
      !(await this.repository.isChatParticipant(target.chatId, reporterId))
    ) {
      throw new ForbiddenException(
        'You can report a message only from a chat you participate in.',
      );
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    let report;
    try {
      report = await this.repository.createReport({
        reporterId,
        targetType: dto.targetType,
        targetId: dto.targetId,
        reason: dto.reason,
        description: dto.description?.trim() || null,
      }, since, 10);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          'You already have an open report for this content.',
        );
      }
      throw error;
    }

    let adminNotificationSent = true;
    try {
      const recipients = await this.repository.getAdminEmails();
      if (!recipients.length) {
        throw new ServiceUnavailableException(
          'No active administrator recipients are configured.',
        );
      }
      await this.emailService.sendTextEmail(
        recipients.map(({ email }) => email),
        `New content report ${report.id}`,
        [
          `Report ID: ${report.id}`,
          `Target type: ${report.targetType}`,
          `Reason: ${report.reason}`,
        ].join('\n'),
      );
    } catch (error) {
      adminNotificationSent = false;
      this.logger.error(
        `Report ${report.id} was saved but administrator email notification failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return { ...report, adminNotificationSent };
  }

  async getOwnReport(reporterId: string, reportId: string) {
    const report = await this.repository.getOwnReport(reportId, reporterId);
    if (!report) throw new NotFoundException('Report not found.');
    return report;
  }

  async listReports(
    filters: {
      status?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const statuses = new Set(['submitted', 'reviewing', 'dismissed', 'actioned']);
    if (filters.status && !statuses.has(filters.status)) {
      throw new BadRequestException('Invalid report status.');
    }
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 20;
    if (!Number.isSafeInteger(page) || page < 1) {
      throw new BadRequestException('page must be a positive integer.');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('limit must be between 1 and 100.');
    }

    const startDate = this.parseDate(filters.startDate, 'startDate');
    const endDate = this.parseDate(filters.endDate, 'endDate');
    if (startDate && endDate && startDate > endDate) {
      throw new BadRequestException('startDate must be before endDate.');
    }

    return this.repository.listReports({
      status: filters.status,
      startDate,
      endDate,
      limit,
      offset: (page - 1) * limit,
    });
  }

  async getReportDetails(reportId: string) {
    const report = await this.repository.getReport(reportId);
    if (!report) throw new NotFoundException('Report not found.');
    const rawContent = await this.repository.getReportedContent(
      report.targetType as ReportTargetType,
      report.targetId,
    );
    const content = await this.resolveAdminMedia(rawContent);
    const ownerViolationCount =
      content && typeof content.ownerId === 'string'
        ? await this.repository.getUserViolationCount(content.ownerId)
        : 0;
    return { ...report, reportedContent: content, ownerViolationCount };
  }

  async getReviewQueue(
    limit = 20,
    offset = 0,
    status: 'pending' | 'approved' | 'removed' = 'pending',
    targetType?: ModerationTargetType,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('limit must be between 1 and 100.');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new BadRequestException('offset must be zero or greater.');
    }
    if (!new Set(['pending', 'approved', 'removed']).has(status)) {
      throw new BadRequestException('Invalid moderation queue status.');
    }
    if (
      targetType &&
      !new Set([
        'video',
        'comment',
        'story',
        'story_reply',
        'profile',
        'message',
      ]).has(targetType)
    ) {
      throw new BadRequestException('Unsupported moderation target type.');
    }
    const records = await this.repository.getModerationQueue(
      limit,
      offset,
      status,
      targetType,
    );
    return Promise.all(
      records.map(async (record) => {
        const [content, ownerViolationCount] = await Promise.all([
          this.resolveAdminMedia(
            await this.repository.getReportedContent(
              record.targetType as ReportTargetType,
              record.targetId,
            ),
          ),
          record.submitterId
            ? this.repository.getUserViolationCount(record.submitterId)
            : Promise.resolve(0),
        ]);
        return {
          ...record,
          ownerViolationCount,
          content,
        };
      }),
    );
  }

  async listActions(
    targetType?: string,
    targetId?: string,
    limit = 50,
    offset = 0,
  ) {
    if (targetType && !new Set([
      'video',
      'comment',
      'story',
      'story_reply',
      'profile',
      'message',
    ]).has(targetType)) {
      throw new BadRequestException('Unsupported moderation target type.');
    }
    if (targetId && !isUUID(targetId)) {
      throw new BadRequestException('targetId must be a UUID.');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('limit must be between 1 and 100.');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new BadRequestException('offset must be zero or greater.');
    }
    return this.repository.listActions(targetType, targetId, limit, offset);
  }

  private async resolveAdminMedia(
    content: Record<string, unknown> | null,
  ): Promise<Record<string, unknown> | null> {
    if (!content) return content;
    const resolved = { ...content };
    for (const field of ['url', 'thumb', 'mediaUrl']) {
      const value = resolved[field];
      if (typeof value === 'string') {
        resolved[field] = (await this.s3Service.resolveUrl(value)) ?? value;
      }
    }
    return resolved;
  }

  async reviewContent(
    adminId: string,
    targetType: ReportTargetType | 'profile',
    targetId: string,
    action: 'approve' | 'remove',
    reason?: string,
    reportId?: string,
  ) {
    const targetTypes = new Set<ModerationTargetType>([
      'video',
      'comment',
      'story',
      'story_reply',
      'profile',
      'message',
    ]);
    if (!targetTypes.has(targetType)) {
      throw new BadRequestException('Unsupported moderation target type.');
    }
    const target = await this.repository.findTarget(targetType, targetId);
    if (!target) throw new NotFoundException('Content not found.');
    if (reportId) {
      const report = await this.repository.getReport(reportId);
      if (
        !report ||
        report.targetType !== targetType ||
        report.targetId !== targetId
      ) {
        throw new BadRequestException(
          'Report ID does not match the moderation target.',
        );
      }
    }
    const status = action === 'approve' ? 'approved' : 'removed';

    await this.repository.reviewTargetWithAudit({
      adminId,
      targetType,
      targetId,
      reportId,
      status,
      action: action === 'approve' ? 'content_approved' : 'content_removed',
      reason,
    });
    if (action === 'approve' && targetType === 'message') {
      const recipients = await this.repository.getMessageRecipients(
        targetId,
        target.ownerId,
      );
      await Promise.all(
        recipients.map((recipientId) =>
          this.sendApprovalNotification(
            recipientId,
            'New message',
            'You have received a message.',
            {
              actorId: target.ownerId,
              type: 'NEW_MESSAGE',
              entityType: 'CHAT',
              entityId:
                'chatId' in target && typeof target.chatId === 'string'
                  ? target.chatId
                  : targetId,
            },
          ),
        ),
      );
    } else if (
      action === 'approve' &&
      (targetType === 'comment' || targetType === 'story_reply')
    ) {
      const notification =
        await this.repository.getContentApprovalNotification(
          targetType,
          targetId,
        );
      if (notification) {
        await this.sendApprovalNotification(
          notification.recipientId,
          notification.title,
          notification.body,
          {
            actorId: notification.actorId,
            type: notification.type,
            entityType: notification.entityType,
            entityId: notification.entityId,
          },
        );
      }
    }
    return { targetType, targetId, moderationStatus: status };
  }

  async updateReportStatus(
    adminId: string,
    reportId: string,
    status: 'reviewing' | 'dismissed',
    reason?: string,
  ) {
    const report = await this.repository.getReport(reportId);
    if (!report) throw new NotFoundException('Report not found.');
    const updated = await this.repository.updateReportStatusWithAudit({
      adminId,
      targetType: report.targetType,
      targetId: report.targetId,
      reportId,
      status,
      reason,
    });
    if (!updated) throw new NotFoundException('Report not found.');
    return updated;
  }

  async takeAccountAction(
    adminId: string,
    userId: string,
    action: 'warn' | 'suspend' | 'ban' | 'restore',
    reason: string,
    durationDays?: number,
  ) {
    if (!reason.trim()) {
      throw new BadRequestException('A moderation reason is required.');
    }
    const target = await this.repository.findTarget('profile', userId);
    if (!target) throw new NotFoundException('User not found.');

    let suspendedUntil: Date | null | undefined;
    if (action === 'suspend') {
      if (
        !Number.isSafeInteger(durationDays) ||
        durationDays! < 1 ||
        durationDays! > 365
      ) {
        throw new BadRequestException(
          'Suspension duration must be from 1 to 365 days.',
        );
      }
      suspendedUntil = new Date(Date.now() + durationDays! * 24 * 60 * 60 * 1000);
    }

    const updated = await this.repository.applyAccountAction({
      adminId,
      userId,
      action,
      reason: reason.trim(),
      suspendedUntil,
      details: action === 'suspend' ? { durationDays } : undefined,
    });
    if (!updated) throw new NotFoundException('User not found.');

    if (action === 'warn') {
      await this.notificationService.createNotification(
        userId,
        'Account warning',
        'Your account has received a moderation warning. Please review the platform rules.',
        { type: 'GENERAL' },
      );
    }
    return { userId, action };
  }

  private parseDate(value: string | undefined, field: string) {
    if (value === undefined) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`${field} must be a valid ISO date.`);
    }
    return date;
  }

  private isUniqueViolation(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505'
    );
  }

  private async sendApprovalNotification(
    recipientId: string,
    title: string,
    body: string,
    metadata: CreateNotificationMeta,
  ) {
    try {
      await this.notificationService.createNotification(
        recipientId,
        title,
        body,
        metadata,
      );
    } catch (error) {
      this.logger.error(
        `Approved content notification failed for ${recipientId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
