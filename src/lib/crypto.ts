// Web Crypto API engine for ECDH P-256 temporary key wrapping, WebRTC source encryption, & AES-256-GCM frame/chat cipher

const DB_NAME = 'wind_sports_keystore_v1';
const STORE_NAME = 'ecdh_keys';

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface StoredEcdhKeypair {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
}

export async function ensureFollowerEcdhKeypair(uid: string): Promise<{
  publicKeyJson: string;
  privateKey: CryptoKey;
}> {
  const existing = await idbGet<StoredEcdhKeypair>(`ecdh:${uid}`);
  if (existing?.publicJwk && existing?.privateJwk) {
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      existing.privateJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveKey']
    );
    return {
      publicKeyJson: JSON.stringify(existing.publicJwk),
      privateKey,
    };
  }

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey']
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  await idbSet(`ecdh:${uid}`, { publicJwk, privateJwk });

  const nonExtractablePrivate = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );
  return {
    publicKeyJson: JSON.stringify(publicJwk),
    privateKey: nonExtractablePrivate,
  };
}

export async function computeKeyFingerprint(aesKey: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey('raw', aesKey);
  const hash = await crypto.subtle.digest('SHA-256', raw);
  const hex = Array.from(new Uint8Array(hash))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`.toUpperCase();
}

export async function generateStreamSessionKey(): Promise<{
  key: CryptoKey;
  fingerprint: string;
}> {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const fingerprint = await computeKeyFingerprint(key);
  return { key, fingerprint };
}

export async function wrapStreamKeyForFollower(
  streamKey: CryptoKey,
  followerPublicKeyJson: string,
  fingerprint: string
): Promise<{
  broadcasterEcdhPublicKey: string;
  wrappedKeyCiphertext: string;
  wrappedKeyIv: string;
  keyFingerprint: string;
}> {
  const followerJwk = JSON.parse(followerPublicKeyJson) as JsonWebKey;
  const followerPubKey = await crypto.subtle.importKey(
    'jwk',
    followerJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey']
  );

  const wrappingKey = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: followerPubKey },
    ephemeral.privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const rawStreamKey = await crypto.subtle.exportKey('raw', streamKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    rawStreamKey
  );

  const broadcasterEcdhPublicJwk = await crypto.subtle.exportKey('jwk', ephemeral.publicKey);
  return {
    broadcasterEcdhPublicKey: JSON.stringify(broadcasterEcdhPublicJwk),
    wrappedKeyCiphertext: bytesToBase64(new Uint8Array(encrypted)),
    wrappedKeyIv: bytesToBase64(iv),
    keyFingerprint: fingerprint,
  };
}

export async function unwrapStreamKeyForFollower(
  uid: string,
  broadcasterEcdhPublicKeyJson: string,
  wrappedKeyCiphertext: string,
  wrappedKeyIv: string
): Promise<{ key: CryptoKey; fingerprint: string }> {
  const { privateKey } = await ensureFollowerEcdhKeypair(uid);
  const broadcasterJwk = JSON.parse(broadcasterEcdhPublicKeyJson) as JsonWebKey;
  const broadcasterPubKey = await crypto.subtle.importKey(
    'jwk',
    broadcasterJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const unwrappingKey = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: broadcasterPubKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const iv = base64ToBytes(wrappedKeyIv);
  const ciphertext = base64ToBytes(wrappedKeyCiphertext);
  const rawStreamKey = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    unwrappingKey,
    ciphertext.buffer as ArrayBuffer
  );

  const streamKey = await crypto.subtle.importKey(
    'raw',
    rawStreamKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const fingerprint = await computeKeyFingerprint(streamKey);
  return { key: streamKey, fingerprint };
}

// Check browser support for WebRTC Encoded Insertable Streams (source-level E2EE over RTP)
export function supportsWebRtcEncodedStreams(): boolean {
  return (
    typeof RTCRtpSender !== 'undefined' &&
    typeof (RTCRtpSender.prototype as unknown as { createEncodedStreams?: unknown })
      .createEncodedStreams === 'function' &&
    typeof RTCRtpReceiver !== 'undefined' &&
    typeof (RTCRtpReceiver.prototype as unknown as { createEncodedStreams?: unknown })
      .createEncodedStreams === 'function'
  );
}

// Encrypt encoded WebRTC video/audio frame payload at the source while preserving minimal RTP codec framing header
// Output layout: [unencryptedHeader (10B video / 1B audio)][AES-256-GCM ciphertext+tag][12B IV][1B headerLen][2B magic 0x57 0x53]
export async function encryptWebRtcEncodedFrame(
  streamKey: CryptoKey,
  frameData: ArrayBuffer,
  isVideo: boolean
): Promise<ArrayBuffer> {
  const raw = new Uint8Array(frameData);
  const headerLen = isVideo ? Math.min(10, raw.byteLength) : Math.min(1, raw.byteLength);
  const header = raw.subarray(0, headerLen);
  const payload = raw.subarray(headerLen);

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header },
    streamKey,
    payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer
  );
  const cipherBytes = new Uint8Array(encrypted);

  const out = new Uint8Array(headerLen + cipherBytes.length + 12 + 3);
  out.set(header, 0);
  out.set(cipherBytes, headerLen);
  out.set(iv, headerLen + cipherBytes.length);
  out[headerLen + cipherBytes.length + 12] = headerLen;
  out[headerLen + cipherBytes.length + 13] = 0x57; // 'W'
  out[headerLen + cipherBytes.length + 14] = 0x53; // 'S'
  return out.buffer;
}

export async function decryptWebRtcEncodedFrame(
  streamKey: CryptoKey,
  frameData: ArrayBuffer
): Promise<ArrayBuffer> {
  const raw = new Uint8Array(frameData);
  if (raw.byteLength < 16) {
    throw new Error('Frame too short');
  }
  const len = raw.byteLength;
  if (raw[len - 2] !== 0x57 || raw[len - 1] !== 0x53) {
    throw new Error('Missing Wind Sports E2EE trailer');
  }
  const headerLen = raw[len - 3];
  if (headerLen > len - 15) {
    throw new Error('Corrupt frame header length');
  }
  const header = raw.subarray(0, headerLen);
  const ivStart = len - 15;
  const iv = raw.subarray(ivStart, ivStart + 12);
  const cipherBytes = raw.subarray(headerLen, ivStart);

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: header },
    streamKey,
    cipherBytes.buffer.slice(
      cipherBytes.byteOffset,
      cipherBytes.byteOffset + cipherBytes.byteLength
    ) as ArrayBuffer
  );
  const plainBytes = new Uint8Array(decrypted);
  const out = new Uint8Array(headerLen + plainBytes.length);
  out.set(header, 0);
  out.set(plainBytes, headerLen);
  return out.buffer;
}

// Binary wire format fallback for encrypted live media frames over WebSocket:
// [1 byte magic 0xAE][1 byte frameType: 1=video, 2=audio][12 bytes AES-GCM IV][ciphertext + tag]
export async function encryptBinaryMediaPacket(
  streamKey: CryptoKey,
  frameType: 1 | 2,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    streamKey,
    plaintext.buffer.slice(plaintext.byteOffset, plaintext.byteOffset + plaintext.byteLength) as ArrayBuffer
  );
  const cipherBytes = new Uint8Array(encrypted);
  const packet = new Uint8Array(2 + 12 + cipherBytes.length);
  packet[0] = 0xae;
  packet[1] = frameType;
  packet.set(iv, 2);
  packet.set(cipherBytes, 14);
  return packet;
}

export async function decryptBinaryMediaPacket(
  streamKey: CryptoKey,
  packet: Uint8Array
): Promise<{ frameType: number; plaintext: Uint8Array }> {
  if (packet.byteLength < 15 || packet[0] !== 0xae) {
    throw new Error('Malformed encrypted media packet');
  }
  const frameType = packet[1];
  const iv = packet.subarray(2, 14);
  const ciphertext = packet.subarray(14);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer },
    streamKey,
    ciphertext.buffer.slice(ciphertext.byteOffset, ciphertext.byteOffset + ciphertext.byteLength) as ArrayBuffer
  );
  return { frameType, plaintext: new Uint8Array(decrypted) };
}

export async function encryptChatText(
  streamKey: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    streamKey,
    encoded
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptChatText(
  streamKey: CryptoKey,
  ciphertext: string,
  ivB64: string
): Promise<string> {
  const iv = base64ToBytes(ivB64);
  const bytes = base64ToBytes(ciphertext);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    streamKey,
    bytes.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(decrypted);
}
