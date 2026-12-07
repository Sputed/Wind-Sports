import { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Lock,
  Maximize2,
  Radio,
  RefreshCw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  OTA_CHANNELS,
  SOLE_BROADCASTER_EMAIL,
  type StreamDoc,
  type StreamTelemetry,
  type TransportMode,
} from '../types/stream';

interface LivePlayerStageProps {
  stream: StreamDoc | null;
  activeStreamId: string;
  streams: StreamDoc[];
  isLive: boolean;
  transportMode?: TransportMode;
  isBroadcaster: boolean;
  isPremiumFollower: boolean;
  hasUnlockedKey: boolean;
  keyExpiresAtMs: number | null;
  hasRemoteVideo: boolean;
  viewerCount: number;
  telemetry: StreamTelemetry;
  remoteVideoRef: React.RefObject<HTMLVideoElement | null>;
  encryptedCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  localPreviewStream: MediaStream | null;
  onSelectChannel: (streamId: string) => void;
  onRequestOffer: () => void;
  onOpenStudio: () => void;
  onOpenPremium: () => void;
  onSignIn: () => void;
  isSignedIn: boolean;
}

function formatRemaining(msRemaining: number): string {
  if (msRemaining <= 0) return 'Expired';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function LivePlayerStage({
  stream,
  activeStreamId,
  streams,
  isLive,
  transportMode,
  isBroadcaster,
  isPremiumFollower,
  hasUnlockedKey,
  keyExpiresAtMs,
  hasRemoteVideo,
  viewerCount,
  telemetry,
  remoteVideoRef,
  encryptedCanvasRef,
  localPreviewStream,
  onSelectChannel,
  onRequestOffer,
  onOpenStudio,
  onOpenPremium,
  onSignIn,
  isSignedIn,
}: LivePlayerStageProps) {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const [muted, setMuted] = useState(true);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!keyExpiresAtMs) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [keyExpiresAtMs]);

  const isPrivate = stream?.visibility === 'private';
  const canViewPrivate = isBroadcaster || (isPremiumFollower && hasUnlockedKey);
  const showLockedVault = isLive && isPrivate && !canViewPrivate;
  const showBroadcasterLocalFeed = isLive && isBroadcaster && Boolean(localPreviewStream);
  const useCanvasFallback = isPrivate && transportMode === 'encrypted-relay';
  const showEncryptedCanvas =
    isLive && isPrivate && canViewPrivate && !isBroadcaster && useCanvasFallback;
  const showWebRtcVideo =
    isLive && !showLockedVault && !showBroadcasterLocalFeed && !useCanvasFallback;

  const activePreset = OTA_CHANNELS.find((c) => c.streamId === activeStreamId);
  const channelNum = stream?.otaChannel || activePreset?.otaChannel || '14.1';

  const toggleFullscreen = () => {
    const el = stageContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen();
    }
  };

  return (
    <div className="flex flex-col gap-5 min-w-0">
      {/* OTA Subchannel Tuner Bar */}
      <div className="bg-[#13161D] border border-white/8 rounded-xl p-2 flex items-center gap-2 overflow-x-auto">
        {OTA_CHANNELS.map((ch) => {
          const liveDoc = streams.find((s) => s.streamId === ch.streamId);
          const isSelected = activeStreamId === ch.streamId;
          const chLive = liveDoc?.isLive ?? (isSelected ? isLive : false);
          const chPrivate =
            (liveDoc?.visibility ?? ch.defaultVisibility) === 'private';

          return (
            <button
              key={ch.streamId}
              type="button"
              onClick={() => onSelectChannel(ch.streamId)}
              className={`flex items-center gap-3 px-4 py-2.5 rounded-lg text-left transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-[#1A1E28] border border-white/15 text-[#F4F5F7]'
                  : 'border border-transparent text-[#9BA1AE] hover:text-[#F4F5F7] hover:bg-white/[0.03]'
              }`}
            >
              <span className="font-mono text-xs font-semibold text-rose-400">
                CH {ch.otaChannel}
              </span>
              <span className="text-xs font-medium">{ch.name}</span>
              {chPrivate && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
              {chLive && (
                <span className="text-[11px] font-semibold text-rose-400">
                  ON AIR
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Primary 16:9 OTA Cinema Broadcast Stage */}
      <div
        ref={stageContainerRef}
        className="relative w-full aspect-video bg-[#080A0D] border border-white/10 rounded-xl overflow-hidden"
      >
        {/* WebRTC HD Video Playback Element (Public WebRTC + Source-Encrypted WebRTC E2EE) */}
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted={muted}
          className={`w-full h-full object-contain bg-black ${
            showWebRtcVideo && hasRemoteVideo ? 'block' : 'hidden'
          }`}
        />

        {/* Broadcaster Self-Preview Mirror when On Air */}
        {showBroadcasterLocalFeed && (
          <video
            autoPlay
            playsInline
            muted
            ref={(el) => {
              if (el && localPreviewStream && el.srcObject !== localPreviewStream) {
                el.srcObject = localPreviewStream;
              }
            }}
            className="w-full h-full object-contain bg-black"
          />
        )}

        {/* Fallback Canvas for browsers without WebRTC Encoded Insertable Streams */}
        <canvas
          ref={encryptedCanvasRef}
          className={`w-full h-full object-contain bg-black ${
            showEncryptedCanvas && hasRemoteVideo ? 'block' : 'hidden'
          }`}
        />

        {/* Locked Encrypted Private Channel State */}
        {showLockedVault && (
          <div className="absolute inset-0">
            <img
              src="/src/assets/images/wind_sports_vault_slate_1795596353767.jpg"
              alt="Wind Sports encrypted control room"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/75 to-[#0B0D11]/45 flex flex-col items-center justify-center p-6 text-center">
              <div className="w-12 h-12 rounded-xl bg-[#13161D]/90 border border-white/15 flex items-center justify-center mb-4">
                <Lock className="w-5 h-5 text-amber-400" />
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#F4F5F7] mb-2 max-w-md text-balance">
                CH {channelNum} Encrypted at Source
              </h2>
              <p className="text-sm text-[#9BA1AE] max-w-md mb-6 leading-relaxed">
                {isSignedIn
                  ? 'This Wind Sports private feed is encrypted with AES-256-GCM before transmission. A temporary decryption key issued to active premium followers by onexavyp@gmail.com is required to view.'
                  : 'Sign in with Google to validate your premium status and unwrap a temporary decryption key.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {!isSignedIn ? (
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="px-5 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Sign In to Verify Premium Status
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenPremium}
                    className="px-5 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isPremiumFollower
                      ? 'Check Temporary Key Grant'
                      : 'Request Premium Access'}
                  </button>
                )}
              </div>
              {stream?.keyFingerprint && (
                <p className="mt-5 font-mono text-xs text-[#9BA1AE]">
                  Active Cipher Fingerprint: {stream.keyFingerprint}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Connecting / Handshake State */}
        {isLive &&
          !showLockedVault &&
          !showBroadcasterLocalFeed &&
          !hasRemoteVideo && (
            <div className="absolute inset-0 bg-[#0B0D11]/90 flex flex-col items-center justify-center p-6 text-center">
              <Radio className="w-7 h-7 text-rose-500 mb-3" />
              <p className="text-sm font-medium text-[#F4F5F7] mb-1">
                {isPrivate
                  ? 'Unwrapping Temporary Key & Decrypting WebRTC Feed'
                  : 'Tuning Wind Sports HD WebRTC Feed'}
              </p>
              <p className="text-xs text-[#9BA1AE] mb-4">
                Negotiating ultra-low-latency HD stream with {SOLE_BROADCASTER_EMAIL}
              </p>
              <button
                type="button"
                onClick={onRequestOffer}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1A1E28] hover:bg-[#232836] border border-white/10 text-[#F4F5F7] rounded-lg transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reconnect WebRTC Stream
              </button>
            </div>
          )}

        {/* Offline / OTA Standby Slate */}
        {!isLive && (
          <div className="absolute inset-0">
            <img
              src="/src/assets/images/wind_sports_ota_slate_1795596354860.jpg"
              alt="Wind Sports OTA coastal broadcast stadium"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-70"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/55 to-transparent flex flex-col justify-end p-6 sm:p-8">
              <p className="text-xs font-medium text-[#C4C9D4] mb-1.5">
                Wind Sports OTA · CH {channelNum} · Authorized Ingest {SOLE_BROADCASTER_EMAIL}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F5F7] max-w-xl text-balance mb-3">
                {stream?.title || activePreset?.name || 'Wind Sports HD'}
              </h2>
              <p className="text-sm text-[#C4C9D4] max-w-xl mb-5 leading-relaxed">
                {stream?.description ||
                  activePreset?.tagline ||
                  'Standby for ultra-low-latency WebRTC broadcast from onexavyp@gmail.com.'}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {isBroadcaster ? (
                  <button
                    type="button"
                    onClick={onOpenStudio}
                    className="px-5 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Open Broadcast Desk
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenPremium}
                    className="px-4 py-2 text-sm font-medium bg-[#1A1E28]/90 hover:bg-[#232836] border border-white/15 text-[#F4F5F7] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isPremiumFollower
                      ? 'Premium Status Verified'
                      : 'Request Premium Channel Access'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* OTA Broadcast Bug Overlay (Rendered ONLY when actually On Air) */}
        {isLive && (
          <div className="absolute top-4 left-4 right-4 flex items-center justify-between gap-3 pointer-events-none">
            <div className="flex items-center gap-3 bg-[#0B0D11]/85 backdrop-blur-sm border border-white/10 rounded-md px-3 py-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                ON AIR
              </span>
              <span className="text-white/20" aria-hidden="true">
                /
              </span>
              <span className="font-mono text-xs text-[#F4F5F7]">
                CH {channelNum}
              </span>
              <span className="text-white/20" aria-hidden="true">
                /
              </span>
              <span className="font-mono text-xs text-[#F4F5F7]">
                {telemetry.resolutionLabel}
              </span>
              {isPrivate && (
                <>
                  <span className="text-white/20" aria-hidden="true">
                    /
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    E2EE
                  </span>
                </>
              )}
            </div>

            {isPrivate && canViewPrivate && keyExpiresAtMs && (
              <div className="hidden sm:flex items-center gap-2 bg-[#0B0D11]/85 backdrop-blur-sm border border-white/10 rounded-md px-3 py-1.5 text-xs font-mono text-emerald-300 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                Key TTL: {formatRemaining(keyExpiresAtMs - nowMs)}
              </div>
            )}
          </div>
        )}

        {/* Bottom-Right Playback Controls */}
        {isLive && !showLockedVault && (
          <div className="absolute bottom-4 right-4 flex items-center gap-2">
            {!useCanvasFallback && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                className="p-2.5 bg-[#0B0D11]/85 hover:bg-[#1A1E28] border border-white/15 rounded-lg text-[#F4F5F7] transition-colors cursor-pointer"
              >
                {muted ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label="Toggle fullscreen"
              className="p-2.5 bg-[#0B0D11]/85 hover:bg-[#1A1E28] border border-white/15 rounded-lg text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* OTA Broadcast Technical Readout */}
      <div className="bg-[#13161D] border border-white/8 rounded-xl p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#1A1E28] border border-white/10 shrink-0 flex items-center justify-center">
              {!avatarFailed ? (
                <img
                  src="/src/assets/images/broadcaster_avatar_1795595632932.jpg"
                  alt="Wind Sports broadcaster portrait"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="font-display font-bold text-sm text-[#F4F5F7]">
                  WS
                </span>
              )}
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg sm:text-xl font-semibold text-[#F4F5F7] truncate">
                {stream?.title || activePreset?.name || 'Wind Sports HD'}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9BA1AE] mt-1">
                <span className="font-mono text-[#F4F5F7]">CH {channelNum}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#F4F5F7] font-medium">
                  {SOLE_BROADCASTER_EMAIL}
                </span>
                <span aria-hidden="true">·</span>
                <span>{isPrivate ? 'Source-Encrypted Vault' : 'Public OTA Feed'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {viewerCount} {viewerCount === 1 ? 'Viewer' : 'Viewers'}
                </span>
              </div>
            </div>
          </div>

          {isBroadcaster && (
            <button
              type="button"
              onClick={onOpenStudio}
              className="px-4 py-2 text-xs font-semibold bg-[#1A1E28] hover:bg-[#232836] border border-white/12 text-[#F4F5F7] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Broadcast Desk
            </button>
          )}
        </div>

        {/* 4-column unboxed playback telemetry strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-white/8">
          <div>
            <p className="text-xs text-[#9BA1AE] mb-1">Pipeline</p>
            <p className="text-sm font-medium text-[#F4F5F7]">
              {isLive ? telemetry.transportLabel : 'OTA Standby'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA1AE] mb-1">HD Delivery</p>
            <p className="font-mono text-sm text-[#F4F5F7] tabular-nums">
              {isLive
                ? `${telemetry.resolutionLabel} · ${telemetry.fps} fps`
                : stream?.resolution || '1080p60'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA1AE] mb-1">Latency &amp; Bitrate</p>
            <p className="font-mono text-sm text-[#F4F5F7] tabular-nums">
              {isLive
                ? `${telemetry.bitrateMbps} Mbps · ${telemetry.rttMs} ms`
                : '0.00 Mbps'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA1AE] mb-1">
              {isPrivate ? 'Temporary Key TTL' : 'Codec & Jitter'}
            </p>
            <p className="font-mono text-sm text-[#F4F5F7] truncate tabular-nums">
              {isPrivate
                ? keyExpiresAtMs
                  ? formatRemaining(keyExpiresAtMs - nowMs)
                  : stream?.keyFingerprint || 'AES-256-GCM'
                : isLive
                ? `${telemetry.codec} · ${telemetry.jitterMs} ms`
                : 'VP9 / WebRTC'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
