import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  type Auth,
} from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyBzyhcoDiIwOIP4efW7nCh0LtBPEGPYRgs",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "receiptprint---pos.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "receiptprint---pos",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "receiptprint---pos.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "285852340624",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:285852340624:web:04f15e680de7add4c7a315",
};

let _app: FirebaseApp | null = null;
let _auth: Auth | null = null;
let _db: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (!_app) {
    _app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  return _app;
}

export function getFirebaseAuth(): Auth {
  if (!_auth) {
    _auth = getAuth(getFirebaseApp());
    void setPersistence(_auth, browserLocalPersistence).catch(() => {
      // Ignore if webview storage is restricted; in-memory session still works.
    });
  }
  return _auth;
}

export function getFirebaseDb(): Firestore {
  if (!_db) {
    _db = getFirestore(getFirebaseApp());
  }
  return _db;
}

export const GOOGLE_OAUTH_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

export const GOOGLE_OAUTH_CLIENT_SECRET =
  import.meta.env.VITE_GOOGLE_CLIENT_SECRET || "";

export const APPLE_SERVICES_ID =
  import.meta.env.VITE_APPLE_SERVICES_ID ||
  "com.codehabit.receiptprinter.web";

export const APPLE_CALLBACK_URL =
  import.meta.env.VITE_APPLE_CALLBACK_URL || "";
