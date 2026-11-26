import React, { useState } from 'react';
import {
  LogOut,
  MessageSquarePlus,
  Users,
  Radio,
  Link2,
  Search,
  Video,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { Avatar } from './Avatar';
import { formatTime } from '../utils/audio';
import { CreateChatModal } from './Modals';

export const Sidebar: React.FC = () => {
  const user = useAppStore((s) => s.user);
  const chats = useAppStore((s) => s.chats);
  const activeChatId = useAppStore((s) => s.activeChatId);
  const setActiveChatId = useAppStore((s) => s.setActiveChatId);
  const logout = useAppStore((s) => s.logout);
  const typingByChat = useAppStore((s) => s.typingByChat);

  const [search, setSearch] = useState('');
  const [modalType, setModalType] = useState<'direct' | 'group' | 'channel' | 'invite' | null>(null);

  const filteredChats = chats.filter((c) => c.title.toLowerCase().includes(search.toLowerCase()));

  return (
    <aside className="w-full md:w-80 lg:w-84 shrink-0 border-r border-slate-800/80 bg-slate-900/60 flex flex-col h-full">
      {/* User header */}
      <div className="p-4 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar name={user?.display_name || ''} color={user?.avatar_color} size="md" online />
          <div className="min-w-0">
            <div className="font-semibold text-sm text-white truncate">{user?.display_name}</div>
            <div className="text-xs text-slate-400 truncate">@{user?.username}</div>
          </div>
        </div>
        <button
          onClick={logout}
          title="Выйти"
          className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>

      {/* Action buttons */}
      <div className="px-3 pt-3 pb-2 grid grid-cols-4 gap-1.5">
        <button
          onClick={() => setModalType('direct')}
          title="Личный чат"
          className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white transition text-[11px] cursor-pointer"
        >
          <MessageSquarePlus className="w-4 h-4 text-indigo-400" />
          <span>Чат</span>
        </button>
        <button
          onClick={() => setModalType('group')}
          title="Создать группу"
          className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white transition text-[11px] cursor-pointer"
        >
          <Users className="w-4 h-4 text-emerald-400" />
          <span>Группа</span>
        </button>
        <button
          onClick={() => setModalType('channel')}
          title="Создать канал"
          className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white transition text-[11px] cursor-pointer"
        >
          <Radio className="w-4 h-4 text-rose-400" />
          <span>Канал</span>
        </button>
        <button
          onClick={() => setModalType('invite')}
          title="Вступить по коду"
          className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white transition text-[11px] cursor-pointer"
        >
          <Link2 className="w-4 h-4 text-amber-400" />
          <span>Код</span>
        </button>
      </div>

      {/* Search */}
      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск чатов..."
            className="w-full bg-slate-800/60 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Chat list */}
      <div className="flex-1 overflow-y-auto px-2 space-y-0.5 pb-4">
        {filteredChats.length === 0 ? (
          <div className="text-center py-12 px-4">
            <p className="text-sm text-slate-400">Чатов пока нет</p>
            <p className="text-xs text-slate-500 mt-1">Нажмите «Чат», «Группа» или «Канал» выше</p>
          </div>
        ) : (
          filteredChats.map((chat) => {
            const active = chat.id === activeChatId;
            const typingNames = Object.values(typingByChat[chat.id] || {});
            const lastMsg = chat.last_message;
            let preview = 'Нет сообщений';
            if (typingNames.length > 0) {
              preview = `${typingNames[0]} печатает...`;
            } else if (lastMsg) {
              if (lastMsg.is_deleted) preview = 'Сообщение удалено';
              else if (lastMsg.type === 'image') preview = '📷 Изображение';
              else if (lastMsg.type === 'voice') preview = '🎤 Голосовое сообщение';
              else preview = lastMsg.content;
            }

            return (
              <button
                key={chat.id}
                onClick={() => setActiveChatId(chat.id)}
                className={`w-full flex items-center gap-3 p-2.5 rounded-xl transition text-left cursor-pointer ${
                  active ? 'bg-indigo-600/20 border border-indigo-500/30' : 'hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <Avatar
                  name={chat.title}
                  color={chat.avatar_color}
                  size="lg"
                  online={chat.type === 'direct' ? chat.peer?.online : undefined}
                  isGroup={chat.type === 'group'}
                  isChannel={chat.type === 'channel'}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm text-white truncate">{chat.title}</span>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {lastMsg ? formatTime(lastMsg.created_at) : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <span
                      className={`text-xs truncate ${
                        typingNames.length > 0 ? 'text-indigo-400 font-medium' : 'text-slate-400'
                      }`}
                    >
                      {preview}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {chat.active_call && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-medium">
                          <Video className="w-2.5 h-2.5" />
                          {chat.active_call.participantCount}
                        </span>
                      )}
                      {chat.unread_count > 0 && (
                        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center">
                          {chat.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      <CreateChatModal type={modalType} onClose={() => setModalType(null)} />
    </aside>
  );
};
