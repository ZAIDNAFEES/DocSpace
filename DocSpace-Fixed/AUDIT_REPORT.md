# DocSpace audit report

Audit date: 2026-12-18

## Scope reviewed

Reviewed the supplied project source, including the React routes/pages, Tiptap editor, authentication context, document and file services, Express API, Firestore/Storage rules, automated API tests, README, and deployment/demo documentation.

## Changes made

- **Attachment upload reliability:** the upload flow no longer performs a second Firestore read after the metadata batch has committed. Previously, a successful Storage + Firestore write could still be reported as a failed upload if that follow-up read failed. The flow now returns the committed metadata with a local Firestore timestamp; Storage cleanup remains in place when the metadata batch itself fails.
- **Attachment/API error handling:** API calls now omit JSON content-type headers on bodyless requests and parse non-JSON/HTML error responses into a useful API error instead of exposing a JSON parsing exception. This is particularly relevant to file validation/upload errors when a proxy or deployment returns an HTML error page.
- **Share action visibility:** ownership is also derived from the loaded document's `ownerId` and the signed-in user's UID, avoiding a transient resolved-role mismatch hiding the owner's Share action. The action has a larger touch target, explicit accessible name, keyboard focus styling, and a higher toolbar stacking order. Server and Firestore authorization remain authoritative.
- **Production start command:** changed `npm start` from direct Node execution of a TypeScript entry point to `tsx server.ts`, matching the existing dev runtime and avoiding dependence on Node's version-specific TypeScript stripping behavior.

## Source-level findings

- The project contains routes for login/signup, dashboard, document editing, shared documents, files, and settings.
- The editor includes Tiptap rich-text editing, autosave state handling, document title/content persistence, attachment controls, version history, and export.
- Document and attachment APIs include authenticated access checks. The server implements owner/editor/viewer role resolution and attachment upload/list/read/delete authorization.
- Firestore and Storage rules are present and default-deny broad access. The supplied automated test suite includes API authorization and attachment-role scenarios; a separate Firestore rules verification spec is also present.
- Share modal functionality includes email invitations, collaborator role changes/revocation, share-link configuration, and link copying.

## Verification performed

- All 27 TypeScript/TSX source files passed a TypeScript transpile/syntax check.
- `package.json` and Firebase app configuration JSON parsed successfully.
- Full type-check, automated tests, and production Vite build were **not run**: project dependencies are not installed, and npm registry requests failed with DNS `EAI_AGAIN` in this environment. The ordinary `tsc --noEmit` command stopped because `vite/client` type definitions were unavailable. No Firebase credentials/emulator or deployed environment were supplied, so live auth, Firestore/Storage rules, upload/download, and sharing were not exercised.

## Remaining limitations / required external verification

1. Install dependencies (`npm install` or the project's Bun lockfile workflow), then run `npm run lint`, `npm test`, and `npm run build`.
2. Run the Firestore rules tests and the documented browser E2E plan against Firebase emulators; then verify owner, editor, viewer, and outsider scenarios with real accounts.
3. Verify Firebase Storage bucket configuration, deployed `firestore.rules` and `storage.rules`, Firebase Auth providers/domains, server environment variables, and production API hosting/CORS.
4. Confirm real attachment upload, preview/download, deletion, email invitation, share-link redemption, role changes, and revocation in the deployed environment. These cannot be certified from static source review alone.

No Firebase data, users, credentials, or deployed security rules were changed by this audit. The rules files were reviewed but left untouched.
