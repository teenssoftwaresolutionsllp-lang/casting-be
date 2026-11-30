import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ModerationService } from './moderation.service';
import { screenUgcText } from './content-screening';

describe('ModerationService', () => {
  const reporterId = 'c0a80101-0000-4000-8000-000000000001';
  const ownerId = 'c0a80101-0000-4000-8000-000000000002';
  const targetId = 'c0a80101-0000-4000-8000-000000000003';
  const reportId = 'c0a80101-0000-4000-8000-000000000004';
  const adminId = 'c0a80101-0000-4000-8000-000000000006';
  let repository: Record<string, jest.Mock>;
  let emailService: { sendTextEmail: jest.Mock };
  let notificationService: { createNotification: jest.Mock };
  let service: ModerationService;

  beforeEach(() => {
    repository = {
      findTarget: jest.fn().mockResolvedValue({
        id: targetId,
        ownerId,
        moderationStatus: 'approved',
      }),
      isChatParticipant: jest.fn().mockResolvedValue(true),
      createReport: jest.fn().mockResolvedValue({
        id: reportId,
        reporterId,
        targetType: 'video',
        targetId,
        reason: 'spam',
        description: null,
        status: 'submitted',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      getAdminEmails: jest.fn().mockResolvedValue([{ email: 'admin@example.com' }]),
      getOwnReport: jest.fn(),
      recordAction: jest.fn(),
      getReport: jest.fn(),
      updateReportStatus: jest.fn(),
      listActions: jest.fn().mockResolvedValue([]),
      setAccountStatus: jest.fn(),
      reviewTargetWithAudit: jest.fn(),
      applyAccountAction: jest.fn().mockResolvedValue(true),
      getContentApprovalNotification: jest.fn(),
      getUserViolationCount: jest.fn().mockResolvedValue(0),
      getReportedContent: jest.fn(),
      getModerationQueue: jest.fn().mockResolvedValue([]),
    };
    emailService = { sendTextEmail: jest.fn().mockResolvedValue(undefined) };
    notificationService = {
      createNotification: jest.fn().mockResolvedValue(undefined),
    };
    service = new ModerationService(
      repository as any,
      emailService as any,
      notificationService as any,
      { resolveUrl: jest.fn(async (value: string) => value) } as any,
    );
  });

  it('creates a report and notifies configured administrators', async () => {
    await expect(
      service.createReport(reporterId, {
        targetType: 'video',
        targetId,
        reason: 'spam',
        description: 'Repeated unsolicited promotion',
      }),
    ).resolves.toMatchObject({ id: reportId, adminNotificationSent: true });

    expect(repository.createReport).toHaveBeenCalledWith(
      expect.objectContaining({
        reporterId,
        targetType: 'video',
        targetId,
        reason: 'spam',
        description: 'Repeated unsolicited promotion',
      }),
      expect.any(Date),
      10,
    );
    expect(emailService.sendTextEmail).toHaveBeenCalledWith(
      ['admin@example.com'],
      `New content report ${reportId}`,
      expect.stringContaining('Target type: video'),
    );
  });

  it('rejects duplicate open reports with a conflict response', async () => {
    repository.createReport.mockRejectedValue({ code: '23505' });

    await expect(
      service.createReport(reporterId, {
        targetType: 'video',
        targetId,
        reason: 'spam',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects reports against the reporter own content', async () => {
    repository.findTarget.mockResolvedValue({
      id: targetId,
      ownerId: reporterId,
      moderationStatus: 'approved',
    });

    await expect(
      service.createReport(reporterId, {
        targetType: 'video',
        targetId,
        reason: 'spam',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.createReport).not.toHaveBeenCalled();
  });

  it('only allows chat participants to report messages', async () => {
    repository.findTarget.mockResolvedValue({
      id: targetId,
      ownerId,
      chatId: 'c0a80101-0000-4000-8000-000000000005',
      moderationStatus: 'approved',
    });
    repository.isChatParticipant.mockResolvedValue(false);

    await expect(
      service.createReport(reporterId, {
        targetType: 'message',
        targetId,
        reason: 'harassment_bullying',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.createReport).not.toHaveBeenCalled();
  });

  it('enforces the rolling report limit', async () => {
    repository.createReport.mockRejectedValue(
      new ConflictException('Report limit reached. Try again after 24 hours.'),
    );

    await expect(
      service.createReport(reporterId, {
        targetType: 'video',
        targetId,
        reason: 'spam',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.createReport).toHaveBeenCalled();
  });

  it('does not expose another reporter report status', async () => {
    repository.getOwnReport.mockResolvedValue(null);

    await expect(service.getOwnReport(reporterId, reportId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('records content removal and marks the associated report actioned', async () => {
    repository.getReport.mockResolvedValue({
      id: reportId,
      targetType: 'video',
      targetId,
    });

    await service.reviewContent(
      adminId,
      'video',
      targetId,
      'remove',
      'Violates community guidelines',
      reportId,
    );

    expect(repository.reviewTargetWithAudit).toHaveBeenCalledWith({
      adminId,
      targetType: 'video',
      targetId,
      status: 'removed',
      action: 'content_removed',
      reason: 'Violates community guidelines',
      reportId,
    });
  });

  it('records a permanent ban and returns the moderation action', async () => {
    repository.findTarget.mockResolvedValue({
      id: ownerId,
      ownerId,
      moderationStatus: 'approved',
    });

    await expect(
      service.takeAccountAction(
        adminId,
        ownerId,
        'ban',
        'Repeated violations',
      ),
    ).resolves.toEqual({ userId: ownerId, action: 'ban' });
    expect(repository.applyAccountAction).toHaveBeenCalledWith({
      adminId,
      userId: ownerId,
      action: 'ban',
      reason: 'Repeated violations',
      suspendedUntil: undefined,
      details: undefined,
    });
  });

  it('notifies the post owner after an approved comment becomes public', async () => {
    repository.getContentApprovalNotification.mockResolvedValue({
      actorId: reporterId,
      recipientId: ownerId,
      entityId: targetId,
      title: 'New comment',
      body: 'Someone commented on your post.',
      type: 'POST_COMMENTED',
      entityType: 'VIDEO',
    });

    await service.reviewContent(adminId, 'comment', targetId, 'approve');

    expect(notificationService.createNotification).toHaveBeenCalledWith(
      ownerId,
      'New comment',
      'Someone commented on your post.',
      {
        actorId: reporterId,
        type: 'POST_COMMENTED',
        entityType: 'VIDEO',
        entityId: targetId,
      },
    );
  });

  it('rejects unsupported report reasons', async () => {
    await expect(
      service.createReport(reporterId, {
        targetType: 'video',
        targetId,
        reason: 'unsupported_reason',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.createReport).not.toHaveBeenCalled();
  });

  it('includes ownerViolationCount in report details for repeated-violation tracking', async () => {
    repository.getReport.mockResolvedValue({
      id: reportId,
      targetType: 'video',
      targetId,
    });
    repository.getReportedContent.mockResolvedValue({
      id: targetId,
      ownerId,
      url: 'videos/sample.mp4',
    });
    repository.getUserViolationCount.mockResolvedValue(3);

    const details = await service.getReportDetails(reportId);
    expect(details.ownerViolationCount).toBe(3);
    expect(repository.getUserViolationCount).toHaveBeenCalledWith(ownerId);
  });

  it('supports content restoration after removal', async () => {
    await expect(
      service.reviewContent(adminId, 'video', targetId, 'approve', 'False positive'),
    ).resolves.toEqual({
      targetType: 'video',
      targetId,
      moderationStatus: 'approved',
    });
    expect(repository.reviewTargetWithAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'approved',
        action: 'content_approved',
        reason: 'False positive',
      }),
    );
  });

  it('validates suspension durationDays between 1 and 365', async () => {
    repository.findTarget.mockResolvedValue({
      id: ownerId,
      ownerId,
      moderationStatus: 'approved',
    });

    await expect(
      service.takeAccountAction(adminId, ownerId, 'suspend', 'Abuse', 0),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.takeAccountAction(adminId, ownerId, 'suspend', 'Abuse', 7),
    ).resolves.toEqual({ userId: ownerId, action: 'suspend' });
    expect(repository.applyAccountAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'suspend',
        details: { durationDays: 7 },
      }),
    );
  });

  it('screens suspicious UGC text for manual review without auto-banning', () => {
    expect(screenUgcText('Looking forward to the audition!')).toEqual({
      flagged: false,
      reason: 'manual_review_required',
    });
    expect(screenUgcText('Earn $500 daily! telegram me at @scam')).toEqual({
      flagged: true,
      reason: 'flagged_text_review',
    });
  });
});
