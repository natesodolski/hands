import { connectAuthEmulator, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, type Firestore } from 'firebase/firestore';
import { connectStorageEmulator, type FirebaseStorage } from 'firebase/storage';

export const useFirebaseEmulators = __DEV__ && process.env.EXPO_PUBLIC_FIREBASE_EMULATORS === 'true';
export const firebaseEmulatorHost = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || 'localhost';
const state = globalThis as typeof globalThis & { __handsDataEmulators?: WeakSet<object> };
const connected = state.__handsDataEmulators ??= new WeakSet<object>();

export function connectDataEmulators(auth: Auth, db: Firestore, storage: FirebaseStorage) {
  if (!useFirebaseEmulators) return;
  if (connected.has(storage)) return;
  if (!firebaseEmulatorHost || /[/:\s]/.test(firebaseEmulatorHost)) throw new Error('Invalid Firebase emulator host.');
  connectAuthEmulator(auth, `http://${firebaseEmulatorHost}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, firebaseEmulatorHost, 8080);
  connectStorageEmulator(storage, firebaseEmulatorHost, 9199);
  connected.add(storage);
}
