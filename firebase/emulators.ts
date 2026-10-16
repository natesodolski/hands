import { connectAuthEmulator, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, type Firestore } from 'firebase/firestore';

export const useFirebaseEmulators = __DEV__ && process.env.EXPO_PUBLIC_FIREBASE_EMULATORS === 'true';
export const firebaseEmulatorHost = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || 'localhost';

export function connectDataEmulators(auth: Auth, db: Firestore) {
  if (!useFirebaseEmulators) return;
  connectAuthEmulator(auth, `http://${firebaseEmulatorHost}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, firebaseEmulatorHost, 8080);
}
