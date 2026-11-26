import React, { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { apiFetch, getStoredToken } from './api/http';
import { getCachedChats } from './db/localDb';
import { useSocketSync } from './hooks/useSocketSync';
import { useAppStore } from './store/useAppStore';
import type { Chat, User } from './types';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar } from './components/Sidebar';
import { ChatWindow } from './components/ChatWindow';
import { InfoPanel } from './components/InfoPanel';
import { DirectCallOverlay } from './components/DirectCallOverlay';
import { RoomCallOverlay } from './components/RoomCallOverlay';

export const App: React.FC = () => {
  const user = useAppStore((s) => s.user);
  const setAuth = useAppStore((s) => s.setAuth);
  const chats = useAppStore((s) => s.chats);
  const setChats = useAppStore((s) => s.setChats);
  const activeChatId = useAppStore((s) => s.activeChatId);
  const showInfoPanel = useAppStore((s) => s.showInfoPanel);

  const [booting, setBooting] = useState(true);

  useSocketSync();

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }

    apiFetch<{ user: User }>('/auth/me')
      .then((res) => {
        setAuth(res.user, token);
      })
      .catch(() => {
        setAuth(null, null);
      })
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    getCachedChats()
      .then((cached) => {
        if (cached.length > 0 && useAppStore.getState().chats.length === 0) {
          setChats(cached);
        }
      })
      .catch(() => {});

    apiFetch<{ chats: Chat[] }>('/chats')
      .then((res) => setChats(res.chats))
      .catch(() => {});
  }, [user?.id]);

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 text-sm">
        Загрузка Pulse Messenger...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const activeChat = chats.find((c) => c.id === activeChatId) || null;

  return (
    <div className="h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 flex">
      {/* Left column: Chat list */}
      <div className={`${activeChat ? 'hidden md:flex' : 'flex'} w-full md:w-auto h-full`}>
        <Sidebar />
      </div>

      {/* Center column: Active chat */}
      <div className={`${activeChat ? 'flex' : 'hidden md:flex'} flex-1 h-full min-w-0`}>
        {activeChat ? (
          <ChatWindow chat={activeChat} />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-slate-950/60">
            <div className="w-16 h-16 rounded-2xl bg-indigo-600/15 border border-indigo-500/20 flex items-center justify-center mb-4">
              <MessageSquare className="w-8 h-8 text-indigo-400" />
            </div>
            <h2 className="text-lg font-semibold text-white">Выберите чат для общения</h2>
            <p className="text-sm text-slate-400 mt-1 max-w-sm">
              Начните личный диалог, создайте группу с видеочатом или запустите прямой эфир в канале.
            </p>
          </div>
        )}
      </div>

      {/* Right column: Info & Channel Comments */}
      {activeChat && showInfoPanel && (
        <div className="fixed inset-0 z-30 md:static md:z-auto flex">
          <InfoPanel chat={activeChat} />
        </div>
      )}

      {/* WebRTC Call Overlays */}
      <DirectCallOverlay />
      <RoomCallOverlay />
    </div>
  );
};

export default App;
