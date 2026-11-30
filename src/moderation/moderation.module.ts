import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { StorageModule } from '../storage/storage.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModerationController } from './moderation.controller';
import { ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';

@Module({
  imports: [NotificationModule, StorageModule],
  controllers: [ModerationController],
  providers: [ModerationRepository, ModerationService, JwtAuthGuard],
  exports: [ModerationRepository, ModerationService],
})
export class ModerationModule {}
