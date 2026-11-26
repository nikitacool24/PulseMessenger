import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  Minimize2,
  Maximize2,
} from 'lucide-react';
import { getSocket } from '../api/socket';
import { useAppStore } from '../store/useAppStore';
import { Avatar } from './Avatar';
import { formatDurationSec, startTone } from '../utils/audio';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export const DirectCallOverlay: React.FC = () => {
  const directCall = useAppStore((s) => s.directCall);
  const setDirectCall = useAppStore((s) => s.setDirectCall);
  const resetDirectCall = useAppStore((s) => s.resetDirectCall);

  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [remoteHasVideo, setRemoteHasVideo] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream>(new MediaStream());
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

  const cleanupMediaAndPeer = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = new MediaStream();
    pendingCandidatesRef.current = [];
    setAudioEnabled(true);
    setVideoEnabled(false);
    setScreenSharing(false);
    setRemoteHasVideo(false);
    setElapsedSec(0);
  };

  useEffect(() => {
    const onBeforeUnload = () => {
      const state = useAppStore.getState().directCall;
      if (state.status !== 'idle' && state.callId) {
        getSocket()?.emit('call:direct:end', { callId: state.callId });
      }
      cleanupMediaAndPeer();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Ringtone / dial tone
  useEffect(() => {
    if (directCall.status === 'incoming') {
      return startTone('incoming');
    }
    if (directCall.status === 'outgoing') {
      return startTone('outgoing');
    }
  }, [directCall.status]);

  // Call duration timer
  useEffect(() => {
    if (directCall.status !== 'connected' || !directCall.startedAt) return;
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - directCall.startedAt!) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [directCall.status, directCall.startedAt]);

  const attachLocalStream = (stream: MediaStream) => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }
  };

  const attachRemoteStream = () => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
    }
  };

  const createPeerConnection = (callId: string, peerId: string) => {
    const pc = new RTCPeerConnection(ICE_CONFIG);
    pcRef.current = pc;

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        getSocket()?.emit('call:direct:signal', {
          callId,
          toUserId: peerId,
          signal: { candidate: ev.candidate },
        });
      }
    };

    pc.ontrack = (ev) => {
      ev.streams[0]?.getTracks().forEach((track) => {
        if (!remoteStreamRef.current.getTracks().some((t) => t.id === track.id)) {
          remoteStreamRef.current.addTrack(track);
        }
        if (track.kind === 'video') {
          setRemoteHasVideo(true);
          track.onended = () => setRemoteHasVideo(false);
        }
      });
      attachRemoteStream();
    };

    return pc;
  };

  const initLocalMedia = async (withVideo: boolean) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: withVideo,
    });
    localStreamRef.current = stream;
    setAudioEnabled(true);
    setVideoEnabled(withVideo);
    attachLocalStream(stream);
    return stream;
  };

  // Socket signaling listeners
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onAccepted = async ({ callId, startedAt }: { callId: string; startedAt: number }) => {
      const state = useAppStore.getState().directCall;
      if (state.callId !== callId || !state.peer) return;

      setDirectCall({ status: 'connected', startedAt });

      // Caller initiates WebRTC Offer
      if (state.status === 'outgoing') {
        try {
          const stream = await initLocalMedia(state.isVideo);
          const pc = createPeerConnection(callId, state.peer.id);
          stream.getTracks().forEach((t) => pc.addTrack(t, stream));
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('call:direct:signal', {
            callId,
            toUserId: state.peer.id,
            signal: { sdp: pc.localDescription },
          });
        } catch {
          socket.emit('call:direct:end', { callId });
          cleanupMediaAndPeer();
          resetDirectCall();
        }
      }
    };

    const onRejectedOrEnded = ({ callId }: { callId: string }) => {
      const state = useAppStore.getState().directCall;
      if (state.callId !== callId) return;
      cleanupMediaAndPeer();
      resetDirectCall();
    };

    const onSignal = async ({
      callId,
      fromUserId,
      signal,
    }: {
      callId: string;
      fromUserId: string;
      signal: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
    }) => {
      const state = useAppStore.getState().directCall;
      if (state.callId !== callId) return;

      let pc = pcRef.current;
      if (!pc && signal.sdp?.type === 'offer') {
        const stream = await initLocalMedia(state.isVideo).catch(() => null);
        pc = createPeerConnection(callId, fromUserId);
        if (stream) {
          stream.getTracks().forEach((t) => pc!.addTrack(t, stream));
        }
      }
      if (!pc) return;

      if (signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        for (const c of pendingCandidatesRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        pendingCandidatesRef.current = [];

        if (signal.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('call:direct:signal', {
            callId,
            toUserId: fromUserId,
            signal: { sdp: pc.localDescription },
          });
        }
      } else if (signal.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
        } else {
          pendingCandidatesRef.current.push(signal.candidate);
        }
      }
    };

    const onMediaState = ({
      videoEnabled: remoteVid,
      screenSharing: remoteScreen,
    }: {
      videoEnabled: boolean;
      screenSharing: boolean;
    }) => {
      setRemoteHasVideo(remoteVid || remoteScreen);
    };

    socket.on('call:direct:accepted', onAccepted);
    socket.on('call:direct:rejected', onRejectedOrEnded);
    socket.on('call:direct:ended', onRejectedOrEnded);
    socket.on('call:direct:signal', onSignal);
    socket.on('call:direct:media-state', onMediaState);

    return () => {
      socket.off('call:direct:accepted', onAccepted);
      socket.off('call:direct:rejected', onRejectedOrEnded);
      socket.off('call:direct:ended', onRejectedOrEnded);
      socket.off('call:direct:signal', onSignal);
      socket.off('call:direct:media-state', onMediaState);
    };
  }, [directCall.callId]);

  const acceptCall = async () => {
    if (!directCall.callId) return;
    try {
      await initLocalMedia(directCall.isVideo);
    } catch {
      // Allow audio fallback
    }
    getSocket()?.emit('call:direct:accept', { callId: directCall.callId });
  };

  const rejectCall = () => {
    if (!directCall.callId) return;
    getSocket()?.emit('call:direct:reject', { callId: directCall.callId });
    cleanupMediaAndPeer();
    resetDirectCall();
  };

  const endCall = () => {
    if (directCall.callId) {
      getSocket()?.emit('call:direct:end', { callId: directCall.callId });
    }
    cleanupMediaAndPeer();
    resetDirectCall();
  };

  const toggleMic = () => {
    const next = !audioEnabled;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setAudioEnabled(next);
    if (directCall.callId && directCall.peer) {
      getSocket()?.emit('call:direct:media-state', {
        callId: directCall.callId,
        toUserId: directCall.peer.id,
        audioEnabled: next,
        videoEnabled,
        screenSharing,
      });
    }
  };

  const toggleVideo = async () => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream || !directCall.callId || !directCall.peer) return;

    const next = !videoEnabled;
    const existingTrack = stream.getVideoTracks()[0];

    if (existingTrack) {
      existingTrack.enabled = next;
      setVideoEnabled(next);
    } else if (next) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const camTrack = camStream.getVideoTracks()[0];
        stream.addTrack(camTrack);
        pc.addTrack(camTrack, stream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        getSocket()?.emit('call:direct:signal', {
          callId: directCall.callId,
          toUserId: directCall.peer.id,
          signal: { sdp: pc.localDescription },
        });
        attachLocalStream(stream);
        setVideoEnabled(true);
      } catch {
        return;
      }
    }

    getSocket()?.emit('call:direct:media-state', {
      callId: directCall.callId,
      toUserId: directCall.peer.id,
      audioEnabled,
      videoEnabled: next,
      screenSharing,
    });
  };

  const toggleScreenShare = async () => {
    const pc = pcRef.current;
    if (!pc || !directCall.callId || !directCall.peer) return;

    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(camTrack);
      }
      setScreenSharing(false);
      getSocket()?.emit('call:direct:media-state', {
        callId: directCall.callId,
        toUserId: directCall.peer.id,
        audioEnabled,
        videoEnabled,
        screenSharing: false,
      });
      return;
    }

    try {
      const scrStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const scrTrack = scrStream.getVideoTracks()[0];
      screenStreamRef.current = scrStream;

      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(scrTrack);
      } else {
        pc.addTrack(scrTrack, scrStream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        getSocket()?.emit('call:direct:signal', {
          callId: directCall.callId,
          toUserId: directCall.peer.id,
          signal: { sdp: pc.localDescription },
        });
      }

      scrTrack.onended = () => {
        setScreenSharing(false);
      };

      setScreenSharing(true);
      getSocket()?.emit('call:direct:media-state', {
        callId: directCall.callId,
        toUserId: directCall.peer.id,
        audioEnabled,
        videoEnabled,
        screenSharing: true,
      });
    } catch {
      // User cancelled screen picker
    }
  };

  if (directCall.status === 'idle' || !directCall.peer) return null;

  // Minimized Picture-in-Picture floating bar
  if (directCall.minimized && directCall.status === 'connected') {
    return (
      <div className="fixed bottom-4 right-4 z-50 w-72 bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-2xl shadow-2xl p-3 flex items-center justify-between gap-3">
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar name={directCall.peer.display_name} color={directCall.peer.avatar_color} size="sm" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{directCall.peer.display_name}</div>
            <div className="text-[11px] text-emerald-400">{formatDurationSec(elapsedSec)}</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={toggleMic}
            className={`p-1.5 rounded-lg cursor-pointer ${
              audioEnabled ? 'bg-slate-800 text-white' : 'bg-rose-500/20 text-rose-400'
            }`}
          >
            {audioEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setDirectCall({ minimized: false })}
            className="p-1.5 rounded-lg bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            onClick={endCall}
            className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
          >
            <PhoneOff className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-xl flex flex-col items-center justify-center p-4">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {directCall.status === 'connected' && (
        <button
          onClick={() => setDirectCall({ minimized: true })}
          title="Свернуть (картинка в картинке)"
          className="absolute top-5 right-5 p-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-white flex items-center gap-2 text-xs cursor-pointer"
        >
          <Minimize2 className="w-4 h-4" />
          <span>Свернуть в чат</span>
        </button>
      )}

      <div className="relative w-full max-w-3xl aspect-video bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden flex items-center justify-center shadow-2xl">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`w-full h-full object-cover ${remoteHasVideo ? 'block' : 'hidden'}`}
        />

        {!remoteHasVideo && (
          <div className="flex flex-col items-center text-center p-6">
            <Avatar name={directCall.peer.display_name} color={directCall.peer.avatar_color} size="xl" />
            <h3 className="mt-4 text-xl font-bold text-white">{directCall.peer.display_name}</h3>
            <p className="text-sm text-slate-400 mt-1">
              {directCall.status === 'outgoing' && 'Вызов...'}
              {directCall.status === 'incoming' &&
                (directCall.isVideo ? 'Входящий видеозвонок...' : 'Входящий аудиозвонок...')}
              {directCall.status === 'connected' && formatDurationSec(elapsedSec)}
            </p>
          </div>
        )}

        {/* Local video PiP */}
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className={`absolute bottom-4 right-4 w-40 aspect-video rounded-xl object-cover border-2 border-slate-700 shadow-lg bg-slate-950 ${
            videoEnabled || screenSharing ? 'block' : 'hidden'
          }`}
        />
      </div>

      {/* Controls */}
      <div className="mt-6 flex items-center gap-4">
        {directCall.status === 'incoming' ? (
          <>
            <button
              onClick={rejectCall}
              className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg shadow-rose-600/30 cursor-pointer"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              onClick={acceptCall}
              className="w-14 h-14 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shadow-lg shadow-emerald-500/30 cursor-pointer"
            >
              <Phone className="w-6 h-6" />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={toggleMic}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition cursor-pointer ${
                audioEnabled ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-rose-600 text-white'
              }`}
            >
              {audioEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>

            {directCall.status === 'connected' && (
              <>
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
            )}

            <button
              onClick={endCall}
              className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg shadow-rose-600/30 cursor-pointer"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
