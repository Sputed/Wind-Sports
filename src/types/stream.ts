export const SOLE_BROADCASTER_EMAIL = 'onexavyp@gmail.com';

export type StreamVisibility = 'public' | 'private';
export type StreamResolution = '720p60' | '1080p60' | '1440p60';
export type TransportMode = 'webrtc' | 'webrtc-e2ee' | 'encrypted-relay';
export type VideoSourceMode = 'camera' | 'screen' | 'studio-feed';

export interface OtaChannelPreset {
  streamId: string;
  otaChannel: string;
  name: string;
  sportCategory: string;
  defaultVisibility: StreamVisibility;
  tagline: string;
}

export const OTA_CHANNELS: OtaChannelPreset[] = [
  {
    streamId: 'wind-sports-main',
    otaChannel: '14.1',
    name: 'Wind Sports HD',
    sportCategory: 'Championship Feed',
    defaultVisibility: 'public',
    tagline: 'Primary Over-the-Air 1080p60 Ultra-Low-Latency WebRTC Broadcast',
  },
  {
    streamId: 'wind-sports-vault',
    otaChannel: '14.2',
    name: 'Wind Sports Vault',
    sportCategory: 'Premium Encrypted',
    defaultVisibility: 'private',
    tagline: 'Source-Encrypted AES-256-GCM Feed for Active Premium Followers',
  },
  {
    streamId: 'wind-sports-sideline',
    otaChannel: '14.3',
    name: 'Wind Sports Sideline',
    sportCategory: 'Tactical Telemetry',
    defaultVisibility: 'public',
    tagline: 'Alternate Field & Wind-Telemetry Secondary OTA Subchannel',
  },
];

export interface StreamDoc {
  streamId: string;
  otaChannel: string;
  sportCategory: string;
  title: string;
  description: string;
  visibility: StreamVisibility;
  isLive: boolean;
  resolution: StreamResolution;
  broadcasterUid: string;
  broadcasterHandle: string;
  keyFingerprint: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface PremiumFollowerDoc {
  uid: string;
  displayName: string;
  email: string;
  ecdhPublicKey: string;
  status: 'active' | 'revoked';
  tier: 'premium' | 'vip' | 'founding';
  grantedBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface PremiumRequestDoc {
  uid: string;
  displayName: string;
  email: string;
  ecdhPublicKey: string;
  note: string;
  status: 'pending' | 'approved' | 'declined';
  createdAt: unknown;
  updatedAt: unknown;
}

export interface KeyGrantDoc {
  streamId: string;
  followerUid: string;
  broadcasterUid: string;
  broadcasterEcdhPublicKey: string;
  wrappedKeyCiphertext: string;
  wrappedKeyIv: string;
  keyFingerprint: string;
  ttlMinutes: number;
  expiresAt: unknown;
  grantedAt: unknown;
}

export interface ChatMessageItem {
  id: string;
  streamId: string;
  senderUid: string;
  senderName: string;
  senderRole: 'broadcaster' | 'premium' | 'viewer';
  text: string;
  isEncrypted: boolean;
  ciphertext: string;
  iv: string;
  pinned: boolean;
  createdAt: number;
  decryptedText?: string;
  decryptionFailed?: boolean;
}

export interface StreamTelemetry {
  fps: number;
  bitrateMbps: number;
  rttMs: number;
  jitterMs: number;
  codec: string;
  resolutionLabel: string;
  transportLabel: string;
  encrypted: boolean;
}

export interface RoomParticipant {
  clientId: string;
  displayName: string;
  role: 'broadcaster' | 'premium' | 'viewer';
}
