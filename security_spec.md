# reads Security Specification

## 1. Data Invariants

1. **Strict Ownership**: Every document under `/users/{userId}` (including `/books/{bookId}` and `/preferences/{prefId}`) is readable and writable **only** by the verified authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **No PII Leakage**: Email addresses, phone numbers, and raw tokens are never stored in Firestore profile documents.
3. **Master Gate**: Book metadata and reader preferences can only be created when the parent `/users/{userId}` document exists.
4. **Immutability**: `uid`, `ownerId`, `fileName`, `fileSize`, `sha256`, `pageCount`, and `addedAt` / `createdAt` cannot be modified after creation.
5. **Bounded Sizes & Temporal Integrity**: Every string, number, and array is strictly bounded (`fileSize <= 25 MB`, `pageCount <= 10000`, `bookmarks.size() <= 200`, `title.size() <= 200`). Timestamps (`createdAt`, `updatedAt`, `addedAt`, `lastOpenedAt`) must equal `request.time`.
6. **Server-Side File Confinement**: Uploaded PDF binaries are stored outside the public web root under `<DATA_DIR>/users/<sha256(uid)>/pdfs/<bookId>.pdf`, verified with `path.resolve` + trailing `path.sep` check, `%PDF-` magic-byte check, 25 MB hard cap, and per-request Firebase ID token verification.

## 2. The "Dirty Dozen" Attack Payloads

1. **Unauthenticated read of another user's book**: `GET /users/alice/books/b1` with `auth = null` -> `PERMISSION_DENIED`.
2. **Cross-user read**: `GET /users/alice/books/b1` with `auth.uid = 'bob'` -> `PERMISSION_DENIED`.
3. **Unverified email write**: `CREATE /users/alice` with `email_verified = false` -> `PERMISSION_DENIED`.
4. **Owner spoofing on create**: `CREATE /users/alice/books/b1` with `ownerId: 'bob'` -> `PERMISSION_DENIED`.
5. **Shadow field injection on create**: `CREATE /users/alice/books/b1` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
6. **Shadow field injection on update**: `UPDATE /users/alice/books/b1` adding `role: 'admin'` -> `PERMISSION_DENIED`.
7. **Immortal field tamper**: `UPDATE /users/alice/books/b1` changing `sha256` or `fileSize` -> `PERMISSION_DENIED`.
8. **Out-of-bounds page number**: `UPDATE /users/alice/books/b1` with `currentPage: 99999` (`> pageCount`) -> `PERMISSION_DENIED`.
9. **Oversized bookmark array**: `UPDATE /users/alice/books/b1` with 201 bookmark entries -> `PERMISSION_DENIED`.
10. **Client-forged timestamp**: `CREATE /users/alice` with `createdAt: '2020-01-01T00:00:00Z'` (`!= request.time`) -> `PERMISSION_DENIED`.
11. **ID poisoning**: `CREATE /users/alice/books/<150-char string with ../ >` -> `PERMISSION_DENIED`.
12. **Type poisoning on preferences**: `UPDATE /users/alice/preferences/reader` with `theme: 'neon-purple'` or `fontSize: 500` -> `PERMISSION_DENIED`.
