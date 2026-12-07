import { Lock, Radio, ShieldCheck } from 'lucide-react';
import {
  OTA_CHANNELS,
  SOLE_BROADCASTER_EMAIL,
  type StreamDoc,
} from '../types/stream';

interface EncryptedVaultViewProps {
  streams: StreamDoc[];
  activeStreamId: string;
  isPremiumFollower: boolean;
  onSelectStream: (streamId: string) => void;
  onOpenPremium: () => void;
}

export function EncryptedVaultView({
  streams,
  activeStreamId,
  isPremiumFollower,
  onSelectStream,
  onOpenPremium,
}: EncryptedVaultViewProps) {
  // Merge live Firestore channel records with Wind Sports OTA channel presets
  const channelCards = OTA_CHANNELS.map((preset) => {
    const live = streams.find((s) => s.streamId === preset.streamId);
    return {
      streamId: preset.streamId,
      otaChannel: live?.otaChannel || preset.otaChannel,
      sportCategory: live?.sportCategory || preset.sportCategory,
      title: live?.title || preset.name,
      description: live?.description || preset.tagline,
      visibility: live?.visibility || preset.defaultVisibility,
      isLive: live?.isLive || false,
      resolution: live?.resolution || '1080p60',
      keyFingerprint:
        live?.keyFingerprint ||
        (preset.defaultVisibility === 'private' ? 'AES-256-GCM E2EE' : 'Open WebRTC'),
    };
  });

  return (
    <section className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 flex flex-col gap-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#9BA1AE] mb-1">
            Over-the-Air Subchannel Lineup · Sole Ingest {SOLE_BROADCASTER_EMAIL}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F5F7]">
            Wind Sports Channel Guide
          </h1>
        </div>
        {!isPremiumFollower && (
          <button
            type="button"
            onClick={onOpenPremium}
            className="px-4 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Request Premium Key
          </button>
        )}
      </div>

      {/* OTA Subchannel Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {channelCards.map((item) => {
          const isSelected = item.streamId === activeStreamId;
          const isPrivate = item.visibility === 'private';

          return (
            <button
              key={item.streamId}
              type="button"
              onClick={() => onSelectStream(item.streamId)}
              className={`text-left bg-[#13161D] border rounded-xl overflow-hidden transition-colors cursor-pointer ${
                isSelected
                  ? 'border-rose-500/70'
                  : 'border-white/8 hover:border-white/20'
              }`}
            >
              <div className="relative aspect-video bg-[#080A0D]">
                <img
                  src={
                    isPrivate
                      ? '/src/assets/images/wind_sports_vault_slate_1795596353767.jpg'
                      : '/src/assets/images/wind_sports_ota_slate_1795596354860.jpg'
                  }
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover opacity-75"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-transparent to-transparent" />
                <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-[#F4F5F7]">
                    CH {item.otaChannel} · {item.resolution}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 font-medium ${
                      item.isLive ? 'text-rose-400' : 'text-[#9BA1AE]'
                    }`}
                  >
                    {item.isLive ? (
                      <>
                        <Radio className="w-3.5 h-3.5" />
                        On Air
                      </>
                    ) : isPrivate ? (
                      <>
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                        Encrypted
                      </>
                    ) : (
                      'Standby'
                    )}
                  </span>
                </div>
              </div>

              <div className="p-5">
                <p className="text-[11px] font-medium text-[#9BA1AE] mb-1">
                  {item.sportCategory}
                </p>
                <h2 className="font-display text-base font-semibold text-[#F4F5F7] truncate mb-1">
                  {item.title}
                </h2>
                <p className="text-xs text-[#9BA1AE] line-clamp-2 mb-3">
                  {item.description}
                </p>
                <div className="flex items-center justify-between text-[11px] font-mono text-[#6B7280] pt-3 border-t border-white/8">
                  <span>{isPrivate ? 'Source E2EE' : 'WebRTC DTLS'}</span>
                  <span className="truncate max-w-[150px]">{item.keyFingerprint}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Secure Pipeline Reference */}
      <div className="bg-[#13161D] border border-white/8 rounded-xl p-6">
        <div className="flex items-center gap-2.5 mb-4">
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Source-Encrypted WebRTC &amp; Temporary Key Architecture
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs text-[#9BA1AE] leading-relaxed">
          <div>
            <p className="text-[#F4F5F7] font-semibold mb-1">
              01. Exclusive Ingest Authentication
            </p>
            <p>
              Both the server ingestion gate and Firestore security rules validate Firebase ID tokens and lock stream broadcasting solely to {SOLE_BROADCASTER_EMAIL}.
            </p>
          </div>
          <div>
            <p className="text-[#F4F5F7] font-semibold mb-1">
              02. Temporary Premium Key Grants
            </p>
            <p>
              Only accounts holding verified &apos;premium&apos; status can fetch their ECDH-wrapped key envelope, bounded by an enforced Firestore expiration timestamp (`expiresAt`).
            </p>
          </div>
          <div>
            <p className="text-[#F4F5F7] font-semibold mb-1">
              03. Source-Level WebRTC Frame Cipher
            </p>
            <p>
              Private OTA broadcasts encrypt encoded video and audio frames at the source via WebRTC Insertable Streams (`AES-256-GCM`) before media leaves the broadcaster&apos;s device.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
