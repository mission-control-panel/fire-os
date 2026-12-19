# S10 Audit – Firebase API key exposure & App Check status

## 1. Firebase initialization and API key exposure
- **Location**: `src/lib/config.ts` (lines 11‑19) defines `firebaseConfig` with  
  ```ts
  firebaseConfig: {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  }
  ```
- **File**: `src/lib/firebase.ts` (lines 22‑33) uses this config to call `initializeApp(config)` and creates the Firebase services (`app`, `auth`, `db`).
- **Exposure**: The API key is read from the Vite environment variable `VITE_FIREBASE_API_KEY`. Vite inlines the value at build time, so the key is embedded in the client bundle — this is the standard, expected behavior for Firebase web apps. No hard‑coded secret appears in source.

## 2. App Check status
- **Search**: Grep for `appCheck`, `AppCheck`, `app-check`, `ATTESTATION`, `attestation` across the repo returned **0** direct initializations. The only reference is the transitive npm dependency `@firebase/app-check` (present in `package-lock.json`), but it is **not used** in any source file.
- **Conclusion**: **App Check is NOT enabled** in the codebase. No call to `initializeAppCheck`, `appCheck()`, `enableAppCheck()`, or similar exists.

## 3. Worker configuration
- **File**: `worker/wrangler.toml` (lines 5‑11) contains:
  - `FIREBASE_PROJECT_ID = "fire-os-dd6d6"` – identifies the Firebase project.
  - CORS allowlist includes Firebase domains (`https://fire-os-dd6d6.firebaseapp.com`, `https://fire-os-dd6d6.web.app`, etc.).
- No App Check configuration is present in the worker.

## 4. Recommendation
- **Enable App Check** to protect Firebase services (Firestore, Auth, etc.) from abuse.
- **Add initialization** in `src/lib/firebase.ts` after `initializeApp(config)`:
  ```ts
  import { initializeAppCheck } from 'firebase/app-check';
  const appCheck = initializeAppCheck(app, {
    reCaptchaSiteKey: import.meta.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY,
  });
  ```
- **Add the reCAPTCHA site key** (or the appropriate App Check provider key) to the environment as `VITE_FIREBASE_RECAPTCHA_SITE_KEY`.
- **Verify** that App Check is active in the Firebase console for project `fire-os-dd6d6`.

## 5. S10 status
- **API key exposure**: Normal for Firebase web apps; key is embedded in the bundle via Vite env vars. No immediate security issue beyond typical client‑side exposure.
- **App Check**: **Missing** – must be added to satisfy S10.

## 6. Action items
1. Add `VITE_FIREBASE_RECAPTCHA_SITE_KEY` (or the App Check provider key) to the environment configuration.
2. Update `src/lib/firebase.ts` to initialize App Check after `initializeApp`.
3. Deploy a new production bundle and confirm App Check is active (e.g., via Firebase console diagnostics).

---  
**Audit performed**: 2026‑12‑19  
**Files examined**: `src/lib/config.ts`, `src/lib/firebase.ts`, `worker/wrangler.toml`, `package.json`, `package-lock.json`, repo grep results.  
**Status**: S10 – **API key exposure OK**, **App Check missing** → **Recommend enabling App Check**.