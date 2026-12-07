import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  generateStreamSessionKey,
  unwrapStreamKeyForFollower,
  wrapStreamKeyForFollower,
} from './lib/crypto';
import { useAuthSession } from './hooks/useAuthSession';
import { useLiveTransport } from './hooks/useLiveTransport';
import { TopBar, type NavTab } from './components/TopBar';
import { LivePlayerStage } from './components/LivePlayerStage';
import { LiveChatPanel } from './components/LiveChatPanel';
import { BroadcasterStudio } from './components/BroadcasterStudio';
import { PremiumAccessPanel } from './components/PremiumAccessPanel';
import { EncryptedVaultView } from './components/EncryptedVaultView';
import {
  OTA_CHANNELS,
  SOLE_BROADCASTER_EMAIL,
  type ChatMessageItem,
  type KeyGrantDoc,
  type PremiumFollowerDoc,
  type PremiumRequestDoc,
  type StreamDoc,
  type StreamResolution,
  type StreamVisibility,
} from './types/stream';

const DEFAULT_STREAM_ID = OTA_CHANNELS[0].streamId;

function computeSafeExpiryTimestamp(ttlMinutes: number): Timestamp {
  const clampedMs = Math.min(ttlMinutes * 60_000, 24 * 3600_000 - 30_000);
  return Timestamp.fromMillis(Date.now() + Math.max(60_000, clampedMs));
}

export default function App() {
  const {
    user,
    authReady,
    isBroadcaster,
    isPremiumFollower,
    premiumFollowerDoc,
    premiumRequestDoc,
    ecdhPublicKeyJson,
    authError,
    signIn,
    logOut,
  } = useAuthSession();

  const [activeTab, setActiveTab] = useState<NavTab>('stage');
  const [activeStreamId, setActiveStreamId] = useState<string>(DEFAULT_STREAM_ID);
  const [streams, setStreams] = useState<StreamDoc[]>([]);
  const [allRequests, setAllRequests] = useState<PremiumRequestDoc[]>([]);
  const [allFollowers, setAllFollowers] = useState<PremiumFollowerDoc[]>([]);
  const [localPreviewStream, setLocalPreviewStream] = useState<MediaStream | null>(null);
  const [keyTtlMinutes, setKeyTtlMinutes] = useState<number>(60);

  const [broadcasterKey, setBroadcasterKey] = useState<{
    key: CryptoKey;
    fingerprint: string;
  } | null>(null);
  const [followerUnwrappedKey, setFollowerUnwrappedKey] = useState<{
    key: CryptoKey;
    fingerprint: string;
    expiresAtMs: number;
  } | null>(null);
  const [appNotice, setAppNotice] = useState<string | null>(null);

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const encryptedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeSessionKey = isBroadcaster
    ? broadcasterKey?.key ?? null
    : followerUnwrappedKey?.key ?? null;

  const {
    wsConnected,
    roomState,
    viewerCount,
    messages,
    wsError,
    hasRemoteVideo,
    telemetry,
    startBroadcast: wsStartBroadcast,
    stopBroadcast: wsStopBroadcast,
    sendChatMessage: wsSendChatMessage,
    pinChatMessage,
    deleteChatMessage,
    requestOffer,
    setMessages,
  } = useLiveTransport({
    streamId: activeStreamId,
    user,
    isBroadcaster,
    isPremiumFollower,
    sessionKey: activeSessionKey,
    remoteVideoRef,
    encryptedCanvasRef,
  });

  useEffect(() => {
    if (!authReady) return;
    const publicQuery = query(
      collection(db, 'streams'),
      where('visibility', '==', 'public')
    );

    const mergeStream = (incomingDoc: StreamDoc | null, removeId?: string) => {
      setStreams((prev) => {
        const map = new Map<string, StreamDoc>();
        for (const s of prev) map.set(s.streamId, s);
        if (removeId) map.delete(removeId);
        if (incomingDoc) map.set(incomingDoc.streamId, incomingDoc);
        return Array.from(map.values());
      });
    };

    const unsubPublic = onSnapshot(
      publicQuery,
      (snap) => {
        const publicDocs = snap.docs.map((d) => d.data() as StreamDoc);
        setStreams((prev) => {
          const map = new Map<string, StreamDoc>();
          for (const s of prev) {
            if (s.visibility === 'private') map.set(s.streamId, s);
          }
          for (const s of publicDocs) map.set(s.streamId, s);
          return Array.from(map.values());
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'streams');
      }
    );

    const unsubVault = onSnapshot(
      doc(db, 'streams', 'wind-sports-vault'),
      (snap) => {
        if (snap.exists()) {
          mergeStream(snap.data() as StreamDoc);
        } else {
          mergeStream(null, 'wind-sports-vault');
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'streams/wind-sports-vault');
      }
    );

    let unsubAll: (() => void) | null = null;
    if (isBroadcaster) {
      unsubAll = onSnapshot(
        collection(db, 'streams'),
        (snap) => {
          setStreams(snap.docs.map((d) => d.data() as StreamDoc));
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, 'streams');
        }
      );
    }

    return () => {
      unsubPublic();
      unsubVault();
      if (unsubAll) unsubAll();
    };
  }, [authReady, isBroadcaster]);

  const activeStreamDoc = useMemo(
    () => streams.find((s) => s.streamId === activeStreamId) ?? null,
    [streams, activeStreamId]
  );

  const activePreset = useMemo(
    () => OTA_CHANNELS.find((c) => c.streamId === activeStreamId) || OTA_CHANNELS[0],
    [activeStreamId]
  );

  const effectiveStream: StreamDoc | null = useMemo(() => {
    if (roomState && roomState.streamId === activeStreamId) {
      return {
        streamId: roomState.streamId,
        otaChannel: roomState.otaChannel || activeStreamDoc?.otaChannel || activePreset.otaChannel,
        sportCategory:
          roomState.sportCategory || activeStreamDoc?.sportCategory || activePreset.sportCategory,
        title: roomState.title || activeStreamDoc?.title || activePreset.name,
        description: activeStreamDoc?.description || activePreset.tagline,
        visibility: roomState.visibility,
        isLive: roomState.isLive,
        resolution: (roomState.resolution as StreamResolution) || '1080p60',
        broadcasterUid: activeStreamDoc?.broadcasterUid || '',
        broadcasterHandle: 'WIND SPORTS',
        keyFingerprint:
          roomState.keyFingerprint || activeStreamDoc?.keyFingerprint || 'public-webrtc',
        createdAt: activeStreamDoc?.createdAt,
        updatedAt: activeStreamDoc?.updatedAt,
      };
    }
    return activeStreamDoc;
  }, [roomState, activeStreamId, activeStreamDoc, activePreset]);

  const isLive = Boolean(effectiveStream?.isLive);
  const isPrivate =
    (effectiveStream?.visibility ?? activePreset.defaultVisibility) === 'private';

  // Load persisted public chat history for public OTA channels
  useEffect(() => {
    if (!authReady || isPrivate || !activeStreamDoc) return;
    const msgPath = `streams/${activeStreamId}/messages`;
    const q = query(
      collection(db, 'streams', activeStreamId, 'messages'),
      where('visibility', '==', 'public'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const loaded: ChatMessageItem[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const ts = data.createdAt as { toMillis?: () => number } | undefined;
          return {
            id: d.id,
            streamId: String(data.streamId || activeStreamId),
            senderUid: String(data.senderUid || ''),
            senderName: String(data.senderName || 'Viewer'),
            senderRole: (data.senderRole as ChatMessageItem['senderRole']) || 'viewer',
            text: String(data.text || ''),
            isEncrypted: Boolean(data.isEncrypted),
            ciphertext: String(data.ciphertext || ''),
            iv: String(data.iv || ''),
            pinned: Boolean(data.pinned),
            createdAt: ts?.toMillis ? ts.toMillis() : Date.now(),
          };
        });
        setMessages((prev) => {
          const map = new Map<string, ChatMessageItem>();
          for (const item of loaded) map.set(item.id, item);
          for (const item of prev) map.set(item.id, item);
          return Array.from(map.values())
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(-100);
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, msgPath);
      }
    );
    return () => unsub();
  }, [authReady, isPrivate, activeStreamDoc, activeStreamId, setMessages]);

  // Broadcaster-only subscriptions: premiumRequests and premiumFollowers
  useEffect(() => {
    if (!authReady || !user || !isBroadcaster) {
      setAllRequests([]);
      setAllFollowers([]);
      return;
    }

    const unsubReqs = onSnapshot(
      collection(db, 'premiumRequests'),
      (snap) => {
        setAllRequests(snap.docs.map((d) => d.data() as PremiumRequestDoc));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'premiumRequests')
    );

    const unsubFollowers = onSnapshot(
      collection(db, 'premiumFollowers'),
      (snap) => {
        setAllFollowers(snap.docs.map((d) => d.data() as PremiumFollowerDoc));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'premiumFollowers')
    );

    return () => {
      unsubReqs();
      unsubFollowers();
    };
  }, [authReady, user, isBroadcaster]);

  // Premium follower: listen for personal temporary KeyGrant and enforce client-side expiration purge
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      isBroadcaster ||
      !isPremiumFollower ||
      !isPrivate ||
      !activeStreamDoc
    ) {
      if (!isBroadcaster) setFollowerUnwrappedKey(null);
      return;
    }

    const grantPath = `streams/${activeStreamId}/keyGrants/${user.uid}`;
    let expiryTimer: number | null = null;

    const unsub = onSnapshot(
      doc(db, 'streams', activeStreamId, 'keyGrants', user.uid),
      async (snap) => {
        if (expiryTimer) {
          clearTimeout(expiryTimer);
          expiryTimer = null;
        }
        if (!snap.exists()) {
          setFollowerUnwrappedKey(null);
          return;
        }
        const grant = snap.data() as KeyGrantDoc;
        const expiresTs = grant.expiresAt as { toMillis?: () => number } | undefined;
        const expiresAtMs = expiresTs?.toMillis ? expiresTs.toMillis() : 0;
        const remainingMs = expiresAtMs - Date.now();
        if (remainingMs <= 0) {
          setFollowerUnwrappedKey(null);
          return;
        }

        try {
          const unwrapped = await unwrapStreamKeyForFollower(
            user.uid,
            grant.broadcasterEcdhPublicKey,
            grant.wrappedKeyCiphertext,
            grant.wrappedKeyIv
          );
          setFollowerUnwrappedKey({
            key: unwrapped.key,
            fingerprint: unwrapped.fingerprint,
            expiresAtMs,
          });
          expiryTimer = window.setTimeout(() => {
            setFollowerUnwrappedKey(null);
            setAppNotice('Your temporary decryption key expired. Request a renewal from the broadcaster.');
          }, remainingMs);
        } catch (err) {
          console.error('Failed to unwrap temporary stream key:', err);
          setFollowerUnwrappedKey(null);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, grantPath);
      }
    );

    return () => {
      if (expiryTimer) clearTimeout(expiryTimer);
      unsub();
    };
  }, [
    authReady,
    user,
    isBroadcaster,
    isPremiumFollower,
    isPrivate,
    activeStreamDoc,
    activeStreamId,
  ]);

  const activeFollowers = useMemo(
    () => allFollowers.filter((f) => f.status === 'active'),
    [allFollowers]
  );

  const distributeKeyToActiveFollowers = useCallback(
    async (
      streamId: string,
      key: CryptoKey,
      fingerprint: string,
      followers: PremiumFollowerDoc[],
      ttlMinutes: number
    ) => {
      if (!user) return;
      const expiresAt = computeSafeExpiryTimestamp(ttlMinutes);
      for (const follower of followers) {
        if (follower.status !== 'active') continue;
        const wrapped = await wrapStreamKeyForFollower(
          key,
          follower.ecdhPublicKey,
          fingerprint
        );
        const grantPath = `streams/${streamId}/keyGrants/${follower.uid}`;
        try {
          await setDoc(doc(db, 'streams', streamId, 'keyGrants', follower.uid), {
            streamId,
            followerUid: follower.uid,
            broadcasterUid: user.uid,
            ...wrapped,
            ttlMinutes,
            expiresAt,
            grantedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, grantPath);
        }
      }
    },
    [user]
  );

  const handleStartBroadcast = useCallback(
    async (opts: {
      mediaStream: MediaStream;
      otaChannel: string;
      sportCategory: string;
      title: string;
      description: string;
      visibility: StreamVisibility;
      resolution: StreamResolution;
      ttlMinutes: number;
    }) => {
      if (!user || !isBroadcaster) return;
      setAppNotice(null);

      let nextKey: { key: CryptoKey; fingerprint: string } | null = null;
      if (opts.visibility === 'private') {
        nextKey = await generateStreamSessionKey();
        setBroadcasterKey(nextKey);
      } else {
        setBroadcasterKey(null);
      }

      const fingerprint =
        opts.visibility === 'private' && nextKey
          ? nextKey.fingerprint
          : 'public-webrtc';

      const streamPath = `streams/${activeStreamId}`;
      try {
        if (activeStreamDoc) {
          await updateDoc(doc(db, 'streams', activeStreamId), {
            otaChannel: opts.otaChannel,
            sportCategory: opts.sportCategory,
            title: opts.title,
            description: opts.description,
            visibility: opts.visibility,
            isLive: true,
            resolution: opts.resolution,
            keyFingerprint: fingerprint,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, 'streams', activeStreamId), {
            streamId: activeStreamId,
            otaChannel: opts.otaChannel,
            sportCategory: opts.sportCategory,
            title: opts.title,
            description: opts.description,
            visibility: opts.visibility,
            isLive: true,
            resolution: opts.resolution,
            broadcasterUid: user.uid,
            broadcasterHandle: 'WIND SPORTS',
            keyFingerprint: fingerprint,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, streamPath);
      }

      if (opts.visibility === 'private' && nextKey) {
        await distributeKeyToActiveFollowers(
          activeStreamId,
          nextKey.key,
          nextKey.fingerprint,
          activeFollowers,
          opts.ttlMinutes
        );
      }

      await wsStartBroadcast({
        mediaStream: opts.mediaStream,
        otaChannel: opts.otaChannel,
        sportCategory: opts.sportCategory,
        title: opts.title,
        visibility: opts.visibility,
        resolution: opts.resolution,
        keyFingerprint: fingerprint,
        encryptionKey: nextKey?.key ?? null,
      });

      setActiveTab('stage');
    },
    [
      user,
      isBroadcaster,
      activeStreamId,
      activeStreamDoc,
      activeFollowers,
      distributeKeyToActiveFollowers,
      wsStartBroadcast,
    ]
  );

  const handleStopBroadcast = useCallback(async () => {
    wsStopBroadcast();
    if (!user || !isBroadcaster || !activeStreamDoc) return;
    const streamPath = `streams/${activeStreamId}`;
    try {
      await updateDoc(doc(db, 'streams', activeStreamId), {
        isLive: false,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, streamPath);
    }
  }, [wsStopBroadcast, user, isBroadcaster, activeStreamDoc, activeStreamId]);

  const handleRotateKey = useCallback(async () => {
    if (!user || !isBroadcaster || !activeStreamDoc) return;
    const nextKey = await generateStreamSessionKey();
    setBroadcasterKey(nextKey);

    try {
      await updateDoc(doc(db, 'streams', activeStreamId), {
        keyFingerprint: nextKey.fingerprint,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `streams/${activeStreamId}`);
    }

    await distributeKeyToActiveFollowers(
      activeStreamId,
      nextKey.key,
      nextKey.fingerprint,
      activeFollowers,
      keyTtlMinutes
    );

    if (localPreviewStream && isLive && effectiveStream?.visibility === 'private') {
      await wsStartBroadcast({
        mediaStream: localPreviewStream,
        otaChannel: effectiveStream.otaChannel,
        sportCategory: effectiveStream.sportCategory,
        title: effectiveStream.title,
        visibility: 'private',
        resolution: effectiveStream.resolution,
        keyFingerprint: nextKey.fingerprint,
        encryptionKey: nextKey.key,
      });
    }
    setAppNotice(
      `Rotated AES-256-GCM session key (${nextKey.fingerprint}) with ${keyTtlMinutes}m TTL.`
    );
  }, [
    user,
    isBroadcaster,
    activeStreamDoc,
    activeStreamId,
    activeFollowers,
    keyTtlMinutes,
    distributeKeyToActiveFollowers,
    localPreviewStream,
    isLive,
    effectiveStream,
    wsStartBroadcast,
  ]);

  const handleSubmitPremiumRequest = useCallback(
    async (note: string) => {
      if (!user || !ecdhPublicKeyJson || !user.email) return;
      const reqPath = `premiumRequests/${user.uid}`;
      try {
        if (premiumRequestDoc) {
          await updateDoc(doc(db, 'premiumRequests', user.uid), {
            displayName: user.displayName || user.email.split('@')[0],
            ecdhPublicKey: ecdhPublicKeyJson,
            note: note.slice(0, 240),
            status: 'pending',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, 'premiumRequests', user.uid), {
            uid: user.uid,
            displayName: (user.displayName || user.email.split('@')[0]).slice(0, 80),
            email: user.email,
            ecdhPublicKey: ecdhPublicKeyJson,
            note: note.slice(0, 240),
            status: 'pending',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, reqPath);
      }
    },
    [user, ecdhPublicKeyJson, premiumRequestDoc]
  );

  const handleApproveRequest = useCallback(
    async (req: PremiumRequestDoc) => {
      if (!user || !isBroadcaster) return;
      const followerPath = `premiumFollowers/${req.uid}`;
      try {
        const existingFollower = allFollowers.find((f) => f.uid === req.uid);
        if (existingFollower) {
          await updateDoc(doc(db, 'premiumFollowers', req.uid), {
            displayName: req.displayName,
            ecdhPublicKey: req.ecdhPublicKey,
            status: 'active',
            tier: 'premium',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, 'premiumFollowers', req.uid), {
            uid: req.uid,
            displayName: req.displayName,
            email: req.email,
            ecdhPublicKey: req.ecdhPublicKey,
            status: 'active',
            tier: 'premium',
            grantedBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await updateDoc(doc(db, 'premiumRequests', req.uid), {
          status: 'approved',
          updatedAt: serverTimestamp(),
        });

        if (broadcasterKey && activeStreamDoc) {
          const wrapped = await wrapStreamKeyForFollower(
            broadcasterKey.key,
            req.ecdhPublicKey,
            broadcasterKey.fingerprint
          );
          await setDoc(doc(db, 'streams', activeStreamId, 'keyGrants', req.uid), {
            streamId: activeStreamId,
            followerUid: req.uid,
            broadcasterUid: user.uid,
            ...wrapped,
            ttlMinutes: keyTtlMinutes,
            expiresAt: computeSafeExpiryTimestamp(keyTtlMinutes),
            grantedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, followerPath);
      }
    },
    [
      user,
      isBroadcaster,
      allFollowers,
      broadcasterKey,
      activeStreamDoc,
      activeStreamId,
      keyTtlMinutes,
    ]
  );

  const handleDeclineRequest = useCallback(
    async (uid: string) => {
      if (!user || !isBroadcaster) return;
      try {
        await updateDoc(doc(db, 'premiumRequests', uid), {
          status: 'declined',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `premiumRequests/${uid}`);
      }
    },
    [user, isBroadcaster]
  );

  const handleToggleFollowerStatus = useCallback(
    async (follower: PremiumFollowerDoc) => {
      if (!user || !isBroadcaster) return;
      const nextStatus = follower.status === 'active' ? 'revoked' : 'active';
      try {
        await updateDoc(doc(db, 'premiumFollowers', follower.uid), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });

        if (nextStatus === 'revoked') {
          await deleteDoc(
            doc(db, 'streams', activeStreamId, 'keyGrants', follower.uid)
          );
          if (isLive && isPrivate && broadcasterKey) {
            const remaining = activeFollowers.filter((f) => f.uid !== follower.uid);
            const nextKey = await generateStreamSessionKey();
            setBroadcasterKey(nextKey);
            await distributeKeyToActiveFollowers(
              activeStreamId,
              nextKey.key,
              nextKey.fingerprint,
              remaining,
              keyTtlMinutes
            );
          }
        } else if (broadcasterKey && activeStreamDoc) {
          const wrapped = await wrapStreamKeyForFollower(
            broadcasterKey.key,
            follower.ecdhPublicKey,
            broadcasterKey.fingerprint
          );
          await setDoc(doc(db, 'streams', activeStreamId, 'keyGrants', follower.uid), {
            streamId: activeStreamId,
            followerUid: follower.uid,
            broadcasterUid: user.uid,
            ...wrapped,
            ttlMinutes: keyTtlMinutes,
            expiresAt: computeSafeExpiryTimestamp(keyTtlMinutes),
            grantedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `premiumFollowers/${follower.uid}`);
      }
    },
    [
      user,
      isBroadcaster,
      activeStreamId,
      isLive,
      isPrivate,
      broadcasterKey,
      activeFollowers,
      keyTtlMinutes,
      distributeKeyToActiveFollowers,
      activeStreamDoc,
    ]
  );

  const handleSendChat = useCallback(
    async (text: string) => {
      if (!user) return;
      const msgId = crypto.randomUUID();
      const role: 'broadcaster' | 'premium' | 'viewer' = isBroadcaster
        ? 'broadcaster'
        : isPremiumFollower
        ? 'premium'
        : 'viewer';

      await wsSendChatMessage(text, role, msgId);

      if (activeStreamDoc && !isPrivate && user.emailVerified) {
        const msgPath = `streams/${activeStreamId}/messages/${msgId}`;
        try {
          await setDoc(doc(db, 'streams', activeStreamId, 'messages', msgId), {
            streamId: activeStreamId,
            visibility: 'public',
            senderUid: user.uid,
            senderName: (user.displayName || user.email?.split('@')[0] || 'Viewer').slice(0, 60),
            senderRole: role,
            text: text.trim().slice(0, 500),
            isEncrypted: false,
            ciphertext: '',
            iv: '',
            pinned: false,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, msgPath);
        }
      }
    },
    [
      user,
      isBroadcaster,
      isPremiumFollower,
      wsSendChatMessage,
      activeStreamDoc,
      isPrivate,
      activeStreamId,
    ]
  );

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#F4F5F7] flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        isBroadcaster={isBroadcaster}
        onSignIn={() => void signIn()}
        onSignOut={() => void logOut()}
      />

      {(authError || wsError || appNotice) && (
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="bg-[#13161D] border border-white/12 rounded-lg px-4 py-2.5 text-xs flex items-center justify-between gap-4">
            <span className={appNotice ? 'text-emerald-300' : 'text-rose-300'}>
              {appNotice || authError || wsError}
            </span>
            <button
              type="button"
              onClick={() => setAppNotice(null)}
              className="text-[#9BA1AE] hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'stage' && (
          <section className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 min-w-0">
              <LivePlayerStage
                stream={effectiveStream}
                activeStreamId={activeStreamId}
                streams={streams}
                isLive={isLive}
                transportMode={roomState?.transportMode}
                isBroadcaster={isBroadcaster}
                isPremiumFollower={isPremiumFollower}
                hasUnlockedKey={Boolean(activeSessionKey)}
                keyExpiresAtMs={followerUnwrappedKey?.expiresAtMs ?? null}
                hasRemoteVideo={hasRemoteVideo}
                viewerCount={viewerCount}
                telemetry={telemetry}
                remoteVideoRef={remoteVideoRef}
                encryptedCanvasRef={encryptedCanvasRef}
                localPreviewStream={localPreviewStream}
                onSelectChannel={(id) => setActiveStreamId(id)}
                onRequestOffer={requestOffer}
                onOpenStudio={() => setActiveTab('studio')}
                onOpenPremium={() => setActiveTab('premium')}
                onSignIn={() => void signIn()}
                isSignedIn={Boolean(user)}
              />
            </div>

            <div className="lg:col-span-4 min-w-0">
              <LiveChatPanel
                messages={messages}
                viewerCount={viewerCount}
                isPrivate={isPrivate}
                hasUnlockedKey={Boolean(activeSessionKey)}
                isBroadcaster={isBroadcaster}
                isPremiumFollower={isPremiumFollower}
                currentUid={user?.uid ?? null}
                wsConnected={wsConnected}
                onSendMessage={handleSendChat}
                onPinMessage={pinChatMessage}
                onDeleteMessage={deleteChatMessage}
                onSignIn={() => void signIn()}
              />
            </div>
          </section>
        )}

        {activeTab === 'studio' && (
          <BroadcasterStudio
            user={user}
            isBroadcaster={isBroadcaster}
            activeStreamId={activeStreamId}
            stream={effectiveStream}
            isLive={isLive}
            telemetry={telemetry}
            activeFollowers={activeFollowers}
            keyFingerprint={broadcasterKey?.fingerprint ?? null}
            keyTtlMinutes={keyTtlMinutes}
            onKeyTtlChange={setKeyTtlMinutes}
            onSelectChannel={(id) => setActiveStreamId(id)}
            onSignIn={() => void signIn()}
            onStartBroadcast={handleStartBroadcast}
            onStopBroadcast={handleStopBroadcast}
            onRotateKey={handleRotateKey}
            onLocalStreamChange={setLocalPreviewStream}
          />
        )}

        {activeTab === 'vault' && (
          <EncryptedVaultView
            streams={streams}
            activeStreamId={activeStreamId}
            isPremiumFollower={isPremiumFollower}
            onSelectStream={(id) => {
              setActiveStreamId(id);
              setActiveTab('stage');
            }}
            onOpenPremium={() => setActiveTab('premium')}
          />
        )}

        {activeTab === 'premium' && (
          <PremiumAccessPanel
            user={user}
            isBroadcaster={isBroadcaster}
            isPremiumFollower={isPremiumFollower}
            premiumFollowerDoc={premiumFollowerDoc}
            premiumRequestDoc={premiumRequestDoc}
            ecdhPublicKeyJson={ecdhPublicKeyJson}
            unlockedFingerprint={followerUnwrappedKey?.fingerprint ?? null}
            keyExpiresAtMs={followerUnwrappedKey?.expiresAtMs ?? null}
            keyTtlMinutes={keyTtlMinutes}
            allRequests={allRequests}
            allFollowers={allFollowers}
            onSignIn={() => void signIn()}
            onSubmitRequest={handleSubmitPremiumRequest}
            onApproveRequest={handleApproveRequest}
            onDeclineRequest={handleDeclineRequest}
            onToggleFollowerStatus={handleToggleFollowerStatus}
          />
        )}
      </main>

      <footer className="border-t border-white/8 mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#6B7280]">
          <span>Wind Sports OTA · Sole Ingest {SOLE_BROADCASTER_EMAIL}</span>
          <span>WebRTC Ultra-Low Latency · Source-Encrypted Private Channels</span>
        </div>
      </footer>
    </div>
  );
}
