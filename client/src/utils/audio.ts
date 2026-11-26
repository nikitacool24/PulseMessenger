export function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function formatDurationSec(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatLastSeen(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'был(а) только что';
  if (diff < 3600_000) return `был(а) ${Math.floor(diff / 60_000)} мин. назад`;
  return `был(а) ${formatTime(ts)}`;
}

/**
 * Synthesizes a repeating ringtone or dial tone using Web Audio API.
 * Returns a stop() cleanup function.
 */
export function startTone(kind: 'incoming' | 'outgoing'): () => void {
  let ctx: AudioContext | null = null;
  let timer: number | null = null;

  try {
    ctx = new AudioContext();
    const playBeep = () => {
      if (!ctx || ctx.state === 'closed') return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';

      if (kind === 'incoming') {
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.18);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.55);
      } else {
        osc.frequency.setValueAtTime(425, now);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.8);
      }
    };

    playBeep();
    timer = window.setInterval(playBeep, kind === 'incoming' ? 1400 : 2200);
  } catch {
    // Ignore autoplay restrictions
  }

  return () => {
    if (timer !== null) clearInterval(timer);
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  };
}

/**
 * Monitors an audio MediaStream via Web Audio API AnalyserNode and calls
 * onSpeaking(true/false) when RMS volume crosses threshold.
 */
export function createVolumeMonitor(
  stream: MediaStream,
  onSpeaking: (speaking: boolean) => void
): () => void {
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    onSpeaking(false);
    return () => {};
  }

  let ctx: AudioContext | null = null;
  let rafId = 0;
  let active = true;
  let lastSpeaking = false;

  try {
    ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      if (!active) return;
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i];
      }
      const avg = sum / data.length;
      const speaking = avg > 18;
      if (speaking !== lastSpeaking) {
        lastSpeaking = speaking;
        onSpeaking(speaking);
      }
      rafId = requestAnimationFrame(tick);
    };
    tick();
  } catch {
    // Ignore audio context errors
  }

  return () => {
    active = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  };
}
