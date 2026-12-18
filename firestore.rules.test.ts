/**
 * DocSpace Firestore Security Rules Verification Spec
 * Covers the 12 adversarial "Dirty Dozen" payloads documented in security_spec.md.
 * Run against the Firebase Emulator Suite (`firebase emulators:exec`) when available.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: 'anonymous' | 'owner' | 'editor' | 'viewer' | 'outsider';
  expected: 'ALLOW' | 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Identity Spoofing on Document Create',
    operation: 'create',
    path: 'documents/doc_spoof',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'doc_spoof', ownerId: 'victim_uid', title: 'Spoofed' },
  },
  {
    id: 'DD-02',
    name: 'Shadow / Ghost Field Injection',
    operation: 'create',
    path: 'documents/doc_ghost',
    actor: 'owner',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'doc_ghost', ownerId: 'owner_uid', isAdminOverride: true },
  },
  {
    id: 'DD-03',
    name: 'Viewer Privilege Escalation (Edit Content)',
    operation: 'update',
    path: 'documents/doc_shared',
    actor: 'viewer',
    expected: 'PERMISSION_DENIED',
    payload: { content: '<p>Tampered by viewer</p>' },
  },
  {
    id: 'DD-04',
    name: 'Editor Privilege Escalation (Change Owner or Share Link)',
    operation: 'update',
    path: 'documents/doc_shared',
    actor: 'editor',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'editor_uid', shareLinkEnabled: true },
  },
  {
    id: 'DD-05',
    name: 'Share Token Role Escalation (Viewer link claimed as Editor)',
    operation: 'create',
    path: 'documents/doc_shared/collaborators/outsider_uid',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'outsider_uid', role: 'editor', viaShareToken: 'viewer_only_token_24chars' },
  },
  {
    id: 'DD-06',
    name: 'Unauthorized Private Document Read',
    operation: 'get',
    path: 'documents/doc_private',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Unauthorized Collection Scrape on users/shareLinks/emailDirectory',
    operation: 'list',
    path: 'users',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'PII Cross-User Profile Read',
    operation: 'get',
    path: 'users/victim_uid',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Immutable Timestamp Tampering',
    operation: 'update',
    path: 'documents/doc_owned',
    actor: 'owner',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '1999-01-01T00:00:00Z' },
  },
  {
    id: 'DD-10',
    name: 'Path ID Poisoning',
    operation: 'create',
    path: 'documents/bad$id',
    actor: 'owner',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Disallowed File Attachment Type or Size',
    operation: 'create',
    path: 'attachments/att_exe',
    actor: 'owner',
    expected: 'PERMISSION_DENIED',
    payload: { mimeType: 'application/x-msdownload', fileSize: 50000000 },
  },
  {
    id: 'DD-12',
    name: 'Revoked Collaborator Access',
    operation: 'get',
    path: 'documents/doc_revoked',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
  },
];
