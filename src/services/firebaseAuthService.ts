import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
} from '../firebase';
import { AppLocale, UserAccountEntity } from '../types/gis';

const MAX_DISPLAY_NAME = 120;
const MAX_PHOTO_URL = 512;
const MAX_EMAIL = 254;
const MAX_PHONE = 32;

function sanitizeDisplayName(user: User): string {
  const raw = (user.displayName || user.email?.split('@')[0] || 'Google User').trim();
  return raw.slice(0, MAX_DISPLAY_NAME) || 'Google User';
}

function sanitizePhotoUrl(url: string | null | undefined): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return '';
  return trimmed.slice(0, MAX_PHOTO_URL);
}

function sanitizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().slice(0, MAX_EMAIL);
}

function sanitizePhone(phone: string | null | undefined): string {
  return (phone ?? '').trim().slice(0, MAX_PHONE);
}

function makeInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'G';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function buildUserAccount(
  user: User,
  overrides?: {
    displayName?: string;
    photoUrl?: string;
    role?: string;
    phone?: string;
    email?: string;
  }
): UserAccountEntity {
  const fullName = overrides?.displayName || sanitizeDisplayName(user);
  const email = overrides?.email ?? sanitizeEmail(user.email);
  const photoUrl = overrides?.photoUrl ?? sanitizePhotoUrl(user.photoURL);
  const phone = overrides?.phone ?? sanitizePhone(user.phoneNumber);
  const role = overrides?.role || 'citizen';

  return {
    id: user.uid,
    fullName,
    email: email || null,
    phone,
    photoUrl: photoUrl || null,
    avatarInitials: makeInitials(fullName),
    avatarColor: '#0284C7',
    role,
    employeeStatus: role === 'citizen' ? 'none' : 'verified',
    accountStatus: 'active',
    organizationId: null,
    regionId: 'UZ-TK',
    districtId: null,
    authProvider: 'google',
    lastLoginAt: new Date().toISOString(),
    policyEpoch: 1,
    isSynthetic: false,
  };
}

export async function syncGoogleUserToFirestore(user: User): Promise<UserAccountEntity> {
  const publicRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');

  let existingRole = 'citizen';
  let existingPhone = sanitizePhone(user.phoneNumber);
  let hasPublicDoc = false;
  let hasPrivateDoc = false;

  try {
    const publicSnap = await getDoc(publicRef);
    if (publicSnap.exists()) {
      hasPublicDoc = true;
      const data = publicSnap.data();
      if (typeof data.role === 'string' && data.role.length > 0) {
        existingRole = data.role;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }

  try {
    const privateSnap = await getDoc(privateRef);
    if (privateSnap.exists()) {
      hasPrivateDoc = true;
      const data = privateSnap.data();
      if (typeof data.phone === 'string' && data.phone.length > 0) {
        existingPhone = data.phone;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}/private/info`);
  }

  const displayName = sanitizeDisplayName(user);
  const photoUrl = sanitizePhotoUrl(user.photoURL);
  const email = sanitizeEmail(user.email);
  const phone = sanitizePhone(existingPhone);
  const emailVerified = Boolean(user.emailVerified);

  // Only write if verified (Firestore rules enforce email_verified == true)
  if (emailVerified) {
    try {
      const batch = writeBatch(db);
      if (!hasPublicDoc) {
        batch.set(publicRef, {
          uid: user.uid,
          displayName,
          photoUrl,
          role: 'citizen',
          authProvider: 'google',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(publicRef, {
          displayName,
          photoUrl,
          updatedAt: serverTimestamp(),
        });
      }

      if (!hasPrivateDoc) {
        batch.set(privateRef, {
          uid: user.uid,
          email,
          phone,
          emailVerified,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(privateRef, {
          email,
          phone,
          emailVerified,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
    }
  }

  return buildUserAccount(user, {
    displayName,
    photoUrl,
    email,
    phone,
    role: existingRole,
  });
}

export async function loadGoogleUserProfile(user: User): Promise<UserAccountEntity> {
  const publicRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');

  let role = 'citizen';
  let displayName = sanitizeDisplayName(user);
  let photoUrl = sanitizePhotoUrl(user.photoURL);
  let email = sanitizeEmail(user.email);
  let phone = sanitizePhone(user.phoneNumber);

  try {
    const publicSnap = await getDoc(publicRef);
    if (publicSnap.exists()) {
      const data = publicSnap.data();
      if (typeof data.role === 'string') role = data.role;
      if (typeof data.displayName === 'string' && data.displayName.trim()) {
        displayName = data.displayName.trim();
      }
      if (typeof data.photoUrl === 'string') photoUrl = data.photoUrl;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }

  try {
    const privateSnap = await getDoc(privateRef);
    if (privateSnap.exists()) {
      const data = privateSnap.data();
      if (typeof data.email === 'string') email = data.email;
      if (typeof data.phone === 'string') phone = data.phone;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}/private/info`);
  }

  return buildUserAccount(user, { displayName, photoUrl, email, phone, role });
}

export async function updateGoogleProfileDisplayName(uid: string, newName: string): Promise<void> {
  const trimmed = newName.trim().slice(0, MAX_DISPLAY_NAME);
  if (!trimmed) return;
  const publicRef = doc(db, 'users', uid);
  try {
    const batch = writeBatch(db);
    batch.update(publicRef, {
      displayName: trimmed,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function deleteGoogleUserProfileDocs(uid: string): Promise<void> {
  const privateRef = doc(db, 'users', uid, 'private', 'info');
  const publicRef = doc(db, 'users', uid);
  try {
    await deleteDoc(privateRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/private/info`);
  }
  try {
    await deleteDoc(publicRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

export function mapFirebaseAuthError(error: unknown, locale: AppLocale): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return locale === 'ru'
        ? 'Окно входа Google было закрыто.'
        : locale === 'en'
          ? 'Google sign-in popup was closed.'
          : 'Google kirish oynasi yopildi.';
    case 'auth/cancelled-popup-request':
      return locale === 'ru'
        ? 'Предыдущий запрос входа отменён.'
        : locale === 'en'
          ? 'Sign-in popup request was cancelled.'
          : 'Kirish so‘rovi bekor qilindi.';
    case 'auth/popup-blocked':
      return locale === 'ru'
        ? 'Браузер заблокировал всплывающее окно Google. Разрешите pop-up окна.'
        : locale === 'en'
          ? 'Popup was blocked by your browser. Please allow pop-ups and retry.'
          : 'Brauzer Google kirish oynasini blokladi. Pop-up oynaga ruxsat bering.';
    case 'auth/unauthorized-domain':
      return locale === 'ru'
        ? 'Этот домен не добавлен в список разрешённых в Firebase Authentication.'
        : locale === 'en'
          ? 'This domain is not authorized in Firebase Authentication.'
          : 'Ushbu domen Firebase Authentication’da ruxsat etilgan domenlar ro‘yxatida emas.';
    case 'auth/network-request-failed':
      return locale === 'ru'
        ? 'Ошибка сети. Проверьте подключение к интернету.'
        : locale === 'en'
          ? 'Network error. Please check your internet connection.'
          : 'Internet ulanishini tekshiring.';
    case 'auth/operation-not-allowed':
      return locale === 'ru'
        ? 'Провайдер Google не включён в Firebase Console.'
        : locale === 'en'
          ? 'Google Sign-In provider is not enabled in Firebase Console.'
          : 'Firebase Console’da Google kirish usuli yoqilmagan.';
    default:
      return locale === 'ru'
        ? 'Не удалось выполнить вход через Google. Попробуйте ещё раз.'
        : locale === 'en'
          ? 'Google sign-in failed. Please try again.'
          : 'Google orqali kirib bo‘lmadi. Qayta urinib ko‘ring.';
  }
}

export async function signInWithRealGoogle(
  locale: AppLocale
): Promise<{ ok: true; account: UserAccountEntity } | { ok: false; error: string }> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    const user = credential.user;
    let account: UserAccountEntity;
    try {
      account = await syncGoogleUserToFirestore(user);
    } catch {
      // Fallback to Auth profile object so real Google login still succeeds if Firestore write is denied
      account = buildUserAccount(user);
    }
    return { ok: true, account };
  } catch (error) {
    return { ok: false, error: mapFirebaseAuthError(error, locale) };
  }
}

export async function signOutFromFirebase(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth);
  }
}

export function subscribeToFirebaseAuth(
  onAuthChange: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, onAuthChange);
}
