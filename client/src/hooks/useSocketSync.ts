import { useEffect } from 'react';
import { connectSocket, disconnectSocket } from '../api/socket';
import { useAppStore } from '../store/useAppStore';
import type { ActiveRoomSummary, Chat, Message, User } from '../types';

export function useSocketSync() {
  const token = useAppStore((s) => s.token);
  const user = useAppStore((s) => s.user);

  useEffect(() => {
    if (!token || !user) {
      disconnectSocket();
      return;
    }

    const socket = connectSocket(token);

    socket.on('message:new', (msg: Message) => {
      const state = useAppStore.getState();
      state.addMessage(msg);
      if (state.activeChatId === msg.chat_id && msg.sender_id !== user.id) {
        socket.emit('chat:read', { chatId: msg.chat_id });
      }
    });

    socket.on('message:updated', (msg: Message) => {
      useAppStore.getState().updateMessage(msg);
    });

    socket.on('chat:created', (chat: Chat) => {
      useAppStore.getState().upsertChat(chat);
      socket.emit('chat:join-socket-room', { chatId: chat.id });
    });

    socket.on('chat:updated', (chat: Chat) => {
      useAppStore.getState().upsertChat(chat);
    });

    socket.on(
      'chat:room-updated',
      ({ chatId, active_call }: { chatId: string; active_call: ActiveRoomSummary | null }) => {
        useAppStore.getState().updateChatRoomSummary(chatId, active_call);
      }
    );

    socket.on(
      'user:presence',
      ({ userId, online, lastSeen }: { userId: string; online: boolean; lastSeen: number }) => {
        useAppStore.getState().updateUserPresence(userId, online, lastSeen);
      }
    );

    socket.on(
      'typing:update',
      ({
        chatId,
        userId,
        displayName,
        isTyping,
      }: {
        chatId: string;
        userId: string;
        displayName: string;
        isTyping: boolean;
      }) => {
        if (userId !== user.id) {
          useAppStore.getState().setTyping(chatId, userId, displayName, isTyping);
        }
      }
    );

    socket.on('chat:read-receipt', ({ chatId, userId }: { chatId: string; userId: string }) => {
      if (userId === user.id) return;
      const state = useAppStore.getState();
      const msgs = state.messagesByChat[chatId] || [];
      const updated = msgs.map((m) => (m.sender_id === user.id ? { ...m, status: 'read' as const } : m));
      state.setMessages(chatId, updated);
    });

    socket.on(
      'call:direct:incoming',
      ({ callId, chatId, isVideo, caller }: { callId: string; chatId: string; isVideo: boolean; caller: User }) => {
        const current = useAppStore.getState().directCall;
        if (current.status !== 'idle') {
          socket.emit('call:direct:reject', { callId });
          return;
        }
        useAppStore.getState().setDirectCall({
          status: 'incoming',
          callId,
          chatId,
          peer: caller,
          isVideo,
          startedAt: null,
          minimized: false,
        });
      }
    );

    return () => {
      disconnectSocket();
    };
  }, [token, user]);
}
