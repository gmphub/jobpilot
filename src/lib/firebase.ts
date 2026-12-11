import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { initializeFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyCyUWr8fCdtoZtyyuRRQDuJIjSpT3IaJAM',
  authDomain: 'jobpilot-14bc5.firebaseapp.com',
  projectId: 'jobpilot-14bc5',
  storageBucket: 'jobpilot-14bc5.firebasestorage.app',
  messagingSenderId: '776356427532',
  appId: '1:776356427532:web:364ec93a270b7ae83c3b29',
  measurementId: 'G-06G1EW9K5G'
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

