export interface DirectCallRecord {
  callId: string;
  chatId: string;
  callerId: string;
  calleeId: string;
  isVideo: boolean;
  status: 'ringing' | 'connected';
  startedAt: number | null;
  createdAt: number;
}

export interface RoomParticipant {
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

export interface RoomCallRecord {
  chatId: string;
  mode: 'group' | 'broadcast';
  participants: Map<string, RoomParticipant>;
}

export const onlineUsers = new Map<string, Set<string>>();
export const directCalls = new Map<string, DirectCallRecord>();
export const roomCalls = new Map<string, RoomCallRecord>();

export function isUserOnline(userId: string): boolean {
  const sockets = onlineUsers.get(userId);
  return Boolean(sockets && sockets.size > 0);
}

export function getRoomSummary(chatId: string) {
  const room = roomCalls.get(chatId);
  if (!room || room.participants.size === 0) return null;
  const speakerIds: string[] = [];
  for (const p of room.participants.values()) {
    if (p.role === 'speaker') speakerIds.push(p.userId);
  }
  return {
    chatId,
    mode: room.mode,
    participantCount: room.participants.size,
    speakerIds,
  };
}
