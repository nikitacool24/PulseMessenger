import { create } from 'zustand';
import type {
  ActiveRoomSummary,
  CallParticipant,
  Chat,
  DirectCallState,
  Message,
  RoomCallState,
  User,
} from '../types';
import { cacheChats, cacheMessage, cacheMessages, clearLocalCache } from '../db/localDb';
import { setStoredToken } from '../api/http';

interface AppState {
  user: User | null;
  token: string | null;
  chats: Chat[];
  activeChatId: string | null;
  messagesByChat: Record<string, Message[]>;
  typingByChat: Record<string, Record<string, string>>;
  showInfoPanel: boolean;
  activeCommentsMessageId: string | null;

  directCall: DirectCallState;
  roomCall: RoomCallState;

  setAuth: (user: User | null, token: string | null) => void;
  logout: () => void;
  setChats: (chats: Chat[]) => void;
  upsertChat: (chat: Chat) => void;
  setActiveChatId: (chatId: string | null) => void;
  setMessages: (chatId: string, messages: Message[]) => void;
  addMessage: (message: Message) => void;
  updateMessage: (message: Message) => void;
  setTyping: (chatId: string, userId: string, displayName: string, isTyping: boolean) => void;
  updateUserPresence: (userId: string, online: boolean, lastSeen: number) => void;
  updateChatRoomSummary: (chatId: string, summary: ActiveRoomSummary | null) => void;
  markChatReadLocally: (chatId: string) => void;
  setShowInfoPanel: (show: boolean) => void;
  setActiveCommentsMessageId: (messageId: string | null) => void;

  setDirectCall: (patch: Partial<DirectCallState>) => void;
  resetDirectCall: () => void;

  setRoomCall: (patch: Partial<RoomCallState>) => void;
  upsertRoomParticipant: (participant: CallParticipant) => void;
  removeRoomParticipant: (socketId: string) => void;
  resetRoomCall: () => void;
}

const initialDirectCall: DirectCallState = {
  status: 'idle',
  callId: null,
  chatId: null,
  peer: null,
  isVideo: false,
  startedAt: null,
  minimized: false,
};

const initialRoomCall: RoomCallState = {
  status: 'idle',
  chatId: null,
  mode: 'group',
  myRole: 'speaker',
  participants: [],
  minimized: false,
};

export const useAppStore = create<AppState>((set, get) => ({
  user: null,
  token: null,
  chats: [],
  activeChatId: null,
  messagesByChat: {},
  typingByChat: {},
  showInfoPanel: false,
  activeCommentsMessageId: null,
  directCall: initialDirectCall,
  roomCall: initialRoomCall,

  setAuth: (user, token) => {
    setStoredToken(token);
    set({ user, token });
  },

  logout: () => {
    setStoredToken(null);
    clearLocalCache().catch(() => {});
    set({
      user: null,
      token: null,
      chats: [],
      activeChatId: null,
      messagesByChat: {},
      typingByChat: {},
      directCall: initialDirectCall,
      roomCall: initialRoomCall,
    });
  },

  setChats: (chats) => {
    const sorted = [...chats].sort((a, b) => b.updated_at - a.updated_at);
    cacheChats(sorted).catch(() => {});
    set({ chats: sorted });
  },

  upsertChat: (chat) => {
    set((state) => {
      const idx = state.chats.findIndex((c) => c.id === chat.id);
      const next = [...state.chats];
      if (idx >= 0) {
        next[idx] = chat;
      } else {
        next.unshift(chat);
      }
      next.sort((a, b) => b.updated_at - a.updated_at);
      cacheChats([chat]).catch(() => {});
      return { chats: next };
    });
  },

  setActiveChatId: (chatId) => {
    set({ activeChatId: chatId, activeCommentsMessageId: null });
  },

  setMessages: (chatId, messages) => {
    cacheMessages(messages).catch(() => {});
    set((state) => ({
      messagesByChat: { ...state.messagesByChat, [chatId]: messages },
    }));
  },

  addMessage: (message) => {
    cacheMessage(message).catch(() => {});
    set((state) => {
      const existing = state.messagesByChat[message.chat_id] || [];
      if (existing.some((m) => m.id === message.id)) {
        return state;
      }
      return {
        messagesByChat: {
          ...state.messagesByChat,
          [message.chat_id]: [...existing, message],
        },
      };
    });
  },

  updateMessage: (message) => {
    cacheMessage(message).catch(() => {});
    set((state) => {
      const existing = state.messagesByChat[message.chat_id] || [];
      const next = existing.map((m) => (m.id === message.id ? message : m));
      return {
        messagesByChat: {
          ...state.messagesByChat,
          [message.chat_id]: next,
        },
      };
    });
  },

  setTyping: (chatId, userId, displayName, isTyping) => {
    set((state) => {
      const chatTyping = { ...(state.typingByChat[chatId] || {}) };
      if (isTyping) {
        chatTyping[userId] = displayName;
      } else {
        delete chatTyping[userId];
      }
      return {
        typingByChat: { ...state.typingByChat, [chatId]: chatTyping },
      };
    });
  },

  updateUserPresence: (userId, online, lastSeen) => {
    set((state) => ({
      chats: state.chats.map((chat) => {
        const peer =
          chat.peer && chat.peer.id === userId
            ? { ...chat.peer, online, last_seen: lastSeen }
            : chat.peer;
        const members = chat.members.map((m) =>
          m.user_id === userId ? { ...m, online, last_seen: lastSeen } : m
        );
        return { ...chat, peer, members };
      }),
    }));
  },

  updateChatRoomSummary: (chatId, summary) => {
    set((state) => ({
      chats: state.chats.map((c) => (c.id === chatId ? { ...c, active_call: summary } : c)),
    }));
  },

  markChatReadLocally: (chatId) => {
    const me = get().user?.id;
    set((state) => ({
      chats: state.chats.map((c) => (c.id === chatId ? { ...c, unread_count: 0 } : c)),
      messagesByChat: {
        ...state.messagesByChat,
        [chatId]: (state.messagesByChat[chatId] || []).map((m) =>
          m.sender_id !== me ? { ...m, status: 'read' } : m
        ),
      },
    }));
  },

  setShowInfoPanel: (show) => set({ showInfoPanel: show }),
  setActiveCommentsMessageId: (messageId) =>
    set({ activeCommentsMessageId: messageId, showInfoPanel: messageId ? true : get().showInfoPanel }),

  setDirectCall: (patch) =>
    set((state) => ({ directCall: { ...state.directCall, ...patch } })),
  resetDirectCall: () => set({ directCall: initialDirectCall }),

  setRoomCall: (patch) =>
    set((state) => ({ roomCall: { ...state.roomCall, ...patch } })),

  upsertRoomParticipant: (participant) =>
    set((state) => {
      const list = state.roomCall.participants;
      const idx = list.findIndex((p) => p.socketId === participant.socketId);
      const next = [...list];
      if (idx >= 0) next[idx] = participant;
      else next.push(participant);
      return { roomCall: { ...state.roomCall, participants: next } };
    }),

  removeRoomParticipant: (socketId) =>
    set((state) => ({
      roomCall: {
        ...state.roomCall,
        participants: state.roomCall.participants.filter((p) => p.socketId !== socketId),
      },
    })),

  resetRoomCall: () => set({ roomCall: initialRoomCall }),
}));
