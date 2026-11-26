export type ChatType = 'direct' | 'group' | 'channel';
export type MemberRole = 'owner' | 'admin' | 'member';
export type MessageType = 'text' | 'image' | 'voice' | 'system';

export interface User {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  bio?: string;
  last_seen: number;
  online?: boolean;
}

export interface ChatMember {
  user_id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  role: MemberRole;
  online?: boolean;
  last_seen?: number;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
}

export interface MessageReplyPreview {
  id: string;
  sender_id: string;
  sender_name: string;
  type: MessageType;
  content: string;
}

export interface Message {
  id: string;
  chat_id: string;
  sender_id: string;
  sender_name?: string;
  sender_username?: string;
  sender_avatar_color?: string;
  type: MessageType;
  content: string;
  media_url?: string | null;
  media_duration?: number | null;
  reply_to_id?: string | null;
  reply_preview?: MessageReplyPreview | null;
  is_edited: boolean;
  is_deleted: boolean;
  views_count: number;
  comments_count?: number;
  reactions: ReactionSummary[];
  status?: 'sent' | 'delivered' | 'read';
  created_at: number;
  updated_at: number;
}

export interface ChannelComment {
  id: string;
  message_id: string;
  user_id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  content: string;
  created_at: number;
}

export interface Chat {
  id: string;
  type: ChatType;
  title: string;
  description?: string;
  avatar_color: string;
  invite_code?: string | null;
  owner_id?: string | null;
  pinned_message_id?: string | null;
  pinned_message?: Message | null;
  my_role: MemberRole;
  members: ChatMember[];
  peer?: User | null;
  last_message?: Message | null;
  unread_count: number;
  updated_at: number;
  active_call?: ActiveRoomSummary | null;
}

export interface ActiveRoomSummary {
  chatId: string;
  mode: 'group' | 'broadcast';
  participantCount: number;
  speakerIds: string[];
}

export interface CallParticipant {
  userId: string;
  socketId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  role: 'speaker' | 'listener';
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  handRaised: boolean;
}

export interface DirectCallState {
  status: 'idle' | 'outgoing' | 'incoming' | 'connected';
  callId: string | null;
  chatId: string | null;
  peer: User | null;
  isVideo: boolean;
  startedAt: number | null;
  minimized: boolean;
}

export interface RoomCallState {
  status: 'idle' | 'joined';
  chatId: string | null;
  mode: 'group' | 'broadcast';
  myRole: 'speaker' | 'listener';
  participants: CallParticipant[];
  minimized: boolean;
}
