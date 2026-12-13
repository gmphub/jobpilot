import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { initializeFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env?.VITE_FIREBASE_API_KEY || 'AIzaSyCyUWr8fCdtoZtyyuRRQDuJIjSpT3IaJAM',
  authDomain: import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN || 'jobpilot-14bc5.firebaseapp.com',
  projectId: import.meta.env?.VITE_FIREBASE_PROJECT_ID || 'jobpilot-14bc5',
  storageBucket: import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET || 'jobpilot-14bc5.firebasestorage.app',
  messagingSenderId: import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID || '776356427532',
  appId: import.meta.env?.VITE_FIREBASE_APP_ID || '1:776356427532:web:364ec93a270b7ae83c3b29',
  measurementId: import.meta.env?.VITE_FIREBASE_MEASUREMENT_ID || 'G-06G1EW9K5G'
};

const app = initializeApp(firebaseConfig);

export const firebaseAuth = getAuth(app);
// Workspace records contain optional fields. Firestore must omit absent values
// rather than rejecting the entire authenticated transaction at runtime.
export const firebaseDb = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
  // The default WebChannel listen stream fails on many networks/extensions; unary
  // long-polling is reliable everywhere and Firestore stays realtime-by-poll.
  experimentalForceLongPolling: true,
});

