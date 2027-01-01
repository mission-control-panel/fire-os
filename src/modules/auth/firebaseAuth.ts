/**
 * Firebase Authentication Functions
 * Handles login, signup, logout, password reset, and user state management
 */

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
} from 'firebase/auth';
import type { Auth } from 'firebase/auth';
import { CONFIG } from '../../lib/config';
import { getOptionalAuth } from '../../lib/firebase';
import { getLogger } from '../../lib/logger';

const logger = getLogger();

/**
 * Firebase is optional, so auth may be absent in the supported guest-only mode.
 * Sign-in surfaces a clear message instead of failing inside the Firebase SDK.
 */
function requireAuth(): Auth {
  const auth = getOptionalAuth(CONFIG.firebaseConfig);
  if (!auth) {
    // Routed through the code map so the catch blocks below preserve this message.
    throw Object.assign(
      new Error('Sign-in is unavailable: this deployment has no Firebase configuration.'),
      { code: 'app/firebase-unconfigured' }
    );
  }
  return auth;
}

/**
 * Firebase error code to user-friendly message mapping
 */
const firebaseErrorMessages: Record<string, string> = {
  'auth/wrong-password': 'Invalid email or password.',
  'auth/invalid-email': 'Invalid email address.',
  'auth/email-already-in-use': 'This email is already registered.',
  'auth/weak-password': 'Password should be at least 6 characters.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase Authentication.',
  'auth/user-disabled': 'This account has been disabled.',
  'auth/too-many-requests': 'Too many failed login attempts. Please try again later.',
  'auth/invalid-credential': 'Invalid email or password.',
  'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
  'auth/cancelled-popup-request': 'Google sign-in was cancelled because another sign-in popup was opened.',
  'auth/popup-blocked': 'Your browser blocked the Google sign-in popup. Allow popups and try again.',
  'auth/unauthorized-domain':
    'This domain is not authorized in Firebase Authentication. Add it under Authentication → Settings → Authorized domains.',
  'auth/operation-not-supported-in-this-environment':
    'Google sign-in popup is not supported in this embedded preview context. Open the app in a new tab or use the deployed URL.',
  'auth/web-storage-unsupported':
    'Browser storage is disabled or blocked in this preview context. Allow cookies/storage or open the app in a new tab.',
  'auth/network-request-failed': 'Network error while contacting Firebase Authentication. Please try again.',
  'auth/configuration-not-found': 'Firebase Authentication is not configured for this project.',
  'auth/internal-error':
    'Firebase Authentication hit an internal error. Try opening the preview in a new tab and verify Google sign-in is enabled.',
  'auth/account-exists-with-different-credential': 'An account already exists with a different sign-in method.',
  // Thrown by requireAuth() when VITE_FIREBASE_* is absent or partial. Without this
  // entry it fell through to the generic fallback, which told users to retry a
  // sign-in that can never succeed on an unconfigured deployment.
  'app/firebase-unconfigured':
    'Sign-in is unavailable: this deployment has no Firebase configuration. Add the VITE_FIREBASE_* values to .env and reload.',
};

/**
 * Convert Firebase error code to user-friendly message
 */
function getFirebaseErrorMessage(errorCode: string): string {
  if (errorCode === 'auth/unauthorized-domain' && typeof window !== 'undefined' && window.location?.hostname) {
    return `Domain "${window.location.hostname}" is not authorized in Firebase Authentication. Add it under Authentication → Settings → Authorized domains.`;
  }
  return firebaseErrorMessages[errorCode] || 'An authentication error occurred. Please try again.';
}

/**
 * Sign up a new user with email and password
 * @throws Error with user-friendly message if signup fails
 */
export async function signupUser(email: string, password: string): Promise<void> {
  try {
    const userCredential = await createUserWithEmailAndPassword(requireAuth(), email, password);
    logger.log('Signup successful:', userCredential.user.uid);
  } catch (error: any) {
    const errorCode = error.code || 'unknown';
    const errorMessage = getFirebaseErrorMessage(errorCode);
    throw new Error(errorMessage);
  }
}

/**
 * Log in an existing user with email and password
 * @throws Error with user-friendly message if login fails
 */
export async function loginUser(email: string, password: string): Promise<void> {
  try {
    const userCredential = await signInWithEmailAndPassword(requireAuth(), email, password);
    logger.log('Login successful:', userCredential.user.uid);
  } catch (error: any) {
    const errorCode = error.code || 'unknown';
    const errorMessage = getFirebaseErrorMessage(errorCode);
    throw new Error(errorMessage);
  }
}

/** Sign in or sign up with the configured Google provider. */
export async function loginWithGoogle(): Promise<void> {
  try {
    await signInWithPopup(requireAuth(), new GoogleAuthProvider());
  } catch (error: any) {
    const errorCode = error?.code || 'unknown';
    const message = getFirebaseErrorMessage(errorCode);
    const known = errorCode in firebaseErrorMessages;
    logger.warn(`Google sign-in failed (${errorCode}):`, error?.message);
    throw new Error(known || errorCode === 'unknown' ? message : `${message} (${errorCode})`);
  }
}

/**
 * Send a password reset email to the user
 * @throws Error with user-friendly message if fails
 */
export async function sendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(requireAuth(), email);
  } catch (error: any) {
    const errorCode = error.code || 'unknown';
    if (errorCode === 'auth/user-not-found') {
      return;
    }
    throw new Error('Failed to send password reset email. Please try again.');
  }
}

