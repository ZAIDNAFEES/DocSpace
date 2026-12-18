# DocSpace Security Specification

## 1. Data Invariants
1. A `WorkspaceDocument` cannot exist without a valid `ownerId` matching `request.auth.uid` on creation, and `ownerId` and `createdAt` are immutable after creation.
2. Only the document owner (`ownerId == request.auth.uid`) can delete a document, change sharing settings, invite/revoke collaborators, or create/delete `shareLinks`.
3. A `DocumentCollaborator` with `role == 'editor'` can update only `title`, `content`, `plainTextExcerpt`, `wordCount`, `lastEditedBy`, `lastEditedByName`, and `updatedAt` on the parent document. An Editor cannot change `ownerId`, `shareLinkEnabled`, `shareLinkRole`, or `shareToken`.
4. A `DocumentCollaborator` with `role == 'viewer'` can read `/documents/{docId}`, `/documents/{docId}/versions`, and `/documents/{docId}/attachments`, and cannot write, update, or delete any document, version, attachment, or permission.
5. `UserProfile` documents containing PII (`email`) are strictly readable and writable only by `request.auth.uid == userId`; `list` is forbidden.
6. `emailDirectory` never stores raw email addresses and forbids `list` queries; only exact `get` by SHA-256 hash is permitted.
7. `shareLinks` forbids `list` queries and restricts `create`/`update`/`delete` to the owner of the referenced `docId`.
8. Claiming access via a share link (`viaShareToken`) validates the token against `/shareLinks/{viaShareToken}` (`active == true`, matching `docId`, and matching `role`) so a viewer link can never be redeemed for editor access.
9. All document IDs must match `^[a-zA-Z0-9_-]+$` (`<= 128` chars), all string fields enforce explicit `.size()` bounds, and all `createdAt`/`updatedAt` timestamps must equal `request.time`.

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Identity Spoofing on Document Create**: Creating `/documents/doc1` with `ownerId: "victim-uid"` while signed in as `"attacker-uid"`. -> Must return `PERMISSION_DENIED`.
2. **Shadow / Ghost Field Injection**: Creating or updating `/documents/doc1` with an extra undeclared field `isAdminOverride: true`. -> Must return `PERMISSION_DENIED`.
3. **Viewer Privilege Escalation (Edit Content)**: Updating `content` on `/documents/doc1` as a collaborator whose role is `'viewer'`. -> Must return `PERMISSION_DENIED`.
4. **Editor Privilege Escalation (Steal Ownership / Enable Share Link)**: Updating `ownerId` or `shareLinkEnabled` on `/documents/doc1` as an `'editor'` collaborator. -> Must return `PERMISSION_DENIED`.
5. **Share Token Role Escalation**: Claiming `/documents/doc1/collaborators/attacker` with `role: 'editor'` using a share link whose `role` is `'viewer'`. -> Must return `PERMISSION_DENIED`.
6. **Unauthorized Document Read**: Calling `get` on private `/documents/doc1` as a signed-in user who is neither owner nor collaborator. -> Must return `PERMISSION_DENIED`.
7. **Unauthorized Collection Scrape**: Calling `list` on `/documents` without scoping to `ownerId == request.auth.uid`, or calling `list` on `/users`, `/emailDirectory`, or `/shareLinks`. -> Must return `PERMISSION_DENIED`.
8. **PII Cross-User Read**: Calling `get` on `/users/victim-uid` as `"attacker-uid"`. -> Must return `PERMISSION_DENIED`.
9. **Immutable Timestamp Tampering**: Updating `/documents/doc1` with a modified `createdAt` or forged `updatedAt != request.time`. -> Must return `PERMISSION_DENIED`.
10. **Path ID Poisoning / Resource Exhaustion**: Writing to `/documents/` with an oversized or malformed ID (`bad$id` or 200+ char string), or `content` > 500,000 chars. -> Must return `PERMISSION_DENIED`.
11. **Disallowed File Attachment Type / Oversized File**: Writing `/attachments/att1` with `mimeType: "application/x-msdownload"` or `fileSize: 50000000`. -> Must return `PERMISSION_DENIED`.
12. **Revoked Collaborator Access**: Reading or updating `/documents/doc1` after the owner deletes `/documents/doc1/collaborators/former-editor`. -> Must return `PERMISSION_DENIED`.
