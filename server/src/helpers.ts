import { db } from './db.js';
import { getRoomSummary, isUserOnline } from './state.js';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  bio: string;
  last_seen: number;
  created_at: number;
}

export function sanitizeUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    avatar_color: u.avatar_color,
    bio: u.bio || '',
    last_seen: u.last_seen,
    online: isUserOnline(u.id),
  };
}

export function getReactionsForMessage(messageId: string) {
  const rows = db
    .prepare('SELECT emoji, user_id FROM message_reactions WHERE message_id = ?')
    .all(messageId) as { emoji: string; user_id: string }[];

  const map = new Map<string, string[]>();
  for (const r of rows) {
    const arr = map.get(r.emoji) || [];
    arr.push(r.user_id);
    map.set(r.emoji, arr);
  }
  return Array.from(map.entries()).map(([emoji, userIds]) => ({
    emoji,
    count: userIds.length,
    userIds,
  }));
}

export function getMessageStatus(messageId: string, senderId: string, chatId: string): 'sent' | 'delivered' | 'read' {
  const reads = db
    .prepare('SELECT status FROM message_reads WHERE message_id = ? AND user_id != ?')
    .all(messageId, senderId) as { status: string }[];

  if (reads.some((r) => r.status === 'read')) return 'read';
  if (reads.some((r) => r.status === 'delivered')) return 'delivered';

  const chat = db.prepare('SELECT type FROM chats WHERE id = ?').get(chatId) as { type: string } | undefined;
  if (chat?.type === 'direct') {
    const other = db
      .prepare('SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id != ?')
      .get(chatId, senderId) as { user_id: string } | undefined;
    if (other && isUserOnline(other.user_id)) return 'delivered';
  }
  return 'sent';
}

export function hydrateMessage(row: any) {
  const sender = db
    .prepare('SELECT id, username, display_name, avatar_color FROM users WHERE id = ?')
    .get(row.sender_id) as { id: string; username: string; display_name: string; avatar_color: string } | undefined;

  let reply_preview = null;
  if (row.reply_to_id) {
    const replyRow = db
      .prepare(
        `SELECT m.id, m.sender_id, m.type, m.content, m.is_deleted, u.display_name as sender_name
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(row.reply_to_id) as any;
    if (replyRow) {
      reply_preview = {
        id: replyRow.id,
        sender_id: replyRow.sender_id,
        sender_name: replyRow.sender_name || 'Пользователь',
        type: replyRow.type,
        content: replyRow.is_deleted ? 'Сообщение удалено' : replyRow.content,
      };
    }
  }

  const commentsCountRow = db
    .prepare('SELECT COUNT(*) as cnt FROM comments WHERE message_id = ?')
    .get(row.id) as { cnt: number };

  return {
    id: row.id,
    chat_id: row.chat_id,
    sender_id: row.sender_id,
    sender_name: sender?.display_name || 'Система',
    sender_username: sender?.username || 'system',
    sender_avatar_color: sender?.avatar_color || '#6366f1',
    type: row.type,
    content: row.is_deleted ? 'Сообщение удалено' : row.content,
    media_url: row.is_deleted ? null : row.media_url,
    media_duration: row.is_deleted ? null : row.media_duration,
    reply_to_id: row.reply_to_id || null,
    reply_preview,
    is_edited: Boolean(row.is_edited),
    is_deleted: Boolean(row.is_deleted),
    views_count: row.views_count || 0,
    comments_count: commentsCountRow?.cnt || 0,
    reactions: row.is_deleted ? [] : getReactionsForMessage(row.id),
    status: getMessageStatus(row.id, row.sender_id, row.chat_id),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function hydrateChatForUser(chatId: string, currentUserId: string) {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as any;
  if (!chat) return null;

  const myMembership = db
    .prepare('SELECT role, last_read_at FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, currentUserId) as { role: 'owner' | 'admin' | 'member'; last_read_at: number } | undefined;

  if (!myMembership) return null;

  const memberRows = db
    .prepare(
      `SELECT cm.user_id, cm.role, u.username, u.display_name, u.avatar_color, u.last_seen
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.chat_id = ?
       ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name ASC`
    )
    .all(chatId) as any[];

  const members = memberRows.map((m) => ({
    user_id: m.user_id,
    username: m.username,
    display_name: m.display_name,
    avatar_color: m.avatar_color,
    role: m.role,
    last_seen: m.last_seen,
    online: isUserOnline(m.user_id),
  }));

  let peer = null;
  let title = chat.title;
  let avatar_color = chat.avatar_color;

  if (chat.type === 'direct') {
    const other = members.find((m) => m.user_id !== currentUserId) || members[0];
    if (other) {
      peer = {
        id: other.user_id,
        username: other.username,
        display_name: other.display_name,
        avatar_color: other.avatar_color,
        last_seen: other.last_seen,
        online: other.online,
      };
      title = other.display_name;
      avatar_color = other.avatar_color;
    }
  }

  const lastMsgRow = db
    .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(chatId) as any;

  let pinned_message = null;
  if (chat.pinned_message_id) {
    const pinnedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(chat.pinned_message_id) as any;
    if (pinnedRow) pinned_message = hydrateMessage(pinnedRow);
  }

  const unreadRow = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM messages
       WHERE chat_id = ? AND created_at > ? AND sender_id != ? AND is_deleted = 0`
    )
    .get(chatId, myMembership.last_read_at, currentUserId) as { cnt: number };

  return {
    id: chat.id,
    type: chat.type,
    title,
    description: chat.description || '',
    avatar_color,
    invite_code: chat.invite_code || null,
    owner_id: chat.owner_id || null,
    pinned_message_id: chat.pinned_message_id || null,
    pinned_message,
    my_role: myMembership.role,
    members,
    peer,
    last_message: lastMsgRow ? hydrateMessage(lastMsgRow) : null,
    unread_count: unreadRow?.cnt || 0,
    updated_at: chat.updated_at,
    active_call: getRoomSummary(chatId),
  };
}
