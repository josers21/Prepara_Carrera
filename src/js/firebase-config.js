/**
 * Configuración modular de Firebase v10+ (CDN ES Modules, sin bundler).
 * Reutiliza el proyecto `prepara-15k` guardando esta app en una colección aislada:
 *   users/{uid}/race_planner/{docId}  ('config' + 'w{week}_{day}')
 */

export const firebaseConfig = {
  apiKey: "AIzaSyBFgOjmEpZb9FatjBjChjm5OZY1KmQdhic",
  authDomain: "prepara-15k.firebaseapp.com",
  projectId: "prepara-15k",
  storageBucket: "prepara-15k.firebasestorage.app",
  messagingSenderId: "880961489174",
  appId: "1:880961489174:web:156dba6e19d3c731ae2837",
};

const FIREBASE_VERSION = "10.14.1";
const CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
const CLOUD_COLLECTION = "race_planner";

let initialized = false;
let initPromise = null;
let firebaseModules = null;
let appInstance = null;
let authInstance = null;
let dbInstance = null;

export function isFirebaseConfigured() {
  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return required.every((key) => {
    const val = firebaseConfig[key];
    return typeof val === 'string' && val.trim() !== '' && !val.startsWith('TU_');
  });
}

export async function initFirebase() {
  if (!isFirebaseConfigured()) {
    return { configured: false, ready: false };
  }
  if (initialized) {
    return { configured: true, ready: true };
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const [appMod, authMod, fsMod] = await Promise.all([
        import(`${CDN_BASE}/firebase-app.js`),
        import(`${CDN_BASE}/firebase-auth.js`),
        import(`${CDN_BASE}/firebase-firestore.js`),
      ]);

      firebaseModules = { appMod, authMod, fsMod };
      appInstance = appMod.getApps().length
        ? appMod.getApp()
        : appMod.initializeApp(firebaseConfig);
      authInstance = authMod.getAuth(appInstance);
      dbInstance = fsMod.getFirestore(appInstance);

      if (typeof fsMod.enableIndexedDbPersistence === 'function') {
        try {
          await fsMod.enableIndexedDbPersistence(dbInstance);
        } catch {
          // Ignorar errores esperados (múltiples pestañas o modo privado)
        }
      }

      initialized = true;
      return { configured: true, ready: true };
    } catch (error) {
      initPromise = null;
      return { configured: true, ready: false, error };
    }
  })();

  return initPromise;
}

export function subscribeAuthState(callback) {
  if (!initialized || !authInstance || !firebaseModules) {
    callback(null);
    return () => {};
  }
  return firebaseModules.authMod.onAuthStateChanged(authInstance, callback);
}

export async function signInWithGoogle() {
  const state = await initFirebase();
  if (!state.ready) {
    throw new Error('Firebase no está configurado o no hay conexión.');
  }
  const { GoogleAuthProvider, signInWithPopup } = firebaseModules.authMod;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(authInstance, provider);
  return cred.user;
}

export async function signInWithEmail(email, password) {
  const state = await initFirebase();
  if (!state.ready) {
    throw new Error('Firebase no está configurado o no hay conexión.');
  }
  const { signInWithEmailAndPassword } = firebaseModules.authMod;
  const cred = await signInWithEmailAndPassword(authInstance, email, password);
  return cred.user;
}

export async function registerWithEmail(email, password) {
  const state = await initFirebase();
  if (!state.ready) {
    throw new Error('Firebase no está configurado o no hay conexión.');
  }
  const { createUserWithEmailAndPassword } = firebaseModules.authMod;
  const cred = await createUserWithEmailAndPassword(authInstance, email, password);
  return cred.user;
}

export async function signOutUser() {
  if (!initialized || !authInstance || !firebaseModules) return;
  await firebaseModules.authMod.signOut(authInstance);
}

export async function savePlanConfigToCloud(uid, configData) {
  if (!initialized || !dbInstance || !firebaseModules || !uid) return;
  const { doc, setDoc, serverTimestamp } = firebaseModules.fsMod;
  const ref = doc(dbInstance, 'users', uid, CLOUD_COLLECTION, 'config');
  await setDoc(
    ref,
    {
      ...configData,
      docType: 'config',
      cloudSyncedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function saveWorkoutToCloud(uid, sessionId, workoutData) {
  if (!initialized || !dbInstance || !firebaseModules || !uid) return;
  const { doc, setDoc, serverTimestamp } = firebaseModules.fsMod;
  const ref = doc(dbInstance, 'users', uid, CLOUD_COLLECTION, sessionId);
  await setDoc(
    ref,
    {
      ...workoutData,
      docType: 'workout',
      sessionId,
      cloudSyncedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function deleteWorkoutFromCloud(uid, sessionId) {
  if (!initialized || !dbInstance || !firebaseModules || !uid) return;
  const { doc, deleteDoc } = firebaseModules.fsMod;
  const ref = doc(dbInstance, 'users', uid, CLOUD_COLLECTION, sessionId);
  await deleteDoc(ref);
}

export function subscribePlannerFromCloud(uid, onData, onError) {
  if (!initialized || !dbInstance || !firebaseModules || !uid) {
    return () => {};
  }
  const { collection, onSnapshot } = firebaseModules.fsMod;
  const colRef = collection(dbInstance, 'users', uid, CLOUD_COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      let cloudConfig = null;
      const workouts = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (!data || typeof data !== 'object') return;
        if (docSnap.id === 'config' || data.docType === 'config') {
          cloudConfig = data;
        } else {
          workouts[docSnap.id] = data;
        }
      });
      onData({ config: cloudConfig, workouts });
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function syncLocalPlannerToCloud(uid, localConfig, localWorkouts) {
  if (!initialized || !dbInstance || !firebaseModules || !uid) return 0;
  let uploaded = 0;

  if (localConfig && typeof localConfig === 'object') {
    await savePlanConfigToCloud(uid, localConfig);
    uploaded += 1;
  }

  const entries = Object.entries(localWorkouts || {});
  for (const [sessionId, data] of entries) {
    if (data && typeof data === 'object') {
      await saveWorkoutToCloud(uid, sessionId, data);
      uploaded += 1;
    }
  }
  return uploaded;
}

/*
 * ============================================================================
 * REGLA EN FIRESTORE PARA ESTA COLECCIÓN AISLADA (prepara-15k):
 * ============================================================================
 *
 * rules_version = '2';
 * service cloud.firestore {
 *   match /databases/{database}/documents {
 *     match /users/{userId}/workouts/{sessionId} {
 *       allow read, write: if request.auth != null && request.auth.uid == userId;
 *     }
 *     match /users/{userId}/race_planner/{docId} {
 *       allow read, write: if request.auth != null && request.auth.uid == userId;
 *     }
 *     match /{document=**} {
 *       allow read, write: if false;
 *     }
 *   }
 * }
 */
