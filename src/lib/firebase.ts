/// <reference types="vite/client" />
import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth
} from 'firebase/auth';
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

// Same persistence hierarchy as getAuth(), but without the popup/redirect
// resolver at startup. With the resolver attached, Safari/iOS proactively load
// Google's gapi iframe while Auth initializes (_shouldInitProactively), and a
// stalled apis.google.com script request has no timeout in the SDK
// (_loadJSInBrowser), so onAuthStateChanged never fires and the app stays on
// "Checking your session…" forever with zero Firebase requests. The resolver is
// passed to signInWithPopup() only when the user actually asks to sign in.
// IndexedDB reads are bounded by the SDK's own 800/2500 ms timeouts
// (firebase-js-sdk #10540/#10590); the fail-closed deadline in App covers the rest.
function createAuth() {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence]
    });
  } catch {
    // Already initialized (dev HMR re-evaluation of this module).
    return getAuth(app);
  }
}

export const firebaseAuth = createAuth();
// Workspace records contain optional fields. Firestore must omit absent values
// rather than rejecting the entire authenticated transaction at runtime.
export const firebaseDb = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
  // The default WebChannel listen stream fails on many networks/extensions; unary
  // long-polling is reliable everywhere and Firestore stays realtime-by-poll.
  experimentalForceLongPolling: true,
});

