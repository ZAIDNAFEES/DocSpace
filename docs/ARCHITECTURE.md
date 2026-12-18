# DocSpace — Technical Architecture & System Flows

This document details DocSpace's runtime topology, security boundaries, and step-by-step data flows across the React SPA, Express API (`server.ts`), Firebase Authentication, Cloud Firestore, and Firebase Storage.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
  subgraph Client["Browser Client (React 19 + Vite SPA)"]
    UI["Pages & Components<br/>(Dashboard, Editor, Shared, Files, Settings)"]
    Tiptap["Tiptap v3 Rich-Text Engine"]
    Services["Client Services<br/>(docService.ts, fileService.ts, api.ts)"]
    AuthCtx["AuthContext<br/>(Firebase Auth SDK)"]
  end

  subgraph Server["Node.js + Express Server (server.ts)"]
    SecMW["Security Headers & Strict CORS"]
    AuthMW["requireAuth Middleware<br/>(firebase-admin verifyIdToken)"]
    Routes["REST Endpoints<br/>(/api/health, /api/documents/*, /api/files/validate)"]
    Sanitizer["Zod Schemas & HTML XSS Sanitizer"]
  end

  subgraph Firebase["Firebase Cloud Services (Project: divine-opus-mzp2g)"]
    FBAuth["Firebase Authentication<br/>(Email/Password + Google OAuth)"]
    Firestore["Cloud Firestore<br/>(ai-studio-9b6abe5d-aefd-4e83-8f3f-e374c3b23612)"]
    FBStorage["Firebase Storage<br/>(divine-opus-mzp2g.firebasestorage.app)"]
  end

  UI --> Tiptap
  UI --> Services
  UI --> AuthCtx
  AuthCtx -->|"Sign In / ID Token"| FBAuth
  Services -->|"Bearer JWT over HTTPS"| SecMW --> AuthMW --> Routes --> Sanitizer
  Routes -->|"Caller-scoped Firestore REST API"| Firestore
  AuthMW -->|"Verify JWT signature & expiry"| FBAuth
  Services -->|"SDK Queries & onSnapshot"| Firestore
  Services -->|"uploadBytesResumable / deleteObject"| FBStorage
```

### Architectural Principles
1. **Single-Origin Full-Stack Deployment**: Express serves `/api/*` alongside Vite middleware in development (`npm run dev`) or static `dist/` in production (`npm start`), eliminating cross-origin cookie/session complexity while enforcing strict CORS on `/api/*`.
2. **Caller-Scoped Backend Writes**: Express never bypasses Firestore Security Rules with admin privileges for document mutations. Instead, `server.ts` verifies the Bearer token via `firebase-admin/auth`, validates/sanitizes payloads, and forwards the caller's `Authorization: Bearer <idToken>` to the Cloud Firestore REST API (`firestore.googleapis.com/v1`). Thus, **both** Express middleware and `firestore.rules` enforce permissions independently.
3. **Zero-Trust Rules**: `firestore.rules` and `storage.rules` default to `allow read, write: if false` and enforce strict schemas, ID patterns, field-level allowlists, and `request.time` timestamp integrity.

---

## 2. Step-by-Step System Flows

### Flow A: User Authentication & Directory Registration

```mermaid
sequenceDiagram
  actor U as User
  participant SPA as AuthPage / AuthContext
  participant FBAuth as Firebase Auth
  participant FS as Cloud Firestore

  U->>SPA: Submit Email/Password or Google Sign-In
  SPA->>FBAuth: signInWithEmailAndPassword / createUserWithEmailAndPassword / signInWithPopup
  FBAuth-->>SPA: Firebase User + ID Token (JWT)
  SPA->>FS: getDoc / setDoc /users/{uid} (owner-only profile)
  SPA->>SPA: emailHash = SHA-256(lowercase(email))
  SPA->>FS: setDoc /emailDirectory/{emailHash} { uid, displayName, updatedAt }
  Note over FS: firestore.rules verifies sha256(auth.token.email) == emailHash
  SPA-->>U: Redirect to sanitized internal path (default /dashboard)
```

1. **Protected Routes**: `ProtectedRoute` waits for `authReady` (`onAuthStateChanged`), redirecting unauthenticated requests to `/login?redirect=<encodedPath>`.
2. **Open-Redirect Prevention**: `AuthPage` passes `?redirect=` through `sanitizeInternalRedirectPath()`, rejecting protocol-relative (`//evil.com`) or external URLs.

---

### Flow B: Document Creation

1. User clicks **New Document** on `/dashboard` or in `AppLayout` (`/dashboard?new=1`).
2. `createDocument(uid, ownerName, 'Untitled Document')` generates a cryptographically random ID (`doc_<24 hex chars>`).
3. Client writes initial document payload to `/documents/{docId}` with `ownerId: uid`, `lastEditedBy: uid`, `content: '<p></p>'`, `shareLinkEnabled: false`, and `serverTimestamp()`.
4. `firestore.rules` validates `isValidDocument()`, ensures `incoming().ownerId == request.auth.uid`, and navigates to `/documents/{docId}`.

---

### Flow C: Saving, Debounced Autosave & Conflict Resolution

```mermaid
sequenceDiagram
  actor E as Editor / Owner
  participant Ed as DocumentEditorPage + Tiptap
  participant API as Express PATCH /api/documents/:docId
  participant FS as Cloud Firestore

  E->>Ed: Types title or rich-text content
  Ed->>Ed: Update word/char counts + set state "unsaved" + start 1200ms timer
  Ed->>API: PATCH with Bearer ID Token + { title, content, editorName }
  API->>API: Verify JWT -> Check owner/editor -> Zod validate -> sanitizeRichHtml()
  API->>FS: Firestore REST :commit (with caller Bearer token)
  FS-->>API: 200 OK (or 403 PERMISSION_DENIED)
  API-->>Ed: { saved: true, wordCount, plainTextExcerpt }
  Ed->>Ed: Update lastSavedAt + set state "saved"

  Note over Ed,FS: Concurrent edit protection via onSnapshot
  FS-->>Ed: onSnapshot remote update (lastEditedBy != current uid)
  alt Local editor has no unsaved changes
    Ed->>Ed: Seamlessly apply remote title & content
  else Local editor has dirty unsaved changes
    Ed->>Ed: Pause debounce timer & show "Load Their Changes" / "Keep My Edits" banner
  end
```

- **Token Expiration Recovery**: If `PATCH` returns `HTTP 401`, `src/lib/api.ts` calls `user.getIdToken(true)` once and retries automatically.
- **Offline & Navigation Guards**:
  - When `!navigator.onLine`, edits remain in editor memory, status indicates `Offline`, and an `online` listener flushes pending changes automatically once connectivity returns.
  - Pressing `Ctrl/Cmd+S` cancels the timer and saves immediately with toast confirmation.
  - Clicking **Back to Dashboard** flushes unsaved edits before navigating; closing the browser tab while dirty triggers `beforeunload`.
- **4xx Authority**: If Express returns a `4xx` error (e.g., `403` after role downgrade to Viewer), `docService.ts` propagates `ApiError` immediately and does **not** attempt a client-side fallback.

---

### Flow D: File Upload Architecture

```mermaid
sequenceDiagram
  actor U as User
  participant UI as FilesPage / DocumentEditorPage
  participant API as Express POST /api/files/validate
  participant GCS as Firebase Storage
  participant FS as Cloud Firestore

  U->>UI: Select or drop file
  UI->>UI: Client validation (MIME, extension, 1B..10MB)
  UI->>API: POST /api/files/validate (Bearer Token)
  API-->>UI: { valid: true, safeFileName }
  UI->>GCS: uploadBytesResumable(/users/{uid}/files/{fileId}/{safeFileName}) [no getDownloadURL token]
  GCS-->>UI: Progress (0..100%) -> tokenless Storage URI
  UI->>FS: WriteBatch -> /attachments/{fileId} (+ /documents/{docId}/attachments/{fileId})
  alt Firestore metadata write fails
    UI->>GCS: deleteObject() to prevent orphaned blob
  end
  U->>UI: Preview / Download attachment
  UI->>API: GET /api/files/{fileId}/download (Bearer Token)
  API-->>UI: RBAC verified -> Admin SDK stream (nosniff, no-store)
```

- **Triple-Gate Enforcement & Authenticated Delivery**:
  1. Client check (`validateFileSelection`) provides instant UX feedback and resolves MIME types when browsers omit `file.type`.
  2. Server `/api/files/validate` enforces Zod bounds, strict `ALLOWED_FILE_TYPES` extension matching, path traversal removal (`path.basename`), and `owner`/`editor` access for document attachments.
  3. `storage.rules` independently rejects files `> 10 MB`, disallowed `contentType`, or paths outside `/users/{request.auth.uid}/files/...`.
  4. `GET /api/files/:attachmentId/download` verifies the caller's Firebase ID token, live owner/collaborator status, and `storagePath` ownership before streaming bytes via Firebase Admin SDK (`Cache-Control: private, no-store`).

---

### Flow E: Sharing, Email Lookup & Link Redemption

1. **Email Invite**:
   - Owner submits teammate email in `ShareModal`.
   - Client hashes `email.trim().toLowerCase()` with SHA-256 and fetches `/emailDirectory/{emailHash}` (preventing email scraping since `list` is forbidden).
   - Client runs an atomic Firestore `writeBatch`:
     - Writes `/documents/{docId}/collaborators/{targetUid}` (`role: 'viewer' | 'editor'`).
     - Writes `/userShares/{targetUid}/docs/{docId}` (checked by `firestore.rules` using `existsAfter` / `getAfter` to match the collaborator role).
2. **Shareable Link Creation & Redemption**:
   - Owner enables share link → client generates a 48-char hex `shareToken` (`crypto.getRandomValues`) and commits `/shareLinks/{token}` + updates `documents/{docId}` atomically.
   - Collaborator opens `/documents/{docId}?share={token}` → `redeemShareLinkIfNeeded` reads `/shareLinks/{token}` and writes `/documents/{docId}/collaborators/{uid}` with `viaShareToken: token`.
   - `firestore.rules` enforces `incoming().role == get(/databases/$(database)/documents/shareLinks/$(incoming().viaShareToken)).data.role`, making self-promotion from Viewer link to Editor impossible.

---

### Flow F: Viewer vs Editor & Unauthorized Access Enforcement

| Actor | `GET /documents/:docId` | `PATCH /documents/:docId` | `DELETE /documents/:docId` | Firestore Direct SDK |
| --- | --- | --- | --- | --- |
| **Unauthenticated** | `401 AUTH_MISSING_TOKEN` | `401 AUTH_MISSING_TOKEN` | `401 AUTH_MISSING_TOKEN` | `PERMISSION_DENIED` |
| **Outsider** | `403 Forbidden` | `403 Forbidden` | `403 Forbidden` | `PERMISSION_DENIED` |
| **Viewer** | `200 OK` (`shareToken` redacted) | `403 Forbidden` | `403 Forbidden` | Read allowed; all writes `PERMISSION_DENIED` |
| **Editor** | `200 OK` (`shareToken` redacted) | `200 OK` (sanitized) | `403 Forbidden` | Content/versions/attachments allowed; owner/share/delete `PERMISSION_DENIED` |
| **Owner** | `200 OK` (full record) | `200 OK` (sanitized) | `200 OK` | Full owner permissions |
| **Revoked Collaborator** | `403 Forbidden` + live `onSnapshot` lockout | `403 Forbidden` | `403 Forbidden` | `PERMISSION_DENIED` |
