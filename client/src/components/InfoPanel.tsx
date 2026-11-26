import React, { useEffect, useState } from 'react';
import {
  X,
  Copy,
  Check,
  UserPlus,
  Shield,
  Crown,
  MessageCircle,
  Send,
  ArrowLeft,
} from 'lucide-react';
import { apiFetch } from '../api/http';
import { useAppStore } from '../store/useAppStore';
import type { ChannelComment, Chat, Message, User } from '../types';
import { Avatar } from './Avatar';
import { formatLastSeen, formatTime } from '../utils/audio';

const EMPTY_MESSAGES: Message[] = [];

interface InfoPanelProps {
  chat: Chat;
}

export const InfoPanel: React.FC<InfoPanelProps> = ({ chat }) => {
  const user = useAppStore((s) => s.user);
  const setShowInfoPanel = useAppStore((s) => s.setShowInfoPanel);
  const upsertChat = useAppStore((s) => s.upsertChat);
  const activeCommentsMessageId = useAppStore((s) => s.activeCommentsMessageId);
  const setActiveCommentsMessageId = useAppStore((s) => s.setActiveCommentsMessageId);
  const messages = useAppStore((s) => s.messagesByChat[chat.id] ?? EMPTY_MESSAGES);

  const [copied, setCopied] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);

  const [comments, setComments] = useState<ChannelComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [loadingComments, setLoadingComments] = useState(false);

  const isAdmin = chat.my_role === 'owner' || chat.my_role === 'admin';
  const isOwner = chat.my_role === 'owner';

  useEffect(() => {
    if (!addingMember) return;
    apiFetch<{ users: User[] }>(`/users/search?q=${encodeURIComponent(searchQuery)}`)
      .then((res) => {
        const existingIds = new Set(chat.members.map((m) => m.user_id));
        setSearchResults(res.users.filter((u) => !existingIds.has(u.id)));
      })
      .catch(() => {});
  }, [addingMember, searchQuery, chat.members]);

  useEffect(() => {
    if (!activeCommentsMessageId) return;
    setLoadingComments(true);
    apiFetch<{ comments: ChannelComment[] }>(`/messages/${activeCommentsMessageId}/comments`)
      .then((res) => setComments(res.comments))
      .catch(() => {})
      .finally(() => setLoadingComments(false));
  }, [activeCommentsMessageId]);

  // Listen for live comments via messages count change or refetch
  const commentedPost = activeCommentsMessageId
    ? messages.find((m) => m.id === activeCommentsMessageId)
    : null;

  useEffect(() => {
    if (!activeCommentsMessageId) return;
    apiFetch<{ comments: ChannelComment[] }>(`/messages/${activeCommentsMessageId}/comments`)
      .then((res) => setComments(res.comments))
      .catch(() => {});
  }, [commentedPost?.comments_count, activeCommentsMessageId]);

  const copyInvite = () => {
    if (!chat.invite_code) return;
    navigator.clipboard.writeText(chat.invite_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const addMember = async (targetUserId: string) => {
    try {
      const res = await apiFetch<{ chat: Chat }>(`/chats/${chat.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ userId: targetUserId }),
      });
      upsertChat(res.chat);
      setAddingMember(false);
      setSearchQuery('');
    } catch {
      // ignore
    }
  };

  const toggleAdminRole = async (memberId: string, currentRole: string) => {
    const nextRole = currentRole === 'admin' ? 'member' : 'admin';
    try {
      const res = await apiFetch<{ chat: Chat }>(`/chats/${chat.id}/members/${memberId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      upsertChat(res.chat);
    } catch {
      // ignore
    }
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommentsMessageId || !commentText.trim()) return;
    const content = commentText.trim();
    setCommentText('');
    try {
      const res = await apiFetch<{ comment: ChannelComment }>(
        `/messages/${activeCommentsMessageId}/comments`,
        {
          method: 'POST',
          body: JSON.stringify({ content }),
        }
      );
      setComments((prev) =>
        prev.some((c) => c.id === res.comment.id) ? prev : [...prev, res.comment]
      );
    } catch {
      // ignore
    }
  };

  if (activeCommentsMessageId && commentedPost) {
    return (
      <aside className="w-full md:w-80 lg:w-88 shrink-0 border-l border-slate-800/80 bg-slate-900/70 flex flex-col h-full">
        <div className="p-4 border-b border-slate-800/80 flex items-center justify-between">
          <button
            onClick={() => setActiveCommentsMessageId(null)}
            className="flex items-center gap-2 text-sm font-semibold text-white hover:text-indigo-400 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Комментарии</span>
          </button>
          <button
            onClick={() => setShowInfoPanel(false)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3 border-b border-slate-800/80 bg-slate-800/30">
          <div className="flex items-center gap-1.5 text-xs text-indigo-400 mb-1">
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Пост канала</span>
          </div>
          <p className="text-xs text-slate-300 line-clamp-3">
            {commentedPost.content || (commentedPost.media_url ? 'Медиа-пост' : '')}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {loadingComments ? (
            <p className="text-xs text-slate-500 text-center py-6">Загрузка комментариев...</p>
          ) : comments.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">Пока нет комментариев. Будьте первым!</p>
          ) : (
            comments.map((c) => (
              <div key={c.id} className="flex items-start gap-2.5">
                <Avatar name={c.display_name} color={c.avatar_color} size="sm" />
                <div className="flex-1 min-w-0 bg-slate-800/70 rounded-xl px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white truncate">{c.display_name}</span>
                    <span className="text-[10px] text-slate-500">{formatTime(c.created_at)}</span>
                  </div>
                  <p className="text-xs text-slate-200 mt-0.5 break-words">{c.content}</p>
                </div>
              </div>
            ))
          )}
        </div>

        <form onSubmit={submitComment} className="p-3 border-t border-slate-800/80 flex gap-2">
          <input
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Написать комментарий..."
            className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={!commentText.trim()}
            className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </aside>
    );
  }

  return (
    <aside className="w-full md:w-80 lg:w-88 shrink-0 border-l border-slate-800/80 bg-slate-900/70 flex flex-col h-full">
      <div className="p-4 border-b border-slate-800/80 flex items-center justify-between">
        <span className="font-semibold text-sm text-white">Информация</span>
        <button
          onClick={() => setShowInfoPanel(false)}
          className="text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        <div className="flex flex-col items-center text-center">
          <Avatar
            name={chat.title}
            color={chat.avatar_color}
            size="xl"
            online={chat.type === 'direct' ? chat.peer?.online : undefined}
            isGroup={chat.type === 'group'}
            isChannel={chat.type === 'channel'}
          />
          <h3 className="mt-3 text-base font-bold text-white">{chat.title}</h3>
          {chat.type === 'direct' && chat.peer && (
            <p className="text-xs text-slate-400 mt-0.5">
              @{chat.peer.username} • {chat.peer.online ? 'в сети' : formatLastSeen(chat.peer.last_seen)}
            </p>
          )}
          {chat.type !== 'direct' && (
            <p className="text-xs text-slate-400 mt-0.5">
              {chat.type === 'channel' ? 'Канал' : 'Группа'} • {chat.members.length} участн.
            </p>
          )}
          {chat.description && (
            <p className="text-xs text-slate-300 mt-3 bg-slate-800/60 rounded-xl p-3 w-full text-left">
              {chat.description}
            </p>
          )}
        </div>

        {chat.type !== 'direct' && chat.invite_code && (
          <div className="bg-slate-800/60 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] font-medium text-slate-400 mb-1.5">Код приглашения</div>
            <div className="flex items-center justify-between gap-2">
              <code className="text-xs text-indigo-300 font-mono bg-slate-900 px-2.5 py-1.5 rounded-lg flex-1 truncate">
                {chat.invite_code}
              </code>
              <button
                onClick={copyInvite}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 text-xs flex items-center gap-1 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Скопировано' : 'Копия'}</span>
              </button>
            </div>
          </div>
        )}

        {chat.type !== 'direct' && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Участники ({chat.members.length})
              </span>
              {isAdmin && (
                <button
                  onClick={() => setAddingMember((v) => !v)}
                  className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Добавить</span>
                </button>
              )}
            </div>

            {addingMember && (
              <div className="mb-3 bg-slate-800/80 border border-slate-700 rounded-xl p-2.5 space-y-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск пользователя..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
                />
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {searchResults.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => addMember(u.id)}
                      className="w-full flex items-center gap-2 p-1.5 rounded-lg hover:bg-slate-700/60 text-left cursor-pointer"
                    >
                      <Avatar name={u.display_name} color={u.avatar_color} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">{u.display_name}</div>
                        <div className="text-[10px] text-slate-400">@{u.username}</div>
                      </div>
                    </button>
                  ))}
                  {searchResults.length === 0 && (
                    <div className="text-[11px] text-slate-500 text-center py-2">Никого не найдено</div>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {chat.members.map((m) => (
                <div
                  key={m.user_id}
                  className="flex items-center justify-between p-2 rounded-xl bg-slate-800/40"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={m.display_name} color={m.avatar_color} size="sm" online={m.online} />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">
                        {m.display_name} {m.user_id === user?.id && '(Вы)'}
                      </div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-1">
                        {m.role === 'owner' && (
                          <span className="text-amber-400 flex items-center gap-0.5">
                            <Crown className="w-2.5 h-2.5" /> Владелец
                          </span>
                        )}
                        {m.role === 'admin' && (
                          <span className="text-indigo-400 flex items-center gap-0.5">
                            <Shield className="w-2.5 h-2.5" /> Админ
                          </span>
                        )}
                        {m.role === 'member' && <span>Участник</span>}
                      </div>
                    </div>
                  </div>
                  {isOwner && m.role !== 'owner' && (
                    <button
                      onClick={() => toggleAdminRole(m.user_id, m.role)}
                      className="text-[10px] px-2 py-1 rounded-lg bg-slate-700/70 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    >
                      {m.role === 'admin' ? 'Снять' : 'В админы'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
