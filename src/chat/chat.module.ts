import { Module } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ChatRepository } from './chat.repository';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NotificationModule } from '../notifications/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [ChatController],
  providers: [ChatService, ChatRepository, JwtAuthGuard],
  exports: [ChatService, ChatRepository],
})
export class ChatModule {}
