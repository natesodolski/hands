import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import type { Persistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { connectDataEmulators } from './emulators';
import { firebaseSettings } from './firebaseSettings';

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseSettings);

// The React Native entry point exports this function at runtime. Firebase's
// generic TypeScript entry point omits it, so describe only that missing export.
const getReactNativePersistence = (FirebaseAuth as typeof FirebaseAuth & {
  getReactNativePersistence(storage: typeof AsyncStorage): Persistence;
}).getReactNativePersistence;

if (typeof getReactNativePersistence !== 'function') {
  throw new Error('React Native Firebase Auth persistence is unavailable.');
}

try {
  FirebaseAuth.initializeAuth(firebaseApp, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch (error) {
  // Fast Refresh can evaluate this module after Auth has already initialized.
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'auth/already-initialized') {
    throw error;
  }
}

export const db = getFirestore(firebaseApp);
export const storage = getStorage(firebaseApp);
connectDataEmulators(FirebaseAuth.getAuth(firebaseApp), db, storage);
