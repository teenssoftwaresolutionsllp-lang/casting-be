import { ForbiddenException } from '@nestjs/common';
import { ChatService } from './chat.service';

describe('ChatService', () => {
  let repository: Record<string, jest.Mock>;
  let service: ChatService;
  let notificationService: { createNotification: jest.Mock };

  beforeEach(() => {
    repository = {
      findChatBetweenUsers: jest.fn(),
      createChat: jest.fn(),
      getUserChats: jest.fn(),
      getOtherParticipants: jest.fn().mockResolvedValue([]),
      getMessages: jest.fn(),
      sendMessage: jest.fn(),
    };
    notificationService = { createNotification: jest.fn().mockResolvedValue({}) };
    service = new ChatService(repository as any, notificationService as any);
  });

  it('propagates block errors when starting a chat with a blocked user', async () => {
    repository.findChatBetweenUsers.mockRejectedValue(
      new ForbiddenException('You cannot chat with a blocked account.'),
    );

    await expect(
      service.findOrCreateChat('user-1', 'blocked-user'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.createChat).not.toHaveBeenCalled();
  });

  it('maps message sender as me or other', async () => {
    repository.getMessages.mockResolvedValue([
      { id: 'm1', senderId: 'user-1', text: 'Hi' },
      { id: 'm2', senderId: 'user-2', text: 'Hello' },
    ]);

    const result = await service.getMessages('chat-1', 'user-1');
    expect(result).toEqual([
      { id: 'm1', senderId: 'user-1', text: 'Hi', sender: 'me' },
      { id: 'm2', senderId: 'user-2', text: 'Hello', sender: 'other' },
    ]);
  });

  it('sends an introductory message while a request is pending', async () => {
    repository.findChatBetweenUsers.mockResolvedValue(null);
    repository.createChat.mockResolvedValue('chat-1');
    repository.getOtherParticipants.mockResolvedValue(['user-2']);
    repository.sendMessage.mockResolvedValue({
      id: 'm1',
      chatRequestStatus: 'pending',
    });

    await expect(
      service.findOrCreateChat('user-1', 'user-2'),
    ).resolves.toEqual({ chatId: 'chat-1', requestStatus: 'pending' });

    await service.sendMessage('chat-1', 'user-1', 'Hello');

    expect(repository.sendMessage).toHaveBeenCalledWith('chat-1', 'user-1', 'Hello');
    expect(notificationService.createNotification).toHaveBeenCalledWith(
      'user-2',
      'New chat request',
      'Someone wants to start a conversation with you.',
      expect.objectContaining({ entityId: 'chat-1' }),
    );
  });

  it('notifies recipients for messages in accepted chats', async () => {
    repository.sendMessage.mockResolvedValue({
      id: 'm1',
      chatRequestStatus: 'accepted',
    });
    repository.getOtherParticipants.mockResolvedValue(['user-2']);

    await service.sendMessage('chat-1', 'user-1', 'Hello again');

    expect(notificationService.createNotification).toHaveBeenCalledWith(
      'user-2',
      'New message',
      'You have received a new message.',
      expect.objectContaining({ entityId: 'chat-1' }),
    );
  });

  it('lets only the recipient-side API accept or decline requests', async () => {
    repository.acceptChatRequest = jest
      .fn()
      .mockResolvedValue({ chatId: 'chat-1', requestStatus: 'accepted' });
    repository.declineChatRequest = jest
      .fn()
      .mockResolvedValue({ chatId: 'chat-2', requestStatus: 'declined' });

    await expect(
      service.acceptChatRequest('chat-1', 'recipient-id'),
    ).resolves.toEqual({ chatId: 'chat-1', requestStatus: 'accepted' });
    await expect(
      service.declineChatRequest('chat-2', 'recipient-id'),
    ).resolves.toEqual({ chatId: 'chat-2', requestStatus: 'declined' });

    expect(repository.acceptChatRequest).toHaveBeenCalledWith(
      'chat-1',
      'recipient-id',
    );
    expect(repository.declineChatRequest).toHaveBeenCalledWith(
      'chat-2',
      'recipient-id',
    );
  });
});
