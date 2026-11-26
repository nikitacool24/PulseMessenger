import { Server, type Socket } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { db } from './db.js';
import { verifyToken } from './auth.js';
import { hydrateChatForUser, hydrateMessage } from './helpers.js';
import {
  directCalls,
  getRoomSummary,
  onlineUsers,
  roomCalls,
  type RoomParticipant,
} from './state.js';

interface AuthedSocket extends Socket {
  userId?: string;
  username?: string;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(1, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function emitToUser(io: Server, userId: string, event: string, data: unknown) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;
  for (const sid of sockets) {
    io.to(sid).emit(event, data);
  }
}

function insertSystemMessage(io: Server, chatId: string, senderId: string, content: string) {
  const id = uuidv4();
  const now = Date.now();
  db.prepare(
    `INSERT INTO messages (id, chat_id, sender_id, type, content, created_at, updated_at)
     VALUES (?, ?, ?, 'system', ?, ?, ?)`
  ).run(id, chatId, senderId, content, now, now);
  db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chatId);

  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  const msg = hydrateMessage(row);
  io.to(`chat:${chatId}`).emit('message:new', msg);
  return msg;
}

function broadcastRoomSummary(io: Server, chatId: string) {
  const summary = getRoomSummary(chatId);
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId) as {
    user_id: string;
  }[];
  for (const m of members) {
    emitToUser(io, m.user_id, 'chat:room-updated', { chatId, active_call: summary });
  }
}

export function setupSocket(io: Server) {
  io.use((socket: AuthedSocket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token || typeof token !== 'string') {
      next(new Error('Unauthorized'));
      return;
    }
    const payload = verifyToken(token);
    if (!payload) {
      next(new Error('Unauthorized'));
      return;
    }
    socket.userId = payload.userId;
    socket.username = payload.username;
    next();
  });

  io.on('connection', (socket: AuthedSocket) => {
    const userId = socket.userId!;
    const now = Date.now();

    if (!onlineUsers.has(userId)) {
      onlineUsers.set(userId, new Set());
    }
    onlineUsers.get(userId)!.add(socket.id);
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, userId);

    const memberships = db
      .prepare('SELECT chat_id FROM chat_members WHERE user_id = ?')
      .all(userId) as { chat_id: string }[];
    for (const m of memberships) {
      socket.join(`chat:${m.chat_id}`);
    }

    io.emit('user:presence', { userId, online: true, lastSeen: now });

    socket.on('chat:join-socket-room', ({ chatId }: { chatId: string }) => {
      const ok = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, userId);
      if (ok) socket.join(`chat:${chatId}`);
    });

    // --- MESSAGING ---
    socket.on(
      'message:send',
      (
        payload: {
          chatId: string;
          type?: 'text' | 'image' | 'voice';
          content: string;
          mediaUrl?: string | null;
          mediaDuration?: number | null;
          replyToId?: string | null;
        },
        ack?: (res: { ok: boolean; message?: unknown; error?: string }) => void
      ) => {
        try {
          const { chatId, type = 'text', content, mediaUrl = null, mediaDuration = null, replyToId = null } = payload;
          const member = db
            .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
            .get(chatId, userId) as { role: string } | undefined;
          const chat = db.prepare('SELECT type FROM chats WHERE id = ?').get(chatId) as { type: string } | undefined;

          if (!member || !chat) {
            ack?.({ ok: false, error: 'Чат не найден' });
            return;
          }
          if (chat.type === 'channel' && member.role === 'member') {
            ack?.({ ok: false, error: 'Только администраторы могут публиковать в канале' });
            return;
          }

          const msgId = uuidv4();
          const ts = Date.now();
          db.prepare(
            `INSERT INTO messages (id, chat_id, sender_id, type, content, media_url, media_duration, reply_to_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(msgId, chatId, userId, type, content, mediaUrl, mediaDuration, replyToId, ts, ts);

          db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(ts, chatId);
          db.prepare('UPDATE chat_members SET last_read_at = ? WHERE chat_id = ? AND user_id = ?').run(
            ts,
            chatId,
            userId
          );

          const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
          const hydrated = hydrateMessage(row);

          const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId) as {
            user_id: string;
          }[];
          for (const m of members) {
            socket.to(`chat:${chatId}`);
            emitToUser(io, m.user_id, 'message:new', hydrated);
            emitToUser(io, m.user_id, 'chat:updated', hydrateChatForUser(chatId, m.user_id));
          }

          ack?.({ ok: true, message: hydrated });
        } catch (err) {
          console.error('message:send error:', err);
          ack?.({ ok: false, error: 'Ошибка отправки сообщения' });
        }
      }
    );

    socket.on('message:edit', ({ messageId, content }: { messageId: string; content: string }) => {
      const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as any;
      if (!msg || msg.sender_id !== userId || msg.is_deleted) return;

      const ts = Date.now();
      db.prepare('UPDATE messages SET content = ?, is_edited = 1, updated_at = ? WHERE id = ?').run(
        content.trim(),
        ts,
        messageId
      );
      const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId));
      io.to(`chat:${msg.chat_id}`).emit('message:updated', updated);
    });

    socket.on('message:delete', ({ messageId }: { messageId: string }) => {
      const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as any;
      if (!msg) return;

      const member = db
        .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
        .get(msg.chat_id, userId) as { role: string } | undefined;
      const canDelete = msg.sender_id === userId || member?.role === 'owner' || member?.role === 'admin';
      if (!canDelete) return;

      db.prepare('UPDATE messages SET is_deleted = 1, updated_at = ? WHERE id = ?').run(Date.now(), messageId);
      const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId));
      io.to(`chat:${msg.chat_id}`).emit('message:updated', updated);
    });

    socket.on('message:react', ({ messageId, emoji }: { messageId: string; emoji: string }) => {
      const msg = db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(messageId) as
        | { chat_id: string }
        | undefined;
      if (!msg) return;

      const existing = db
        .prepare('SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
        .get(messageId, userId, emoji);

      if (existing) {
        db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
          messageId,
          userId,
          emoji
        );
      } else {
        db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji) VALUES (?, ?, ?)').run(
          messageId,
          userId,
          emoji
        );
      }

      const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId));
      io.to(`chat:${msg.chat_id}`).emit('message:updated', updated);
    });

    socket.on('chat:read', ({ chatId }: { chatId: string }) => {
      const ts = Date.now();
      db.prepare('UPDATE chat_members SET last_read_at = ? WHERE chat_id = ? AND user_id = ?').run(
        ts,
        chatId,
        userId
      );

      const unreadMsgs = db
        .prepare('SELECT id FROM messages WHERE chat_id = ? AND sender_id != ?')
        .all(chatId, userId) as { id: string }[];

      for (const m of unreadMsgs) {
        db.prepare(
          `INSERT INTO message_reads (message_id, user_id, status, updated_at)
           VALUES (?, ?, 'read', ?)
           ON CONFLICT(message_id, user_id) DO UPDATE SET status = 'read', updated_at = excluded.updated_at`
        ).run(m.id, userId, ts);
      }

      io.to(`chat:${chatId}`).emit('chat:read-receipt', { chatId, userId, readAt: ts });
    });

    socket.on('message:view', ({ messageId }: { messageId: string }) => {
      const msg = db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(messageId) as
        | { chat_id: string }
        | undefined;
      if (!msg) return;

      const res = db
        .prepare('INSERT OR IGNORE INTO message_views (message_id, user_id, viewed_at) VALUES (?, ?, ?)')
        .run(messageId, userId, Date.now());

      if (res.changes > 0) {
        db.prepare('UPDATE messages SET views_count = views_count + 1 WHERE id = ?').run(messageId);
        const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId));
        io.to(`chat:${msg.chat_id}`).emit('message:updated', updated);
      }
    });

    socket.on('typing:start', ({ chatId }: { chatId: string }) => {
      const user = db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as
        | { display_name: string }
        | undefined;
      socket.to(`chat:${chatId}`).emit('typing:update', {
        chatId,
        userId,
        displayName: user?.display_name || 'Пользователь',
        isTyping: true,
      });
    });

    socket.on('typing:stop', ({ chatId }: { chatId: string }) => {
      socket.to(`chat:${chatId}`).emit('typing:update', {
        chatId,
        userId,
        displayName: '',
        isTyping: false,
      });
    });

    // --- DIRECT P2P CALLS ---
    socket.on(
      'call:direct:start',
      ({ chatId, targetUserId, isVideo }: { chatId: string; targetUserId: string; isVideo: boolean }, ack) => {
        const callId = uuidv4();
        const caller = db.prepare('SELECT id, username, display_name, avatar_color, last_seen FROM users WHERE id = ?').get(userId) as any;

        directCalls.set(callId, {
          callId,
          chatId,
          callerId: userId,
          calleeId: targetUserId,
          isVideo,
          status: 'ringing',
          startedAt: null,
          createdAt: Date.now(),
        });

        emitToUser(io, targetUserId, 'call:direct:incoming', {
          callId,
          chatId,
          isVideo,
          caller: {
            id: caller.id,
            username: caller.username,
            display_name: caller.display_name,
            avatar_color: caller.avatar_color,
            last_seen: caller.last_seen,
            online: true,
          },
        });

        ack?.({ ok: true, callId });
      }
    );

    socket.on('call:direct:accept', ({ callId }: { callId: string }) => {
      const call = directCalls.get(callId);
      if (!call) return;
      call.status = 'connected';
      call.startedAt = Date.now();
      emitToUser(io, call.callerId, 'call:direct:accepted', { callId, startedAt: call.startedAt });
      emitToUser(io, call.calleeId, 'call:direct:accepted', { callId, startedAt: call.startedAt });
    });

    socket.on('call:direct:reject', ({ callId }: { callId: string }) => {
      const call = directCalls.get(callId);
      if (!call) return;
      directCalls.delete(callId);
      insertSystemMessage(io, call.chatId, call.callerId, 'Пропущенный звонок');
      emitToUser(io, call.callerId, 'call:direct:rejected', { callId });
      emitToUser(io, call.calleeId, 'call:direct:rejected', { callId });
    });

    socket.on('call:direct:end', ({ callId }: { callId: string }) => {
      const call = directCalls.get(callId);
      if (!call) return;
      directCalls.delete(callId);

      if (call.status === 'connected' && call.startedAt) {
        const dur = formatDuration(Date.now() - call.startedAt);
        const label = call.isVideo ? 'Видеозвонок' : 'Аудиозвонок';
        insertSystemMessage(io, call.chatId, call.callerId, `${label} • ${dur}`);
      } else {
        insertSystemMessage(io, call.chatId, call.callerId, 'Пропущенный звонок');
      }

      emitToUser(io, call.callerId, 'call:direct:ended', { callId });
      emitToUser(io, call.calleeId, 'call:direct:ended', { callId });
    });

    socket.on(
      'call:direct:signal',
      ({ callId, toUserId, signal }: { callId: string; toUserId: string; signal: unknown }) => {
        emitToUser(io, toUserId, 'call:direct:signal', { callId, fromUserId: userId, signal });
      }
    );

    socket.on(
      'call:direct:media-state',
      ({
        callId,
        toUserId,
        audioEnabled,
        videoEnabled,
        screenSharing,
      }: {
        callId: string;
        toUserId: string;
        audioEnabled: boolean;
        videoEnabled: boolean;
        screenSharing: boolean;
      }) => {
        emitToUser(io, toUserId, 'call:direct:media-state', {
          callId,
          fromUserId: userId,
          audioEnabled,
          videoEnabled,
          screenSharing,
        });
      }
    );

    // --- GROUP MESH & CHANNEL BROADCAST ROOMS ---
    socket.on('room:join', ({ chatId }: { chatId: string }, ack) => {
      const member = db
        .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
        .get(chatId, userId) as { role: string } | undefined;
      const chat = db.prepare('SELECT type FROM chats WHERE id = ?').get(chatId) as { type: string } | undefined;
      const user = db
        .prepare('SELECT id, username, display_name, avatar_color FROM users WHERE id = ?')
        .get(userId) as any;

      if (!member || !chat || !user) {
        ack?.({ ok: false, error: 'Нет доступа к комнате' });
        return;
      }

      const mode = chat.type === 'channel' ? 'broadcast' : 'group';
      let room = roomCalls.get(chatId);

      if (!room) {
        if (mode === 'broadcast' && member.role === 'member') {
          ack?.({ ok: false, error: 'Только администратор может начать прямой эфир' });
          return;
        }
        room = { chatId, mode, participants: new Map() };
        roomCalls.set(chatId, room);
      }

      const role: 'speaker' | 'listener' =
        mode === 'group' || member.role === 'owner' || member.role === 'admin' ? 'speaker' : 'listener';

      const participant: RoomParticipant = {
        userId,
        socketId: socket.id,
        username: user.username,
        displayName: user.display_name,
        avatarColor: user.avatar_color,
        role,
        audioEnabled: role === 'speaker',
        videoEnabled: false,
        screenSharing: false,
        handRaised: false,
      };

      const existingPeers = Array.from(room.participants.values());
      room.participants.set(socket.id, participant);
      socket.join(`room:${chatId}`);

      socket.to(`room:${chatId}`).emit('room:peer-joined', { chatId, participant });
      broadcastRoomSummary(io, chatId);

      ack?.({
        ok: true,
        mode,
        myRole: role,
        participants: Array.from(room.participants.values()),
        existingPeers,
      });
    });

    socket.on('room:leave', ({ chatId }: { chatId: string }) => {
      leaveRoom(io, socket, chatId);
    });

    socket.on(
      'room:signal',
      ({ chatId, targetSocketId, signal }: { chatId: string; targetSocketId: string; signal: unknown }) => {
        io.to(targetSocketId).emit('room:signal', {
          chatId,
          fromSocketId: socket.id,
          fromUserId: userId,
          signal,
        });
      }
    );

    socket.on(
      'room:media-state',
      ({
        chatId,
        audioEnabled,
        videoEnabled,
        screenSharing,
      }: {
        chatId: string;
        audioEnabled: boolean;
        videoEnabled: boolean;
        screenSharing: boolean;
      }) => {
        const room = roomCalls.get(chatId);
        const p = room?.participants.get(socket.id);
        if (!p) return;
        p.audioEnabled = audioEnabled;
        p.videoEnabled = videoEnabled;
        p.screenSharing = screenSharing;
        io.to(`room:${chatId}`).emit('room:participant-updated', { chatId, participant: p });
      }
    );

    socket.on('room:hand-raise', ({ chatId, raised }: { chatId: string; raised: boolean }) => {
      const room = roomCalls.get(chatId);
      const p = room?.participants.get(socket.id);
      if (!p) return;
      p.handRaised = raised;
      io.to(`room:${chatId}`).emit('room:participant-updated', { chatId, participant: p });
    });

    socket.on('room:approve-speaker', ({ chatId, targetUserId }: { chatId: string; targetUserId: string }) => {
      const member = db
        .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
        .get(chatId, userId) as { role: string } | undefined;
      if (!member || (member.role !== 'owner' && member.role !== 'admin')) return;

      const room = roomCalls.get(chatId);
      if (!room) return;
      for (const p of room.participants.values()) {
        if (p.userId === targetUserId) {
          p.role = 'speaker';
          p.handRaised = false;
          p.audioEnabled = true;
          io.to(`room:${chatId}`).emit('room:participant-updated', { chatId, participant: p });
          io.to(p.socketId).emit('room:role-changed', { chatId, role: 'speaker' });
          broadcastRoomSummary(io, chatId);
        }
      }
    });

    socket.on('room:revoke-speaker', ({ chatId, targetUserId }: { chatId: string; targetUserId: string }) => {
      const member = db
        .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
        .get(chatId, userId) as { role: string } | undefined;
      if (!member || (member.role !== 'owner' && member.role !== 'admin')) return;

      const room = roomCalls.get(chatId);
      if (!room) return;
      for (const p of room.participants.values()) {
        if (p.userId === targetUserId) {
          p.role = 'listener';
          p.audioEnabled = false;
          p.videoEnabled = false;
          p.screenSharing = false;
          io.to(`room:${chatId}`).emit('room:participant-updated', { chatId, participant: p });
          io.to(p.socketId).emit('room:role-changed', { chatId, role: 'listener' });
          broadcastRoomSummary(io, chatId);
        }
      }
    });

    socket.on('disconnect', () => {
      const sockets = onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          onlineUsers.delete(userId);
          const ts = Date.now();
          db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(ts, userId);
          io.emit('user:presence', { userId, online: false, lastSeen: ts });
        }
      }

      // Leave any rooms this socket was in
      for (const [chatId, room] of roomCalls.entries()) {
        if (room.participants.has(socket.id)) {
          leaveRoom(io, socket, chatId);
        }
      }

      // End any direct call if user has no remaining sockets
      if (!onlineUsers.has(userId)) {
        for (const [callId, call] of directCalls.entries()) {
          if (call.callerId === userId || call.calleeId === userId) {
            directCalls.delete(callId);
            if (call.status === 'connected' && call.startedAt) {
              const dur = formatDuration(Date.now() - call.startedAt);
              const label = call.isVideo ? 'Видеозвонок' : 'Аудиозвонок';
              insertSystemMessage(io, call.chatId, call.callerId, `${label} • ${dur}`);
            } else {
              insertSystemMessage(io, call.chatId, call.callerId, 'Пропущенный звонок');
            }
            emitToUser(io, call.callerId, 'call:direct:ended', { callId });
            emitToUser(io, call.calleeId, 'call:direct:ended', { callId });
          }
        }
      }
    });
  });
}

function leaveRoom(io: Server, socket: Socket, chatId: string) {
  const room = roomCalls.get(chatId);
  if (!room) return;
  const participant = room.participants.get(socket.id);
  if (!participant) return;

  room.participants.delete(socket.id);
  socket.leave(`room:${chatId}`);
  io.to(`room:${chatId}`).emit('room:peer-left', {
    chatId,
    socketId: socket.id,
    userId: participant.userId,
  });

  if (room.participants.size === 0) {
    roomCalls.delete(chatId);
  }
  broadcastRoomSummary(io, chatId);
}
