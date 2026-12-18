import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { DISPLAY_NAME_MAX_LENGTH, sha256EmailHash } from '../lib/validation';
import type { UserProfile } from '../types/docspace';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  emailPasswordDisabledHint: boolean;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, displayName: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUserState: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function syncUserRecords(firebaseUser: User, explicitName?: string): Promise<UserProfile> {
  const uid = firebaseUser.uid;
  const email = (firebaseUser.email || '').trim().toLowerCase();
  const resolvedName = (
    explicitName ||
    firebaseUser.displayName ||
    email.split('@')[0] ||
    'DocSpace User'
  )
    .trim()
    .slice(0, DISPLAY_NAME_MAX_LENGTH);

  const userRef = doc(db, 'users', uid);
  let profileData: UserProfile;

  try {
    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid,
        email,
        displayName: resolvedName,
        photoURL: firebaseUser.photoURL || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const freshSnap = await getDoc(userRef);
      profileData = freshSnap.data() as UserProfile;
    } else {
      const current = existingSnap.data() as UserProfile;
      if (explicitName && explicitName.trim() && current.displayName !== resolvedName) {
        await updateDoc(userRef, {
          displayName: resolvedName,
          updatedAt: serverTimestamp(),
        });
      }
      const freshSnap = await getDoc(userRef);
      profileData = freshSnap.data() as UserProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  // Sync hashed email directory for invite lookup without exposing PII
  if (email) {
    const emailHash = await sha256EmailHash(email);
    const dirRef = doc(db, 'emailDirectory', emailHash);
    try {
      const dirSnap = await getDoc(dirRef);
      if (!dirSnap.exists()) {
        await setDoc(dirRef, {
          uid,
          displayName: profileData.displayName || resolvedName,
          updatedAt: serverTimestamp(),
        });
      } else if ((dirSnap.data()?.displayName as string) !== (profileData.displayName || resolvedName)) {
        await updateDoc(dirRef, {
          displayName: profileData.displayName || resolvedName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      // Non-fatal if rules deny on hash mismatch, but log via handler if permission failure
      console.warn('Email directory sync skipped:', error);
    }
  }

  return profileData;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [emailPasswordDisabledHint, setEmailPasswordDisabledHint] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const synced = await syncUserRecords(firebaseUser);
          setProfile(synced);
        } catch (err) {
          console.error('Failed to sync user profile:', err);
        }
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });

    return unsubscribe;
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    try {
      setEmailPasswordDisabledHint(false);
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setEmailPasswordDisabledHint(true);
        throw new Error(
          'Email/Password sign-in is not yet enabled in Firebase Console for this project. Enable it under Authentication -> Sign-in method, or use Google Sign-In below.'
        );
      }
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        throw new Error('Invalid email or password.');
      }
      throw err;
    }
  }, []);

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName: string) => {
      const trimmedName = displayName.trim().slice(0, DISPLAY_NAME_MAX_LENGTH);
      if (!trimmedName) {
        throw new Error('Please enter your full name.');
      }

      try {
        setEmailPasswordDisabledHint(false);
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: trimmedName });
        const synced = await syncUserRecords(cred.user, trimmedName);
        setProfile(synced);
        try {
          await sendEmailVerification(cred.user);
        } catch {
          // Non-blocking if email verification quota or sandbox blocks outbound mail
        }
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/operation-not-allowed') {
          setEmailPasswordDisabledHint(true);
          throw new Error(
            'Email/Password registration is not yet enabled in Firebase Console for this project. Enable it under Authentication -> Sign-in method, or sign in with Google.'
          );
        }
        if (code === 'auth/email-already-in-use') {
          throw new Error('An account with this email already exists. Please sign in.');
        }
        if (code === 'auth/weak-password') {
          throw new Error('Password must be at least 6 characters.');
        }
        throw err;
      }
    },
    []
  );

  const loginWithGoogle = useCallback(async () => {
    setEmailPasswordDisabledHint(false);
    await signInWithPopup(auth, googleProvider);
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
  }, []);

  const updateDisplayName = useCallback(
    async (displayName: string) => {
      if (!auth.currentUser) throw new Error('Not authenticated.');
      const trimmed = displayName.trim().slice(0, DISPLAY_NAME_MAX_LENGTH);
      if (!trimmed) throw new Error('Display name cannot be empty.');

      await updateProfile(auth.currentUser, { displayName: trimmed });
      const uid = auth.currentUser.uid;
      try {
        await updateDoc(doc(db, 'users', uid), {
          displayName: trimmed,
          updatedAt: serverTimestamp(),
        });
        const snap = await getDoc(doc(db, 'users', uid));
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
        if (auth.currentUser.email) {
          const emailHash = await sha256EmailHash(auth.currentUser.email);
          await updateDoc(doc(db, 'emailDirectory', emailHash), {
            displayName: trimmed,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    },
    []
  );

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Not authenticated.');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshUserState = useCallback(async () => {
    if (!auth.currentUser) return;
    await reload(auth.currentUser);
    setUser({ ...auth.currentUser } as User);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        emailPasswordDisabledHint,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        logout,
        updateDisplayName,
        resendVerificationEmail,
        refreshUserState,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
