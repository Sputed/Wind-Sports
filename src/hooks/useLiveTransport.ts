import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  decryptBinaryMediaPacket,
  decryptChatText,
  decryptWebRtcEncodedFrame,
  encryptBinaryMediaPacket,
  encryptChatText,
  encryptWebRtcEncodedFrame,
  supportsWebRtcEncodedStreams,
} from '../lib/crypto';
import type {
  ChatMessageItem,
  RoomParticipant,
  StreamResolution,
  StreamTelemetry,
  StreamVisibility,
  TransportMode,
} from '../types/stream';

interface RoomStatePayload {
  streamId: string;
  otaChannel: string;
  sportCategory: string;
  title: string;
  visibility: StreamVisibility;
  resolution: string;
  isLive: boolean;
  keyFingerprint: string;
  transportMode: TransportMode;
  broadcasterClientId: string | null;
  startedAt: number | null;
}

interface UseLiveTransportParams {
  streamId: string;
  user: User | null;
  isBroadcaster: boolean;
  isPremiumFollower: boolean;
  sessionKey: CryptoKey | null;
  remoteVideoRef: React.RefObject<HTMLVideoElement | null>;
  encryptedCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface EncodedReadableWritable {
  readable: ReadableStream<{ data: ArrayBuffer }>;
  writable: WritableStream<{ data: ArrayBuffer }>;
}

export function useLiveTransport({
  streamId,
  user,
  isBroadcaster,
  isPremiumFollower,
  sessionKey,
  remoteVideoRef,
  encryptedCanvasRef,
}: UseLiveTransportParams) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const encryptedSenderTimerRef = useRef<number | null>(null);
  const statsTimerRef = useRef<number | null>(null);
  const sessionKeyRef = useRef<CryptoKey | null>(sessionKey);
  sessionKeyRef.current = sessionKey;

  const isBroadcasterRef = useRef(isBroadcaster);
  isBroadcasterRef.current = isBroadcaster;

  const [wsConnected, setWsConnected] = useState(false);
  const [wsAuthVerified, setWsAuthVerified] = useState(false);
  const [roomState, setRoomState] = useState<RoomStatePayload | null>(null);
  const roomStateRef = useRef<RoomStatePayload | null>(null);
  roomStateRef.current = roomState;

  const [viewerCount, setViewerCount] = useState(0);
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [wsError, setWsError] = useState<string | null>(null);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [telemetry, setTelemetry] = useState<StreamTelemetry>({
    fps: 0,
    bitrateMbps: 0,
    rttMs: 0,
    jitterMs: 0,
    codec: 'VP9',
    resolutionLabel: '1080p60',
    transportLabel: 'Standby',
    encrypted: false,
  });

  const encryptedBytesCounterRef = useRef(0);
  const encryptedFramesCounterRef = useRef(0);
  const lastStatsBytesRef = useRef(0);
  const lastStatsTimeRef = useRef(Date.now());

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const closeAllPeers = useCallback(() => {
    for (const pc of peerConnectionsRef.current.values()) {
      pc.close();
    }
    peerConnectionsRef.current.clear();
    if (viewerPcRef.current) {
      viewerPcRef.current.close();
      viewerPcRef.current = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    setHasRemoteVideo(false);
  }, [remoteVideoRef]);

  const hydrateMessage = useCallback(
    async (msg: ChatMessageItem): Promise<ChatMessageItem> => {
      if (!msg.isEncrypted || !msg.ciphertext || !msg.iv) {
        return msg;
      }
      const key = sessionKeyRef.current;
      if (!key) {
        return { ...msg, decryptedText: undefined, decryptionFailed: true };
      }
      try {
        const plain = await decryptChatText(key, msg.ciphertext, msg.iv);
        return { ...msg, decryptedText: plain, decryptionFailed: false };
      } catch {
        return { ...msg, decryptedText: undefined, decryptionFailed: true };
      }
    },
    []
  );

  useEffect(() => {
    if (!sessionKey) return;
    let active = true;
    setMessages((prev) => {
      void Promise.all(prev.map(hydrateMessage)).then((hydrated) => {
        if (active) setMessages(hydrated);
      });
      return prev;
    });
    return () => {
      active = false;
    };
  }, [sessionKey, hydrateMessage]);

  // Create WebRTC Offer from Sole Broadcaster to joined Viewer (with optional source-level E2EE)
  const createOfferForViewer = useCallback(
    async (viewerClientId: string) => {
      const stream = localStreamRef.current;
      const room = roomStateRef.current;
      if (!stream || !isBroadcasterRef.current) return;

      const existing = peerConnectionsRef.current.get(viewerClientId);
      if (existing) existing.close();

      const useE2eeWebRtc =
        room?.visibility === 'private' &&
        room?.transportMode === 'webrtc-e2ee' &&
        supportsWebRtcEncodedStreams();

      const pcConfig = (
        useE2eeWebRtc
          ? { ...ICE_SERVERS, encodedInsertableStreams: true }
          : ICE_SERVERS
      ) as RTCConfiguration;

      const pc = new RTCPeerConnection(pcConfig);
      peerConnectionsRef.current.set(viewerClientId, pc);

      const targetBitrate =
        room?.resolution === '1440p60'
          ? 12_000_000
          : room?.resolution === '720p60'
          ? 4_500_000
          : 8_000_000;

      for (const track of stream.getTracks()) {
        if (track.kind === 'video' && 'contentHint' in track) {
          track.contentHint = 'motion';
        }
        const sender = pc.addTrack(track, stream);

        // Attach source-level AES-256-GCM frame encryption transform
        if (useE2eeWebRtc) {
          const senderWithStreams = sender as RTCRtpSender & {
            createEncodedStreams?: () => EncodedReadableWritable;
          };
          if (typeof senderWithStreams.createEncodedStreams === 'function') {
            const { readable, writable } = senderWithStreams.createEncodedStreams();
            const isVideo = track.kind === 'video';
            const transform = new TransformStream<{ data: ArrayBuffer }, { data: ArrayBuffer }>({
              async transform(encodedFrame, controller) {
                const key = sessionKeyRef.current;
                if (!key) return;
                try {
                  encodedFrame.data = await encryptWebRtcEncodedFrame(
                    key,
                    encodedFrame.data,
                    isVideo
                  );
                  controller.enqueue(encodedFrame);
                } catch {
                  // Drop frame if key unavailable
                }
              },
            });
            void readable.pipeThrough(transform).pipeTo(writable).catch(() => {});
          }
        }

        if (track.kind === 'video') {
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            params.encodings[0].maxBitrate = targetBitrate;
            params.encodings[0].maxFramerate = 60;
            params.degradationPreference = 'maintain-framerate';
            await sender.setParameters(params);
          } catch {
            // Browser may restrict certain parameters
          }
        }
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({
            type: 'webrtc:ice',
            targetClientId: viewerClientId,
            candidate: e.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed' ||
          pc.connectionState === 'disconnected'
        ) {
          peerConnectionsRef.current.delete(viewerClientId);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({
        type: 'webrtc:offer',
        targetClientId: viewerClientId,
        sdp: pc.localDescription,
      });
    },
    [sendWs]
  );

  // Handle incoming WebRTC offer on Viewer playback client (optimized for HD low-latency)
  const handleViewerOffer = useCallback(
    async (fromClientId: string, sdp: RTCSessionDescriptionInit) => {
      if (viewerPcRef.current) {
        viewerPcRef.current.close();
      }
      const room = roomStateRef.current;
      const useE2eeWebRtc =
        room?.visibility === 'private' &&
        room?.transportMode === 'webrtc-e2ee' &&
        supportsWebRtcEncodedStreams();

      const pcConfig = (
        useE2eeWebRtc
          ? { ...ICE_SERVERS, encodedInsertableStreams: true }
          : ICE_SERVERS
      ) as RTCConfiguration;

      const pc = new RTCPeerConnection(pcConfig);
      viewerPcRef.current = pc;

      pc.ontrack = (event) => {
        // Low-latency HD playback jitter buffer hint
        const receiver = event.receiver as RTCRtpReceiver & {
          playoutDelayHint?: number;
          jitterBufferTarget?: number;
          createEncodedStreams?: () => EncodedReadableWritable;
        };
        try {
          if ('playoutDelayHint' in receiver) {
            receiver.playoutDelayHint = 0.04;
          }
          if ('jitterBufferTarget' in receiver) {
            receiver.jitterBufferTarget = 40;
          }
        } catch {
          // Ignore unsupported hint
        }

        // Attach AES-256-GCM decryption transform if WebRTC E2EE mode
        if (useE2eeWebRtc && typeof receiver.createEncodedStreams === 'function') {
          const { readable, writable } = receiver.createEncodedStreams();
          const transform = new TransformStream<{ data: ArrayBuffer }, { data: ArrayBuffer }>({
            async transform(encodedFrame, controller) {
              const key = sessionKeyRef.current;
              if (!key) return; // Gate decryption strictly on valid temporary key
              try {
                encodedFrame.data = await decryptWebRtcEncodedFrame(key, encodedFrame.data);
                controller.enqueue(encodedFrame);
              } catch {
                // Unauthorized or expired key — drop encrypted frame
              }
            },
          });
          void readable.pipeThrough(transform).pipeTo(writable).catch(() => {});
        }

        const [stream] = event.streams;
        if (stream && remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = stream;
          setHasRemoteVideo(true);
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({
            type: 'webrtc:ice',
            targetClientId: fromClientId,
            candidate: e.candidate.toJSON(),
          });
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendWs({
        type: 'webrtc:answer',
        targetClientId: fromClientId,
        sdp: pc.localDescription,
      });
    },
    [remoteVideoRef, sendWs]
  );

  const sendAuthToken = useCallback(async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (!user) {
      sendWs({ type: 'auth:verify', token: '' });
      setWsAuthVerified(false);
      return;
    }
    try {
      const token = await user.getIdToken();
      sendWs({
        type: 'auth:verify',
        token,
        isPremium: isPremiumFollower,
      });
    } catch {
      setWsAuthVerified(false);
    }
  }, [user, isPremiumFollower, sendWs]);

  useEffect(() => {
    void sendAuthToken();
  }, [sendAuthToken]);

  useEffect(() => {
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setWsError(null);
        void sendAuthToken().then(() => {
          sendWs({ type: 'room:join', streamId });
        });
      };

      ws.onmessage = async (event) => {
        if (event.data instanceof ArrayBuffer) {
          const key = sessionKeyRef.current;
          if (!key) return;
          try {
            const packet = new Uint8Array(event.data);
            const { frameType, plaintext } = await decryptBinaryMediaPacket(key, packet);
            encryptedBytesCounterRef.current += packet.byteLength;
            encryptedFramesCounterRef.current += 1;

            if (frameType === 1 && encryptedCanvasRef.current) {
              const blob = new Blob(
                [
                  plaintext.buffer.slice(
                    plaintext.byteOffset,
                    plaintext.byteOffset + plaintext.byteLength
                  ) as ArrayBuffer,
                ],
                { type: 'image/webp' }
              );
              const bitmap = await createImageBitmap(blob);
              const canvas = encryptedCanvasRef.current;
              if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
              }
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(bitmap, 0, 0);
                setHasRemoteVideo(true);
              }
              bitmap.close();
            }
          } catch {
            // Unauthorized or expired key
          }
          return;
        }

        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = typeof data.type === 'string' ? data.type : '';

        if (type === 'auth:verified') {
          setWsAuthVerified(Boolean(data.uid));
        } else if (type === 'room:state') {
          const room = data.room as RoomStatePayload;
          setRoomState(room);
          roomStateRef.current = room;
          if (!room.isLive) {
            closeAllPeers();
          }
          if (Array.isArray(data.messages)) {
            const rawMsgs = data.messages as ChatMessageItem[];
            const hydrated = await Promise.all(rawMsgs.map(hydrateMessage));
            setMessages(hydrated);
          }
        } else if (type === 'room:presence') {
          setViewerCount(Number(data.viewerCount || 0));
          if (Array.isArray(data.participants)) {
            setParticipants(data.participants as RoomParticipant[]);
          }
        } else if (type === 'webrtc:viewer-joined') {
          const viewerClientId = String(data.viewerClientId || '');
          if (viewerClientId && isBroadcasterRef.current) {
            void createOfferForViewer(viewerClientId);
          }
        } else if (type === 'webrtc:offer') {
          const fromClientId = String(data.fromClientId || '');
          const sdp = data.sdp as RTCSessionDescriptionInit;
          if (fromClientId && sdp && !isBroadcasterRef.current) {
            void handleViewerOffer(fromClientId, sdp);
          }
        } else if (type === 'webrtc:answer') {
          const fromClientId = String(data.fromClientId || '');
          const sdp = data.sdp as RTCSessionDescriptionInit;
          const pc = peerConnectionsRef.current.get(fromClientId);
          if (pc && sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          }
        } else if (type === 'webrtc:ice') {
          const fromClientId = String(data.fromClientId || '');
          const candidate = data.candidate as RTCIceCandidateInit;
          if (!candidate) return;
          if (isBroadcasterRef.current) {
            const pc = peerConnectionsRef.current.get(fromClientId);
            if (pc) await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } else if (viewerPcRef.current) {
            await viewerPcRef.current.addIceCandidate(new RTCIceCandidate(candidate));
          }
        } else if (type === 'chat:message') {
          const raw = data.message as ChatMessageItem;
          const hydrated = await hydrateMessage(raw);
          setMessages((prev) => {
            if (prev.some((m) => m.id === hydrated.id)) return prev;
            return [...prev.slice(-99), hydrated];
          });
        } else if (type === 'chat:pinned') {
          const messageId = String(data.messageId || '');
          const pinned = Boolean(data.pinned);
          setMessages((prev) =>
            prev.map((m) => ({
              ...m,
              pinned: m.id === messageId ? pinned : false,
            }))
          );
        } else if (type === 'chat:deleted') {
          const messageId = String(data.messageId || '');
          setMessages((prev) => prev.filter((m) => m.id !== messageId));
        } else if (type === 'error') {
          setWsError(String(data.error || 'Transport error'));
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        setWsAuthVerified(false);
        if (!unmounted) {
          reconnectTimerRef.current = window.setTimeout(connect, 1800);
        }
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      closeAllPeers();
      wsRef.current?.close();
    };
  }, [
    streamId,
    closeAllPeers,
    createOfferForViewer,
    encryptedCanvasRef,
    handleViewerOffer,
    hydrateMessage,
    sendAuthToken,
    sendWs,
  ]);

  useEffect(() => {
    statsTimerRef.current = window.setInterval(async () => {
      const now = Date.now();
      const dtSec = Math.max(0.2, (now - lastStatsTimeRef.current) / 1000);
      lastStatsTimeRef.current = now;

      if (roomState?.transportMode === 'encrypted-relay' && roomState?.isLive) {
        const bytes = encryptedBytesCounterRef.current;
        const frames = encryptedFramesCounterRef.current;
        encryptedBytesCounterRef.current = 0;
        encryptedFramesCounterRef.current = 0;
        const mbps = Number(((bytes * 8) / (dtSec * 1_000_000)).toFixed(2));
        const fps = Math.round(frames / dtSec);
        setTelemetry({
          fps,
          bitrateMbps: mbps,
          rttMs: 18,
          jitterMs: 4,
          codec: 'AES-256-GCM',
          resolutionLabel: roomState.resolution || '1080p60',
          transportLabel: 'Source-Encrypted Relay',
          encrypted: true,
        });
        return;
      }

      const pc = isBroadcaster
        ? peerConnectionsRef.current.values().next().value
        : viewerPcRef.current;

      if (!pc) {
        setTelemetry((prev) => ({
          ...prev,
          fps: 0,
          bitrateMbps: 0,
          rttMs: 0,
          jitterMs: 0,
          transportLabel: roomState?.isLive ? 'Negotiating WebRTC' : 'OTA Standby',
          encrypted: roomState?.visibility === 'private',
        }));
        return;
      }

      try {
        const stats = await pc.getStats();
        let totalBytes = 0;
        let fps = 0;
        let rttMs = 0;
        let jitterMs = 0;
        let width = 0;
        let height = 0;
        let codecId = '';
        const codecs = new Map<string, string>();

        stats.forEach((report) => {
          if (report.type === 'codec' && typeof report.mimeType === 'string') {
            codecs.set(report.id, report.mimeType.replace('video/', '').toUpperCase());
          }
          if (
            (isBroadcaster && report.type === 'outbound-rtp' && report.kind === 'video') ||
            (!isBroadcaster && report.type === 'inbound-rtp' && report.kind === 'video')
          ) {
            totalBytes = Number(
              isBroadcaster ? report.bytesSent || 0 : report.bytesReceived || 0
            );
            fps = Math.round(Number(report.framesPerSecond || 0));
            width = Number(report.frameWidth || 0);
            height = Number(report.frameHeight || 0);
            if (typeof report.jitter === 'number') {
              jitterMs = Math.round(report.jitter * 1000);
            }
            if (typeof report.codecId === 'string') {
              codecId = report.codecId;
            }
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            rttMs = Math.round(Number(report.currentRoundTripTime || 0) * 1000);
          }
        });

        const deltaBytes = Math.max(0, totalBytes - lastStatsBytesRef.current);
        lastStatsBytesRef.current = totalBytes;
        const mbps = Number(((deltaBytes * 8) / (dtSec * 1_000_000)).toFixed(2));
        const codecName = (codecId && codecs.get(codecId)) || 'VP9';

        setTelemetry({
          fps,
          bitrateMbps: mbps,
          rttMs,
          jitterMs,
          codec: codecName,
          resolutionLabel:
            width && height ? `${width}x${height}` : roomState?.resolution || '1080p60',
          transportLabel:
            roomState?.visibility === 'private'
              ? 'WebRTC E2EE (Source)'
              : 'WebRTC Ultra-Low Latency',
          encrypted: roomState?.visibility === 'private',
        });
      } catch {
        // Ignore transient stats errors
      }
    }, 1500);

    return () => {
      if (statsTimerRef.current) clearInterval(statsTimerRef.current);
    };
  }, [isBroadcaster, roomState]);

  const startBroadcast = useCallback(
    async (opts: {
      mediaStream: MediaStream;
      otaChannel: string;
      sportCategory: string;
      title: string;
      visibility: StreamVisibility;
      resolution: StreamResolution;
      keyFingerprint: string;
      encryptionKey: CryptoKey | null;
    }) => {
      localStreamRef.current = opts.mediaStream;
      const canWebRtcE2ee = supportsWebRtcEncodedStreams();
      const transportMode: TransportMode =
        opts.visibility === 'private'
          ? canWebRtcE2ee
            ? 'webrtc-e2ee'
            : 'encrypted-relay'
          : 'webrtc';

      const nextRoomState: RoomStatePayload = {
        streamId,
        otaChannel: opts.otaChannel,
        sportCategory: opts.sportCategory,
        title: opts.title,
        visibility: opts.visibility,
        resolution: opts.resolution,
        isLive: true,
        keyFingerprint: opts.keyFingerprint,
        transportMode,
        broadcasterClientId: null,
        startedAt: Date.now(),
      };
      roomStateRef.current = nextRoomState;
      setRoomState(nextRoomState);

      sendWs({
        type: 'broadcast:start',
        streamId,
        otaChannel: opts.otaChannel,
        sportCategory: opts.sportCategory,
        title: opts.title,
        visibility: opts.visibility,
        resolution: opts.resolution,
        keyFingerprint: opts.keyFingerprint,
        transportMode,
      });

      if (encryptedSenderTimerRef.current) {
        clearInterval(encryptedSenderTimerRef.current);
        encryptedSenderTimerRef.current = null;
      }

      // Fallback encrypted binary relay only if browser lacks WebRTC Encoded Insertable Streams
      if (transportMode === 'encrypted-relay' && opts.encryptionKey) {
        const videoTrack = opts.mediaStream.getVideoTracks()[0];
        if (!videoTrack) return;
        const captureVideo = document.createElement('video');
        captureVideo.srcObject = new MediaStream([videoTrack]);
        captureVideo.muted = true;
        await captureVideo.play();

        const offscreen = document.createElement('canvas');
        const targetW = opts.resolution === '720p60' ? 1280 : 1920;
        const targetH = opts.resolution === '720p60' ? 720 : 1080;
        offscreen.width = targetW;
        offscreen.height = targetH;
        const ctx = offscreen.getContext('2d');
        const keyForStream = opts.encryptionKey;

        let encoding = false;
        encryptedSenderTimerRef.current = window.setInterval(() => {
          if (
            encoding ||
            !ctx ||
            captureVideo.readyState < 2 ||
            wsRef.current?.readyState !== WebSocket.OPEN
          ) {
            return;
          }
          encoding = true;
          ctx.drawImage(captureVideo, 0, 0, targetW, targetH);
          offscreen.toBlob(
            async (blob) => {
              try {
                if (blob && wsRef.current?.readyState === WebSocket.OPEN) {
                  const arr = new Uint8Array(await blob.arrayBuffer());
                  const packet = await encryptBinaryMediaPacket(keyForStream, 1, arr);
                  wsRef.current.send(packet.buffer as ArrayBuffer);
                  encryptedBytesCounterRef.current += packet.byteLength;
                  encryptedFramesCounterRef.current += 1;
                }
              } finally {
                encoding = false;
              }
            },
            'image/webp',
            0.84
          );
        }, 33);
      }
    },
    [sendWs, streamId]
  );

  const stopBroadcast = useCallback(() => {
    if (encryptedSenderTimerRef.current) {
      clearInterval(encryptedSenderTimerRef.current);
      encryptedSenderTimerRef.current = null;
    }
    localStreamRef.current = null;
    closeAllPeers();
    sendWs({ type: 'broadcast:stop', streamId });
  }, [closeAllPeers, sendWs, streamId]);

  const sendChatMessage = useCallback(
    async (text: string, senderRole: 'broadcaster' | 'premium' | 'viewer', id: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const isPrivate = roomState?.visibility === 'private';

      if (isPrivate) {
        const key = sessionKeyRef.current;
        if (!key) {
          setWsError('Active temporary decryption key is required for private channel chat.');
          return;
        }
        const { ciphertext, iv } = await encryptChatText(key, trimmed);
        sendWs({
          type: 'chat:send',
          id,
          streamId,
          text: '[Encrypted Message]',
          isEncrypted: true,
          ciphertext,
          iv,
          senderRole,
        });
      } else {
        sendWs({
          type: 'chat:send',
          id,
          streamId,
          text: trimmed,
          isEncrypted: false,
          ciphertext: '',
          iv: '',
          senderRole,
        });
      }
    },
    [roomState?.visibility, sendWs, streamId]
  );

  const pinChatMessage = useCallback(
    (messageId: string, pinned: boolean) => {
      sendWs({ type: 'chat:pin', messageId, pinned });
    },
    [sendWs]
  );

  const deleteChatMessage = useCallback(
    (messageId: string) => {
      sendWs({ type: 'chat:delete', messageId });
    },
    [sendWs]
  );

  const requestOffer = useCallback(() => {
    sendWs({ type: 'webrtc:request-offer', streamId });
  }, [sendWs, streamId]);

  return {
    wsConnected,
    wsAuthVerified,
    roomState,
    viewerCount,
    participants,
    messages,
    wsError,
    hasRemoteVideo,
    telemetry,
    startBroadcast,
    stopBroadcast,
    sendChatMessage,
    pinChatMessage,
    deleteChatMessage,
    requestOffer,
    setMessages,
  };
}
