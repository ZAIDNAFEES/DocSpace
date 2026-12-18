# DocSpace — Company Evaluation Demo Script & Technical Q&A

## Part 1: 5-Minute Live Demonstration Script

### Minute 0:00 – 0:45 | Authentication & Workspace Overview
- Open DocSpace at the live URL (`/login`).
- Highlight clean SaaS entry screen with Email/Password registration, Google Sign-In, and protected routing.
- Sign in as **User A** and land on `/dashboard`.
- Point out:
  - **Live workspace KPIs** (Total Documents, Edited This Week, Shared Documents, Uploaded Files) computed from real Firestore data.
  - **Recent Activity feed** aggregating owned docs, shared docs, and uploaded attachments.
  - Responsive navigation shell (collapsible desktop sidebar / mobile drawer).

### Minute 0:45 – 2:15 | Rich-Text Editor, Autosave & Attachments
- Click **New Document** → lands on `/documents/:docId`.
- Demonstrate Tiptap v3 formatting: add a heading (`H1`), formatted paragraphs (bold, text color, highlight), a bullet list, and a validated `https://` hyperlink.
- Point out the top toolbar status transitioning `Unsaved changes` → `Saving...` → `Saved`, plus live word count, character count, reading time, and `Ctrl/Cmd+S` shortcut.
- Open the **Files** drawer, upload a PDF or image (`<= 10 MB`), show live upload progress bar, and open **In-App Preview** (`FilePreviewModal`).
- Open the **History** drawer, save a snapshot, make an edit, and restore the snapshot cleanly.

### Minute 2:15 – 3:45 | Multi-User Sharing, RBAC & Real-Time Conflict Protection
- Click **Share** → open `ShareModal`.
- Invite **User B** by email as **Viewer** (explain SHA-256 `emailDirectory` privacy-preserving lookup) and optionally toggle **General link access**.
- Switch to an incognito/second browser signed in as **User B** → open `/shared` and open the document:
  - Show the blue **Read-only mode (Viewer)** banner, disabled editing, and explain that `PATCH /api/documents/:docId` and `firestore.rules` both reject Viewer edits with `403` / `PERMISSION_DENIED`.
- As **User A**, upgrade **User B** to **Editor** → show User B automatically gaining edit access via live `onSnapshot` listener, editing a line, and triggering autosave.
- Briefly show **Role Revocation** locking User B out in real time.

### Minute 3:45 – 4:30 | Security, Exports & Mobile Polish
- Trigger **Print / Export PDF** or **Export as HTML** (served via `/api/documents/:docId/export` with HTML escaping & sanitization).
- Resize browser / toggle DevTools device toolbar (`390×844` mobile) to demonstrate zero horizontal overflow, bottom-sheet modals, mobile drawer, and touch-friendly toolbar.

### Minute 4:30 – 5:00 | Automated Verification & Engineering Summary
- Run in terminal (or show output):
  ```bash
  npm test && npm run lint && npm run lint:rules && npm run build
  ```
- Summarize the dual-layer security model (`server.ts` + `firestore.rules` + `storage.rules`) and readiness for production deployment.

---

## Part 2: Technical Interview Questions & Engineering Answers

### Q1: Why combine direct Firebase SDK calls with an Express backend instead of choosing only one?
**Answer**: Using both gives us the strengths of each layer without duplicating state:
- **Firebase Client SDK** provides native Firebase Auth session handling, real-time `onSnapshot` collaboration/permission listeners, and direct resumable uploads (`uploadBytesResumable`) to Firebase Storage without proxying 10 MB binary streams through Node memory.
- **Express Backend (`server.ts`)** provides centralized server-side Zod validation, pre-upload file verification (`/api/files/validate`), server-side HTML XSS sanitization before persistence, safe HTML document export, and strict API-level RBAC + CORS headers. Importantly, Express forwards the caller's Firebase ID token to the Firestore REST API rather than using privileged admin writes, so `firestore.rules` remains the authoritative enforcement layer.

### Q2: How do you ensure a Viewer cannot bypass the disabled UI and overwrite a document via API or Firestore SDK?
**Answer**: Defense-in-depth at three layers:
1. **UI**: Tiptap `editable` is set to `false`, the toolbar unmounts, and read-only banners inform the user.
2. **Express API (`PATCH /api/documents/:docId`)**: `requireAuth` verifies the Firebase ID token, checks `ownerId` and `/collaborators/{uid}.role === 'editor'`, and immediately returns `HTTP 403` for Viewers or Outsiders. Furthermore, `docService.ts` explicitly propagates `4xx` `ApiError` responses without falling back.
3. **Cloud Firestore (`firestore.rules`)**: `documents/{docId}` `allow update` requires `existing().ownerId == request.auth.uid` OR `isDocEditor(docId)`, while also restricting Editor updates to content/title fields (`hasOnly(...)`) so an Editor can never alter `ownerId` or sharing settings.

### Q3: How does email invitation work without exposing all users' email addresses to collection scraping?
**Answer**: `/users/{uid}` forbids `list` queries (`allow list: if false`) and restricts `get` strictly to `request.auth.uid == userId`. When a user signs up or signs in, `AuthContext` computes the lowercase `SHA-256` digest of their email and writes `{ uid, displayName, updatedAt }` to `/emailDirectory/{emailHash}` (verified in `firestore.rules` using `hashing.sha256(request.auth.token.email.lower().utf8()) == emailHash`). Inviters can look up an exact hash via `get` (`allow list: if false`), so no user emails or UIDs can ever be enumerated.

### Q4: How are XSS and share-token privilege escalation prevented?
**Answer**:
- **XSS**: Both client (`sanitizeHtmlContent`) and server (`sanitizeRichHtml`) strip `<script>`, `<style>`, `<svg>`, `<math>`, `<iframe>`, inline `on*` event attributes, obfuscated `javascript:`/`vbscript:`/`data:` URIs (including numeric/hex HTML entities and whitespace), and dangerous CSS directives (`url()`, `expression()`, `@import`). Links in Tiptap and `FilePreviewModal` enforce `http:`/`https:`.
- **Share Token Escalation**: When creating a collaborator record via `viaShareToken`, `firestore.rules` verifies `/shareLinks/{viaShareToken}` exists, `active == true`, `docId` matches, and `incoming().role == shareLink.role`. Additionally, `GET /api/documents/:docId` redacts `shareToken` for non-owners.

### Q5: How does autosave handle offline periods, unmounted navigation, and concurrent edits?
**Answer**:
- Edits debounce for `1200ms` before calling `saveDocumentChanges`.
- If offline (`!navigator.onLine`), edits stay in memory, an `Offline` indicator displays, and an `online` window listener automatically flushes dirty edits upon reconnection.
- Clicking **Back to Dashboard** awaits any pending dirty save before navigating, and `beforeunload` warns before closing a tab with unsaved edits.
- If a collaborator saves newer changes while local edits are dirty, the `onSnapshot` listener pauses the autosave debounce and surfaces a non-destructive conflict banner allowing the user to **Load Their Changes** or **Keep My Edits**.

### Q6: What would you prioritize next if scaling DocSpace to a large production team?
**Answer**:
1. Run the `firestore.rules.test.ts` "Dirty Dozen" suite inside the Firebase Emulator Suite in CI (requires Java in the runner).
2. Add character-level CRDT real-time co-editing (e.g., Yjs with Hocuspocus/WebSockets) if sub-second multi-cursor editing is needed.
3. Move `dist/` bundle splitting (`manualChunks` for `@tiptap/*` and `firebase/*`) and add server-side title fan-out via Cloud Functions to keep `/userShares` titles synced automatically on rename.
