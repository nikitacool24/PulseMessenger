import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  PhoneOff,
  Hand,
  Minimize2,
  Maximize2,
  Radio,
  Users,
  Check,
  X,
} from 'lucide-react';
import { getSocket } from '../api/socket';
import { useAppStore } from '../store/useAppStore';
import type { CallParticipant } from '../types';
import { Avatar } from './Avatar';
import { createVolumeMonitor } from '../utils/audio';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

interface ParticipantTileProps {
  participant: CallParticipant;
  stream: MediaStream | undefined;
  isMe: boolean;
  isSpeaking: boolean;
  canModerate: boolean;
  isBroadcast: boolean;
  onApproveSpeaker: (userId: string) => void;
  onRevokeSpeaker: (userId: string) => void;
}

const ParticipantTile: React.FC<ParticipantTileProps> = ({
  participant,
  stream,
  isMe,
  isSpeaking,
  canModerate,
  isBroadcast,
  onApproveSpeaker,
  onRevokeSpeaker,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
    if (audioRef.current && stream && !isMe) {
      audioRef.current.srcObject = stream;
    }
  }, [stream, isMe, participant.videoEnabled, participant.screenSharing]);

  const showVideo = (participant.videoEnabled || participant.screenSharing) && stream;

  return (
    <div
      className={`relative rounded-2xl bg-slate-900 border-2 overflow-hidden flex items-center justify-center aspect-video transition-all ${
        isSpeaking ? 'border-emerald-400 shadow-lg shadow-emerald-500/20' : 'border-slate-800'
      }`}
    >
      {!isMe && <audio ref={audioRef} autoPlay playsInline className="hidden" />}

      <video
        ref={videoRef}
        autoPlay
        muted={isMe}
        playsInline
        className={`w-full h-full object-cover ${showVideo ? 'block' : 'hidden'}`}
      />

      {!showVideo && (
        <div className="flex flex-col items-center justify-center p-4">
          <Avatar name={participant.displayName} color={participant.avatarColor} size="lg" />
          <span className="mt-2 text-xs font-medium text-slate-300">{participant.displayName}</span>
        </div>
      )}

      {/* Bottom badge */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
        <div className="bg-black/60 backdrop-blur px-2.5 py-1 rounded-lg text-xs text-white flex items-center gap-1.5 truncate">
          <span className="truncate">
            {participant.displayName} {isMe && '(Вы)'}
          </span>
          {!participant.audioEnabled && <MicOff className="w-3 h-3 text-rose-400 shrink-0" />}
        </div>

        {participant.handRaised && (
          <div className="bg-amber-500 text-slate-950 px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 animate-bounce">
            <Hand className="w-3 h-3" />
            {canModerate && (
              <button
                onClick={() => onApproveSpeaker(participant.userId)}
                className="ml-1 bg-slate-950 text-white rounded px-1.5 py-0.5 text-[10px] hover:bg-slate-800 cursor-pointer"
              >
                Дать слово
              </button>
            )}
          </div>
        )}

        {isBroadcast && canModerate && !isMe && participant.role === 'speaker' && (
          <button
            onClick={() => onRevokeSpeaker(participant.userId)}
            className="bg-rose-600/80 hover:bg-rose-600 text-white px-2 py-1 rounded-lg text-[10px] cursor-pointer"
          >
            В слушатели
          </button>
        )}
      </div>
    </div>
  );
};

export const RoomCallOverlay: React.FC = () => {
  const user = useAppStore((s) => s.user);
  const chats = useAppStore((s) => s.chats);
  const roomCall = useAppStore((s) => s.roomCall);
  const setRoomCall = useAppStore((s) => s.setRoomCall);
  const upsertRoomParticipant = useAppStore((s) => s.upsertRoomParticipant);
  const removeRoomParticipant = useAppStore((s) => s.removeRoomParticipant);
  const resetRoomCall = useAppStore((s) => s.resetRoomCall);

  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [speakingUsers, setSpeakingUsers] = useState<Record<string, boolean>>({});
  const [streamsVersion, setStreamsVersion] = useState(0);

  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const volumeCleanupsRef = useRef<Map<string, () => void>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);

  const chat = chats.find((c) => c.id === roomCall.chatId);
  const canModerate = chat?.my_role === 'owner' || chat?.my_role === 'admin';

  const cleanupAll = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;

    for (const stopMonitor of volumeCleanupsRef.current.values()) {
      stopMonitor();
    }
    volumeCleanupsRef.current.clear();

    for (const pc of peersRef.current.values()) {
      pc.close();
    }
    peersRef.current.clear();
    remoteStreamsRef.current.clear();
    setSpeakingUsers({});
    setAudioEnabled(true);
    setVideoEnabled(false);
    setScreenSharing(false);
    setHandRaised(false);
  };

  useEffect(() => {
    const onBeforeUnload = () => {
      const state = useAppStore.getState().roomCall;
      if (state.status === 'joined' && state.chatId) {
        getSocket()?.emit('room:leave', { chatId: state.chatId });
      }
      cleanupAll();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const attachVolumeMonitor = (userId: string, stream: MediaStream) => {
    volumeCleanupsRef.current.get(userId)?.();
    const stop = createVolumeMonitor(stream, (speaking) => {
      setSpeakingUsers((prev) => (prev[userId] === speaking ? prev : { ...prev, [userId]: speaking }));
    });
    volumeCleanupsRef.current.set(userId, stop);
  };

  const createPeerForSocket = (
    chatId: string,
    targetSocketId: string,
    targetUserId: string,
    initiator: boolean
  ) => {
    if (peersRef.current.has(targetSocketId)) {
      return peersRef.current.get(targetSocketId)!;
    }

    const pc = new RTCPeerConnection(ICE_CONFIG);
    peersRef.current.set(targetSocketId, pc);

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        getSocket()?.emit('room:signal', {
          chatId,
          targetSocketId,
          signal: { candidate: ev.candidate },
        });
      }
    };

    pc.ontrack = (ev) => {
      let stream = remoteStreamsRef.current.get(targetSocketId);
      if (!stream) {
        stream = new MediaStream();
        remoteStreamsRef.current.set(targetSocketId, stream);
      }
      ev.streams[0]?.getTracks().forEach((track) => {
        if (!stream!.getTracks().some((t) => t.id === track.id)) {
          stream!.addTrack(track);
        }
      });
      attachVolumeMonitor(targetUserId, stream);
      setStreamsVersion((v) => v + 1);
    };

    if (initiator) {
      pc.onnegotiationneeded = async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          getSocket()?.emit('room:signal', {
            chatId,
            targetSocketId,
            signal: { sdp: pc.localDescription },
          });
        } catch {
          // ignore
        }
      };
    }

    return pc;
  };

  useEffect(() => {
    if (roomCall.status !== 'joined' || !roomCall.chatId || !user) return;
    const chatId = roomCall.chatId;
    const socket = getSocket();
    if (!socket) return;

    let cancelled = false;

    const start = async () => {
      // Join room on server first to know our role (speaker vs listener)
      socket.emit(
        'room:join',
        { chatId },
        async (res: {
          ok: boolean;
          mode?: 'group' | 'broadcast';
          myRole?: 'speaker' | 'listener';
          participants?: CallParticipant[];
          existingPeers?: CallParticipant[];
          error?: string;
        }) => {
          if (cancelled) return;
          if (!res?.ok) {
            alert(res?.error || 'Не удалось подключиться к видеочату');
            resetRoomCall();
            return;
          }

          const myRole = res.myRole || 'speaker';
          setRoomCall({
            mode: res.mode || 'group',
            myRole,
            participants: res.participants || [],
          });

          if (myRole === 'speaker') {
            try {
              const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              if (cancelled) {
                stream.getTracks().forEach((t) => t.stop());
                return;
              }
              localStreamRef.current = stream;
              setAudioEnabled(true);
              setVideoEnabled(false);
              attachVolumeMonitor(user.id, stream);
              setStreamsVersion((v) => v + 1);
            } catch {
              setAudioEnabled(false);
            }
          } else {
            setAudioEnabled(false);
            setVideoEnabled(false);
          }

          // Initiate mesh connections to existing peers
          for (const peer of res.existingPeers || []) {
            if (peer.socketId === socket.id) continue;
            const pc = createPeerForSocket(chatId, peer.socketId, peer.userId, true);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('room:signal', {
              chatId,
              targetSocketId: peer.socketId,
              signal: { sdp: pc.localDescription },
            });
          }
        }
      );
    };

    const onPeerJoined = ({ participant }: { chatId: string; participant: CallParticipant }) => {
      upsertRoomParticipant(participant);
    };

    const onPeerLeft = ({ socketId, userId }: { chatId: string; socketId: string; userId: string }) => {
      removeRoomParticipant(socketId);
      peersRef.current.get(socketId)?.close();
      peersRef.current.delete(socketId);
      remoteStreamsRef.current.delete(socketId);
      volumeCleanupsRef.current.get(userId)?.();
      volumeCleanupsRef.current.delete(userId);
      setStreamsVersion((v) => v + 1);
    };

    const onParticipantUpdated = ({ participant }: { chatId: string; participant: CallParticipant }) => {
      upsertRoomParticipant(participant);
    };

    const onRoleChanged = async ({ role }: { chatId: string; role: 'speaker' | 'listener' }) => {
      setRoomCall({ myRole: role });
      if (role === 'speaker') {
        setHandRaised(false);
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          localStreamRef.current = stream;
          setAudioEnabled(true);
          attachVolumeMonitor(user.id, stream);
          for (const [targetSocketId, pc] of peersRef.current.entries()) {
            stream.getTracks().forEach((t) => pc.addTrack(t, stream));
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit('room:signal', {
              chatId,
              targetSocketId,
              signal: { sdp: pc.localDescription },
            });
          }
          setStreamsVersion((v) => v + 1);
        } catch {
          // ignore
        }
      } else {
        localStreamRef.current?.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
        setAudioEnabled(false);
        setVideoEnabled(false);
        setScreenSharing(false);
      }
    };

    const onSignal = async ({
      fromSocketId,
      fromUserId,
      signal,
    }: {
      chatId: string;
      fromSocketId: string;
      fromUserId: string;
      signal: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
    }) => {
      let pc = peersRef.current.get(fromSocketId);
      if (!pc) {
        pc = createPeerForSocket(chatId, fromSocketId, fromUserId, false);
      }
      if (signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        if (signal.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('room:signal', {
            chatId,
            targetSocketId: fromSocketId,
            signal: { sdp: pc.localDescription },
          });
        }
      } else if (signal.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
      }
    };

    socket.on('room:peer-joined', onPeerJoined);
    socket.on('room:peer-left', onPeerLeft);
    socket.on('room:participant-updated', onParticipantUpdated);
    socket.on('room:role-changed', onRoleChanged);
    socket.on('room:signal', onSignal);

    start();

    return () => {
      cancelled = true;
      socket.off('room:peer-joined', onPeerJoined);
      socket.off('room:peer-left', onPeerLeft);
      socket.off('room:participant-updated', onParticipantUpdated);
      socket.off('room:role-changed', onRoleChanged);
      socket.off('room:signal', onSignal);
    };
  }, [roomCall.status, roomCall.chatId]);

  const leaveRoom = () => {
    if (roomCall.chatId) {
      getSocket()?.emit('room:leave', { chatId: roomCall.chatId });
    }
    cleanupAll();
    resetRoomCall();
  };

  const syncMediaState = (audio: boolean, video: boolean, screen: boolean) => {
    if (!roomCall.chatId) return;
    getSocket()?.emit('room:media-state', {
      chatId: roomCall.chatId,
      audioEnabled: audio,
      videoEnabled: video,
      screenSharing: screen,
    });
  };

  const toggleMic = () => {
    if (roomCall.myRole !== 'speaker') return;
    const next = !audioEnabled;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setAudioEnabled(next);
    syncMediaState(next, videoEnabled, screenSharing);
  };

  const toggleVideo = async () => {
    if (roomCall.myRole !== 'speaker' || !roomCall.chatId) return;
    const next = !videoEnabled;
    const stream = localStreamRef.current;

    if (!stream) return;
    const existingTrack = stream.getVideoTracks()[0];
    if (existingTrack) {
      existingTrack.enabled = next;
      setVideoEnabled(next);
      syncMediaState(audioEnabled, next, screenSharing);
      return;
    }

    if (next) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const camTrack = camStream.getVideoTracks()[0];
        stream.addTrack(camTrack);
        for (const [targetSocketId, pc] of peersRef.current.entries()) {
          pc.addTrack(camTrack, stream);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          getSocket()?.emit('room:signal', {
            chatId: roomCall.chatId,
            targetSocketId,
            signal: { sdp: pc.localDescription },
          });
        }
        setVideoEnabled(true);
        setStreamsVersion((v) => v + 1);
        syncMediaState(audioEnabled, true, screenSharing);
      } catch {
        // ignore
      }
    }
  };

  const toggleScreenShare = async () => {
    if (roomCall.myRole !== 'speaker' || !roomCall.chatId) return;
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      for (const pc of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(camTrack);
      }
      setScreenSharing(false);
      syncMediaState(audioEnabled, videoEnabled, false);
      return;
    }

    try {
      const scrStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const scrTrack = scrStream.getVideoTracks()[0];
      screenStreamRef.current = scrStream;
      for (const [targetSocketId, pc] of peersRef.current.entries()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(scrTrack);
        } else {
          pc.addTrack(scrTrack, scrStream);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          getSocket()?.emit('room:signal', {
            chatId: roomCall.chatId,
            targetSocketId,
            signal: { sdp: pc.localDescription },
          });
        }
      }
      scrTrack.onended = () => {
        setScreenSharing(false);
        syncMediaState(audioEnabled, videoEnabled, false);
      };
      setScreenSharing(true);
      syncMediaState(audioEnabled, videoEnabled, true);
    } catch {
      // cancelled
    }
  };

  const toggleHandRaise = () => {
    if (!roomCall.chatId) return;
    const next = !handRaised;
    setHandRaised(next);
    getSocket()?.emit('room:hand-raise', { chatId: roomCall.chatId, raised: next });
  };

  if (roomCall.status !== 'joined' || !roomCall.chatId) return null;

  const isBroadcast = roomCall.mode === 'broadcast';
  const speakers = roomCall.participants.filter((p) => !isBroadcast || p.role === 'speaker');
  const listeners = roomCall.participants.filter((p) => isBroadcast && p.role === 'listener');
  const gridCols =
    speakers.length <= 1
      ? 'grid-cols-1 max-w-2xl'
      : speakers.length === 2
      ? 'grid-cols-1 sm:grid-cols-2 max-w-4xl'
      : speakers.length <= 4
      ? 'grid-cols-2 max-w-4xl'
      : 'grid-cols-2 md:grid-cols-3 max-w-6xl';

  if (roomCall.minimized) {
    return (
      <div className="fixed bottom-4 right-4 z-50 w-80 bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-2xl shadow-2xl p-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
            {isBroadcast ? <Radio className="w-4 h-4" /> : <Users className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{chat?.title || 'Видеочат'}</div>
            <div className="text-[11px] text-emerald-400">
              {roomCall.participants.length} участн.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {roomCall.myRole === 'speaker' && (
            <button
              onClick={toggleMic}
              className={`p-1.5 rounded-lg cursor-pointer ${
                audioEnabled ? 'bg-slate-800 text-white' : 'bg-rose-500/20 text-rose-400'
              }`}
            >
              {audioEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            </button>
          )}
          <button
            onClick={() => setRoomCall({ minimized: false })}
            className="p-1.5 rounded-lg bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            onClick={leaveRoom}
            className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
          >
            <PhoneOff className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-xl flex flex-col">
      {/* Header */}
      <div className="h-14 px-5 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          {isBroadcast ? (
            <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-bold uppercase tracking-wider">
              Live
            </span>
          ) : (
            <Users className="w-4 h-4 text-indigo-400" />
          )}
          <span className="font-semibold text-sm text-white">{chat?.title}</span>
          <span className="text-xs text-slate-400">• {roomCall.participants.length} участн.</span>
        </div>
        <button
          onClick={() => setRoomCall({ minimized: true })}
          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-white flex items-center gap-1.5 cursor-pointer"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>Свернуть</span>
        </button>
      </div>

      {/* Main content */}
      <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center justify-center gap-6">
        <div className={`w-full grid ${gridCols} gap-4 mx-auto`} data-v={streamsVersion}>
          {speakers.map((p) => {
            const isMe = p.userId === user?.id;
            const stream = isMe
              ? screenSharing && screenStreamRef.current
                ? screenStreamRef.current
                : localStreamRef.current || undefined
              : remoteStreamsRef.current.get(p.socketId);

            return (
              <ParticipantTile
                key={p.socketId}
                participant={p}
                stream={stream}
                isMe={isMe}
                isSpeaking={Boolean(speakingUsers[p.userId])}
                canModerate={Boolean(canModerate)}
                isBroadcast={isBroadcast}
                onApproveSpeaker={(uid) =>
                  getSocket()?.emit('room:approve-speaker', { chatId: roomCall.chatId, targetUserId: uid })
                }
                onRevokeSpeaker={(uid) =>
                  getSocket()?.emit('room:revoke-speaker', { chatId: roomCall.chatId, targetUserId: uid })
                }
              />
            );
          })}
        </div>

        {/* Listeners bar in Broadcast mode */}
        {isBroadcast && listeners.length > 0 && (
          <div className="w-full max-w-4xl bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <div className="text-xs font-semibold text-slate-400 mb-3">
              Слушатели ({listeners.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {listeners.map((l) => (
                <div
                  key={l.socketId}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs ${
                    l.handRaised
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                      : 'bg-slate-800/70 border-slate-700 text-slate-300'
                  }`}
                >
                  <Avatar name={l.displayName} color={l.avatarColor} size="sm" />
                  <span>{l.displayName}</span>
                  {l.handRaised && <Hand className="w-3.5 h-3.5 text-amber-400 animate-bounce" />}
                  {canModerate && l.handRaised && (
                    <button
                      onClick={() =>
                        getSocket()?.emit('room:approve-speaker', {
                          chatId: roomCall.chatId,
                          targetUserId: l.userId,
                        })
                      }
                      title="Дать слово"
                      className="p-1 rounded bg-emerald-500 text-slate-950 hover:bg-emerald-400 cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="h-20 border-t border-slate-800 bg-slate-900/80 flex items-center justify-center gap-3 px-4">
        {roomCall.myRole === 'speaker' ? (
          <>
            <button
              onClick={toggleMic}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition cursor-pointer ${
                audioEnabled ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-rose-600 text-white'
              }`}
            >
              {audioEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>
            <button
              onClick={toggleVideo}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition cursor-pointer ${
                videoEnabled ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {videoEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </button>
            <button
              onClick={toggleScreenShare}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition cursor-pointer ${
                screenSharing ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Monitor className="w-5 h-5" />
            </button>
          </>
        ) : (
          <button
            onClick={toggleHandRaise}
            className={`px-5 py-3 rounded-full flex items-center gap-2 text-sm font-medium transition cursor-pointer ${
              handRaised
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-white hover:bg-slate-700'
            }`}
          >
            <Hand className="w-4 h-4" />
            <span>{handRaised ? 'Рука поднята' : 'Поднять руку'}</span>
          </button>
        )}

        <button
          onClick={leaveRoom}
          className="px-5 py-3 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-2 text-sm font-medium shadow-lg shadow-rose-600/25 cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Выйти</span>
        </button>
      </div>
    </div>
  );
};
