import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';
import { firebaseApp } from './firebaseConfig';
import { firebaseEmulatorHost, useFirebaseEmulators } from './emulators';

const state = globalThis as typeof globalThis & { __handsFunctionsEmulator?: boolean };
export function localFunctions() {
  if (!useFirebaseEmulators || firebaseApp.options.projectId !== 'demo-hands' ||
      firebaseApp.options.storageBucket !== 'demo-hands.appspot.com') {
    throw new Error('Local document storage is disabled.');
  }
  const functions = getFunctions(firebaseApp, 'us-central1');
  if (!state.__handsFunctionsEmulator) {
    connectFunctionsEmulator(functions, firebaseEmulatorHost, 5001);
    state.__handsFunctionsEmulator = true;
  }
  return functions;
}
export function documentCallable<T, R>(name: string) {
  return httpsCallable<T, R>(localFunctions(), name, { timeout: 65000 });
}
