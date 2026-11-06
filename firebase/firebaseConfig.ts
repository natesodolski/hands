import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { connectDataEmulators } from './emulators';
import { firebaseSettings } from './firebaseSettings';

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseSettings);
export const db = getFirestore(firebaseApp);
connectDataEmulators(getAuth(firebaseApp), db);
