# DocSpace — End-to-End Test Plan

This test plan distinguishes between **automated tests already executed in this workspace** and **manual multi-account / cross-device browser verification** to be executed by evaluators in a live Firebase environment.

---

## Automated Verification Baseline (Executed & Passing)

| Suite / Check | Command | Scope & Coverage |
| --- | --- | --- |
| Automated Backend, RBAC, Sanitization & Sync Tests | `npm test` | 12 tests across 9 suites in `tests/docspace.test.ts` covering: 401 token checks (`missing`, `empty`, `invalid`, `TOKEN_EXPIRED`), strict CORS & security headers (`403` on untrusted origin), Owner → Viewer → Editor → Revoked → Deleted transitions, XSS sanitization & `isSafeHttpUrl`, `/api/files/validate`, static `firestore.rules`/`storage.rules` policies, shared attachment permissions, collaborator title sync & failure isolation, concurrent edit conflict safety, and authenticated `/api/files/:id/download` streaming, token redaction & confused-deputy checks |
| TypeScript Verification | `npm run lint` | `tsc --noEmit` across all frontend, backend, and test TypeScript sources |
| Security Rules Lint | `npm run lint:rules` | `eslint firestore.rules` via `@firebase/eslint-plugin-security-rules` |
| Production Build | `npm run build` | Vite v8 production bundle compilation into `dist/` |
| Live Server Smoke Tests | `curl` checks | `GET /api/health` (`200`), unauthenticated `GET /api/documents/...` (`401`), and `NODE_ENV=production node server.ts` serving `dist/index.html` (`200`) |

---

## Manual End-to-End Verification Checklist (Sections A–N)

> **Prerequisite**: Ensure Email/Password and Google providers are enabled in Firebase Console (`divine-opus-mzp2g`), Firebase Storage is initialized, and `firestore.rules` + `storage.rules` are deployed.

### Section A — Authentication & Session Management
- [ ] **A1 (Email Registration)**: Navigate to `/signup`, create Account A (`Alice`, `alice@test.local`), verify redirect to `/dashboard`, and confirm `/users/{uid}` and `/emailDirectory/{sha256}` records exist in Firestore.
- [ ] **A2 (Invalid Credentials)**: Sign out and submit an invalid password on `/login`; verify friendly inline error (`Invalid email or password.`) and no stack trace.
- [ ] **A3 (Session Persistence)**: Refresh browser (`F5`) on `/dashboard` and `/documents/:docId`; verify session restores seamlessly without redirect loop.
- [ ] **A4 (Protected Routes & Safe Redirects)**: While signed out, visit `/documents/doc_123` → verify redirect to `/login?redirect=%2Fdocuments%2Fdoc_123`. Visit `/login?redirect=https://evil.example` → verify login redirects safely to `/dashboard`.
- [ ] **A5 (Google Sign-In & Logout)**: Test Google Sign-In popup on `/login` and click **Sign Out** in sidebar/settings; verify return to `/login`.

### Section B — Dashboard & Workspace Overview
- [ ] **B1 (Live Metrics)**: Verify Total Documents, Edited This Week, Shared Documents, and Uploaded Files cards match actual Firestore counts (not hardcoded).
- [ ] **B2 (Search & Filter)**: Create 3 documents with distinct titles/body text; verify search matches both title and body excerpt, and `Recently Edited` tab filters cleanly.
- [ ] **B3 (Recent Activity)**: Edit a document, upload a file, and receive a shared doc; confirm Recent Activity lists actual chronological items linking to their targets.

### Section C — Document Creation, Rename, Duplicate & Deletion
- [ ] **C1 (Create)**: Click **New Document** → opens `/documents/:docId` with editable title and empty Tiptap paper canvas.
- [ ] **C2 (Rename)**: Rename from Dashboard card menu and from Editor header; verify title updates in both Dashboard and `Recent Activity`.
- [ ] **C3 (Duplicate)**: Click **Duplicate** in Dashboard menu or Editor More menu; verify `<Title> (Copy)` opens with copied content and `shareLinkEnabled: false`.
- [ ] **C4 (Delete Confirmation)**: Click **Delete** → confirm modal opens → cancel leaves document intact → confirm permanently removes document.

### Section D — Rich-Text Editor Functionality
- [ ] **D1 (Formatting)**: Apply H1, H2, H3, Bold, Italic, Underline, Inline Code, Text Color, Highlight, Left/Center/Right/Justify alignment, Bullet List, Numbered List, Blockquote, and Horizontal Divider.
- [ ] **D2 (Links & Clear Formatting)**: Add valid `https://` hyperlink, verify invalid scheme shows validation error, unlink, and test **Clear Formatting**.
- [ ] **D3 (Undo / Redo & Reading Mode)**: Test Undo/Redo buttons and `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`. Toggle **Read / Editing** mode and verify formatting toolbar hides cleanly.
- [ ] **D4 (Metrics & Print/Export)**: Verify live word count, char count, and read time update as you type. Trigger **Print / Export PDF** (clean paper output without app chrome) and **Export as HTML** (downloads valid HTML file).

### Section E — Autosave, Persistence & Network Resilience
- [ ] **E1 (Debounced Autosave)**: Type a paragraph, observe `Unsaved changes` → `Saving...` → `Saved at HH:MM` within ~1.5 seconds, then hard-refresh (`Ctrl+Shift+R`) and verify content persists.
- [ ] **E2 (Immediate Save & Navigation Flush)**: Press `Ctrl/Cmd+S` (`Document saved` toast). Edit text and immediately click **Dashboard** before 1.2s elapses; verify edits still save.
- [ ] **E3 (Offline Recovery)**: Disable network in DevTools → type text → verify `Offline` status → re-enable network → confirm automatic autosave completes without reload.
- [ ] **E4 (Concurrent Edit Conflict)**: Open same doc in two Editor windows; make unsaved edits in Window 1, save a different edit in Window 2 → confirm Window 1 shows amber conflict banner (**Load Their Changes** / **Keep My Edits**).

### Section F — File Uploads, Preview & Deletion
- [ ] **F1 (Valid Uploads)**: Upload a `.png`, `.pdf`, `.txt`, and `.docx` under 10 MB via `/files` dropzone and via a document's **Files** drawer; confirm progress bar reaches 100% and metadata persists after reload.
- [ ] **F2 (Invalid File Rejection)**: Attempt `.exe`/`.html` upload and `> 10 MB` file; verify immediate rejection before Storage upload.
- [ ] **F3 (In-App Preview & Delete)**: Preview image, PDF, TXT, and DOCX in `FilePreviewModal`. Delete a file with confirmation modal and verify removal from list and Storage.

### Section G — Multi-User Sharing & Collaboration
- [ ] **G1 (Direct Email Invite)**: As User A (Owner), invite User B by email as `Viewer`. Verify User B sees the doc on `/shared` and in Dashboard activity.
- [ ] **G2 (Role Upgrade)**: User A updates User B from `Viewer` to `Editor` in `ShareModal`.
- [ ] **G3 (Real-Time Role Revocation)**: While User B has the document open, User A clicks **Remove access**; verify User B is locked out via `onSnapshot` immediately.

### Section H — Viewer vs Editor Role Enforcement
- [ ] **H1 (Viewer Read-Only)**: As Viewer, confirm blue read-only banner displays, toolbar is hidden, typing is disabled, and forged `PATCH /api/documents/:docId` returns `HTTP 403`.
- [ ] **H2 (Editor Capabilities & Limits)**: As Editor, verify content edits, autosave, attachments, and version snapshots succeed, while **Share** and **Delete Document** remain unavailable (and `DELETE` API returns `HTTP 403`).

### Section I — Shareable Links
- [ ] **I1 (Enable & Redeem Viewer Link)**: Enable share link (`Viewer`), copy URL, open in User C's browser (or paste on `/shared`). Verify User C joins as `Viewer`.
- [ ] **I2 (Toggle Role & Disable Link)**: Switch link to `Editor`, verify new redemption grants `Editor`. Disable link (`Disable Link`), verify link no longer grants access to new users (`shareLinks` doc deleted).

### Section J — Version History
- [ ] **J1 (Snapshot & Restore)**: Save a version snapshot in the **History** drawer, modify document content, click **Restore** on the snapshot, verify content reverts and persists after reload.

### Section K — Unauthorized Access & Security Boundaries
- [ ] **K1 (API Auth)**: Send `curl` without Bearer token or with forged/expired JWT to `/api/documents/:id`, `/api/files/validate`, `/api/documents/:id/export` → confirm `HTTP 401`.
- [ ] **K2 (Outsider Isolation)**: As User C (not invited), visit `/documents/<UserA_docId>` → confirm `Unable to open document` UI and `HTTP 403` on API.
- [ ] **K3 (Cross-Origin Rejection)**: Send `/api/documents/...` request with `Origin: https://evil.example` → confirm `HTTP 403`.

### Section L — Error Handling & Edge Cases
- [ ] **L1 (Missing Document)**: Visit `/documents/nonexistent_doc_999` → confirm clean error card with **Back to Dashboard** button.
- [ ] **L2 (Empty / Oversized Title)**: Clear document title and blur → gracefully defaults to `Untitled Document`. Exceed 200 chars → input `maxLength` and Zod bounds prevent failure.

### Section M — Desktop Browser Compatibility
- [ ] **M1 (Chrome, Edge, Firefox, Safari)**: Verify layout, Tiptap focus/selection, Share modal, File Preview modal, collapsible sidebar, and print stylesheet at `1440×900` and `1024×768`.

### Section N — Mobile & Tablet Responsive Compatibility
- [ ] **N1 (Android Chrome — `360×800`, `412×915`)**: Verify zero horizontal overflow, hidden/clean scrollbars, reachable mobile drawer menu, horizontally scrollable formatting toolbar, bottom-sheet modals (`ShareModal`, `ConfirmModal`, drawers), and `>= 40px` touch targets.
- [ ] **N2 (iOS Safari — `375×812`, `390×844`)**: Verify `16px` (`text-base sm:text-sm`) inputs do not trigger unwanted page auto-zoom on focus, `env(safe-area-inset-*)` padding respects notch/home-indicator, and clipboard fallback copies share URLs reliably.
- [ ] **N3 (iPad / Tablet — `768×1024`, `820×1180`)**: Verify 2-column/4-column metric transitions, tablet table vs card view on `/files`, and clean slide-out drawer behavior.
