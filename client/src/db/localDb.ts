import Dexie, { type Table } from 'dexie';
import type { Chat, Message } from '../types';

export interface LocalMediaCache {
  url: string;
  blob: Blob;
  cachedAt: number;
}

class MessengerLocalDB extends Dexie {
  chats!: Table<Chat, string>;
  messages!: Table<Message, string>;
  media!: Table<LocalMediaCache, string>;

  constructor() {
    super('pulse_messenger_db');
    this.version(1).stores({
      chats: 'id, updated_at, type',
      messages: 'id, chat_id, created_at, [chat_id+created_at]',
      media: 'url, cachedAt',
    });
  }
}

export const localDb = new MessengerLocalDB();

export async function cacheChats(chats: Chat[]): Promise<void> {
  if (chats.length === 0) return;
  await localDb.chats.bulkPut(chats);
}

export async function getCachedChats(): Promise<Chat[]> {
  return localDb.chats.orderBy('updated_at').reverse().toArray();
}

export async function cacheMessages(messages: Message[]): Promise<void> {
  if (messages.length === 0) return;
  await localDb.messages.bulkPut(messages);
}

export async function cacheMessage(message: Message): Promise<void> {
  await localDb.messages.put(message);
}

export async function getCachedMessages(chatId: string): Promise<Message[]> {
  return localDb.messages
    .where('[chat_id+created_at]')
    .between([chatId, Dexie.minKey], [chatId, Dexie.maxKey])
    .toArray();
}

export async function clearLocalCache(): Promise<void> {
  await Promise.all([localDb.chats.clear(), localDb.messages.clear(), localDb.media.clear()]);
}
