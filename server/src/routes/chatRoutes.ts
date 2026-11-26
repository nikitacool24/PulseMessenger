import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import type { Server } from 'socket.io';
import { db } from '../db.js';
import { authMiddleware, type AuthedRequest } from '../auth.js';
import { hydrateChatForUser, hydrateMessage } from '../helpers.js';
import { onlineUsers } from '../state.js';

const CHAT_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#3b82f6',
];

function emitToUser(io: Server | null, userId: string, event: string, data: unknown) {
  if (!io) return;
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;
  for (const sid of sockets) {
    io.to(sid).emit(event, data);
  }
}

export function createChatRoutes(getIO: () => Server | null) {
  const router = Router();
  router.use(authMiddleware);

  router.get('/chats', (req: AuthedRequest, res) => {
    const userId = req.user!.userId;
    const rows = db
      .prepare(
        `SELECT c.id FROM chats c
         JOIN chat_members cm ON cm.chat_id = c.id
         WHERE cm.user_id = ?
         ORDER BY c.updated_at DESC`
      )
      .all(userId) as { id: string }[];

    const chats = rows
      .map((r) => hydrateChatForUser(r.id, userId))
      .filter(Boolean);

    res.json({ chats });
  });

  router.post('/chats/direct', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const targetUserId = String(req.body?.targetUserId || '');
    if (!targetUserId || targetUserId === myId) {
      res.status(400).json({ error: 'Некорректный получатель' });
      return;
    }

    const targetUser = db.prepare('SELECT id FROM users WHERE id = ?').get(targetUserId);
    if (!targetUser) {
      res.status(404).json({ error: 'Пользователь не найден' });
      return;
    }

    const existing = db
      .prepare(
        `SELECT c.id FROM chats c
         JOIN chat_members m1 ON m1.chat_id = c.id AND m1.user_id = ?
         JOIN chat_members m2 ON m2.chat_id = c.id AND m2.user_id = ?
         WHERE c.type = 'direct'
         LIMIT 1`
      )
      .get(myId, targetUserId) as { id: string } | undefined;

    if (existing) {
      res.json({ chat: hydrateChatForUser(existing.id, myId) });
      return;
    }

    const chatId = uuidv4();
    const now = Date.now();
    const color = CHAT_COLORS[Math.floor(Math.random() * CHAT_COLORS.length)];

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO chats (id, type, title, description, avatar_color, owner_id, created_at, updated_at)
         VALUES (?, 'direct', '', '', ?, ?, ?, ?)`
      ).run(chatId, color, myId, now, now);

      db.prepare(
        `INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
         VALUES (?, ?, 'member', ?, ?)`
      ).run(chatId, myId, now, now);

      db.prepare(
        `INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
         VALUES (?, ?, 'member', ?, 0)`
      ).run(chatId, targetUserId, now);
    });
    tx();

    const io = getIO();
    const myChat = hydrateChatForUser(chatId, myId);
    const peerChat = hydrateChatForUser(chatId, targetUserId);
    emitToUser(io, targetUserId, 'chat:created', peerChat);

    res.status(201).json({ chat: myChat });
  });

  router.post('/chats/group', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const memberIds: string[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];

    if (!title) {
      res.status(400).json({ error: 'Введите название группы' });
      return;
    }

    const chatId = uuidv4();
    const inviteCode = uuidv4().slice(0, 8);
    const now = Date.now();
    const color = CHAT_COLORS[Math.floor(Math.random() * CHAT_COLORS.length)];
    const uniqueMembers = Array.from(new Set([myId, ...memberIds.filter(Boolean)]));

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO chats (id, type, title, description, avatar_color, invite_code, owner_id, created_at, updated_at)
         VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?)`
      ).run(chatId, title, description, color, inviteCode, myId, now, now);

      for (const uid of uniqueMembers) {
        const role = uid === myId ? 'owner' : 'member';
        db.prepare(
          `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(chatId, uid, role, now, uid === myId ? now : 0);
      }

      const sysMsgId = uuidv4();
      db.prepare(
        `INSERT INTO messages (id, chat_id, sender_id, type, content, created_at, updated_at)
         VALUES (?, ?, ?, 'system', ?, ?, ?)`
      ).run(sysMsgId, chatId, myId, `Группа «${title}» создана`, now, now);
    });
    tx();

    const io = getIO();
    for (const uid of uniqueMembers) {
      if (uid !== myId) {
        emitToUser(io, uid, 'chat:created', hydrateChatForUser(chatId, uid));
      }
    }

    res.status(201).json({ chat: hydrateChatForUser(chatId, myId) });
  });

  router.post('/chats/channel', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const memberIds: string[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];

    if (!title) {
      res.status(400).json({ error: 'Введите название канала' });
      return;
    }

    const chatId = uuidv4();
    const inviteCode = uuidv4().slice(0, 8);
    const now = Date.now();
    const color = CHAT_COLORS[Math.floor(Math.random() * CHAT_COLORS.length)];
    const uniqueMembers = Array.from(new Set([myId, ...memberIds.filter(Boolean)]));

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO chats (id, type, title, description, avatar_color, invite_code, owner_id, created_at, updated_at)
         VALUES (?, 'channel', ?, ?, ?, ?, ?, ?, ?)`
      ).run(chatId, title, description, color, inviteCode, myId, now, now);

      for (const uid of uniqueMembers) {
        const role = uid === myId ? 'owner' : 'member';
        db.prepare(
          `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(chatId, uid, role, now, uid === myId ? now : 0);
      }

      const sysMsgId = uuidv4();
      db.prepare(
        `INSERT INTO messages (id, chat_id, sender_id, type, content, created_at, updated_at)
         VALUES (?, ?, ?, 'system', ?, ?, ?)`
      ).run(sysMsgId, chatId, myId, `Канал «${title}» создан`, now, now);
    });
    tx();

    const io = getIO();
    for (const uid of uniqueMembers) {
      if (uid !== myId) {
        emitToUser(io, uid, 'chat:created', hydrateChatForUser(chatId, uid));
      }
    }

    res.status(201).json({ chat: hydrateChatForUser(chatId, myId) });
  });

  router.post('/chats/join/:inviteCode', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const inviteCode = String(req.params.inviteCode || '').trim();

    const chat = db.prepare('SELECT * FROM chats WHERE invite_code = ?').get(inviteCode) as any;
    if (!chat) {
      res.status(404).json({ error: 'Приглашение не найдено или недействительно' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
      .get(chat.id, myId);

    if (!existing) {
      const now = Date.now();
      db.prepare(
        `INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
         VALUES (?, ?, 'member', ?, ?)`
      ).run(chat.id, myId, now, now);

      const user = db.prepare('SELECT display_name FROM users WHERE id = ?').get(myId) as { display_name: string };
      const sysMsgId = uuidv4();
      db.prepare(
        `INSERT INTO messages (id, chat_id, sender_id, type, content, created_at, updated_at)
         VALUES (?, ?, ?, 'system', ?, ?, ?)`
      ).run(sysMsgId, chat.id, myId, `${user.display_name} присоединился по ссылке`, now, now);

      const io = getIO();
      if (io) {
        const msgRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(sysMsgId);
        io.to(`chat:${chat.id}`).emit('message:new', hydrateMessage(msgRow));
        const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chat.id) as {
          user_id: string;
        }[];
        for (const m of members) {
          emitToUser(io, m.user_id, 'chat:updated', hydrateChatForUser(chat.id, m.user_id));
        }
      }
    }

    res.json({ chat: hydrateChatForUser(chat.id, myId) });
  });

  router.post('/chats/:chatId/members', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const chatId = String(req.params.chatId);
    const targetUserId = String(req.body?.userId || '');

    const myMembership = db
      .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
      .get(chatId, myId) as { role: string } | undefined;

    if (!myMembership || (myMembership.role !== 'owner' && myMembership.role !== 'admin')) {
      res.status(403).json({ error: 'Недостаточно прав для добавления участников' });
      return;
    }

    const now = Date.now();
    db.prepare(
      `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_at)
       VALUES (?, ?, 'member', ?, 0)`
    ).run(chatId, targetUserId, now);

    const target = db.prepare('SELECT display_name FROM users WHERE id = ?').get(targetUserId) as
      | { display_name: string }
      | undefined;
    if (target) {
      const sysMsgId = uuidv4();
      db.prepare(
        `INSERT INTO messages (id, chat_id, sender_id, type, content, created_at, updated_at)
         VALUES (?, ?, ?, 'system', ?, ?, ?)`
      ).run(sysMsgId, chatId, myId, `${target.display_name} добавлен в чат`, now, now);

      const io = getIO();
      if (io) {
        const msgRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(sysMsgId);
        io.to(`chat:${chatId}`).emit('message:new', hydrateMessage(msgRow));
        emitToUser(io, targetUserId, 'chat:created', hydrateChatForUser(chatId, targetUserId));
        const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId) as {
          user_id: string;
        }[];
        for (const m of members) {
          emitToUser(io, m.user_id, 'chat:updated', hydrateChatForUser(chatId, m.user_id));
        }
      }
    }

    res.json({ chat: hydrateChatForUser(chatId, myId) });
  });

  router.patch('/chats/:chatId/members/:userId/role', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const chatId = String(req.params.chatId);
    const userId = String(req.params.userId);
    const role = req.body?.role === 'admin' ? 'admin' : 'member';

    const myMembership = db
      .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
      .get(chatId, myId) as { role: string } | undefined;

    if (!myMembership || myMembership.role !== 'owner') {
      res.status(403).json({ error: 'Только владелец может менять роли' });
      return;
    }

    db.prepare('UPDATE chat_members SET role = ? WHERE chat_id = ? AND user_id = ? AND role != ?').run(
      role,
      chatId,
      userId,
      'owner'
    );

    const io = getIO();
    const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId) as {
      user_id: string;
    }[];
    for (const m of members) {
      emitToUser(io, m.user_id, 'chat:updated', hydrateChatForUser(chatId, m.user_id));
    }

    res.json({ chat: hydrateChatForUser(chatId, myId) });
  });

  router.post('/chats/:chatId/pin', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const chatId = String(req.params.chatId);
    const messageId = req.body?.messageId ? String(req.body.messageId) : null;

    const myMembership = db
      .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
      .get(chatId, myId) as { role: string } | undefined;

    const chat = db.prepare('SELECT type FROM chats WHERE id = ?').get(chatId) as { type: string } | undefined;
    if (!myMembership || !chat) {
      res.status(404).json({ error: 'Чат не найден' });
      return;
    }
    if (chat.type !== 'direct' && myMembership.role === 'member') {
      res.status(403).json({ error: 'Только админы могут закреплять сообщения' });
      return;
    }

    db.prepare('UPDATE chats SET pinned_message_id = ? WHERE id = ?').run(messageId, chatId);

    const io = getIO();
    const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId) as {
      user_id: string;
    }[];
    for (const m of members) {
      emitToUser(io, m.user_id, 'chat:updated', hydrateChatForUser(chatId, m.user_id));
    }

    res.json({ chat: hydrateChatForUser(chatId, myId) });
  });

  router.get('/chats/:chatId/messages', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const chatId = String(req.params.chatId);
    const limit = Math.min(Number(req.query.limit) || 100, 200);

    const membership = db
      .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
      .get(chatId, myId);
    if (!membership) {
      res.status(403).json({ error: 'Нет доступа к чату' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?
         ) ORDER BY created_at ASC`
      )
      .all(chatId, limit) as any[];

    res.json({ messages: rows.map(hydrateMessage) });
  });

  router.get('/messages/:messageId/comments', (req: AuthedRequest, res) => {
    const messageId = String(req.params.messageId);
    const rows = db
      .prepare(
        `SELECT c.*, u.username, u.display_name, u.avatar_color
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.message_id = ?
         ORDER BY c.created_at ASC`
      )
      .all(messageId);
    res.json({ comments: rows });
  });

  router.post('/messages/:messageId/comments', (req: AuthedRequest, res) => {
    const myId = req.user!.userId;
    const messageId = String(req.params.messageId);
    const content = String(req.body?.content || '').trim();
    if (!content) {
      res.status(400).json({ error: 'Пустой комментарий' });
      return;
    }

    const msg = db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(messageId) as
      | { chat_id: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Пост не найден' });
      return;
    }

    const id = uuidv4();
    const now = Date.now();
    db.prepare('INSERT INTO comments (id, message_id, user_id, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      messageId,
      myId,
      content,
      now
    );

    const comment = db
      .prepare(
        `SELECT c.*, u.username, u.display_name, u.avatar_color
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.id = ?`
      )
      .get(id);

    const io = getIO();
    if (io) {
      const updatedMsg = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId));
      io.to(`chat:${msg.chat_id}`).emit('message:updated', updatedMsg);
      io.to(`chat:${msg.chat_id}`).emit('comment:new', { messageId, comment });
    }

    res.status(201).json({ comment });
  });

  return router;
}
