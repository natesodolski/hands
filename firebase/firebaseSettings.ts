// Firebase web API keys identify a project; access control belongs in Firebase rules.
import { useFirebaseEmulators } from './emulators';

export const firebaseSettings = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: 'hands-8adf2.firebaseapp.com',
  projectId: useFirebaseEmulators ? 'demo-hands' : 'hands-8adf2',
  storageBucket: useFirebaseEmulators ? 'demo-hands.appspot.com' : 'hands-8adf2.firebasestorage.app',
  messagingSenderId: '962859461512',
  appId: '1:962859461512:web:01c83fe774988e325b683d',
};
