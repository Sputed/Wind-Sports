import { useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isSoleBroadcasterUser,
  OperationType,
} from '../lib/firebase';
import { ensureFollowerEcdhKeypair } from '../lib/crypto';
import type { PremiumFollowerDoc, PremiumRequestDoc } from '../types/stream';

export interface AuthSessionState {
  user: User | null;
  authReady: boolean;
  isBroadcaster: boolean;
  isPremiumFollower: boolean;
  premiumFollowerDoc: PremiumFollowerDoc | null;
  premiumRequestDoc: PremiumRequestDoc | null;
  ecdhPublicKeyJson: string | null;
  authError: string | null;
  signIn: () => Promise<void>;
  logOut: () => Promise<void>;
}

export function useAuthSession(): AuthSessionState {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [premiumFollowerDoc, setPremiumFollowerDoc] =
    useState<PremiumFollowerDoc | null>(null);
  const [premiumRequestDoc, setPremiumRequestDoc] =
    useState<PremiumRequestDoc | null>(null);
  const [ecdhPublicKeyJson, setEcdhPublicKeyJson] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setPremiumFollowerDoc(null);
        setPremiumRequestDoc(null);
        setEcdhPublicKeyJson(null);
        return;
      }
      try {
        const { publicKeyJson } = await ensureFollowerEcdhKeypair(nextUser.uid);
        setEcdhPublicKeyJson(publicKeyJson);
      } catch (err) {
        console.error('Failed to initialize ECDH keypair:', err);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;
    const followerPath = `premiumFollowers/${user.uid}`;
    const unsubFollower = onSnapshot(
      doc(db, 'premiumFollowers', user.uid),
      (snap) => {
        if (snap.exists()) {
          setPremiumFollowerDoc(snap.data() as PremiumFollowerDoc);
        } else {
          setPremiumFollowerDoc(null);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, followerPath);
      }
    );

    const requestPath = `premiumRequests/${user.uid}`;
    const unsubRequest = onSnapshot(
      doc(db, 'premiumRequests', user.uid),
      (snap) => {
        if (snap.exists()) {
          setPremiumRequestDoc(snap.data() as PremiumRequestDoc);
        } else {
          setPremiumRequestDoc(null);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, requestPath);
      }
    );

    return () => {
      unsubFollower();
      unsubRequest();
    };
  }, [authReady, user]);

  const signIn = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was cancelled.';
      setAuthError(msg);
    }
  }, []);

  const logOut = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
  }, []);

  const isBroadcaster = isSoleBroadcasterUser(user);
  const isPremiumFollower =
    isBroadcaster ||
    (premiumFollowerDoc?.status === 'active' &&
      ['premium', 'vip', 'founding'].includes(premiumFollowerDoc.tier));

  return {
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
  };
}
