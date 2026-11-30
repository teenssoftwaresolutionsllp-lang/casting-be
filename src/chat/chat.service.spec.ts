import { ForbiddenException } from '@nestjs/common';
import { ChatService } from './chat.service';

describe('ChatService', () => {
  let repository: Record<string, jest.Mock>;
  let service: ChatService;

  beforeEach(() => {
    repository = {
      findChatBetweenUsers: jest.fn(),
      createChat: jest.fn(),
      getUserChats: jest.fn(),
      getMessages: jest.fn(),
      sendMessage: jest.fn(),
    };
    service = new ChatService(repository as any);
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

  it('flags suspicious messages for prioritized manual review', async () => {
    repository.sendMessage.mockResolvedValue({ id: 'm1', moderationStatus: 'pending' });

    await service.sendMessage(
      'chat-1',
      'user-1',
      'Earn $1000 daily! whatsapp me on +123456',
    );

    expect(repository.sendMessage).toHaveBeenCalledWith(
      'chat-1',
      'user-1',
      'Earn $1000 daily! whatsapp me on +123456',
      'flagged_text_review',
    );
  });
});
