// Replace values below with your config from Firebase
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import 'tslib';

const firebaseConfig = {
  apiKey: "AIzaSyAU-j9Qzdp3sKCxX76Bk_uEZtgDG-oFr0k",
  authDomain: "hands-8adf2.firebaseapp.com",
  projectId: "hands-8adf2",
  storageBucket: "hands-8adf2.firebasestorage.app",
  messagingSenderId: "962859461512",
  appId: "1:962859461512:web:01c83fe774988e325b683d"
};
export const firebaseApp = initializeApp(firebaseConfig);
export const db = getFirestore(firebaseApp);
