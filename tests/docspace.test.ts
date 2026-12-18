import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createApp, sanitizeRichHtml, stripHtmlToExcerpt } from '../server';
import {
  evaluateRemoteDocumentSnapshot,
  hasUnsavedChanges,
  syncCollaboratorShareTitles,
} from '../src/lib/editorSync';
import {
  extractExcerptAndWordCount,
  isSafeHttpUrl,
  resolveFileMimeType,
  sanitizeHtmlContent,
  sanitizeInternalRedirectPath,
  validateFileSelection,
} from '../src/lib/validation';

interface MockAttachment {
  id: string;
  ownerId: string;
  ownerName: string;
  docId: string;
  docTitle: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  storagePath: string;
  downloadUrl: string;
  createdAt: string;
}

interface MockDoc {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  content: string;
  plainTextExcerpt: string;
  wordCount: number;
  shareLinkEnabled: boolean;
  shareLinkRole: 'viewer' | 'editor';
  shareToken: string;
  lastEditedBy: string;
  lastEditedByName: string;
  createdAt: string;
  updatedAt: string;
  collaborators: Record<string, { uid: string; role: 'viewer' | 'editor' }>;
  attachments: Record<string, MockAttachment>;
}

const TOKENS: Record<
  string,
  { uid: string; email: string; name: string; email_verified: boolean; expired?: boolean }
> = {
  token_owner_a: {
    uid: 'uid_user_a',
    email: 'alice@example.com',
    name: 'Alice Owner',
    email_verified: true,
  },
  token_collab_b: {
    uid: 'uid_user_b',
    email: 'bob@example.com',
    name: 'Bob Collaborator',
    email_verified: true,
  },
  token_outsider_c: {
    uid: 'uid_user_c',
    email: 'eve@example.com',
    name: 'Eve Outsider',
    email_verified: true,
  },
  token_expired: {
    uid: 'uid_user_a',
    email: 'alice@example.com',
    name: 'Alice Owner',
    email_verified: true,
    expired: true,
  },
};

function toFirestoreFields(doc: MockDoc): Record<string, Record<string, unknown>> {
  return {
    id: { stringValue: doc.id },
    ownerId: { stringValue: doc.ownerId },
    ownerName: { stringValue: doc.ownerName },
    title: { stringValue: doc.title },
    content: { stringValue: doc.content },
    plainTextExcerpt: { stringValue: doc.plainTextExcerpt },
    wordCount: { integerValue: String(doc.wordCount) },
    shareLinkEnabled: { booleanValue: doc.shareLinkEnabled },
    shareLinkRole: { stringValue: doc.shareLinkRole },
    shareToken: { stringValue: doc.shareToken },
    lastEditedBy: { stringValue: doc.lastEditedBy },
    lastEditedByName: { stringValue: doc.lastEditedByName },
    createdAt: { timestampValue: doc.createdAt },
    updatedAt: { timestampValue: doc.updatedAt },
  };
}

function toAttachmentFields(att: MockAttachment): Record<string, Record<string, unknown>> {
  return {
    id: { stringValue: att.id },
    ownerId: { stringValue: att.ownerId },
    ownerName: { stringValue: att.ownerName },
    docId: { stringValue: att.docId },
    docTitle: { stringValue: att.docTitle },
    fileName: { stringValue: att.fileName },
    fileSize: { integerValue: String(att.fileSize) },
    mimeType: { stringValue: att.mimeType },
    storagePath: { stringValue: att.storagePath },
    downloadUrl: { stringValue: att.downloadUrl },
    createdAt: { timestampValue: att.createdAt },
  };
}

describe('DocSpace Automated Backend, Sharing & Security Suite', () => {
  const docsStore = new Map<string, MockDoc>();
  const personalAttachmentsStore = new Map<string, MockAttachment>();
  const storageBlobsStore = new Map<string, { content: string; mimeType: string }>();
  let server: http.Server;
  let baseUrl = '';

  const seedDoc = (docId: string) => {
    docsStore.set(docId, {
      id: docId,
      ownerId: 'uid_user_a',
      ownerName: 'Alice Owner',
      title: 'Q4 Engineering Spec',
      content: '<p>Initial architecture draft.</p>',
      plainTextExcerpt: 'Initial architecture draft.',
      wordCount: 3,
      shareLinkEnabled: true,
      shareLinkRole: 'viewer',
      shareToken: 'secret_share_token_at_least_24_chars',
      lastEditedBy: 'uid_user_a',
      lastEditedByName: 'Alice Owner',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      collaborators: {},
      attachments: {},
    });
  };

  before(async () => {
    seedDoc('doc_shared_1');

    const app = await createApp({
      enableFrontend: false,
      verifyIdToken: async (token: string) => {
        const record = TOKENS[token];
        if (!record) {
          throw new Error('Firebase ID token has invalid signature.');
        }
        if (record.expired) {
          const err = new Error('Firebase ID token has expired.') as Error & { code?: string };
          err.code = 'auth/id-token-expired';
          throw err;
        }
        return record;
      },
      fetchDoc: async (docPath: string, idToken: string) => {
        const actor = TOKENS[idToken];
        if (!actor || actor.expired) return { status: 403, data: null };

        const collabMatch = docPath.match(/^documents\/([^/]+)\/collaborators\/([^/]+)$/);
        if (collabMatch) {
          const [, docId, targetUid] = collabMatch.map(decodeURIComponent);
          const doc = docsStore.get(docId);
          if (!doc) return { status: 404, data: null };
          const collab = doc.collaborators[targetUid];
          if (!collab) return { status: 404, data: null };
          if (actor.uid !== doc.ownerId && actor.uid !== targetUid) {
            return { status: 403, data: null };
          }
          return {
            status: 200,
            data: {
              uid: { stringValue: collab.uid },
              role: { stringValue: collab.role },
            },
          };
        }

        const personalAttMatch = docPath.match(/^attachments\/([^/]+)$/);
        if (personalAttMatch) {
          const attId = decodeURIComponent(personalAttMatch[1]);
          const att = personalAttachmentsStore.get(attId);
          if (!att) return { status: 404, data: null };
          if (att.ownerId !== actor.uid) return { status: 403, data: null };
          return { status: 200, data: toAttachmentFields(att) };
        }

        const attMatch = docPath.match(/^documents\/([^/]+)\/attachments\/([^/]+)$/);
        if (attMatch) {
          const [, docId, attId] = attMatch.map(decodeURIComponent);
          const doc = docsStore.get(docId);
          if (!doc) return { status: 404, data: null };
          if (doc.ownerId !== actor.uid && !doc.collaborators[actor.uid]) {
            return { status: 403, data: null };
          }
          const att = doc.attachments[attId];
          if (!att) return { status: 404, data: null };
          return { status: 200, data: toAttachmentFields(att) };
        }

        const docMatch = docPath.match(/^documents\/([^/]+)$/);
        if (docMatch) {
          const docId = decodeURIComponent(docMatch[1]);
          const doc = docsStore.get(docId);
          if (!doc) return { status: 404, data: null };
          if (doc.ownerId !== actor.uid && !doc.collaborators[actor.uid]) {
            return { status: 403, data: null };
          }
          return { status: 200, data: toFirestoreFields(doc) };
        }

        return { status: 404, data: null };
      },
      listDocs: async (collectionPath: string, idToken: string) => {
        const actor = TOKENS[idToken];
        if (!actor || actor.expired) return { status: 403, items: [] };
        const attListMatch = collectionPath.match(/^documents\/([^/]+)\/attachments$/);
        if (attListMatch) {
          const docId = decodeURIComponent(attListMatch[1]);
          const doc = docsStore.get(docId);
          if (!doc) return { status: 404, items: [] };
          if (doc.ownerId !== actor.uid && !doc.collaborators[actor.uid]) {
            return { status: 403, items: [] };
          }
          return {
            status: 200,
            items: Object.values(doc.attachments).map(toAttachmentFields),
          };
        }
        return { status: 404, items: [] };
      },
      commitDocUpdate: async ({ docId, uid, title, content, excerpt, wordCount, editorName }) => {
        const doc = docsStore.get(docId);
        if (!doc) return { ok: false, status: 404, errorBody: 'Not found' };
        const isOwner = doc.ownerId === uid;
        const isEditor = doc.collaborators[uid]?.role === 'editor';
        if (!isOwner && !isEditor) {
          return { ok: false, status: 403, errorBody: 'PERMISSION_DENIED' };
        }
        doc.title = title;
        doc.content = content;
        doc.plainTextExcerpt = excerpt;
        doc.wordCount = wordCount;
        doc.lastEditedBy = uid;
        doc.lastEditedByName = editorName;
        doc.updatedAt = new Date().toISOString();
        return { ok: true, status: 200 };
      },
      deleteDoc: async (docId, idToken) => {
        const actor = TOKENS[idToken];
        const doc = docsStore.get(docId);
        if (!doc) return { ok: false, status: 404 };
        if (!actor || doc.ownerId !== actor.uid) return { ok: false, status: 403 };
        docsStore.delete(docId);
        return { ok: true, status: 200 };
      },
      deleteDocPath: async (docPath, idToken) => {
        const actor = TOKENS[idToken];
        if (!actor || actor.expired) return { ok: false, status: 403 };
        const attMatch = docPath.match(/^documents\/([^/]+)\/attachments\/([^/]+)$/);
        if (!attMatch) return { ok: false, status: 404 };
        const [, docId, attId] = attMatch.map(decodeURIComponent);
        const doc = docsStore.get(docId);
        if (!doc) return { ok: false, status: 404 };
        const att = doc.attachments[attId];
        if (!att) return { ok: false, status: 404 };
        const isOwner = doc.ownerId === actor.uid;
        const isActiveEditorOwner =
          doc.collaborators[actor.uid]?.role === 'editor' && att.ownerId === actor.uid;
        if (!isOwner && !isActiveEditorOwner) {
          return { ok: false, status: 403 };
        }
        delete doc.attachments[attId];
        return { ok: true, status: 200 };
      },
      streamAttachmentFile: async ({ storagePath, mimeType }) => {
        if (storagePath.endsWith('missing.pdf')) {
          return { ok: false, status: 404, error: 'Attachment file not found in storage.' };
        }
        if (storagePath.endsWith('unavailable.pdf')) {
          return {
            ok: false,
            status: 503,
            error: 'Authenticated file streaming requires Firebase Admin Storage credentials on the server.',
          };
        }
        const blob = storageBlobsStore.get(storagePath);
        if (!blob) {
          return { ok: false, status: 404, error: 'Attachment file not found in storage.' };
        }
        return {
          ok: true,
          stream: Readable.from([Buffer.from(blob.content, 'utf-8')]),
          contentType: blob.mimeType || mimeType || 'application/octet-stream',
          contentLength: Buffer.byteLength(blob.content, 'utf-8'),
        };
      },
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  describe('1. Authentication & Security Middleware', () => {
    test('rejects missing, empty, malformed, invalid, and expired Bearer tokens with HTTP 401', async () => {
      const endpoints = [
        { method: 'GET', path: '/api/documents/doc_shared_1' },
        { method: 'PATCH', path: '/api/documents/doc_shared_1', body: { title: 'X', content: '<p>Y</p>' } },
        { method: 'DELETE', path: '/api/documents/doc_shared_1' },
        { method: 'POST', path: '/api/documents/doc_shared_1/export' },
        { method: 'GET', path: '/api/documents/doc_shared_1/attachments' },
        { method: 'GET', path: '/api/documents/doc_shared_1/attachments/att_1' },
        { method: 'DELETE', path: '/api/documents/doc_shared_1/attachments/att_1' },
        { method: 'GET', path: '/api/files/att_1/download?docId=doc_shared_1' },
        { method: 'GET', path: '/api/files/att_1/download?docId=general' },
        {
          method: 'POST',
          path: '/api/files/validate',
          body: { fileName: 'notes.txt', fileSize: 100, mimeType: 'text/plain' },
        },
      ];

      for (const ep of endpoints) {
        const noAuth = await fetch(`${baseUrl}${ep.path}`, {
          method: ep.method,
          headers: { 'Content-Type': 'application/json' },
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });
        assert.equal(noAuth.status, 401, `${ep.method} ${ep.path} without auth must return 401`);

        const emptyBearer = await fetch(`${baseUrl}${ep.path}`, {
          method: ep.method,
          headers: {
            Authorization: 'Bearer   ',
            'Content-Type': 'application/json',
          },
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });
        assert.equal(emptyBearer.status, 401);

        const forgedToken = await fetch(`${baseUrl}${ep.path}`, {
          method: ep.method,
          headers: {
            Authorization: 'Bearer forged_jwt_token',
            'Content-Type': 'application/json',
          },
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });
        assert.equal(forgedToken.status, 401);
        const forgedJson = (await forgedToken.json()) as { code?: string };
        assert.equal(forgedJson.code, 'AUTH_INVALID_TOKEN');

        const expiredToken = await fetch(`${baseUrl}${ep.path}`, {
          method: ep.method,
          headers: {
            Authorization: 'Bearer token_expired',
            'Content-Type': 'application/json',
          },
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });
        assert.equal(expiredToken.status, 401);
        const expJson = (await expiredToken.json()) as { code?: string };
        assert.equal(expJson.code, 'TOKEN_EXPIRED');
      }
    });

    test('sets security headers and rejects disallowed CORS origins on /api/*', async () => {
      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.notEqual(health.headers.get('access-control-allow-origin'), '*');

      const evilOriginResp = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        headers: {
          Origin: 'https://evil-attacker.example',
          Authorization: 'Bearer token_owner_a',
        },
      });
      assert.equal(evilOriginResp.status, 403);
    });
  });

  describe('2. Two-User Sharing, Viewer/Editor Enforcement & Revocation Workflow', () => {
    test('enforces Owner -> Viewer -> Editor -> Revoked transitions end-to-end across API routes', async () => {
      seedDoc('doc_shared_1');
      const doc = docsStore.get('doc_shared_1')!;

      // User A (Owner) reads doc and gets shareToken
      const ownerGet = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(ownerGet.status, 200);
      const ownerBody = (await ownerGet.json()) as {
        role: string;
        document: { shareToken: string };
      };
      assert.equal(ownerBody.role, 'owner');
      assert.equal(ownerBody.document.shareToken, 'secret_share_token_at_least_24_chars');

      // User C (Outsider) cannot read, edit, export, or delete
      for (const method of ['GET', 'PATCH', 'DELETE']) {
        const res = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
          method,
          headers: {
            Authorization: 'Bearer token_outsider_c',
            'Content-Type': 'application/json',
          },
          body: method === 'PATCH' ? JSON.stringify({ title: 'Hack', content: '<p>Hack</p>' }) : undefined,
        });
        assert.equal(res.status, 403, `Outsider ${method} must be denied with 403`);
      }

      // User A invites User B as Viewer
      doc.collaborators['uid_user_b'] = { uid: 'uid_user_b', role: 'viewer' };

      // User B reads as Viewer (shareToken must be redacted for non-owners!)
      const viewerGet = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(viewerGet.status, 200);
      const viewerBody = (await viewerGet.json()) as {
        role: string;
        document: { shareToken: string };
      };
      assert.equal(viewerBody.role, 'viewer');
      assert.equal(viewerBody.document.shareToken, '');

      // User B can export HTML as Viewer
      const viewerExport = await fetch(`${baseUrl}/api/documents/doc_shared_1/export`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(viewerExport.status, 200);

      // User B attempts to edit as Viewer -> MUST return 403
      const viewerPatch = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_collab_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Viewer Tamper', content: '<p>Tampered</p>' }),
      });
      assert.equal(viewerPatch.status, 403);
      assert.equal(doc.title, 'Q4 Engineering Spec');

      // User B attempts to delete as Viewer -> MUST return 403
      const viewerDelete = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(viewerDelete.status, 403);

      // User A changes User B to Editor
      doc.collaborators['uid_user_b'] = { uid: 'uid_user_b', role: 'editor' };

      // User B edits and saves content -> succeeds with 200, lastEditedBy verified from token UID
      const editorPatch = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_collab_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Q4 Engineering Spec (Updated)',
          content: '<h2>Release Plan</h2><p>Updated by <strong>Bob</strong> safely.</p>',
          editorName: 'Bob Collaborator',
        }),
      });
      assert.equal(editorPatch.status, 200);
      const editorJson = (await editorPatch.json()) as { saved: boolean; wordCount: number };
      assert.equal(editorJson.saved, true);
      assert.equal(editorJson.wordCount, 6);
      assert.equal(doc.lastEditedBy, 'uid_user_b');

      // Editor still cannot delete owned document -> 403
      const editorDelete = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(editorDelete.status, 403);

      // User A revokes User B's access -> User B immediately locked out (403)
      delete doc.collaborators['uid_user_b'];

      const revokedGet = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(revokedGet.status, 403);

      const revokedPatch = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_collab_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'After Revoke', content: '<p>Denied</p>' }),
      });
      assert.equal(revokedPatch.status, 403);

      // Owner deletes document -> 200, subsequent read returns 404
      const ownerDelete = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(ownerDelete.status, 200);

      const afterDelete = await fetch(`${baseUrl}/api/documents/doc_shared_1`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(afterDelete.status, 404);
    });
  });

  describe('3. Input Sanitization, XSS Prevention & Validation', () => {
    test('strips scripts, svg/math XSS, unquoted/entity-encoded javascript: URLs, and unsafe CSS while preserving formatting', () => {
      const adversarialHtml = [
        '<h1>Report</h1>',
        '<p style="color: #356AE6">Valid colored text <mark style="background-color: #FEF08A">highlight</mark></p>',
        '<p style="background: url(https://evil.test/track)">Bad style</p>',
        '<script>alert(1)</script>',
        '<svg onload=alert(1)><circle/></svg>',
        '<img src=x onerror=alert(1) />',
        '<a href=javascript:alert(1)>unquoted js</a>',
        '<a href="java&#x09;script:alert(1)">obfuscated js</a>',
        '<a href="https://example.com/docs">safe link</a>',
        '<hr>',
      ].join('');

      const serverClean = sanitizeRichHtml(adversarialHtml);
      const clientClean = sanitizeHtmlContent(adversarialHtml);

      for (const cleaned of [serverClean, clientClean]) {
        assert.equal(cleaned.includes('<script'), false);
        assert.equal(cleaned.includes('<svg'), false);
        assert.equal(cleaned.includes('onerror'), false);
        assert.equal(cleaned.includes('javascript:'), false);
        assert.equal(/java&#x09;script:/i.test(cleaned), false);
        assert.equal(cleaned.includes('url(https://evil.test/track)'), false);
        assert.equal(cleaned.includes('color: #356AE6'), true);
        assert.equal(cleaned.includes('https://example.com/docs'), true);
        assert.equal(cleaned.includes('<hr>'), true);
      }
    });

    test('rejects invalid document IDs and oversized payloads on PATCH', async () => {
      seedDoc('doc_valid_check');

      const badId = await fetch(`${baseUrl}/api/documents/bad$doc!id`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(badId.status, 400);

      const emptyTitle = await fetch(`${baseUrl}/api/documents/doc_valid_check`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token_owner_a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: '   ', content: '<p>Hi</p>' }),
      });
      assert.equal(emptyTitle.status, 400);

      const stats = extractExcerptAndWordCount('<p>Hello&nbsp;DocSpace &amp; Team!</p>');
      assert.equal(stats.wordCount, 4);
      assert.equal(stats.charCount, 22);
      assert.equal(stripHtmlToExcerpt('<p>Hello world</p>').wordCount, 2);
    });

    test('prevents open redirects and blocks non-HTTP(S) preview URLs', () => {
      assert.equal(sanitizeInternalRedirectPath('/documents/doc_1?share=abc'), '/documents/doc_1?share=abc');
      assert.equal(sanitizeInternalRedirectPath('https://evil.example'), '/dashboard');
      assert.equal(sanitizeInternalRedirectPath('//evil.example'), '/dashboard');
      assert.equal(isSafeHttpUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y'), true);
      assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
      assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
    });
  });

  describe('4. File Upload Validation & Storage Security Rules', () => {
    test('server /api/files/validate enforces MIME, extension match, 10 MB limit, and path sanitization', async () => {
      const okRes = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_owner_a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: '../../secret report (v1).pdf',
          fileSize: 2048,
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(okRes.status, 200);
      const okBody = (await okRes.json()) as { valid: boolean; safeFileName: string };
      assert.equal(okBody.valid, true);
      assert.equal(okBody.safeFileName.includes('..'), false);
      assert.equal(okBody.safeFileName.includes('/'), false);

      const oversizedRes = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_owner_a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'big.pdf',
          fileSize: 10 * 1024 * 1024 + 1,
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(oversizedRes.status, 400);

      const exeRes = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_owner_a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'payload.exe',
          fileSize: 1024,
          mimeType: 'application/x-msdownload',
        }),
      });
      assert.equal(exeRes.status, 400);

      const mismatchRes = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_owner_a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'spoof.html',
          fileSize: 512,
          mimeType: 'text/plain',
        }),
      });
      assert.equal(mismatchRes.status, 400);

      // Client fallback when browser leaves file.type empty
      const txtEmptyType = { name: 'readme.txt', type: '', size: 42 } as File;
      assert.equal(resolveFileMimeType(txtEmptyType), 'text/plain');
      assert.equal(validateFileSelection(txtEmptyType).valid, true);
    });
  });

  describe('5. Firestore & Storage Rules Policy Verification (Static)', () => {
    test('firestore.rules and storage.rules enforce deny-by-default, role gates, ownership immutability, and upload limits', () => {
      const firestoreRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
      const storageRules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf-8');

      // Deny-by-default catchall
      assert.match(firestoreRules, /match \/\{document=\*\*\}[\s\S]*?allow read, write: if false;/);
      assert.match(storageRules, /match \/\{allPaths=\*\*\}[\s\S]*?allow read, write: if false;/);

      // PII isolation & no collection scrape
      assert.match(firestoreRules, /match \/users\/\{userId\}[\s\S]*?allow list: if false;/);
      assert.match(firestoreRules, /match \/emailDirectory\/\{emailHash\}[\s\S]*?allow list: if false;/);
      assert.match(firestoreRules, /match \/shareLinks\/\{shareToken\}[\s\S]*?allow list: if false;/);

      // Ownership & createdAt immutability + editor field allowlist
      assert.match(firestoreRules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
      assert.match(firestoreRules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
      assert.match(firestoreRules, /isDocEditor\(docId\)/);
      assert.match(firestoreRules, /incoming\(\)\.role == get\(\/databases\/\$\(database\)\/documents\/shareLinks\/\$\(incoming\(\)\.viaShareToken\)\)\.data\.role/);

      // Storage UID isolation & 10MB / MIME gates
      assert.match(storageRules, /match \/users\/\{userId\}\/files\/\{fileId\}\/\{fileName\}/);
      assert.match(storageRules, /allow read: if request\.auth != null && request\.auth\.uid == userId;/);
      assert.match(storageRules, /allow delete: if request\.auth != null && request\.auth\.uid == userId;/);
      assert.match(storageRules, /request\.resource\.size <= 10 \* 1024 \* 1024/);
      assert.match(storageRules, /fileId\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);

      // Attachment delete requires owner or active-editor uploader (prevents downgraded viewers from deleting)
      assert.match(
        firestoreRules,
        /allow delete:[\s\S]*?isDocOwner\(docId\) \|\| \(isDocEditor\(docId\) && existing\(\)\.ownerId == request\.auth\.uid\)/
      );
    });
  });

  describe('6. Shared File Permissions & Attachment Authorization', () => {
    test('enforces owner management, viewer denial, editor uploader bounds, and immediate revoked lockout', async () => {
      seedDoc('doc_files_1');
      const doc = docsStore.get('doc_files_1')!;
      doc.attachments['att_owner_1'] = {
        id: 'att_owner_1',
        ownerId: 'uid_user_a',
        ownerName: 'Alice Owner',
        docId: 'doc_files_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'architecture.pdf',
        fileSize: 4096,
        mimeType: 'application/pdf',
        storagePath: 'users/uid_user_a/files/att_owner_1/architecture.pdf',
        downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/architecture.pdf',
        createdAt: '2026-12-01T10:05:00.000Z',
      };
      doc.attachments['att_collab_1'] = {
        id: 'att_collab_1',
        ownerId: 'uid_user_b',
        ownerName: 'Bob Collaborator',
        docId: 'doc_files_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'diagram.png',
        fileSize: 2048,
        mimeType: 'image/png',
        storagePath: 'users/uid_user_b/files/att_collab_1/diagram.png',
        downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/diagram.png',
        createdAt: '2026-12-01T10:06:00.000Z',
      };
      doc.attachments['att_collab_2'] = {
        id: 'att_collab_2',
        ownerId: 'uid_user_b',
        ownerName: 'Bob Collaborator',
        docId: 'doc_files_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'notes.txt',
        fileSize: 512,
        mimeType: 'text/plain',
        storagePath: 'users/uid_user_b/files/att_collab_2/notes.txt',
        downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/notes.txt',
        createdAt: '2026-12-01T10:07:00.000Z',
      };

      // 1. Outsider is rejected from listing, reading, validating upload, or deleting attachments
      const outsiderList = await fetch(`${baseUrl}/api/documents/doc_files_1/attachments`, {
        headers: { Authorization: 'Bearer token_outsider_c' },
      });
      assert.equal(outsiderList.status, 403);

      const outsiderGet = await fetch(`${baseUrl}/api/documents/doc_files_1/attachments/att_owner_1`, {
        headers: { Authorization: 'Bearer token_outsider_c' },
      });
      assert.equal(outsiderGet.status, 403);

      // 2. Invite Bob as Viewer -> can access permitted attachments, cannot upload or delete
      doc.collaborators['uid_user_b'] = { uid: 'uid_user_b', role: 'viewer' };

      const viewerList = await fetch(`${baseUrl}/api/documents/doc_files_1/attachments`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(viewerList.status, 200);
      const viewerListBody = (await viewerList.json()) as {
        role: string;
        attachments: Array<{ id: string }>;
      };
      assert.equal(viewerListBody.role, 'viewer');
      assert.equal(viewerListBody.attachments.length, 3);

      const viewerVerify = await fetch(`${baseUrl}/api/documents/doc_files_1/attachments/att_owner_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(viewerVerify.status, 200);
      const viewerVerifyBody = (await viewerVerify.json()) as { canDelete: boolean };
      assert.equal(viewerVerifyBody.canDelete, false);

      const viewerUploadValidate = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_collab_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'blocked.txt',
          fileSize: 120,
          mimeType: 'text/plain',
          docId: 'doc_files_1',
        }),
      });
      assert.equal(viewerUploadValidate.status, 403);

      const viewerDeleteOwnerFile = await fetch(
        `${baseUrl}/api/documents/doc_files_1/attachments/att_owner_1`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token_collab_b' },
        }
      );
      assert.equal(viewerDeleteOwnerFile.status, 403);

      // Even for a file Bob originally uploaded, Viewer role must NOT allow deletion
      const viewerDeleteOwnOldFile = await fetch(
        `${baseUrl}/api/documents/doc_files_1/attachments/att_collab_1`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token_collab_b' },
        }
      );
      assert.equal(viewerDeleteOwnOldFile.status, 403);

      // 3. Upgrade Bob to Editor -> can upload, can delete own attachment, cannot delete owner's attachment
      doc.collaborators['uid_user_b'] = { uid: 'uid_user_b', role: 'editor' };

      const editorUploadValidate = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_collab_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'spec.txt',
          fileSize: 256,
          mimeType: 'text/plain',
          docId: 'doc_files_1',
        }),
      });
      assert.equal(editorUploadValidate.status, 200);

      const editorDeleteOwnerFile = await fetch(
        `${baseUrl}/api/documents/doc_files_1/attachments/att_owner_1`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token_collab_b' },
        }
      );
      assert.equal(editorDeleteOwnerFile.status, 403);

      const editorDeleteOwnFile = await fetch(
        `${baseUrl}/api/documents/doc_files_1/attachments/att_collab_1`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token_collab_b' },
        }
      );
      assert.equal(editorDeleteOwnFile.status, 200);
      assert.equal(Boolean(doc.attachments['att_collab_1']), false);

      // 4. Document owner can manage/delete collaborator attachments on their document
      const ownerDeleteCollabFile = await fetch(
        `${baseUrl}/api/documents/doc_files_1/attachments/att_collab_2`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token_owner_a' },
        }
      );
      assert.equal(ownerDeleteCollabFile.status, 200);
      assert.equal(Boolean(doc.attachments['att_collab_2']), false);

      // 5. Revoked collaborator immediately loses access to future attachment requests
      delete doc.collaborators['uid_user_b'];

      const revokedList = await fetch(`${baseUrl}/api/documents/doc_files_1/attachments`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(revokedList.status, 403);

      const revokedGet = await fetch(`${baseUrl}/api/documents/doc_files_1/attachments/att_owner_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(revokedGet.status, 403);

      const revokedValidate = await fetch(`${baseUrl}/api/files/validate`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token_collab_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: 'after-revoke.txt',
          fileSize: 256,
          mimeType: 'text/plain',
          docId: 'doc_files_1',
        }),
      });
      assert.equal(revokedValidate.status, 403);
    });
  });

  describe('7. Document Renaming Synchronization & Metadata Failure Resilience', () => {
    test('propagates new title preserving docId and role, skips no-op renames, and isolates failed syncs', async () => {
      let writeCalls = 0;
      const noopRes = await syncCollaboratorShareTitles({
        docId: 'doc_sync_1',
        ownerId: 'uid_owner',
        ownerName: 'Alice',
        previousTitle: '  Q4 Roadmap  ',
        newTitle: 'Q4 Roadmap',
        listCollaboratorsFn: async () => [{ uid: 'uid_b', role: 'editor' }],
        updateUserShareFn: async () => {
          writeCalls += 1;
        },
      });
      assert.equal(noopRes.skipped, true);
      assert.equal(noopRes.updatedCount, 0);
      assert.equal(writeCalls, 0);

      const updatedEntries: Array<{ docId: string; targetUid: string; title: string; role: string }> = [];
      const fullRes = await syncCollaboratorShareTitles({
        docId: 'doc_sync_1',
        ownerId: 'uid_owner',
        ownerName: 'Alice',
        previousTitle: 'Q4 Roadmap',
        newTitle: 'Q1 2027 Roadmap',
        listCollaboratorsFn: async () => [
          { uid: 'uid_b', role: 'editor' },
          { uid: 'uid_c', role: 'viewer' },
        ],
        updateUserShareFn: async (entry) => {
          updatedEntries.push({
            docId: entry.docId,
            targetUid: entry.targetUid,
            title: entry.title,
            role: entry.role,
          });
        },
      });
      assert.equal(fullRes.skipped, false);
      assert.equal(fullRes.updatedCount, 2);
      assert.deepEqual(fullRes.failedUids, []);
      assert.deepEqual(updatedEntries, [
        { docId: 'doc_sync_1', targetUid: 'uid_b', title: 'Q1 2027 Roadmap', role: 'editor' },
        { docId: 'doc_sync_1', targetUid: 'uid_c', title: 'Q1 2027 Roadmap', role: 'viewer' },
      ]);

      // Partial write failure does not abort remaining collaborator updates
      const partialRes = await syncCollaboratorShareTitles({
        docId: 'doc_sync_1',
        ownerId: 'uid_owner',
        ownerName: 'Alice',
        previousTitle: 'Old',
        newTitle: 'New',
        listCollaboratorsFn: async () => [
          { uid: 'uid_b', role: 'editor' },
          { uid: 'uid_c', role: 'viewer' },
        ],
        updateUserShareFn: async (entry) => {
          if (entry.targetUid === 'uid_c') {
            throw new Error('Permission denied on stale share');
          }
        },
      });
      assert.equal(partialRes.updatedCount, 1);
      assert.deepEqual(partialRes.failedUids, ['uid_c']);

      // Listing failure is caught cleanly without failing the primary rename
      const listErrRes = await syncCollaboratorShareTitles({
        docId: 'doc_sync_1',
        ownerId: 'uid_owner',
        ownerName: 'Alice',
        previousTitle: 'Old',
        newTitle: 'New',
        listCollaboratorsFn: async () => {
          throw new Error('Network unavailable');
        },
        updateUserShareFn: async () => {},
      });
      assert.equal(listErrRes.updatedCount, 0);
      assert.deepEqual(listErrRes.failedUids, ['*']);
    });
  });

  describe('8. Concurrent Editing Conflict Safety', () => {
    test('detects dirty state accurately, ignores self-edits, applies clean updates, and preserves local edits on conflict', () => {
      assert.equal(
        hasUnsavedChanges('  Product Spec  ', '<p>Draft</p>', 'Product Spec', '<p>Draft</p>'),
        false
      );
      assert.equal(
        hasUnsavedChanges('Product Spec v2', '<p>Draft</p>', 'Product Spec', '<p>Draft</p>'),
        true
      );
      assert.equal(
        hasUnsavedChanges('Product Spec', '<p>Draft edit</p>', 'Product Spec', '<p>Draft</p>'),
        true
      );

      // Self-edits must never trigger overwrite or conflict banner
      const selfDecision = evaluateRemoteDocumentSnapshot({
        currentUserId: 'uid_user_a',
        remoteEditorId: 'uid_user_a',
        remoteEditorName: 'Alice',
        remoteTitle: 'Spec',
        remoteContent: '<p>Remote self</p>',
        remoteWordCount: 2,
        lastSavedTitle: 'Spec',
        lastSavedContent: '<p>Old</p>',
        isDirty: true,
      });
      assert.equal(selfDecision.action, 'ignore');

      // Clean editor receives collaborator updates smoothly
      const applyDecision = evaluateRemoteDocumentSnapshot({
        currentUserId: 'uid_user_a',
        remoteEditorId: 'uid_user_b',
        remoteEditorName: 'Bob',
        remoteTitle: 'Spec Updated',
        remoteContent: '<p>Collaborator edit</p>',
        remoteWordCount: 2,
        lastSavedTitle: 'Spec',
        lastSavedContent: '<p>Old</p>',
        isDirty: false,
      });
      assert.equal(applyDecision.action, 'apply');
      if (applyDecision.action === 'apply') {
        assert.equal(applyDecision.title, 'Spec Updated');
        assert.equal(applyDecision.content, '<p>Collaborator edit</p>');
      }

      // Dirty editor flags conflict instead of silently overwriting unsaved local edits
      const conflictDecision = evaluateRemoteDocumentSnapshot({
        currentUserId: 'uid_user_a',
        remoteEditorId: 'uid_user_b',
        remoteEditorName: 'Bob',
        remoteTitle: 'Spec Updated',
        remoteContent: '<p>Collaborator edit</p>',
        remoteWordCount: 2,
        lastSavedTitle: 'Spec',
        lastSavedContent: '<p>Old</p>',
        isDirty: true,
      });
      assert.equal(conflictDecision.action, 'conflict');
      if (conflictDecision.action === 'conflict') {
        assert.equal(conflictDecision.editorName, 'Bob');
        assert.equal(conflictDecision.content, '<p>Collaborator edit</p>');
      }
    });
  });

  describe('9. Authenticated Attachment Delivery, Token Redaction & Legacy Compatibility', () => {
    test('streams authorized downloads with security headers, blocks revoked/outsider/confused-deputy access, and avoids exposing storage tokens', async () => {
      seedDoc('doc_dl_1');
      const doc = docsStore.get('doc_dl_1')!;

      const newAtt: MockAttachment = {
        id: 'att_new_1',
        ownerId: 'uid_user_a',
        ownerName: 'Alice Owner',
        docId: 'doc_dl_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'design-notes.txt',
        fileSize: 28,
        mimeType: 'text/plain',
        storagePath: 'users/uid_user_a/files/att_new_1/design-notes.txt',
        downloadUrl:
          'https://firebasestorage.googleapis.com/v0/b/divine-opus-mzp2g.firebasestorage.app/o/users%2Fuid_user_a%2Ffiles%2Fatt_new_1%2Fdesign-notes.txt',
        createdAt: '2026-12-10T10:00:00.000Z',
      };
      const legacyAtt: MockAttachment = {
        id: 'att_legacy_1',
        ownerId: 'uid_user_a',
        ownerName: 'Alice Owner',
        docId: 'doc_dl_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'legacy-report.pdf',
        fileSize: 20,
        mimeType: 'application/pdf',
        storagePath: 'users/uid_user_a/files/att_legacy_1/legacy-report.pdf',
        downloadUrl:
          'https://firebasestorage.googleapis.com/v0/b/divine-opus-mzp2g.firebasestorage.app/o/users%2Fuid_user_a%2Ffiles%2Fatt_legacy_1%2Flegacy-report.pdf?alt=media&token=legacy-secret-uuid',
        createdAt: '2026-12-01T10:00:00.000Z',
      };
      const confusedDeputyAtt: MockAttachment = {
        id: 'att_spoof_1',
        ownerId: 'uid_user_b',
        ownerName: 'Bob Collaborator',
        docId: 'doc_dl_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'stolen.txt',
        fileSize: 10,
        mimeType: 'text/plain',
        storagePath: 'users/uid_user_a/files/att_new_1/design-notes.txt', // Points to Alice's path while ownerId is Bob
        downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/stolen.txt',
        createdAt: '2026-12-10T10:05:00.000Z',
      };
      const unavailableAtt: MockAttachment = {
        id: 'att_unavail_1',
        ownerId: 'uid_user_a',
        ownerName: 'Alice Owner',
        docId: 'doc_dl_1',
        docTitle: 'Q4 Engineering Spec',
        fileName: 'unavailable.pdf',
        fileSize: 10,
        mimeType: 'application/pdf',
        storagePath: 'users/uid_user_a/files/att_unavail_1/unavailable.pdf',
        downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/unavailable.pdf',
        createdAt: '2026-12-10T10:06:00.000Z',
      };
      const personalAtt: MockAttachment = {
        id: 'att_personal_1',
        ownerId: 'uid_user_a',
        ownerName: 'Alice Owner',
        docId: 'general',
        docTitle: '',
        fileName: 'private-diary.txt',
        fileSize: 19,
        mimeType: 'text/plain',
        storagePath: 'users/uid_user_a/files/att_personal_1/private-diary.txt',
        downloadUrl:
          'https://firebasestorage.googleapis.com/v0/b/divine-opus-mzp2g.firebasestorage.app/o/users%2Fuid_user_a%2Ffiles%2Fatt_personal_1%2Fprivate-diary.txt',
        createdAt: '2026-12-10T10:10:00.000Z',
      };

      doc.attachments[newAtt.id] = newAtt;
      doc.attachments[legacyAtt.id] = legacyAtt;
      doc.attachments[confusedDeputyAtt.id] = confusedDeputyAtt;
      doc.attachments[unavailableAtt.id] = unavailableAtt;
      personalAttachmentsStore.set(personalAtt.id, personalAtt);

      storageBlobsStore.set(newAtt.storagePath, {
        content: 'Authenticated spec contents.',
        mimeType: 'text/plain',
      });
      storageBlobsStore.set(legacyAtt.storagePath, {
        content: '%PDF-1.4-legacy-body',
        mimeType: 'application/pdf',
      });
      storageBlobsStore.set(personalAtt.storagePath, {
        content: 'Private personal ok',
        mimeType: 'text/plain',
      });

      // 1. Frontend upload code must NOT call getDownloadURL() for newly uploaded files
      const fileServiceSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/services/fileService.ts'),
        'utf-8'
      );
      assert.equal(fileServiceSrc.includes('getDownloadURL'), false);

      // 2. API attachment list/detail redacts legacy ?token= URLs and returns authenticated download endpoint
      const ownerListRes = await fetch(`${baseUrl}/api/documents/doc_dl_1/attachments`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(ownerListRes.status, 200);
      const ownerListJson = (await ownerListRes.json()) as {
        attachments: Array<{ id: string; downloadUrl: string }>;
      };
      for (const att of ownerListJson.attachments) {
        assert.equal(att.downloadUrl.includes('token='), false);
        assert.equal(att.downloadUrl, `/api/files/${att.id}/download?docId=doc_dl_1`);
      }

      // 3. Owner downloads both new and legacy attachments via authenticated endpoint with strict headers
      const ownerDl = await fetch(
        `${baseUrl}/api/files/att_new_1/download?docId=doc_dl_1&disposition=attachment`,
        { headers: { Authorization: 'Bearer token_owner_a' } }
      );
      assert.equal(ownerDl.status, 200);
      assert.equal(ownerDl.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(ownerDl.headers.get('cache-control'), 'private, no-store');
      assert.match(ownerDl.headers.get('content-disposition') || '', /^attachment; filename="design-notes\.txt"/);
      assert.equal(await ownerDl.text(), 'Authenticated spec contents.');

      const legacyDl = await fetch(`${baseUrl}/api/files/att_legacy_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(legacyDl.status, 200);
      assert.equal(legacyDl.headers.get('content-type'), 'application/pdf');
      assert.equal(await legacyDl.text(), '%PDF-1.4-legacy-body');

      // 4. Outsider cannot download document attachment or personal file
      const outsiderDl = await fetch(`${baseUrl}/api/files/att_new_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_outsider_c' },
      });
      assert.equal(outsiderDl.status, 403);

      const outsiderPersonalDl = await fetch(
        `${baseUrl}/api/files/att_personal_1/download?docId=general`,
        { headers: { Authorization: 'Bearer token_outsider_c' } }
      );
      assert.equal(outsiderPersonalDl.status, 403);

      // Owner CAN download personal file
      const ownerPersonalDl = await fetch(
        `${baseUrl}/api/files/att_personal_1/download?docId=general`,
        { headers: { Authorization: 'Bearer token_owner_a' } }
      );
      assert.equal(ownerPersonalDl.status, 200);
      assert.equal(await ownerPersonalDl.text(), 'Private personal ok');

      // 5. Viewer & Editor can download permitted document attachments
      doc.collaborators['uid_user_b'] = { uid: 'uid_user_b', role: 'viewer' };
      const viewerDl = await fetch(`${baseUrl}/api/files/att_new_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(viewerDl.status, 200);
      assert.equal(await viewerDl.text(), 'Authenticated spec contents.');

      doc.collaborators['uid_user_b'] = { uid: 'uid_user_b', role: 'editor' };
      const editorDl = await fetch(`${baseUrl}/api/files/att_legacy_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(editorDl.status, 200);

      // 6. Confused-deputy path ownership mismatch is rejected with 403
      const spoofDl = await fetch(`${baseUrl}/api/files/att_spoof_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(spoofDl.status, 403);

      // 7. Missing file & storage delivery failure return explicit 404 / 503
      const missingDl = await fetch(`${baseUrl}/api/files/att_missing_999/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(missingDl.status, 404);

      const unavailDl = await fetch(`${baseUrl}/api/files/att_unavail_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_owner_a' },
      });
      assert.equal(unavailDl.status, 503);

      // 8. Revoked collaborator immediately loses download access (403) on both new and legacy attachments
      delete doc.collaborators['uid_user_b'];

      const revokedNewDl = await fetch(`${baseUrl}/api/files/att_new_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(revokedNewDl.status, 403);

      const revokedLegacyDl = await fetch(`${baseUrl}/api/files/att_legacy_1/download?docId=doc_dl_1`, {
        headers: { Authorization: 'Bearer token_collab_b' },
      });
      assert.equal(revokedLegacyDl.status, 403);
    });
  });
});
