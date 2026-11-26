import React, { useEffect, useState } from 'react';
import { X, Search, Users, Radio, Link2, Check } from 'lucide-react';
import { apiFetch } from '../api/http';
import { useAppStore } from '../store/useAppStore';
import type { Chat, User } from '../types';
import { Avatar } from './Avatar';

interface ModalProps {
  type: 'direct' | 'group' | 'channel' | 'invite' | null;
  onClose: () => void;
}

export const CreateChatModal: React.FC<ModalProps> = ({ type, onClose }) => {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const upsertChat = useAppStore((s) => s.upsertChat);
  const setActiveChatId = useAppStore((s) => s.setActiveChatId);

  useEffect(() => {
    if (!type || type === 'invite') return;
    let active = true;
    apiFetch<{ users: User[] }>(`/users/search?q=${encodeURIComponent(query)}`)
      .then((res) => {
        if (active) setUsers(res.users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [query, type]);

  if (!type) return null;

  const toggleUser = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const startDirect = async (targetUserId: string) => {
    setLoading(true);
    setError('');
    try {
      const { chat } = await apiFetch<{ chat: Chat }>('/chats/direct', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      upsertChat(chat);
      setActiveChatId(chat.id);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const createGroupOrChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setLoading(true);
    setError('');
    try {
      const endpoint = type === 'group' ? '/chats/group' : '/chats/channel';
      const { chat } = await apiFetch<{ chat: Chat }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ title, description, memberIds: selectedIds }),
      });
      upsertChat(chat);
      setActiveChatId(chat.id);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const joinByInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = inviteCode.trim().split('/').pop() || '';
    if (!code) return;
    setLoading(true);
    setError('');
    try {
      const { chat } = await apiFetch<{ chat: Chat }>(`/chats/join/${encodeURIComponent(code)}`, {
        method: 'POST',
      });
      upsertChat(chat);
      setActiveChatId(chat.id);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2 font-semibold text-white">
            {type === 'direct' && <Search className="w-4 h-4 text-indigo-400" />}
            {type === 'group' && <Users className="w-4 h-4 text-indigo-400" />}
            {type === 'channel' && <Radio className="w-4 h-4 text-rose-400" />}
            {type === 'invite' && <Link2 className="w-4 h-4 text-emerald-400" />}
            <span>
              {type === 'direct' && 'Новый личный чат'}
              {type === 'group' && 'Создать группу'}
              {type === 'channel' && 'Создать канал'}
              {type === 'invite' && 'Вступить по инвайт-коду'}
            </span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          {type === 'invite' ? (
            <form onSubmit={joinByInvite} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Код приглашения или ссылка</label>
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Например: a1b2c3d4"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-500 text-white py-2.5 rounded-xl text-sm font-medium cursor-pointer"
              >
                {loading ? 'Подключение...' : 'Присоединиться'}
              </button>
            </form>
          ) : (
            <>
              {(type === 'group' || type === 'channel') && (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={type === 'group' ? 'Название группы' : 'Название канала'}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Описание (необязательно)"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск пользователей..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="max-h-60 overflow-y-auto space-y-1">
                {users.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">Пользователи не найдены</p>
                ) : (
                  users.map((u) => {
                    const selected = selectedIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        disabled={loading}
                        onClick={() => (type === 'direct' ? startDirect(u.id) : toggleUser(u.id))}
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl transition cursor-pointer ${
                          selected ? 'bg-indigo-600/20 border border-indigo-500/40' : 'hover:bg-slate-800/80'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <Avatar name={u.display_name} color={u.avatar_color} size="sm" online={u.online} />
                          <div className="text-left">
                            <div className="text-sm font-medium text-white">{u.display_name}</div>
                            <div className="text-xs text-slate-400">@{u.username}</div>
                          </div>
                        </div>
                        {type !== 'direct' && (
                          <div
                            className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                              selected ? 'bg-indigo-600 border-indigo-500 text-white' : 'border-slate-600'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3" />}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {(type === 'group' || type === 'channel') && (
                <button
                  type="button"
                  disabled={loading || !title.trim()}
                  onClick={createGroupOrChannel}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white py-2.5 rounded-xl text-sm font-medium cursor-pointer"
                >
                  {loading ? 'Создание...' : type === 'group' ? 'Создать группу' : 'Создать канал'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
