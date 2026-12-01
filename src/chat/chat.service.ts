import { Injectable, Logger } from '@nestjs/common';
import { ChatRepository } from './chat.repository';
import { NotificationService } from '../notifications/notification.service';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly chatRepository: ChatRepository,
    private readonly notificationService: NotificationService,
  ) {}

  async findOrCreateChat(currentUserId: string, targetUserId: string) {
    const existing = await this.chatRepository.findChatBetweenUsers(
      currentUserId,
      targetUserId,
    );
    if (existing) {
      return {
        chatId: existing.id,
        requestStatus: existing.requestStatus,
      };
    }
    const chatId = await this.chatRepository.createChat(
      currentUserId,
      targetUserId,
    );
    return { chatId, requestStatus: 'pending' as const };
  }

  async getUserChats(userId: string) {
    return this.chatRepository.getUserChats(userId);
  }

  async getChatRequests(userId: string) {
    return this.chatRepository.getChatRequests(userId);
  }

  async acceptChatRequest(chatId: string, userId: string) {
    return this.chatRepository.acceptChatRequest(chatId, userId);
  }

  async declineChatRequest(chatId: string, userId: string) {
    return this.chatRepository.declineChatRequest(chatId, userId);
  }

  async getMessages(chatId: string, currentUserId: string) {
    const messages = await this.chatRepository.getMessages(chatId, currentUserId);
    return messages.map(m => ({
      ...m,
      sender: m.senderId === currentUserId ? 'me' : 'other',
    }));
  }

  async sendMessage(chatId: string, senderId: string, text: string) {
    const msg = await this.chatRepository.sendMessage(
      chatId,
      senderId,
      text,
    );
    try {
      const recipients = await this.chatRepository.getOtherParticipants(
        chatId,
        senderId,
      );
      for (const recipientId of recipients) {
        const isRequest = msg.chatRequestStatus === 'pending';
        this.notificationService
          .createNotification(
            recipientId,
            isRequest ? 'New chat request' : 'New message',
            isRequest
              ? 'Someone wants to start a conversation with you.'
              : 'You have received a new message.',
            {
              actorId: senderId,
              type: 'NEW_MESSAGE',
              entityType: 'CHAT',
              entityId: chatId,
            },
          )
          .catch((error: unknown) =>
            this.logger.error(
              `Failed to notify chat recipient: ${
                error instanceof Error ? error.message : String(error)
              }`,
            ),
          );
      }
    } catch (error) {
      this.logger.error(
        `Failed to load chat recipients for notification: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return msg;
  }
}
