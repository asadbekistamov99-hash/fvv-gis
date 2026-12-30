# Security Specification — FVV GIS Firebase Auth & User Profiles

## 1. Data Invariants
1. **Default Deny**: All Firestore paths are denied unless explicitly matched.
2. **Verified Identity**: Write operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **No Self-Assigned Privileges**: Creating `/users/{userId}` MUST force `role == 'citizen'`. Users cannot elevate `role` or create `/admins/{uid}` documents.
4. **PII Isolation (Split Collection)**: `email`, `phone`, and `emailVerified` live exclusively in `/users/{userId}/private/info` and are strictly readable/writable only by the owner (`request.auth.uid == userId`) or a verified admin.
5. **No Blanket List / Scraping**: `allow list` is strictly disabled on `/users/{userId}` and `/users/{userId}/private/{docId}` for non-admin clients; single-document `get` is enforced by `isOwner(userId) || isAdmin()`.
6. **Immutable Fields & Temporal Integrity**: `uid`, `authProvider`, and `createdAt` cannot change after create. `createdAt` and `updatedAt` must equal `request.time`.
7. **Strict Validation & Size Bounds**: Every string field enforces `.size()` limits matching `firebase-blueprint.json`; all IDs match `^[a-zA-Z0-9_\\-]+$` and `<= 128` chars.
8. **Admin Verification**: `isAdmin()` checks `request.auth.token.email_verified == true && request.auth.token.email == 'asadbekistamov99@gmail.com'` OR `exists(/databases/$(database)/documents/admins/$(request.auth.uid))`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Identity Spoofing on Create**: User `alice` writes `/users/bob` with `uid: 'bob'`. → `PERMISSION_DENIED`
2. **Self-Assigned Admin Role**: User `alice` creates `/users/alice` with `role: 'super_administrator'`. → `PERMISSION_DENIED`
3. **Shadow Field Injection**: User `alice` creates `/users/alice` with extra field `isVerified: true`. → `PERMISSION_DENIED`
4. **Email Spoofing Admin**: Unverified token (`email_verified: false`) with `email: 'asadbekistamov99@gmail.com'` tries to read `/users/bob/private/info`. → `PERMISSION_DENIED`
5. **Cross-User PII Read**: User `alice` reads `/users/bob/private/info`. → `PERMISSION_DENIED`
6. **Blanket User Listing**: User `alice` queries `collection(db, 'users')`. → `PERMISSION_DENIED`
7. **Privilege Escalation on Update**: User `alice` updates `/users/alice` changing `role` to `'system_administrator'`. → `PERMISSION_DENIED`
8. **Immutable Timestamp Tampering**: User `alice` updates `/users/alice` changing `createdAt`. → `PERMISSION_DENIED`
9. **Client-Spoofed Timestamp**: User `alice` writes `updatedAt` as a past date instead of `serverTimestamp()`. → `PERMISSION_DENIED`
10. **ID Poisoning**: User `alice` accesses `/users/bad$id!...` or 200-char ID. → `PERMISSION_DENIED`
11. **Value Poisoning**: User `alice` updates `displayName` to a 5,000-character string or boolean. → `PERMISSION_DENIED`
12. **Admin Collection Tampering**: User `alice` creates `/admins/alice`. → `PERMISSION_DENIED`
