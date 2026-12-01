import { Injectable, Inject, NotFoundException, ForbiddenException } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, desc, inArray, ne, notInArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DRIZZLE_DB } from '../db/db.module';
import * as schema from '../db/schema';

@Injectable()
export class ChatRepository {
  constructor(
    @Inject(DRIZZLE_DB)
    private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async findChatBetweenUsers(user1: string, user2: string) {
    if (user1 === user2) {
      throw new ForbiddenException('You cannot start a chat with yourself.');
    }
    if (await this.isBlockedEitherWay(user1, user2)) {
      throw new ForbiddenException('You cannot chat with a blocked account.');
    }
    const [target] = await this.db
      .select({
        accountStatus: schema.users.accountStatus,
        profileModerationStatus: schema.users.profileModerationStatus,
      })
      .from(schema.users)
      .where(eq(schema.users.id, user2))
      .limit(1);
    if (
      !target ||
      target.accountStatus !== 'active' ||
      target.profileModerationStatus !== 'approved'
    ) {
      throw new NotFoundException('User not found.');
    }

    // A chat must have both users as participants
    const chatsUser1 = await this.db.select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(eq(schema.chatParticipants.userId, user1));
      
    if (!chatsUser1.length) return null;
    const chatIds = chatsUser1.map(c => c.chatId);

    const chatsUser2 = await this.db.select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(
        and(
          eq(schema.chatParticipants.userId, user2),
          inArray(schema.chatParticipants.chatId, chatIds),
        )
      );

    if (!chatsUser2.length) return null;
    const [chat] = await this.db
      .select({
        id: schema.chats.id,
        requestStatus: schema.chats.requestStatus,
        requesterId: schema.chats.requesterId,
      })
      .from(schema.chats)
      .where(inArray(
        schema.chats.id,
        chatsUser2.map(({ chatId }) => chatId),
      ))
      .orderBy(desc(schema.chats.createdAt))
      .limit(1);
    return chat || null;
  }

  async createChat(user1: string, user2: string) {
    return this.db.transaction(async (tx) => {
      const [chat] = await tx
        .insert(schema.chats)
        .values({ requestStatus: 'pending', requesterId: user1 })
        .returning({ id: schema.chats.id });
      await tx.insert(schema.chatParticipants).values([
        { chatId: chat.id, userId: user1 },
        { chatId: chat.id, userId: user2 },
      ]);
      return chat.id;
    });
  }

  async getUserChats(userId: string) {
    // get all chats where user is participant
    const myChats = await this.db
      .select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(eq(schema.chatParticipants.userId, userId));
      
    if (!myChats.length) return [];
    const chatIds = myChats.map(c => c.chatId);

    // fetch all those chats details and the OTHER participant's details
    const blockedUserIds = await this.getBlockedUserIds(userId);
    const otherParticipants = await this.db
      .select({
        chatId: schema.chatParticipants.chatId,
        id: schema.users.id,
        name: schema.users.fullName,
        pic: schema.users.profilePhoto,
      })
      .from(schema.chatParticipants)
      .innerJoin(
        schema.chats,
        eq(schema.chatParticipants.chatId, schema.chats.id),
      )
      .leftJoin(schema.users, eq(schema.chatParticipants.userId, schema.users.id))
      .where(
        and(
          eq(schema.chats.requestStatus, 'accepted'),
          inArray(schema.chatParticipants.chatId, chatIds),
          ne(schema.chatParticipants.userId, userId),
          eq(schema.users.accountStatus, 'active'),
          eq(schema.users.profileModerationStatus, 'approved'),
          ...(blockedUserIds.length
            ? [notInArray(schema.chatParticipants.userId, blockedUserIds)]
            : []),
        ),
      );
    
    // fetch last messages for these chats
    const messagesList = await this.db
      .select()
      .from(schema.messages)
      .where(
        and(
          inArray(schema.messages.chatId, chatIds),
          eq(schema.messages.moderationStatus, 'approved'),
        ),
      )
      .orderBy(desc(schema.messages.createdAt)); // just simple approach

    // Map them together
    return otherParticipants.map(participant => {
      const msgs = messagesList.filter(m => m.chatId === participant.chatId);
      const lastMsg = msgs[0];
      return {
        id: participant.chatId,
        creatorId: participant.id,
        creatorName: participant.name,
        creatorPic: participant.pic || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80',
        lastMessage: lastMsg ? lastMsg.text : 'Say hello 👋',
        time: lastMsg ? lastMsg.createdAt.toISOString() : new Date().toISOString(),
        unread: false,
      };
    });
  }

  async getChatRequests(userId: string) {
    const requesterParticipant = alias(
      schema.chatParticipants,
      'chat_requester_participant',
    );
    const requester = alias(schema.users, 'chat_requester');
    const blockedUserIds = await this.getBlockedUserIds(userId);
    const requests = await this.db
      .select({
        chatId: schema.chats.id,
        requesterId: requester.id,
        requesterName: requester.fullName,
        requesterPic: requester.profilePhoto,
        createdAt: schema.chats.createdAt,
      })
      .from(schema.chats)
      .innerJoin(
        schema.chatParticipants,
        and(
          eq(schema.chatParticipants.chatId, schema.chats.id),
          eq(schema.chatParticipants.userId, userId),
        ),
      )
      .innerJoin(
        requesterParticipant,
        and(
          eq(requesterParticipant.chatId, schema.chats.id),
          eq(requesterParticipant.userId, schema.chats.requesterId),
        ),
      )
      .innerJoin(requester, eq(requester.id, schema.chats.requesterId))
      .where(
        and(
          eq(schema.chats.requestStatus, 'pending'),
          ne(schema.chats.requesterId, userId),
          eq(requester.accountStatus, 'active'),
          eq(requester.profileModerationStatus, 'approved'),
          ...(blockedUserIds.length
            ? [notInArray(schema.chats.requesterId, blockedUserIds)]
            : []),
        ),
      )
      .orderBy(desc(schema.chats.createdAt));

    if (!requests.length) return [];
    const messages = await this.db
      .select({
        chatId: schema.messages.chatId,
        text: schema.messages.text,
        createdAt: schema.messages.createdAt,
      })
      .from(schema.messages)
      .where(
        and(
          inArray(schema.messages.chatId, requests.map(({ chatId }) => chatId)),
          eq(schema.messages.moderationStatus, 'approved'),
        ),
      )
      .orderBy(desc(schema.messages.createdAt));
    const firstMessageByChat = new Map<string, (typeof messages)[number]>();
    for (const message of messages) {
      if (!firstMessageByChat.has(message.chatId)) {
        firstMessageByChat.set(message.chatId, message);
      }
    }

    return requests.map((request) => ({
      ...request,
      introMessage: firstMessageByChat.get(request.chatId)?.text ?? null,
    }));
  }

  async acceptChatRequest(chatId: string, userId: string) {
    const [participant] = await this.db
      .select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(
        and(
          eq(schema.chatParticipants.chatId, chatId),
          eq(schema.chatParticipants.userId, userId),
        ),
      )
      .limit(1);
    if (!participant) {
      throw new ForbiddenException('You are not a participant in this chat.');
    }
    const otherIds = await this.getOtherParticipants(chatId, userId);
    for (const otherId of otherIds) {
      if (await this.isBlockedEitherWay(userId, otherId)) {
        throw new ForbiddenException(
          'This chat request is unavailable due to a block.',
        );
      }
    }
    const [updated] = await this.db
      .update(schema.chats)
      .set({ requestStatus: 'accepted' })
      .where(
        and(
          eq(schema.chats.id, chatId),
          eq(schema.chats.requestStatus, 'pending'),
          ne(schema.chats.requesterId, userId),
        ),
      )
      .returning({ id: schema.chats.id });
    if (!updated) {
      throw new ForbiddenException('You cannot accept this chat request.');
    }
    return { chatId, requestStatus: 'accepted' as const };
  }

  async declineChatRequest(chatId: string, userId: string) {
    const [participant] = await this.db
      .select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(
        and(
          eq(schema.chatParticipants.chatId, chatId),
          eq(schema.chatParticipants.userId, userId),
        ),
      )
      .limit(1);
    if (!participant) {
      throw new ForbiddenException('You are not a participant in this chat.');
    }
    const [updated] = await this.db
      .update(schema.chats)
      .set({ requestStatus: 'declined' })
      .where(
        and(
          eq(schema.chats.id, chatId),
          eq(schema.chats.requestStatus, 'pending'),
          ne(schema.chats.requesterId, userId),
        ),
      )
      .returning({ id: schema.chats.id });
    if (!updated) {
      throw new ForbiddenException('You cannot decline this chat request.');
    }
    return { chatId, requestStatus: 'declined' as const };
  }

  async getMessages(chatId: string, userId: string) {
    const [participant] = await this.db
      .select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(and(
        eq(schema.chatParticipants.chatId, chatId),
        eq(schema.chatParticipants.userId, userId),
      ));

    if (!participant) {
      const [chat] = await this.db
        .select({ id: schema.chats.id })
        .from(schema.chats)
        .where(eq(schema.chats.id, chatId));

      if (!chat) {
        throw new NotFoundException('Chat not found.');
      }

      throw new ForbiddenException('You are not a participant in this chat.');
    }

    const [chat] = await this.db
      .select({
        requestStatus: schema.chats.requestStatus,
        requesterId: schema.chats.requesterId,
      })
      .from(schema.chats)
      .where(eq(schema.chats.id, chatId))
      .limit(1);
    if (!chat || chat.requestStatus === 'declined') {
      throw new NotFoundException('Chat not found.');
    }

    const otherIds = await this.getOtherParticipants(chatId, userId);
    const blockedIds = await this.getBlockedUserIds(userId);
    if (otherIds.some((id) => blockedIds.includes(id))) {
      throw new ForbiddenException('This chat is unavailable due to a block.');
    }

    return this.db
      .select({
        id: schema.messages.id,
        chatId: schema.messages.chatId,
        senderId: schema.messages.senderId,
        text: schema.messages.text,
        createdAt: schema.messages.createdAt,
      })
      .from(schema.messages)
      .innerJoin(schema.users, eq(schema.messages.senderId, schema.users.id))
      .where(
        and(
          eq(schema.messages.chatId, chatId),
          eq(schema.messages.moderationStatus, 'approved'),
          eq(schema.users.accountStatus, 'active'),
          ...(blockedIds.length
            ? [notInArray(schema.messages.senderId, blockedIds)]
            : []),
        ),
      )
      .orderBy(schema.messages.createdAt);
  }

  async sendMessage(
    chatId: string,
    senderId: string,
    text: string,
  ) {
    const [participant] = await this.db
      .select({ chatId: schema.chatParticipants.chatId })
      .from(schema.chatParticipants)
      .where(and(
        eq(schema.chatParticipants.chatId, chatId),
        eq(schema.chatParticipants.userId, senderId),
      ));

    if (!participant) {
      const [chat] = await this.db
        .select({ id: schema.chats.id })
        .from(schema.chats)
        .where(eq(schema.chats.id, chatId));

      if (!chat) {
        throw new NotFoundException('Chat not found. Start a chat before sending messages.');
      }

      throw new ForbiddenException('You are not a participant in this chat.');
    }

    const otherIds = await this.getOtherParticipants(chatId, senderId);
    for (const otherId of otherIds) {
      if (await this.isBlockedEitherWay(senderId, otherId)) {
        throw new ForbiddenException('You cannot message a blocked account.');
      }
    }

    return this.db.transaction(async (tx) => {
      const [chat] = await tx
        .select({
          requestStatus: schema.chats.requestStatus,
          requesterId: schema.chats.requesterId,
        })
        .from(schema.chats)
        .where(eq(schema.chats.id, chatId))
        .for('update');
      if (!chat || chat.requestStatus === 'declined') {
        throw new NotFoundException('Chat not found.');
      }
      if (chat.requestStatus === 'pending') {
        if (chat.requesterId !== senderId) {
          throw new ForbiddenException(
            'Accept the chat request before sending a reply.',
          );
        }
        const [existingMessage] = await tx
          .select({ id: schema.messages.id })
          .from(schema.messages)
          .where(eq(schema.messages.chatId, chatId))
          .limit(1);
        if (existingMessage) {
          throw new ForbiddenException(
            'Only one introductory message is allowed before acceptance.',
          );
        }
      }
      const [msg] = await tx.insert(schema.messages).values({
        chatId,
        senderId,
        text,
        moderationStatus: 'approved',
      }).returning();
      return { ...msg, chatRequestStatus: chat.requestStatus };
    });
  }

  /**
   * Returns the user IDs of all chat participants except the given sender.
   * Used to determine who should receive a NEW_MESSAGE notification.
   */
  async getOtherParticipants(chatId: string, senderId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: schema.chatParticipants.userId })
      .from(schema.chatParticipants)
      .where(eq(schema.chatParticipants.chatId, chatId));

    return rows.map((r) => r.userId).filter((uid) => uid !== senderId);
  }

  async getMessageRecipients(messageId: string, senderId: string) {
    const [message] = await this.db
      .select({ chatId: schema.messages.chatId })
      .from(schema.messages)
      .where(eq(schema.messages.id, messageId))
      .limit(1);
    if (!message) return [];
    return this.getOtherParticipants(message.chatId, senderId);
  }

  private async getBlockedUserIds(userId: string): Promise<string[]> {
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

  private async isBlockedEitherWay(userId: string, otherUserId: string) {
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
}
