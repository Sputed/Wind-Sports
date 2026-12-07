import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Camera,
  Clock,
  KeyRound,
  Lock,
  Monitor,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react';
import { getApiUrl } from '../lib/backend';
import {
  OTA_CHANNELS,
  SOLE_BROADCASTER_EMAIL,
  type PremiumFollowerDoc,
  type StreamDoc,
  type StreamResolution,
  type StreamTelemetry,
  type StreamVisibility,
  type VideoSourceMode,
} from '../types/stream';

interface BroadcasterStudioProps {
  user: User | null;
  isBroadcaster: boolean;
  activeStreamId: string;
  stream: StreamDoc | null;
  isLive: boolean;
  telemetry: StreamTelemetry;
  activeFollowers: PremiumFollowerDoc[];
  keyFingerprint: string | null;
  keyTtlMinutes: number;
  onKeyTtlChange: (ttl: number) => void;
  onSelectChannel: (streamId: string) => void;
  onSignIn: () => void;
  onStartBroadcast: (opts: {
    mediaStream: MediaStream;
    otaChannel: string;
    sportCategory: string;
    title: string;
    description: string;
    visibility: StreamVisibility;
    resolution: StreamResolution;
    ttlMinutes: number;
  }) => Promise<void>;
  onStopBroadcast: () => Promise<void>;
  onRotateKey: () => Promise<void>;
  onLocalStreamChange: (stream: MediaStream | null) => void;
}

const TTL_OPTIONS = [
  { value: 15, label: '15 min' },
  { value: 60, label: '60 min' },
  { value: 240, label: '4 hr' },
  { value: 1440, label: '24 hr' },
];

export function BroadcasterStudio({
  user,
  isBroadcaster,
  activeStreamId,
  stream,
  isLive,
  telemetry,
  activeFollowers,
  keyFingerprint,
  keyTtlMinutes,
  onKeyTtlChange,
  onSelectChannel,
  onSignIn,
  onStartBroadcast,
  onStopBroadcast,
  onRotateKey,
  onLocalStreamChange,
}: BroadcasterStudioProps) {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const studioCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const isLiveOrStartingRef = useRef(isLive);
  isLiveOrStartingRef.current = isLive;

  const activePreset =
    OTA_CHANNELS.find((c) => c.streamId === activeStreamId) || OTA_CHANNELS[0];

  const [sourceMode, setSourceMode] = useState<VideoSourceMode>('studio-feed');
  const [title, setTitle] = useState(stream?.title || activePreset.name);
  const [sportCategory, setSportCategory] = useState(
    stream?.sportCategory || activePreset.sportCategory
  );
  const [description, setDescription] = useState(
    stream?.description || activePreset.tagline
  );
  const [visibility, setVisibility] = useState<StreamVisibility>(
    stream?.visibility || activePreset.defaultVisibility
  );
  const [resolution, setResolution] = useState<StreamResolution>(
    stream?.resolution || '1080p60'
  );
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [captureReady, setCaptureReady] = useState(false);
  const [ingestVerified, setIngestVerified] = useState<boolean | null>(null);

  useEffect(() => {
    if (!isLive) {
      setTitle(stream?.title || activePreset.name);
      setSportCategory(stream?.sportCategory || activePreset.sportCategory);
      setDescription(stream?.description || activePreset.tagline);
      setVisibility(stream?.visibility || activePreset.defaultVisibility);
      setResolution(stream?.resolution || '1080p60');
    }
  }, [stream, activePreset, isLive]);

  // Verify server-side ingestion gate for onexavyp@gmail.com
  useEffect(() => {
    if (!user || !isBroadcaster) {
      setIngestVerified(null);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch(getApiUrl('/api/auth/validate-ingest'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (active) setIngestVerified(res.ok);
      } catch {
        if (active) setIngestVerified(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user, isBroadcaster]);

  const stopCaptureTracks = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    if (localStreamRef.current) {
      for (const t of localStreamRef.current.getTracks()) {
        t.stop();
      }
      localStreamRef.current = null;
    }
    onLocalStreamChange(null);
    setCaptureReady(false);
    setAudioLevel(0);
  }, [onLocalStreamChange]);

  useEffect(() => {
    return () => {
      if (!isLiveOrStartingRef.current) {
        if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
        if (audioCtxRef.current) void audioCtxRef.current.close();
      }
    };
  }, []);

  const attachAudioMeter = useCallback((mediaStream: MediaStream) => {
    const audioTrack = mediaStream.getAudioTracks()[0];
    if (!audioTrack) {
      setAudioLevel(0);
      return;
    }
    try {
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const sample = () => {
        if (!audioCtxRef.current) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        setAudioLevel(Math.min(100, Math.round((avg / 140) * 100)));
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    } catch {
      setAudioLevel(0);
    }
  }, []);

  const initializeSource = useCallback(
    async (mode: VideoSourceMode, res: StreamResolution) => {
      setCaptureError(null);
      stopCaptureTracks();
      setSourceMode(mode);

      const dims =
        res === '1440p60'
          ? { width: 2560, height: 1440 }
          : res === '1080p60'
          ? { width: 1920, height: 1080 }
          : { width: 1280, height: 720 };

      try {
        let streamOut: MediaStream;

        if (mode === 'camera') {
          streamOut = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: dims.width },
              height: { ideal: dims.height },
              frameRate: { ideal: 60 },
            },
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } else if (mode === 'screen') {
          streamOut = await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: dims.width },
              height: { ideal: dims.height },
              frameRate: { ideal: 60 },
            },
            audio: true,
          });
        } else {
          // Real-time 60fps Wind Sports OTA Broadcast Feed generator
          const canvas = studioCanvasRef.current || document.createElement('canvas');
          studioCanvasRef.current = canvas;
          canvas.width = dims.width;
          canvas.height = dims.height;
          const ctx = canvas.getContext('2d');
          let phase = 0;

          const drawFrame = () => {
            if (!ctx) return;
            phase += 0.032;
            const w = canvas.width;
            const h = canvas.height;

            const bg = ctx.createLinearGradient(0, 0, w, h);
            bg.addColorStop(0, '#090B0F');
            bg.addColorStop(0.5, '#101520');
            bg.addColorStop(1, '#191318');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h);

            // Stadium horizon & aerodynamic wind vector grid
            ctx.strokeStyle = 'rgba(255,255,255,0.04)';
            ctx.lineWidth = 1;
            const step = Math.round(w / 16);
            for (let x = step; x < w; x += step) {
              ctx.beginPath();
              ctx.moveTo(x, 0);
              ctx.lineTo(x, h);
              ctx.stroke();
            }
            for (let y = step; y < h; y += step) {
              ctx.beginPath();
              ctx.moveTo(0, y);
              ctx.lineTo(w, y);
              ctx.stroke();
            }

            // Live aerodynamic wind speed streamlines
            for (let layer = 0; layer < 4; layer++) {
              ctx.beginPath();
              ctx.strokeStyle =
                layer === 0
                  ? 'rgba(225, 29, 72, 0.78)'
                  : layer === 1
                  ? 'rgba(56, 189, 248, 0.45)'
                  : 'rgba(244, 245, 247, 0.22)';
              ctx.lineWidth = layer === 0 ? 3.5 : 1.75;
              for (let x = 0; x <= w; x += 10) {
                const norm = x / w;
                const y =
                  h * (0.44 + layer * 0.05) +
                  Math.sin(norm * 7.2 + phase * (1.2 + layer * 0.28)) * (h * 0.09) *
                    Math.cos(norm * 2.5 - phase * 0.35);
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }

            // Wind Sports OTA Channel Bug (Top-Right)
            const bugW = Math.round(w * 0.21);
            const bugH = Math.round(h * 0.08);
            const bugX = Math.round(w * 0.75);
            const bugY = Math.round(h * 0.06);
            ctx.fillStyle = 'rgba(11, 13, 17, 0.85)';
            ctx.fillRect(bugX, bugY, bugW, bugH);
            ctx.strokeStyle = 'rgba(255,255,255,0.16)';
            ctx.strokeRect(bugX, bugY, bugW, bugH);

            ctx.fillStyle = '#E11D48';
            ctx.fillRect(bugX, bugY, Math.round(bugW * 0.03), bugH);

            ctx.fillStyle = '#F4F5F7';
            ctx.font = `700 ${Math.round(w * 0.015)}px "Bricolage Grotesque", sans-serif`;
            ctx.fillText(
              `WIND SPORTS · CH ${activePreset.otaChannel}`,
              bugX + Math.round(w * 0.016),
              bugY + Math.round(bugH * 0.62)
            );

            // Live Wind & Broadcast Telemetry Overlay (Bottom-Left)
            const knotSpeed = (18.4 + Math.sin(phase * 0.7) * 3.2).toFixed(1);
            ctx.fillStyle = '#F4F5F7';
            ctx.font = `600 ${Math.round(w * 0.028)}px "Bricolage Grotesque", sans-serif`;
            ctx.fillText(
              'WIND SPORTS LIVE TELEMETRY',
              Math.round(w * 0.05),
              Math.round(h * 0.82)
            );

            ctx.fillStyle = '#9BA1AE';
            ctx.font = `500 ${Math.round(w * 0.014)}px "JetBrains Mono", monospace`;
            const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 23);
            ctx.fillText(
              `${w}x${h} · 60FPS · GUST ${knotSpeed} KTS · ${nowStr} UTC`,
              Math.round(w * 0.05),
              Math.round(h * 0.87)
            );

            animFrameRef.current = requestAnimationFrame(drawFrame);
          };
          drawFrame();
          streamOut = canvas.captureStream(60);
        }

        localStreamRef.current = streamOut;
        onLocalStreamChange(streamOut);
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = streamOut;
        }
        attachAudioMeter(streamOut);
        setCaptureReady(true);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to access camera or screen capture device.';
        setCaptureError(msg);
      }
    },
    [activePreset.otaChannel, attachAudioMeter, onLocalStreamChange, stopCaptureTracks]
  );

  // Strict Sole Broadcaster Ingestion Gate
  if (!isBroadcaster) {
    return (
      <section className="max-w-3xl mx-auto py-12 px-4">
        <div className="bg-[#13161D] border border-white/10 rounded-xl p-8 sm:p-10">
          <div className="w-11 h-11 rounded-lg bg-[#1A1E28] border border-white/10 flex items-center justify-center mb-5">
            <ShieldAlert className="w-5 h-5 text-rose-400" />
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F5F7] mb-3 text-balance">
            Wind Sports Ingest Locked
          </h1>
          <p className="text-sm text-[#9BA1AE] leading-relaxed mb-6">
            OTA stream ingestion and encryption key generation are strictly restricted to{' '}
            <span className="font-mono text-[#F4F5F7]">{SOLE_BROADCASTER_EMAIL}</span>.
            {user
              ? ` Signed in as ${user.email}, which holds viewer privileges only.`
              : ' Sign in with the authorized broadcaster Google account to unlock the broadcast desk.'}
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="px-5 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            {user
              ? `Switch to ${SOLE_BROADCASTER_EMAIL}`
              : `Sign In as ${SOLE_BROADCASTER_EMAIL}`}
          </button>
        </div>
      </section>
    );
  }

  const handleGoLive = async () => {
    setBusy(true);
    setCaptureError(null);
    isLiveOrStartingRef.current = true;
    try {
      if (!localStreamRef.current) {
        await initializeSource(sourceMode, resolution);
      }
      if (!localStreamRef.current) {
        isLiveOrStartingRef.current = false;
        setCaptureError('Select and initialize a video source before going on air.');
        return;
      }
      await onStartBroadcast({
        mediaStream: localStreamRef.current,
        otaChannel: activePreset.otaChannel,
        sportCategory: sportCategory.trim() || activePreset.sportCategory,
        title: title.trim() || activePreset.name,
        description: description.trim(),
        visibility,
        resolution,
        ttlMinutes: keyTtlMinutes,
      });
    } catch (err) {
      isLiveOrStartingRef.current = false;
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const handleEndLive = async () => {
    setBusy(true);
    try {
      await onStopBroadcast();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <p className="text-xs font-medium text-[#9BA1AE] mb-1">
            OTA Ingest Verified · {SOLE_BROADCASTER_EMAIL}
            {ingestVerified ? ' · Server Gate Active' : ''}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F5F7]">
            Wind Sports Broadcast Desk
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {isLive && visibility === 'private' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRotateKey()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#1A1E28] hover:bg-[#232836] border border-white/12 text-[#F4F5F7] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Rotate Temporary Key
            </button>
          )}
          {!isLive ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoLive()}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Radio className="w-4 h-4" />
              {busy ? 'Starting OTA Feed...' : `Go On Air · CH ${activePreset.otaChannel}`}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEndLive()}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold bg-[#1A1E28] hover:bg-rose-600 border border-rose-500/40 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Take Off Air
            </button>
          )}
        </div>
      </div>

      {/* OTA Subchannel Selector */}
      <div className="mb-6 bg-[#13161D] border border-white/8 rounded-xl p-2 flex items-center gap-2 overflow-x-auto">
        {OTA_CHANNELS.map((ch) => {
          const isSelected = activeStreamId === ch.streamId;
          return (
            <button
              key={ch.streamId}
              type="button"
              disabled={isLive}
              onClick={() => onSelectChannel(ch.streamId)}
              className={`flex items-center gap-3 px-4 py-2.5 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                isSelected
                  ? 'bg-[#1A1E28] border border-white/15 text-[#F4F5F7] font-semibold'
                  : 'text-[#9BA1AE] hover:text-[#F4F5F7]'
              }`}
            >
              <span className="font-mono text-rose-400">CH {ch.otaChannel}</span>
              <span>{ch.name}</span>
              {ch.defaultVisibility === 'private' && (
                <Lock className="w-3 h-3 text-amber-400" />
              )}
            </button>
          );
        })}
      </div>

      {captureError && (
        <div className="mb-6 bg-rose-950/40 border border-rose-500/30 rounded-xl px-4 py-3 text-sm text-rose-200">
          {captureError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Preview Monitor & Source Controls */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          <div className="relative aspect-video bg-[#080A0D] border border-white/10 rounded-xl overflow-hidden">
            <video
              ref={previewVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain ${captureReady ? 'block' : 'hidden'}`}
            />
            {!captureReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <Sparkles className="w-7 h-7 text-[#9BA1AE] mb-3" />
                <p className="text-sm font-medium text-[#F4F5F7] mb-1">
                  Initialize WebRTC Ingest Source
                </p>
                <p className="text-xs text-[#9BA1AE] max-w-sm mb-5">
                  Preview your 1080p60 camera, screen share, or Wind Sports live telemetry canvas before transmitting.
                </p>
                <button
                  type="button"
                  onClick={() => void initializeSource(sourceMode, resolution)}
                  className="px-4 py-2 text-xs font-semibold bg-[#1A1E28] hover:bg-[#232836] border border-white/12 text-[#F4F5F7] rounded-lg transition-colors cursor-pointer"
                >
                  Initialize Preview
                </button>
              </div>
            )}

            {isLive && (
              <div className="absolute top-4 left-4 flex items-center gap-2.5 bg-[#0B0D11]/85 border border-white/12 rounded-md px-3 py-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-rose-400">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  ON AIR · CH {activePreset.otaChannel}
                </span>
                <span className="text-white/20">/</span>
                <span className="font-mono text-[#F4F5F7] tabular-nums">
                  {telemetry.bitrateMbps} Mbps · {telemetry.fps} fps
                </span>
              </div>
            )}
          </div>

          {/* Input Source Buttons */}
          <div className="bg-[#13161D] border border-white/8 rounded-xl p-5">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
                Video Source &amp; Audio Monitor
              </h2>
              <span className="font-mono text-xs text-[#9BA1AE] tabular-nums">
                Audio Gain: {audioLevel}%
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <button
                type="button"
                disabled={isLive}
                onClick={() => void initializeSource('camera', resolution)}
                className={`flex items-center justify-center gap-2 px-4 py-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  sourceMode === 'camera' && captureReady
                    ? 'bg-[#1A1E28] border-rose-500 text-white'
                    : 'bg-[#0B0D11] border-white/10 text-[#C4C9D4] hover:border-white/25'
                }`}
              >
                <Camera className="w-4 h-4" />
                Camera + Mic
              </button>
              <button
                type="button"
                disabled={isLive}
                onClick={() => void initializeSource('screen', resolution)}
                className={`flex items-center justify-center gap-2 px-4 py-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  sourceMode === 'screen' && captureReady
                    ? 'bg-[#1A1E28] border-rose-500 text-white'
                    : 'bg-[#0B0D11] border-white/10 text-[#C4C9D4] hover:border-white/25'
                }`}
              >
                <Monitor className="w-4 h-4" />
                Screen Share
              </button>
              <button
                type="button"
                disabled={isLive}
                onClick={() => void initializeSource('studio-feed', resolution)}
                className={`flex items-center justify-center gap-2 px-4 py-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  sourceMode === 'studio-feed' && captureReady
                    ? 'bg-[#1A1E28] border-rose-500 text-white'
                    : 'bg-[#0B0D11] border-white/10 text-[#C4C9D4] hover:border-white/25'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                Wind Sports Feed
              </button>
            </div>

            <div className="h-1.5 w-full bg-[#0B0D11] rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-100"
                style={{ width: `${audioLevel}%` }}
              />
            </div>
          </div>
        </div>

        {/* Right: Broadcast Metadata & Source Encryption Settings */}
        <div className="lg:col-span-5 bg-[#13161D] border border-white/8 rounded-xl p-6 flex flex-col gap-5">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Channel Metadata &amp; Source Encryption
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="stream-title"
                className="block text-xs font-medium text-[#9BA1AE] mb-1.5"
              >
                Program Title
              </label>
              <input
                id="stream-title"
                type="text"
                maxLength={120}
                value={title}
                disabled={isLive}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full bg-[#0B0D11] border border-white/12 focus:border-rose-500 rounded-lg px-3.5 py-2.5 text-sm text-[#F4F5F7] focus:outline-none disabled:opacity-60"
              />
            </div>
            <div>
              <label
                htmlFor="sport-cat"
                className="block text-xs font-medium text-[#9BA1AE] mb-1.5"
              >
                Program Category
              </label>
              <input
                id="sport-cat"
                type="text"
                maxLength={64}
                value={sportCategory}
                disabled={isLive}
                onChange={(e) => setSportCategory(e.target.value)}
                className="w-full bg-[#0B0D11] border border-white/12 focus:border-rose-500 rounded-lg px-3.5 py-2.5 text-sm text-[#F4F5F7] focus:outline-none disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="stream-desc"
              className="block text-xs font-medium text-[#9BA1AE] mb-1.5"
            >
              Broadcast Notes
            </label>
            <textarea
              id="stream-desc"
              rows={2}
              maxLength={500}
              value={description}
              disabled={isLive}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-[#0B0D11] border border-white/12 focus:border-rose-500 rounded-lg px-3.5 py-2.5 text-sm text-[#F4F5F7] focus:outline-none disabled:opacity-60 resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="block text-xs font-medium text-[#9BA1AE] mb-1.5">
                HD Profile
              </span>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#0B0D11] border border-white/10 rounded-lg">
                {(['720p60', '1080p60', '1440p60'] as StreamResolution[]).map((res) => (
                  <button
                    key={res}
                    type="button"
                    disabled={isLive}
                    onClick={() => setResolution(res)}
                    className={`py-2 text-xs font-mono rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                      resolution === res
                        ? 'bg-[#1A1E28] text-white font-semibold'
                        : 'text-[#9BA1AE] hover:text-white'
                    }`}
                  >
                    {res}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-[#9BA1AE] mb-1.5">
                Channel Encryption
              </span>
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0B0D11] border border-white/10 rounded-lg">
                <button
                  type="button"
                  disabled={isLive}
                  onClick={() => setVisibility('public')}
                  className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                    visibility === 'public'
                      ? 'bg-[#1A1E28] text-white font-semibold'
                      : 'text-[#9BA1AE] hover:text-white'
                  }`}
                >
                  Public OTA
                </button>
                <button
                  type="button"
                  disabled={isLive}
                  onClick={() => setVisibility('private')}
                  className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                    visibility === 'private'
                      ? 'bg-emerald-950/70 text-emerald-300 font-semibold'
                      : 'text-[#9BA1AE] hover:text-white'
                  }`}
                >
                  Private E2EE
                </button>
              </div>
            </div>
          </div>

          {visibility === 'private' && (
            <div>
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#9BA1AE] mb-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-400" />
                Temporary Key Expiration (TTL)
              </span>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-[#0B0D11] border border-white/10 rounded-lg">
                {TTL_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onKeyTtlChange(opt.value)}
                    className={`py-2 text-xs font-mono rounded-md transition-colors cursor-pointer ${
                      keyTtlMinutes === opt.value
                        ? 'bg-[#1A1E28] text-emerald-300 font-semibold'
                        : 'text-[#9BA1AE] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Pipeline & Recipient Summary */}
          <div className="pt-4 border-t border-white/8 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-[#9BA1AE]">
                {visibility === 'private' ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5 text-[#9BA1AE]" />
                )}
                {visibility === 'private'
                  ? 'Active Premium Recipients'
                  : 'WebRTC Pipeline'}
              </span>
              <span className="font-mono text-[#F4F5F7] tabular-nums">
                {visibility === 'private'
                  ? `${activeFollowers.length} premium users`
                  : 'DTLS-SRTP Open OTA'}
              </span>
            </div>
            {visibility === 'private' && (
              <p className="text-xs text-[#9BA1AE] leading-relaxed">
                Media frames are encrypted at the source via WebRTC Insertable Streams (AES-256-GCM) and temporary decryption keys expire automatically after {keyTtlMinutes} minutes.
                {keyFingerprint ? ` Fingerprint: ${keyFingerprint}` : ''}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
