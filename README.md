# DocSpace — Collaborative Document Editing & Sharing Platform

**DocSpace** is a full-stack, multi-user rich-text document editing and file sharing platform built with **React 19**, **TypeScript**, **Tailwind CSS v4**, **Tiptap**, **Node.js + Express**, **Firebase Authentication**, **Cloud Firestore**, and **Firebase Storage**.

Designed for engineering evaluation and production readiness, DocSpace combines an uncluttered SaaS writing workspace with dual-layer role-based access control (RBAC) enforced across both the Express API and Cloud Firestore/Storage security rules.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Key Features Implemented](#2-key-features-implemented)
3. [Technology Stack](#3-technology-stack)
4. [System Architecture Overview](#4-system-architecture-overview)
5. [Frontend Architecture](#5-frontend-architecture)
6. [Backend Architecture](#6-backend-architecture)
7. [Database Structure](#7-database-structure)
8. [Authentication Flow](#8-authentication-flow)
9. [Document Persistence & Autosave Flow](#9-document-persistence--autosave-flow)
10. [File Upload Architecture](#10-file-upload-architecture)
11. [Sharing & Access Control Model](#11-sharing--access-control-model)
12. [Security Implementation](#12-security-implementation)
13. [Local Installation Instructions](#13-local-installation-instructions)
14. [Environment Variables](#14-environment-variables)
15. [Development Commands](#15-development-commands)
16. [Testing Instructions](#16-testing-instructions)
17. [Production Deployment Instructions](#17-production-deployment-instructions)
18. [Known Limitations & Technical Tradeoffs](#18-known-limitations--technical-tradeoffs)

**Additional Documentation**
- [Technical Architecture & Sequence Diagrams (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)
- [End-to-End Test Plan (`docs/E2E_TEST_PLAN.md`)](docs/E2E_TEST_PLAN.md)
- [5-Minute Demo Script & Interview Q&A (`docs/DEMO_GUIDE.md`)](docs/DEMO_GUIDE.md)
- [Security Specification (`security_spec.md`)](security_spec.md)

---

## 1. Project Overview

DocSpace provides a focused Google Docs-style workspace where authenticated users can author formatted documents, autosave changes reliably, attach supporting files, inspect version history, export clean HTML/PDF output, and share documents with teammates as **Viewers** (read-only) or **Editors** (read/write).

Unlike prototype document apps that trust client state, DocSpace enforces ownership, collaborator roles, payload bounds, and input sanitization independently at three layers:
1. **React client validation & UX guards**
2. **Authenticated Express API middleware (`server.ts`)**
3. **Zero-trust `firestore.rules` and `storage.rules`**

---

## 2. Key Features Implemented

- **Authentication & Account Management**:
  - Email/Password registration & sign-in, Google Sign-In (`signInWithPopup`), logout, and session restoration across refreshes.
  - Protected routes (`ProtectedRoute`) with sanitized internal redirect restoration (`sanitizeInternalRedirectPath`).
  - Email verification status display, resend verification email, display name updates, and editor width preferences (`Standard 68ch` / `Wide 84ch`) persisted in `localStorage`.
- **Workspace Dashboard & Organization**:
  - Live database metrics (Total Documents, Edited This Week, Shared Documents, Uploaded Files).
  - Real-time-derived Recent Activity feed across owned documents, shared documents, and uploaded files.
  - Instant client-side search across titles and content excerpts, `All` vs `Recently Edited` tabs, rename, duplicate, and confirmed delete.
- **Rich-Text Document Workspace (Tiptap v3)**:
  - Sticky formatting toolbar: Undo/Redo, Normal Text / H1–H3, Bold, Italic, Underline, Inline Code, Text Color swatches, Highlight swatches, Text Alignment (Left/Center/Right/Justify), Bullet & Ordered Lists, Blockquote, Horizontal Divider, Hyperlinks (with `http`/`https` validation), and Clear Formatting.
  - Centered paper-like canvas, live word count, character count, reading-time estimate, Distraction-Free Reading Mode, Print / Export PDF (`@media print` rules), and server-generated HTML export.
  - Keyboard shortcuts (`Ctrl/Cmd+B`, `I`, `U`, `Z`, `Shift+Z`, `S`).
- **Resilient Autosave & Collaboration UX**:
  - `1200ms` debounced autosave with `Unsaved changes` → `Saving...` → `Saved at HH:MM` status indicators.
  - Offline detection (`navigator.onLine`), `online` event auto-flush, `beforeunload` warning when dirty, and flush-on-back-navigation.
  - Live Firestore `onSnapshot` listener for remote edits and role changes, plus non-destructive conflict banner (**Load Their Changes** vs **Keep My Edits**) if a collaborator saves while local edits are dirty.
- **Role-Based Sharing & Shareable Links**:
  - Invite registered users by email via privacy-preserving SHA-256 `emailDirectory` lookup (no raw email enumeration).
  - Assign/update `Viewer` or `Editor` roles, revoke access immediately, or enable/disable 256-bit-style unguessable `shareLinks` tokens (`viewer` or `editor`).
- **File Uploads & In-App Preview**:
  - Drag-and-drop or file-picker uploads (`PDF`, `DOCX`, `TXT`, `PNG`, `JPEG`, `WEBP`, `GIF`, max `10 MB`) validated on client, Express (`/api/files/validate`), and Firebase Storage (`storage.rules`).
  - Resumable upload progress bar, attachment linking to documents or Personal File Library, confirmed deletion, and in-app `FilePreviewModal` (images, embedded PDF iframe, fetched TXT preview, DOCX metadata card).
- **Version History**:
  - Save manual immutable snapshots under `/documents/{docId}/versions/{versionId}` and restore any snapshot.
- **Cross-Platform Responsive UI**:
  - Adaptive desktop collapsible sidebar, `< lg` slide-out navigation drawer, `< sm` bottom-sheet modals/drawers, iOS safe-area insets, `16px` mobile input sizing to prevent Safari zoom, and `.no-scrollbar` + `overflow-x: clip`.

---

## 3. Technology Stack

| Layer | Technology |
| --- | --- |
| **Frontend Framework** | React 19, TypeScript, Vite 8 |
| **Routing & UI** | React Router DOM v7, Tailwind CSS v4, Lucide React |
| **Rich-Text Engine** | Tiptap v3 (`StarterKit`, `Underline`, `TextStyle`, `Color`, `Highlight`, `Link`, `TextAlign`, `Placeholder`) |
| **Backend Server** | Node.js v22, Express v4, `firebase-admin`, Zod v4 |
| **Authentication** | Firebase Authentication (Email/Password + Google OAuth) |
| **Primary Database** | Cloud Firestore (named database configured in `firebase-applet-config.json`) |
| **Object Storage** | Firebase Storage |
| **Testing & Quality** | `tsx --test` (`node:test`), TypeScript (`tsc --noEmit`), `@firebase/eslint-plugin-security-rules` |

---

## 4. System Architecture Overview

```mermaid
flowchart LR
  Browser["React SPA + Tiptap Editor<br/>(src/)"]
  Auth["Firebase Auth<br/>(ID Token / Session)"]
  FS["Cloud Firestore<br/>(Docs, RBAC, Versions, Shares)"]
  Storage["Firebase Storage<br/>(/users/{uid}/files/...)"]
  API["Express Backend<br/>(server.ts)"]

  Browser -->|"Sign in / Refresh JWT"| Auth
  Browser -->|"Bearer ID Token (/api/*)"| API
  Browser -->|"Realtime Listeners & Queries"| FS
  Browser -->|"Resumable Upload (uploadBytesResumable)"| Storage
  API -->|"verifyIdToken()"| Auth
  API -->|"Authenticated Firestore REST API"| FS
```

- **Development Mode (`npm run dev`)**: Express (`server.ts`) mounts Vite as middleware (`vite.middlewares`) on port `3000`, serving both `/api/*` endpoints and the React SPA from a single origin.
- **Production Mode (`npm run build` + `NODE_ENV=production npm start`)**: Express serves static assets from `dist/` and handles SPA fallback routing alongside `/api/*`.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for detailed component and sequence flows.

---

## 5. Frontend Architecture

```text
src/
├── App.tsx                     # BrowserRouter, ErrorBoundary, AuthProvider, ToastProvider, ProtectedRoute
├── main.tsx                    # React 19 root mount
├── index.css                   # Tailwind v4 import, design tokens, Tiptap prose rules, print CSS
├── contexts/
│   ├── AuthContext.tsx         # Firebase Auth listener, user/emailDirectory sync, auth actions
│   └── ToastContext.tsx        # Non-blocking workspace toast notifications
├── lib/
│   ├── firebase.ts             # Firebase app, Firestore (named DB), Auth, Storage, error serializer
│   ├── api.ts                  # Authenticated fetch wrapper with ApiError & 401 token-refresh retry
│   └── validation.ts           # File MIME/extension checks, XSS HTML sanitizer, URL/redirect guards
├── services/
│   ├── docService.ts           # Document CRUD, hybrid API/Firestore saves, RBAC sharing, versions
│   └── fileService.ts          # Pre-validated Storage upload, dual Firestore metadata writes, cleanup
├── types/
│   └── docspace.ts             # Shared TypeScript domain interfaces
├── components/
│   ├── AppLayout.tsx           # Collapsible desktop sidebar + mobile drawer + sticky header
│   ├── TiptapEditor.tsx        # Rich-text toolbar, color/highlight/link popovers, paper surface
│   ├── ShareModal.tsx          # Email invites, role management, revocation, share-link toggles
│   ├── FilePreviewModal.tsx    # Safe-URL inline preview for Image, PDF, TXT, and DOCX metadata
│   ├── ConfirmModal.tsx        # Destructive action confirmation sheet/dialog
│   └── ErrorBoundary.tsx       # Top-level crash fallback UI
└── pages/
    ├── AuthPage.tsx            # Sign In / Create Account / Google Auth + redirect sanitization
    ├── DashboardPage.tsx       # Workspace KPIs, search, tabs, doc cards, real Recent Activity
    ├── DocumentEditorPage.tsx  # Full editor, autosave, offline/conflict UX, drawers, export
    ├── SharedDocumentsPage.tsx # "Shared with Me" list + shareable link redeemer
    ├── FilesPage.tsx           # Drag-and-drop uploader, attachment library, preview & delete
    └── SettingsPage.tsx        # Profile display name, paper width preference, verification status
```

---

## 6. Backend Architecture

The Express server (`server.ts`) exposes a testable factory (`export async function createApp(deps?)`) and mounts security middleware, authentication verification, and API routes:

| Endpoint | Method | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Public | Returns `{ ok: true, service: "docspace-backend", projectId }` |
| `/api/files/validate` | `POST` | Bearer JWT | Zod schema check, MIME/extension cross-check, 10 MB cap, safe filename sanitization, and `owner`/`editor` check when `docId` is attached |
| `/api/documents/:docId` | `GET` | Bearer JWT | Reads document + resolves `owner`/`editor`/`viewer` role; redacts `shareToken` for non-owners |
| `/api/documents/:docId` | `PATCH` | Bearer JWT | Enforces `owner`/`editor`, sanitizes HTML against XSS, recomputes `wordCount` & `plainTextExcerpt`, commits via Firestore REST with caller's ID token |
| `/api/documents/:docId` | `DELETE` | Bearer JWT | Enforces `ownerId === uid`, deletes document via Firestore REST |
| `/api/documents/:docId/export` | `POST` | Bearer JWT | Verifies read access, escapes metadata, sanitizes body HTML, returns standalone `.html` export |
| `/api/documents/:docId/attachments` | `GET` | Bearer JWT | Verifies active document access (`owner`/`editor`/`viewer`) and returns attachments with token-redacted `/api/files/:id/download` URLs |
| `/api/documents/:docId/attachments/:attachmentId` | `GET` | Bearer JWT | Re-verifies active access per request (blocks revoked collaborators) and computes `canDelete` permission |
| `/api/documents/:docId/attachments/:attachmentId` | `DELETE` | Bearer JWT | Enforces `owner` OR active `editor` uploader-only deletion; rejects Viewers and revoked collaborators (`403`) |
| `/api/files/:attachmentId/download` | `GET` | Bearer JWT | Verifies ID token + current owner/collaborator RBAC + `storagePath` ownership and streams file bytes via Firebase Admin Storage (`nosniff`, `private, no-store`) |

**Middleware Details**:
- Security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- Strict CORS: Allows `APP_URL`, same-host origin, and `localhost`/`127.0.0.1`; rejects disallowed origins on `/api/*` with `HTTP 403`.
- Token verification (`requireAuth`): Uses `firebase-admin/auth` `verifyIdToken`, distinguishing `TOKEN_EXPIRED` vs `AUTH_INVALID_TOKEN` (`HTTP 401`).

---

## 7. Database Structure

DocSpace stores data in Cloud Firestore using the schema formalized in `firebase-blueprint.json` and enforced by `firestore.rules`:

| Collection Path | Purpose | Key Fields |
| --- | --- | --- |
| `/users/{userId}` | Private user profile (owner-only read/write; `list` denied) | `uid`, `email`, `displayName`, `photoURL`, `createdAt`, `updatedAt` |
| `/emailDirectory/{emailHash}` | SHA-256 email lookup (`get` exact hash only; no PII, `list` denied) | `uid`, `displayName`, `updatedAt` |
| `/documents/{docId}` | Top-level workspace documents | `id`, `ownerId`, `ownerName`, `title`, `content`, `plainTextExcerpt`, `wordCount`, `shareLinkEnabled`, `shareLinkRole`, `shareToken`, `lastEditedBy`, `lastEditedByName`, `createdAt`, `updatedAt` |
| `/documents/{docId}/collaborators/{collabUid}` | Master RBAC permission records | `uid`, `displayName`, `email?`, `role` (`viewer`/`editor`), `addedBy`, `viaShareToken?`, `createdAt`, `updatedAt` |
| `/documents/{docId}/versions/{versionId}` | Immutable document history snapshots | `id`, `docId`, `title`, `content`, `wordCount`, `savedBy`, `savedByName`, `createdAt` |
| `/documents/{docId}/attachments/{attachmentId}` | Document-scoped attachment metadata | `id`, `ownerId`, `ownerName`, `docId`, `docTitle`, `fileName`, `fileSize`, `mimeType`, `storagePath`, `downloadUrl`, `createdAt` |
| `/userShares/{targetUid}/docs/{docId}` | Recipient's "Shared with Me" query index | `docId`, `ownerId`, `ownerName`, `title`, `role`, `updatedAt` |
| `/shareLinks/{shareToken}` | Active shareable token records (`>= 24` chars; `list` denied) | `token`, `docId`, `ownerId`, `role`, `active`, `createdAt`, `updatedAt` |
| `/attachments/{attachmentId}` | Uploader's personal file library | Same schema as `FileAttachment` |

---

## 8. Authentication Flow

1. User registers or signs in on `/login` or `/signup` via Firebase Auth (`Email/Password` or Google popup).
2. `AuthContext` (`onAuthStateChanged`) automatically calls `syncUserRecords`, creating/updating `/users/{uid}` and hashing `email` via Web Crypto `SHA-256` to register `/emailDirectory/{emailHash}`.
3. `ProtectedRoute` blocks unauthenticated access to `/dashboard`, `/documents/:docId`, `/shared`, `/files`, and `/settings`, preserving safe internal redirect paths (`/documents/...`).
4. When calling `/api/*`, `src/lib/api.ts` attaches `Authorization: Bearer <Firebase ID Token>` and performs one automatic forced-refresh retry (`getIdToken(true)`) if the server returns `401`.

---

## 9. Document Persistence & Autosave Flow

1. Editing title or Tiptap rich-text content triggers `scheduleAutosave(title, content)`:
   - Updates live word/character counts immediately.
   - Marks state `unsaved` and schedules a `1200ms` debounce timer.
2. `performSave` calls `saveDocumentChanges` → `PATCH /api/documents/:docId`:
   - Express verifies the Firebase ID token, checks `owner` or `editor` role, strips unsafe HTML tags/attributes (`sanitizeRichHtml`), computes excerpt/word count, and commits to Firestore REST using the caller's ID token (so Firestore rules evaluate against the real user).
   - If the API proxy is unreachable (network/5xx), `docService.ts` falls back to direct Firestore `updateDoc` (still protected by `firestore.rules`). Explicit `4xx` responses (e.g., `403` Viewer denied) never fall back and surface immediately.
3. Offline/Navigation safety:
   - Offline edits stay in component state and flush automatically on the browser `online` event.
   - Unsaved dirty state triggers `beforeunload` confirmation and flushes synchronously when clicking **Back to Dashboard** or pressing `Ctrl/Cmd+S`.
4. Live collaboration updates:
   - `onSnapshot` auto-applies collaborator edits when the local editor is clean (`!isDirtyRef.current`) and displays a non-destructive conflict bar (**Load Their Changes** / **Keep My Edits**) if local edits are dirty.

---

## 10. File Upload Architecture

1. User drags/drops or selects a file on `/files` or inside a document's **Files** drawer.
2. Client (`validateFileSelection`) checks file size (`1 B` – `10 MB`), MIME type (`PDF`, `DOCX`, `TXT`, `PNG`, `JPEG`, `WEBP`, `GIF`), and matching extension.
3. Client calls `POST /api/files/validate` with a Bearer ID token; server validates with Zod, verifies MIME + extension match, and returns a sanitized filename (`safeFileName`).
4. Client uploads directly to Firebase Storage at `users/{ownerId}/files/{fileId}/{safeFileName}` via `uploadBytesResumable` with live percentage progress without calling `getDownloadURL()`, so no long-lived public download token is created.
5. Client atomically writes metadata (using the canonical tokenless Storage URI) to `/attachments/{fileId}` (and `/documents/{docId}/attachments/{fileId}` when attached to a document). If Firestore commit fails, the orphaned Storage file is deleted.
6. All previews and downloads fetch through `GET /api/files/:attachmentId/download` with `Authorization: Bearer <idToken>`, verifying live owner/collaborator permissions on every request before streaming via Firebase Admin Storage.

---

## 11. Sharing & Access Control Model

- **Roles**:
  - `owner`: Full read/write, rename, duplicate, share management, version snapshots, attachment management, and permanent document deletion.
  - `editor`: Read/write title, content, snapshots, and attachments. Cannot change `ownerId`, sharing settings, collaborators, or delete the document.
  - `viewer`: Read-only access to document, versions, and attachments, plus HTML/PDF export. All edit, rename, snapshot, and upload actions are disabled in UI and rejected (`403` / `PERMISSION_DENIED`) by both Express and Firestore Rules.
- **Direct Email Invite**: Owner invites `teammate@company.com` → client hashes email with SHA-256 → looks up `/emailDirectory/{hash}` → atomic `writeBatch` creates `/documents/{docId}/collaborators/{uid}` and `/userShares/{uid}/docs/{docId}`.
- **Shareable Link**: Owner enables a link → atomic `writeBatch` creates `/shareLinks/{token}` (`>= 24` chars) and updates document metadata. Signed-in recipients opening `?share={token}` redeem the token against `/shareLinks/{token}`, creating a collaborator record whose `role` is strictly constrained by `firestore.rules` to equal `shareLinks/{token}.role`.

---

## 12. Security Implementation

- **Zero-Trust Rules**: `firestore.rules` and `storage.rules` deny all reads/writes by default (`allow read, write: if false`). Every write enforces field allowlists (`hasAll`/`hasOnly`), type/length bounds, immutable `ownerId`/`createdAt`, and server timestamps (`request.time`).
- **XSS & Open-Redirect Defense**: Both `server.ts` (`sanitizeRichHtml`) and `src/lib/validation.ts` (`sanitizeHtmlContent`) strip `<script>`, `<style>`, `<svg>`, `<math>`, `<iframe>`, `on*` handlers, obfuscated `javascript:`/`vbscript:`/`data:` URLs, and unsafe CSS `url()`/`expression()`. Internal auth redirects validate single-leading-slash paths (`sanitizeInternalRedirectPath`). File preview validates `http:`/`https:` (`isSafeHttpUrl`).
- **Privacy**: `/users`, `/emailDirectory`, and `/shareLinks` all disable `allow list: if false;` to block user/token enumeration. Express redacts `shareToken` for non-owners on `GET /api/documents/:docId`.

---

## 13. Local Installation Instructions

```bash
# 1. Install dependencies
npm install

# 2. Create local environment file
cp .env.example .env

# 3. Ensure Firebase configuration is present in firebase-applet-config.json
#    (projectId, apiKey, authDomain, firestoreDatabaseId, storageBucket, appId)

# 4. Start full-stack dev server (Express + Vite middleware on port 3000)
npm run dev
```

Open `http://localhost:3000` in your browser.

---

## 14. Environment Variables

Defined in `.env.example` (no secrets committed):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `APP_URL` | Recommended | `http://localhost:3000` | Public origin allowlisted by Express CORS middleware |
| `PORT` | Optional | `3000` | Port bound by `server.ts` |
| `NODE_ENV` | Optional | `development` | `development` mounts Vite middleware; `production` serves `dist/` |
| `FIREBASE_PROJECT_ID` | Optional | From `firebase-applet-config.json` | Fallback Firebase project ID |
| `FIRESTORE_DATABASE_ID` | Optional | From `firebase-applet-config.json` | Named Firestore database ID |
| `FIREBASE_STORAGE_BUCKET` | Optional | From `firebase-applet-config.json` | Firebase Storage bucket |

---

## 15. Development Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server on port `3000` |
| `npm test` | Run automated Node test suite (`tests/docspace.test.ts`) |
| `npm run lint` | Run TypeScript typechecking (`tsc --noEmit`) |
| `npm run lint:rules` | Lint `firestore.rules` using `@firebase/eslint-plugin-security-rules` |
| `npm run build` | Build client production bundle into `dist/` via Vite |
| `NODE_ENV=production npm start` | Start production Express server serving `dist/` and `/api/*` |
| `npm run clean` | Remove build artifacts (`dist`, `server.js`) |

---

## 16. Testing Instructions

```bash
# Run automated backend API, RBAC transition, XSS sanitization, file validation & static rules tests
npm test

# Run TypeScript check
npm run lint

# Run Firestore security rules lint
npm run lint:rules

# Run production Vite bundle
npm run build
```

For full multi-user browser, Firebase Console, and mobile/desktop device testing procedures, follow [`docs/E2E_TEST_PLAN.md`](docs/E2E_TEST_PLAN.md).

---

## 17. Production Deployment Instructions

1. **Build and verify locally**:
   ```bash
   npm install
   npm test
   npm run lint
   npm run lint:rules
   npm run build
   ```
2. **Configure Firebase Console (Manual Prerequisites)**:
   - Open **Firebase Console → Authentication → Sign-in method** for project `divine-opus-mzp2g`:
     - Enable **Email/Password** provider.
     - Enable **Google** provider and add your production domain under **Authentication → Settings → Authorized domains**.
   - Open **Firebase Console → Storage** and initialize the Storage bucket (`divine-opus-mzp2g.firebasestorage.app`).
3. **Deploy Security Rules via Firebase CLI**:
   ```bash
   firebase login
   firebase use divine-opus-mzp2g
   firebase deploy --only firestore:rules,storage
   ```
4. **Run the Production Full-Stack Server (Cloud Run / Node.js Host)**:
   - Set environment variables: `NODE_ENV=production`, `PORT=3000` (or platform `$PORT`), and `APP_URL=https://your-production-domain`.
   - Start command:
     ```bash
     npm start
     ```
   - Verify `/api/health` returns `HTTP 200` (`{ "ok": true }`) and `/api/documents/test` without a Bearer token returns `HTTP 401`.

---

## 18. Known Limitations & Technical Tradeoffs

1. **Firebase Emulator Suite Unavailable in Container**: Because Java is not installed in the sandbox container, `firestore.rules` and `storage.rules` were verified via `eslint firestore.rules`, static policy assertions (`tests/docspace.test.ts`), and mock-backed Express integration tests rather than live local Firebase Emulator execution.
2. **No CRDT/OT Character-Level Merging**: Concurrent editing uses last-write-wins at the document level paired with live `onSnapshot` dirty-state conflict detection (**Load Their Changes** / **Keep My Edits**) rather than Yjs/OT CRDT merging. This avoids complex WebSocket state infrastructure while protecting collaborators from silent overwrites.
3. **Token-Based Storage Attachment Access**: `storage.rules` scopes direct authenticated Storage SDK reads/deletes to the uploader's UID (`request.auth.uid == userId`). Collaborators view attachments via Firebase's tokenized `downloadUrl`; if a document owner deletes an attachment uploaded by a collaborator, Firestore metadata is removed cleanly while the uploader's Storage object delete is gracefully skipped.
4. **Cached Title in `userShares` Index**: Renaming a document updates `/documents/{docId}.title` immediately; collaborator `/userShares/{uid}/docs/{docId}` cards refresh titles on role updates rather than fanning out updates across all collaborator index documents.
5. **Single-Bundle Vite Chunk**: All Tiptap extensions and Firebase SDK modules compile into one client bundle (`dist/assets/index-*.js` ~506 KB gzipped) for predictable offline/SPA loading without dynamic chunk waterfalls.
