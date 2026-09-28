import { getApp, getApps, initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { firebaseSettings } from './firebaseSettings';

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseSettings);
export const db = getFirestore(firebaseApp);
