import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SOLE_BROADCASTER_EMAIL = 'onexavyp@gmail.com';
const PORT = Number(process.env.PORT || 3000);

interface FirebaseAppletConfig {
  projectId?: string;
}

let firebaseProjectId = '';
const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
if (fs.existsSync(configPath)) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
      firebaseProjectId = parsed.projectId;
    }
  } catch (err) {
    console.error('Failed to read firebase-applet-config.json:', err);
  }
}

const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;
const adminAuth = adminApp ? getAuth(adminApp) : null;

interface ClientSession {
  clientId: string;
  ws: WebSocket;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  isBroadcaster: boolean;
  isPremium: boolean;
  roomId: string | null;
}

interface RoomBroadcastState {
  streamId: string;
  otaChannel: string;
  sportCategory: string;
  title: string;
  visibility: 'public' | 'private';
  resolution: string;
  isLive: boolean;
  keyFingerprint: string;
  transportMode: 'webrtc' | 'webrtc-e2ee' | 'encrypted-relay';
  broadcasterClientId: string | null;
  startedAt: number | null;
}

interface LiveChatMessage {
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
}

const clients = new Map<string, ClientSession>();
const rooms = new Map<string, RoomBroadcastState>();
const roomMessages = new Map<string, LiveChatMessage[]>();

const DEFAULT_CHANNEL_META: Record<
  string,
  { otaChannel: string; title: string; sportCategory: string; visibility: 'public' | 'private' }
> = {
  'wind-sports-main': {
    otaChannel: '14.1',
    title: 'Wind Sports HD — Championship Broadcast',
    sportCategory: 'Championship Feed',
    visibility: 'public',
  },
  'wind-sports-vault': {
    otaChannel: '14.2',
    title: 'Wind Sports Vault — Encrypted Private Feed',
    sportCategory: 'Premium Encrypted',
    visibility: 'private',
  },
  'wind-sports-sideline': {
    otaChannel: '14.3',
    title: 'Wind Sports Sideline — Tactical Telemetry',
    sportCategory: 'Tactical Telemetry',
    visibility: 'public',
  },
};

function getOrCreateRoom(streamId: string): RoomBroadcastState {
  let room = rooms.get(streamId);
  if (!room) {
    const preset = DEFAULT_CHANNEL_META[streamId];
    room = {
      streamId,
      otaChannel: preset?.otaChannel || '14.1',
      sportCategory: preset?.sportCategory || 'Live Sports',
      title: preset?.title || 'Wind Sports HD',
      visibility: preset?.visibility || 'public',
      resolution: '1080p60',
      isLive: false,
      keyFingerprint: preset?.visibility === 'private' ? 'AWAITING-KEY' : 'public-webrtc',
      transportMode: preset?.visibility === 'private' ? 'webrtc-e2ee' : 'webrtc',
      broadcasterClientId: null,
      startedAt: null,
    };
    rooms.set(streamId, room);
  }
  return room;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(
  streamId: string,
  payload: Record<string, unknown>,
  excludeClientId?: string
): void {
  const msg = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (
      client.roomId === streamId &&
      client.clientId !== excludeClientId &&
      client.ws.readyState === WebSocket.OPEN
    ) {
      client.ws.send(msg);
    }
  }
}

function broadcastViewerCount(streamId: string): void {
  let viewerCount = 0;
  const activeNames: { clientId: string; displayName: string; role: string }[] = [];
  for (const client of clients.values()) {
    if (client.roomId === streamId && client.ws.readyState === WebSocket.OPEN) {
      viewerCount += 1;
      activeNames.push({
        clientId: client.clientId,
        displayName: client.displayName,
        role: client.isBroadcaster ? 'broadcaster' : client.isPremium ? 'premium' : 'viewer',
      });
    }
  }
  broadcastToRoom(streamId, {
    type: 'room:presence',
    streamId,
    viewerCount,
    participants: activeNames.slice(0, 50),
  });
}

function sanitizeString(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function isValidStreamId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{2,64}$/.test(id);
}

const ALLOWED_ORIGINS = new Set<string>([
  'https://windsports.thedev.id',
  'https://windsports.github.io',
  'https://ais-dev-i5e6gmiqx7so76nflqnths-422081608495.asia-southeast1.run.app',
  'https://ais-pre-i5e6gmiqx7so76nflqnths-422081608495.asia-southeast1.run.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

if (process.env.APP_URL) {
  try {
    ALLOWED_ORIGINS.add(new URL(process.env.APP_URL).origin);
  } catch {
    // Ignore invalid APP_URL
  }
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return ALLOWED_ORIGINS.has(origin);
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(origin && !isAllowedOrigin(origin) ? 403 : 204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      network: 'Wind Sports OTA',
      soleBroadcaster: SOLE_BROADCASTER_EMAIL,
      activeStreams: Array.from(rooms.values()).filter((r) => r.isLive).length,
    });
  });

  // Server-side ingestion credential validation strictly limited to onexavyp@gmail.com
  app.post('/api/auth/validate-ingest', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !adminAuth) {
      res.status(401).json({ authorized: false, error: 'Missing or invalid authentication token.' });
      return;
    }
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const isAuthorized =
        decoded.email_verified === true && decoded.email === SOLE_BROADCASTER_EMAIL;
      if (!isAuthorized) {
        res.status(403).json({
          authorized: false,
          error: `Stream ingestion is restricted exclusively to ${SOLE_BROADCASTER_EMAIL}.`,
        });
        return;
      }
      res.json({
        authorized: true,
        uid: decoded.uid,
        email: decoded.email,
        ingestChannels: ['14.1', '14.2', '14.3'],
      });
    } catch {
      res.status(401).json({ authorized: false, error: 'Token verification failed.' });
    }
  });

  app.get('/api/streams/live', (_req, res) => {
    res.json({
      network: 'Wind Sports OTA',
      rooms: Array.from(rooms.values()),
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 4 * 1024 * 1024,
    verifyClient: (info, cb) => {
      cb(isAllowedOrigin(info.origin));
    },
  });

  wss.on('connection', (ws) => {
    const clientId = crypto.randomUUID();
    const session: ClientSession = {
      clientId,
      ws,
      uid: null,
      email: null,
      emailVerified: false,
      displayName: 'OTA Viewer',
      isBroadcaster: false,
      isPremium: false,
      roomId: null,
    };
    clients.set(clientId, session);

    sendJson(ws, {
      type: 'session:hello',
      clientId,
      network: 'Wind Sports OTA',
      soleBroadcaster: SOLE_BROADCASTER_EMAIL,
    });

    ws.on('message', async (rawData, isBinary) => {
      // Binary path: source-encrypted media frame relay strictly from verified sole broadcaster
      if (isBinary) {
        if (!session.isBroadcaster || !session.roomId) {
          return;
        }
        const buf = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData as ArrayBuffer);
        for (const peer of clients.values()) {
          if (
            peer.roomId === session.roomId &&
            peer.clientId !== session.clientId &&
            peer.ws.readyState === WebSocket.OPEN
          ) {
            peer.ws.send(buf, { binary: true });
          }
        }
        return;
      }

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'auth:verify') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const claimedPremium = msg.isPremium === true;
        if (!token || !adminAuth) {
          session.uid = null;
          session.email = null;
          session.emailVerified = false;
          session.isBroadcaster = false;
          session.isPremium = false;
          session.displayName = 'OTA Viewer';
          sendJson(ws, { type: 'auth:verified', isBroadcaster: false, uid: null });
          return;
        }
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          session.uid = decoded.uid;
          session.email = decoded.email ?? null;
          session.emailVerified = decoded.email_verified === true;
          session.displayName =
            sanitizeString(decoded.name, 48) ||
            (session.email ? session.email.split('@')[0] : 'Viewer');
          session.isBroadcaster =
            session.emailVerified && session.email === SOLE_BROADCASTER_EMAIL;
          session.isPremium = session.isBroadcaster || claimedPremium;

          sendJson(ws, {
            type: 'auth:verified',
            uid: session.uid,
            isBroadcaster: session.isBroadcaster,
            displayName: session.displayName,
          });
          if (session.roomId) {
            broadcastViewerCount(session.roomId);
          }
        } catch {
          sendJson(ws, { type: 'auth:error', error: 'Invalid authentication token.' });
        }
        return;
      }

      if (type === 'room:join') {
        const streamId = sanitizeString(msg.streamId, 64);
        if (!isValidStreamId(streamId)) return;

        const prevRoom = session.roomId;
        session.roomId = streamId;
        if (prevRoom && prevRoom !== streamId) {
          broadcastViewerCount(prevRoom);
        }

        const room = getOrCreateRoom(streamId);
        const history = roomMessages.get(streamId) ?? [];

        sendJson(ws, {
          type: 'room:state',
          room,
          messages: history,
        });

        broadcastViewerCount(streamId);

        if (room.isLive && room.broadcasterClientId && room.broadcasterClientId !== session.clientId) {
          const broadcaster = clients.get(room.broadcasterClientId);
          if (broadcaster && broadcaster.ws.readyState === WebSocket.OPEN) {
            sendJson(broadcaster.ws, {
              type: 'webrtc:viewer-joined',
              streamId,
              viewerClientId: session.clientId,
              viewerUid: session.uid,
            });
          }
        }
        return;
      }

      if (type === 'broadcast:start') {
        if (!session.isBroadcaster) {
          sendJson(ws, {
            type: 'error',
            error: `Ingestion rejected: only ${SOLE_BROADCASTER_EMAIL} is authorized to broadcast on Wind Sports.`,
          });
          return;
        }
        const streamId = sanitizeString(msg.streamId, 64);
        if (!isValidStreamId(streamId)) return;

        session.roomId = streamId;
        const room = getOrCreateRoom(streamId);
        room.otaChannel = sanitizeString(msg.otaChannel, 16) || room.otaChannel;
        room.sportCategory = sanitizeString(msg.sportCategory, 64) || room.sportCategory;
        room.title = sanitizeString(msg.title, 120) || 'Wind Sports HD Live';
        room.visibility = msg.visibility === 'private' ? 'private' : 'public';
        room.resolution = sanitizeString(msg.resolution, 24) || '1080p60';
        room.keyFingerprint = sanitizeString(msg.keyFingerprint, 128) || 'public-webrtc';
        room.transportMode =
          msg.transportMode === 'webrtc-e2ee'
            ? 'webrtc-e2ee'
            : msg.transportMode === 'encrypted-relay'
            ? 'encrypted-relay'
            : 'webrtc';
        room.isLive = true;
        room.broadcasterClientId = session.clientId;
        room.startedAt = Date.now();

        broadcastToRoom(streamId, { type: 'room:state', room });

        for (const peer of clients.values()) {
          if (peer.roomId === streamId && peer.clientId !== session.clientId) {
            sendJson(session.ws, {
              type: 'webrtc:viewer-joined',
              streamId,
              viewerClientId: peer.clientId,
              viewerUid: peer.uid,
            });
          }
        }
        broadcastViewerCount(streamId);
        return;
      }

      if (type === 'broadcast:stop') {
        if (!session.isBroadcaster) return;
        const streamId = sanitizeString(msg.streamId, 64);
        const room = rooms.get(streamId);
        if (room) {
          room.isLive = false;
          room.broadcasterClientId = null;
          room.startedAt = null;
          broadcastToRoom(streamId, { type: 'room:state', room });
        }
        return;
      }

      if (type === 'webrtc:offer' || type === 'webrtc:answer' || type === 'webrtc:ice') {
        const targetClientId = sanitizeString(msg.targetClientId, 64);
        const target = clients.get(targetClientId);
        if (!target || target.ws.readyState !== WebSocket.OPEN) return;

        if (type === 'webrtc:offer' && !session.isBroadcaster) return;
        if (type === 'webrtc:answer' && !target.isBroadcaster) return;

        sendJson(target.ws, {
          type,
          fromClientId: session.clientId,
          streamId: session.roomId,
          sdp: msg.sdp,
          candidate: msg.candidate,
        });
        return;
      }

      if (type === 'webrtc:request-offer') {
        const streamId = sanitizeString(msg.streamId, 64);
        const room = rooms.get(streamId);
        if (!room || !room.isLive || !room.broadcasterClientId) return;
        const broadcaster = clients.get(room.broadcasterClientId);
        if (broadcaster && broadcaster.ws.readyState === WebSocket.OPEN) {
          sendJson(broadcaster.ws, {
            type: 'webrtc:viewer-joined',
            streamId,
            viewerClientId: session.clientId,
            viewerUid: session.uid,
          });
        }
        return;
      }

      if (type === 'chat:send') {
        const streamId = sanitizeString(msg.streamId, 64);
        if (!isValidStreamId(streamId) || !session.uid || !session.emailVerified) {
          sendJson(ws, { type: 'error', error: 'Sign in with Google to participate in live chat.' });
          return;
        }
        const text = sanitizeString(msg.text, 500);
        const isEncrypted = msg.isEncrypted === true;
        const ciphertext = sanitizeString(msg.ciphertext, 2000);
        const iv = sanitizeString(msg.iv, 64);
        if (!text && !ciphertext) return;

        const messageId = sanitizeString(msg.id, 64) || crypto.randomUUID();
        const role: 'broadcaster' | 'premium' | 'viewer' = session.isBroadcaster
          ? 'broadcaster'
          : msg.senderRole === 'premium' && session.isPremium
          ? 'premium'
          : 'viewer';

        const chatMsg: LiveChatMessage = {
          id: messageId,
          streamId,
          senderUid: session.uid,
          senderName: session.displayName,
          senderRole: role,
          text: isEncrypted ? '[Encrypted Message]' : text,
          isEncrypted,
          ciphertext,
          iv,
          pinned: false,
          createdAt: Date.now(),
        };

        const list = roomMessages.get(streamId) ?? [];
        if (!list.some((m) => m.id === chatMsg.id)) {
          list.push(chatMsg);
          if (list.length > 100) list.shift();
          roomMessages.set(streamId, list);
          broadcastToRoom(streamId, {
            type: 'chat:message',
            message: chatMsg,
          });
        }
        return;
      }

      if (type === 'chat:pin') {
        if (!session.isBroadcaster || !session.roomId) return;
        const messageId = sanitizeString(msg.messageId, 64);
        const pinned = msg.pinned === true;
        const list = roomMessages.get(session.roomId) ?? [];
        for (const m of list) {
          m.pinned = m.id === messageId ? pinned : false;
        }
        broadcastToRoom(session.roomId, {
          type: 'chat:pinned',
          messageId,
          pinned,
        });
        return;
      }

      if (type === 'chat:delete') {
        if (!session.roomId || !session.uid) return;
        const messageId = sanitizeString(msg.messageId, 64);
        const list = roomMessages.get(session.roomId) ?? [];
        const target = list.find((m) => m.id === messageId);
        if (!target) return;
        if (!session.isBroadcaster && target.senderUid !== session.uid) return;
        roomMessages.set(
          session.roomId,
          list.filter((m) => m.id !== messageId)
        );
        broadcastToRoom(session.roomId, {
          type: 'chat:deleted',
          messageId,
        });
      }
    });

    ws.on('close', () => {
      const prevRoom = session.roomId;
      clients.delete(clientId);
      if (prevRoom) {
        const room = rooms.get(prevRoom);
        if (room && room.broadcasterClientId === clientId) {
          room.isLive = false;
          room.broadcasterClientId = null;
          room.startedAt = null;
          broadcastToRoom(prevRoom, { type: 'room:state', room });
        }
        broadcastViewerCount(prevRoom);
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Wind Sports OTA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Wind Sports OTA server:', err);
  process.exit(1);
});
