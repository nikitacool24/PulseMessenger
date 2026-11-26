import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  Video,
  Info,
  Pin,
  Send,
  Image as ImageIcon,
  Mic,
  Square,
  X,
  Reply,
  Edit3,
  Trash2,
  Check,
  CheckCheck,
  Eye,
  MessageCircle,
  Radio,
  Smile,
  ArrowLeft,
} from 'lucide-react';
import { apiFetch, uploadFile } from '../api/http';
import { getSocket } from '../api/socket';
import { getCachedMessages } from '../db/localDb';
import { useAppStore } from '../store/useAppStore';
import type { Chat, Message } from '../types';
import { Avatar } from './Avatar';
import { formatDurationSec, formatLastSeen, formatTime } from '../utils/audio';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🔥', '😮', '👏'];
const EMPTY_MESSAGES: Message[] = [];
const EMPTY_TYPING: Record<string, string> = {};

interface ChatWindowProps {
  chat: Chat;
}

export const ChatWindow: React.FC<ChatWindowProps> = ({ chat }) => {
  const user = useAppStore((s) => s.user)!;
  const messages = useAppStore((s) => s.messagesByChat[chat.id] ?? EMPTY_MESSAGES);
  const setMessages = useAppStore((s) => s.setMessages);
  const typingMap = useAppStore((s) => s.typingByChat[chat.id] ?? EMPTY_TYPING);
  const showInfoPanel = useAppStore((s) => s.showInfoPanel);
  const setShowInfoPanel = useAppStore((s) => s.setShowInfoPanel);
  const setActiveChatId = useAppStore((s) => s.setActiveChatId);
  const markChatReadLocally = useAppStore((s) => s.markChatReadLocally);
  const setActiveCommentsMessageId = useAppStore((s) => s.setActiveCommentsMessageId);
  const setDirectCall = useAppStore((s) => s.setDirectCall);
  const setRoomCall = useAppStore((s) => s.setRoomCall);
  const directCall = useAppStore((s) => s.directCall);
  const roomCall = useAppStore((s) => s.roomCall);

  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [emojiMenuFor, setEmojiMenuFor] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Voice recording
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const isAdmin = chat.my_role === 'owner' || chat.my_role === 'admin';
  const canPost = chat.type !== 'channel' || isAdmin;

  // Hydrate from IndexedDB first, then fetch latest from server
  useEffect(() => {
    let active = true;
    getCachedMessages(chat.id)
      .then((cached) => {
        if (active && cached.length > 0) {
          setMessages(chat.id, cached);
        }
      })
      .catch(() => {});

    apiFetch<{ messages: Message[] }>(`/chats/${chat.id}/messages`)
      .then((res) => {
        if (active) {
          setMessages(chat.id, res.messages);
          markChatReadLocally(chat.id);
          getSocket()?.emit('chat:read', { chatId: chat.id });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [chat.id]);

  // Track channel post views
  useEffect(() => {
    if (chat.type !== 'channel') return;
    const socket = getSocket();
    if (!socket) return;
    for (const m of messages) {
      if (m.type !== 'system' && m.sender_id !== user.id) {
        socket.emit('message:view', { messageId: m.id });
      }
    }
  }, [chat.id, chat.type, messages.length]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, chat.id]);

  const handleTextChange = (val: string) => {
    setText(val);
    const socket = getSocket();
    if (socket) {
      socket.emit('typing:start', { chatId: chat.id });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => {
        socket.emit('typing:stop', { chatId: chat.id });
      }, 1800);
    }

    if (chat.type === 'group') {
      const match = val.match(/@([a-zA-Z0-9_]*)$/);
      setMentionQuery(match ? match[1].toLowerCase() : null);
    } else {
      setMentionQuery(null);
    }
  };

  const insertMention = (username: string) => {
    setText((prev) => prev.replace(/@([a-zA-Z0-9_]*)$/, `@${username} `));
    setMentionQuery(null);
  };

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    const socket = getSocket();
    if (!socket) return;

    socket.emit('typing:stop', { chatId: chat.id });

    if (editingMsg) {
      socket.emit('message:edit', { messageId: editingMsg.id, content: trimmed });
      setEditingMsg(null);
      setText('');
      return;
    }

    socket.emit('message:send', {
      chatId: chat.id,
      type: 'text',
      content: trimmed,
      replyToId: replyTo?.id || null,
    });
    setText('');
    setReplyTo(null);
    setMentionQuery(null);
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadFile(file);
      getSocket()?.emit('message:send', {
        chatId: chat.id,
        type: 'image',
        content: '',
        mediaUrl: uploaded.url,
        replyToId: replyTo?.id || null,
      });
      setReplyTo(null);
    } catch {
      // ignore
    }
  };

  const startVoiceRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecordSec(0);
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSec(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 300);
    } catch {
      alert('Нет доступа к микрофону');
    }
  };

  const stopAndSendVoice = (send: boolean) => {
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;

    const duration = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
    recorder.onstop = async () => {
      recorder.stream.getTracks().forEach((t) => t.stop());
      if (!send) return;
      const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
      if (blob.size < 100) return;
      try {
        const uploaded = await uploadFile(blob, 'voice.webm');
        getSocket()?.emit('message:send', {
          chatId: chat.id,
          type: 'voice',
          content: '',
          mediaUrl: uploaded.url,
          mediaDuration: duration,
          replyToId: replyTo?.id || null,
        });
        setReplyTo(null);
      } catch {
        // ignore
      }
    };
    recorder.stop();
    setRecording(false);
    setRecordSec(0);
  };

  const startDirectCall = (isVideo: boolean) => {
    if (!chat.peer || directCall.status !== 'idle') return;
    const socket = getSocket();
    if (!socket) return;

    socket.emit(
      'call:direct:start',
      { chatId: chat.id, targetUserId: chat.peer.id, isVideo },
      (res: { ok: boolean; callId?: string }) => {
        if (res?.ok && res.callId) {
          setDirectCall({
            status: 'outgoing',
            callId: res.callId,
            chatId: chat.id,
            peer: chat.peer!,
            isVideo,
            startedAt: null,
            minimized: false,
          });
        }
      }
    );
  };

  const joinOrStartRoom = () => {
    if (roomCall.status === 'joined' && roomCall.chatId === chat.id) {
      setRoomCall({ minimized: false });
      return;
    }
    setRoomCall({
      status: 'joined',
      chatId: chat.id,
      mode: chat.type === 'channel' ? 'broadcast' : 'group',
      minimized: false,
    });
  };

  const togglePin = async (messageId: string | null) => {
    try {
      await apiFetch(`/chats/${chat.id}/pin`, {
        method: 'POST',
        body: JSON.stringify({ messageId }),
      });
    } catch {
      // ignore
    }
  };

  const renderContentWithMentions = (content: string) => {
    const parts = content.split(/(@[a-zA-Z0-9_]+)/g);
    return parts.map((part, idx) =>
      part.startsWith('@') ? (
        <span key={idx} className="text-indigo-300 font-semibold bg-indigo-500/20 px-1 rounded">
          {part}
        </span>
      ) : (
        <React.Fragment key={idx}>{part}</React.Fragment>
      )
    );
  };

  const typingNames = Object.values(typingMap);
  const mentionCandidates =
    mentionQuery !== null
      ? chat.members.filter(
          (m) =>
            m.user_id !== user.id &&
            (m.username.toLowerCase().includes(mentionQuery) ||
              m.display_name.toLowerCase().includes(mentionQuery))
        )
      : [];

  return (
    <main className="flex-1 flex flex-col h-full min-w-0 bg-slate-950/70 relative">
      {/* Chat Header */}
      <header className="h-16 px-4 border-b border-slate-800/80 bg-slate-900/50 backdrop-blur flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setActiveChatId(null)}
            className="md:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <Avatar
            name={chat.title}
            color={chat.avatar_color}
            size="md"
            online={chat.type === 'direct' ? chat.peer?.online : undefined}
            isGroup={chat.type === 'group'}
            isChannel={chat.type === 'channel'}
          />
          <div className="min-w-0">
            <h2 className="font-semibold text-sm text-white truncate">{chat.title}</h2>
            <p className="text-xs text-slate-400 truncate">
              {typingNames.length > 0 ? (
                <span className="text-indigo-400">{typingNames.join(', ')} печатает...</span>
              ) : chat.type === 'direct' && chat.peer ? (
                chat.peer.online ? (
                  <span className="text-emerald-400">в сети</span>
                ) : (
                  formatLastSeen(chat.peer.last_seen)
                )
              ) : (
                `${chat.members.length} участн.`
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {chat.type === 'direct' && (
            <>
              <button
                onClick={() => startDirectCall(false)}
                disabled={directCall.status !== 'idle'}
                title="Аудиозвонок"
                className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition cursor-pointer"
              >
                <Phone className="w-5 h-5" />
              </button>
              <button
                onClick={() => startDirectCall(true)}
                disabled={directCall.status !== 'idle'}
                title="Видеозвонок"
                className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition cursor-pointer"
              >
                <Video className="w-5 h-5" />
              </button>
            </>
          )}

          {chat.type === 'group' && (
            <button
              onClick={joinOrStartRoom}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 text-xs font-medium transition cursor-pointer"
            >
              <Video className="w-4 h-4" />
              <span className="hidden sm:inline">
                {chat.active_call ? 'Присоединиться' : 'Видеочат'}
              </span>
            </button>
          )}

          {chat.type === 'channel' && (isAdmin || chat.active_call) && (
            <button
              onClick={joinOrStartRoom}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 text-xs font-medium transition cursor-pointer"
            >
              <Radio className="w-4 h-4" />
              <span className="hidden sm:inline">
                {chat.active_call ? 'Смотреть эфир' : 'Начать эфир'}
              </span>
            </button>
          )}

          <button
            onClick={() => setShowInfoPanel(!showInfoPanel)}
            title="Информация о чате"
            className={`p-2 rounded-xl transition cursor-pointer ${
              showInfoPanel
                ? 'bg-indigo-600/20 text-indigo-400'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            <Info className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Active Room Call Banner */}
      {chat.active_call && (
        <div className="px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/25 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-medium">
              {chat.type === 'channel' ? 'Идет прямой эфир' : 'Идет видеочат'} •{' '}
              {chat.active_call.participantCount} участн.
            </span>
          </div>
          <button
            onClick={joinOrStartRoom}
            className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
          >
            {roomCall.chatId === chat.id ? 'Открыть' : 'Присоединиться'}
          </button>
        </div>
      )}

      {/* Pinned Message */}
      {chat.pinned_message && !chat.pinned_message.is_deleted && (
        <div className="px-4 py-2 bg-slate-900/80 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Pin className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-indigo-400">Закрепленное сообщение</div>
              <div className="text-xs text-slate-300 truncate">{chat.pinned_message.content}</div>
            </div>
          </div>
          {(chat.type === 'direct' || isAdmin) && (
            <button
              onClick={() => togglePin(null)}
              className="text-slate-500 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Message List */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {messages.map((msg) => {
          if (msg.type === 'system') {
            return (
              <div key={msg.id} className="flex justify-center my-2">
                <span className="text-[11px] text-slate-400 bg-slate-800/70 px-3 py-1 rounded-full">
                  {msg.content}
                </span>
              </div>
            );
          }

          const isMine = msg.sender_id === user.id;

          return (
            <div
              key={msg.id}
              className={`group flex gap-2.5 ${isMine && chat.type !== 'channel' ? 'justify-end' : 'justify-start'}`}
            >
              {(!isMine || chat.type === 'channel') && chat.type !== 'direct' && (
                <Avatar
                  name={msg.sender_name || '?'}
                  color={msg.sender_avatar_color}
                  size="sm"
                />
              )}

              <div className={`max-w-[78%] sm:max-w-[65%] relative`}>
                <div
                  className={`rounded-2xl px-3.5 py-2.5 shadow-sm ${
                    isMine && chat.type !== 'channel'
                      ? 'bg-indigo-600 text-white rounded-br-sm'
                      : 'bg-slate-800/90 text-slate-100 rounded-bl-sm border border-slate-700/60'
                  }`}
                >
                  {chat.type !== 'direct' && (!isMine || chat.type === 'channel') && (
                    <div className="text-[11px] font-semibold text-indigo-300 mb-0.5">
                      {msg.sender_name}
                    </div>
                  )}

                  {msg.reply_preview && (
                    <div className="mb-1.5 pl-2.5 border-l-2 border-indigo-300/70 bg-black/15 rounded-r-lg py-1 pr-2 text-xs">
                      <div className="font-semibold text-indigo-200">{msg.reply_preview.sender_name}</div>
                      <div className="text-slate-200/80 truncate">{msg.reply_preview.content || 'Медиа'}</div>
                    </div>
                  )}

                  {msg.is_deleted ? (
                    <p className="text-xs italic opacity-60">Сообщение удалено</p>
                  ) : (
                    <>
                      {msg.type === 'image' && msg.media_url && (
                        <a href={msg.media_url} target="_blank" rel="noreferrer" className="block mb-1.5">
                          <img
                            src={msg.media_url}
                            alt="Вложение"
                            className="rounded-xl max-h-72 object-cover border border-white/10"
                          />
                        </a>
                      )}
                      {msg.type === 'voice' && msg.media_url && (
                        <div className="flex items-center gap-2 py-1">
                          <audio controls src={msg.media_url} className="h-8 max-w-[230px]" />
                          {msg.media_duration && (
                            <span className="text-[10px] opacity-75">
                              {formatDurationSec(msg.media_duration)}
                            </span>
                          )}
                        </div>
                      )}
                      {msg.content && (
                        <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                          {renderContentWithMentions(msg.content)}
                        </p>
                      )}
                    </>
                  )}

                  {/* Footer meta */}
                  <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] opacity-70">
                    {chat.type === 'channel' && (
                      <span className="flex items-center gap-0.5 mr-1">
                        <Eye className="w-3 h-3" /> {msg.views_count}
                      </span>
                    )}
                    {msg.is_edited && <span>ред.</span>}
                    <span>{formatTime(msg.created_at)}</span>
                    {isMine && chat.type !== 'channel' && (
                      <span>
                        {msg.status === 'read' ? (
                          <CheckCheck className="w-3.5 h-3.5 text-sky-300" />
                        ) : msg.status === 'delivered' ? (
                          <CheckCheck className="w-3.5 h-3.5" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </span>
                    )}
                  </div>
                </div>

                {/* Reactions */}
                {msg.reactions.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {msg.reactions.map((r) => {
                      const reacted = r.userIds.includes(user.id);
                      return (
                        <button
                          key={r.emoji}
                          onClick={() =>
                            getSocket()?.emit('message:react', { messageId: msg.id, emoji: r.emoji })
                          }
                          className={`px-2 py-0.5 rounded-full text-xs flex items-center gap-1 border transition cursor-pointer ${
                            reacted
                              ? 'bg-indigo-600/30 border-indigo-500/60 text-white'
                              : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          <span>{r.emoji}</span>
                          <span className="text-[10px]">{r.count}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Channel Comments button */}
                {chat.type === 'channel' && !msg.is_deleted && (
                  <button
                    onClick={() => setActiveCommentsMessageId(msg.id)}
                    className="mt-1.5 flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>
                      {msg.comments_count ? `${msg.comments_count} комментар.` : 'Комментировать'}
                    </span>
                  </button>
                )}

                {/* Hover Action Bar */}
                {!msg.is_deleted && (
                  <div
                    className={`hidden group-hover:flex items-center gap-0.5 absolute -top-7 ${
                      isMine && chat.type !== 'channel' ? 'right-0' : 'left-0'
                    } bg-slate-900 border border-slate-700 rounded-lg px-1 py-0.5 shadow-lg z-10`}
                  >
                    <button
                      onClick={() => setEmojiMenuFor(emojiMenuFor === msg.id ? null : msg.id)}
                      className="p-1 text-slate-400 hover:text-amber-400 cursor-pointer"
                      title="Реакция"
                    >
                      <Smile className="w-3.5 h-3.5" />
                    </button>
                    {canPost && (
                      <button
                        onClick={() => setReplyTo(msg)}
                        className="p-1 text-slate-400 hover:text-white cursor-pointer"
                        title="Ответить"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(chat.type === 'direct' || isAdmin) && (
                      <button
                        onClick={() => togglePin(msg.id)}
                        className="p-1 text-slate-400 hover:text-indigo-400 cursor-pointer"
                        title="Закрепить"
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isMine && msg.type === 'text' && (
                      <button
                        onClick={() => {
                          setEditingMsg(msg);
                          setText(msg.content);
                        }}
                        className="p-1 text-slate-400 hover:text-sky-400 cursor-pointer"
                        title="Редактировать"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(isMine || isAdmin) && (
                      <button
                        onClick={() => getSocket()?.emit('message:delete', { messageId: msg.id })}
                        className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                        title="Удалить"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {emojiMenuFor === msg.id && (
                  <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-full px-2 py-1 mt-1 shadow-xl w-fit">
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        onClick={() => {
                          getSocket()?.emit('message:react', { messageId: msg.id, emoji: em });
                          setEmojiMenuFor(null);
                        }}
                        className="hover:scale-125 transition text-sm cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      {canPost ? (
        <div className="p-3 border-t border-slate-800/80 bg-slate-900/50 relative shrink-0">
          {/* Mention autocomplete */}
          {mentionCandidates.length > 0 && (
            <div className="absolute bottom-full left-4 mb-2 w-60 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden z-20">
              {mentionCandidates.slice(0, 5).map((m) => (
                <button
                  key={m.user_id}
                  onClick={() => insertMention(m.username)}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-800 text-left text-xs cursor-pointer"
                >
                  <Avatar name={m.display_name} color={m.avatar_color} size="sm" />
                  <div>
                    <div className="font-medium text-white">{m.display_name}</div>
                    <div className="text-slate-400">@{m.username}</div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {(replyTo || editingMsg) && (
            <div className="mb-2 px-3 py-1.5 bg-slate-800/80 rounded-xl flex items-center justify-between text-xs border-l-2 border-indigo-500">
              <div className="min-w-0">
                <div className="font-semibold text-indigo-400">
                  {editingMsg ? 'Редактирование' : `Ответ для ${replyTo?.sender_name}`}
                </div>
                <div className="text-slate-300 truncate">
                  {editingMsg ? editingMsg.content : replyTo?.content || 'Медиа'}
                </div>
              </div>
              <button
                onClick={() => {
                  setReplyTo(null);
                  setEditingMsg(null);
                  if (editingMsg) setText('');
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {recording ? (
            <div className="flex items-center justify-between bg-slate-800 rounded-xl px-4 py-2.5">
              <div className="flex items-center gap-2.5 text-rose-400 text-sm font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                <span>Запись голосового • {formatDurationSec(recordSec)}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => stopAndSendVoice(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs text-slate-200 cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  onClick={() => stopAndSendVoice(true)}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs text-white flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" /> Отправить
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSend} className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleImageSelect}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Прикрепить фото"
                className="p-2.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              >
                <ImageIcon className="w-5 h-5" />
              </button>

              <input
                type="text"
                value={text}
                onChange={(e) => handleTextChange(e.target.value)}
                placeholder={
                  chat.type === 'channel'
                    ? 'Написать пост в канал...'
                    : 'Написать сообщение...'
                }
                className="flex-1 bg-slate-800/80 border border-slate-700/80 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />

              {text.trim() ? (
                <button
                  type="submit"
                  className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white transition shadow-lg shadow-indigo-600/25 cursor-pointer"
                >
                  <Send className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startVoiceRecording}
                  title="Голосовое сообщение"
                  className="p-2.5 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer"
                >
                  <Mic className="w-5 h-5" />
                </button>
              )}
            </form>
          )}
        </div>
      ) : (
        <div className="p-3 border-t border-slate-800/80 bg-slate-900/50 text-center text-xs text-slate-500 shrink-0">
          В этом канале публиковать посты могут только администраторы
        </div>
      )}
    </main>
  );
};
