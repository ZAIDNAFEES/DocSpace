import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import express, { type Request, type Response, type NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  apiKey: string;
  authDomain: string;
  appId: string;
}

const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseConfig: FirebaseAppletConfig = {
  projectId: process.env.FIREBASE_PROJECT_ID || '',
  firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
  apiKey: '',
  authDomain: '',
  appId: '',
};

if (fs.existsSync(configPath)) {
  const raw = fs.readFileSync(configPath, 'utf-8');
  firebaseConfig = JSON.parse(raw) as FirebaseAppletConfig;
}

if (firebaseConfig.projectId) {
  if (getApps().length === 0) {
    initializeApp({
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket || undefined,
    });
  } else {
    getApp();
  }
}

interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
  idToken?: string;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const ALLOWED_FILE_TYPES: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'text/plain': ['.txt'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
};

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

function sanitizeRichHtml(inputHtml: string): string {
  // Remove dangerous tags (script, style, iframe, object, embed, form, svg, math, meta, link, base)
  let clean = inputHtml
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '')
    .replace(/<math\b[^<]*(?:(?!<\/math>)<[^<]*)*<\/math>/gi, '')
    .replace(/<\/?(iframe|object|embed|applet|form|input|button|meta|link|base|svg|math)\b[^>]*>/gi, '');

  // Strip inline event handlers (onload, onclick, onerror, etc.)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Neutralize javascript:, vbscript:, and data: URLs (quoted or unquoted, including entity/whitespace obfuscation)
  clean = clean.replace(
    /\b(href|src|xlink:href|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (_full, attr: string, dq?: string, sq?: string, uq?: string) => {
      const rawVal = dq ?? sq ?? uq ?? '';
      const normalized = rawVal
        .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/&#(\d+);?/g, (_, dec) => String.fromCharCode(Number(dec)))
        .replace(/[\u0000-\u0020\s]+/g, '')
        .toLowerCase();
      if (/^(?:javascript|vbscript|data):/.test(normalized)) {
        return `${attr}="#"`;
      }
      const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '"';
      return `${attr}=${quote}${rawVal}${quote}`;
    }
  );

  // Neutralize CSS expression() / url() inside inline style attributes while allowing color/background-color/text-align
  clean = clean.replace(
    /\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi,
    (_full, quote: string, styleBody: string) => {
      if (/(?:expression|url|-moz-binding|behavior)\s*\(|@import/i.test(styleBody)) {
        return '';
      }
      return ` style=${quote}${styleBody}${quote}`;
    }
  );

  return clean;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtmlToExcerpt(html: string): { excerpt: string; wordCount: number } {
  const plain = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  const words = plain ? plain.split(/\s+/).filter(Boolean) : [];
  return {
    excerpt: plain.slice(0, 280),
    wordCount: words.length,
  };
}

function firestoreDocBaseUrl(): string {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

function extractFirestoreString(field: Record<string, unknown> | undefined): string {
  if (!field) return '';
  return typeof field.stringValue === 'string' ? field.stringValue : '';
}

function extractFirestoreBoolean(field: Record<string, unknown> | undefined): boolean {
  if (!field) return false;
  return typeof field.booleanValue === 'boolean' ? field.booleanValue : false;
}

function extractFirestoreNumber(field: Record<string, unknown> | undefined): number {
  if (!field) return 0;
  if (typeof field.integerValue === 'string' || typeof field.integerValue === 'number') {
    return Number(field.integerValue);
  }
  if (typeof field.doubleValue === 'number') {
    return field.doubleValue;
  }
  return 0;
}

function extractFirestoreTimestamp(field: Record<string, unknown> | undefined): string {
  if (!field) return '';
  return typeof field.timestampValue === 'string' ? field.timestampValue : '';
}

async function fetchFirestoreDoc(
  docPath: string,
  idToken: string
): Promise<{ status: number; data: Record<string, Record<string, unknown>> | null }> {
  const url = `${firestoreDocBaseUrl()}/${docPath}`;
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!resp.ok) {
    return { status: resp.status, data: null };
  }
  const json = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
  return { status: 200, data: json.fields || {} };
}

async function listFirestoreDocs(
  collectionPath: string,
  idToken: string
): Promise<{ status: number; items: Array<Record<string, Record<string, unknown>>> }> {
  const url = `${firestoreDocBaseUrl()}/${collectionPath}?pageSize=50`;
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!resp.ok) {
    return { status: resp.status, items: [] };
  }
  const json = (await resp.json()) as {
    documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
  };
  const items = (json.documents || [])
    .map((d) => d.fields || {})
    .filter((fields) => Object.keys(fields).length > 0);
  return { status: 200, items };
}

function isSafeHttpDownloadUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface ServerDependencies {
  verifyIdToken?: (token: string) => Promise<{
    uid: string;
    email?: string;
    name?: string;
    email_verified?: boolean;
  }>;
  fetchDoc?: (
    docPath: string,
    idToken: string
  ) => Promise<{ status: number; data: Record<string, Record<string, unknown>> | null }>;
  listDocs?: (
    collectionPath: string,
    idToken: string
  ) => Promise<{ status: number; items: Array<Record<string, Record<string, unknown>>> }>;
  commitDocUpdate?: (params: {
    docId: string;
    idToken: string;
    uid: string;
    title: string;
    content: string;
    excerpt: string;
    wordCount: number;
    editorName: string;
  }) => Promise<{ ok: boolean; status: number; errorBody?: string }>;
  deleteDoc?: (docId: string, idToken: string) => Promise<{ ok: boolean; status: number }>;
  deleteDocPath?: (docPath: string, idToken: string) => Promise<{ ok: boolean; status: number }>;
  streamAttachmentFile?: (params: {
    storagePath: string;
    bucketName: string;
    mimeType: string;
    idToken: string;
    isFileOwner: boolean;
    legacyDownloadUrl?: string;
  }) => Promise<
    | { ok: true; stream: NodeJS.ReadableStream; contentType: string; contentLength?: number }
    | { ok: false; status: number; error: string }
  >;
  enableFrontend?: boolean;
}

const STORAGE_PATH_OWNER_REGEX = /^users\/([a-zA-Z0-9_-]{1,128})\/files\/([a-zA-Z0-9_-]{1,128})\/([^/\\]+)$/;

function isLegacyTokenizedStorageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'firebasestorage.googleapis.com' &&
      parsed.searchParams.has('token')
    );
  } catch {
    return false;
  }
}

async function defaultStreamAttachmentFile(params: {
  storagePath: string;
  bucketName: string;
  mimeType: string;
  idToken: string;
  isFileOwner: boolean;
  legacyDownloadUrl?: string;
}): Promise<
  | { ok: true; stream: NodeJS.ReadableStream; contentType: string; contentLength?: number }
  | { ok: false; status: number; error: string }
> {
  const safeContentType = ALLOWED_FILE_TYPES[params.mimeType]
    ? params.mimeType
    : 'application/octet-stream';

  // Primary: Firebase Admin SDK (authoritative server-side delivery across owner & authorized collaborators)
  if (params.bucketName) {
    try {
      const file = getStorage().bucket(params.bucketName).file(params.storagePath);
      const [exists] = await file.exists();
      if (!exists) {
        return { ok: false, status: 404, error: 'Attachment file not found in storage.' };
      }
      const [metadata] = await file.getMetadata().catch(() => [undefined]);
      const contentLength =
        metadata && typeof metadata.size !== 'undefined' ? Number(metadata.size) : undefined;
      return {
        ok: true,
        stream: file.createReadStream(),
        contentType:
          (metadata?.contentType && ALLOWED_FILE_TYPES[metadata.contentType]
            ? metadata.contentType
            : safeContentType) || safeContentType,
        contentLength: Number.isFinite(contentLength) ? contentLength : undefined,
      };
    } catch {
      // Fall through only to strictly authenticated / authorized fallbacks below
    }
  }

  // Fallback 1 (Owner only): Firebase Storage REST API verified by storage.rules with caller's ID token
  if (params.isFileOwner && params.bucketName) {
    try {
      const restUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
        params.bucketName
      )}/o/${encodeURIComponent(params.storagePath)}?alt=media`;
      const resp = await fetch(restUrl, {
        headers: { Authorization: `Firebase ${params.idToken}` },
      });
      if (resp.ok && resp.body) {
        const lenHeader = resp.headers.get('content-length');
        return {
          ok: true,
          stream: Readable.fromWeb(resp.body as Parameters<typeof Readable.fromWeb>[0]),
          contentType: safeContentType,
          contentLength: lenHeader ? Number(lenHeader) : undefined,
        };
      }
      if (resp.status === 404) {
        return { ok: false, status: 404, error: 'Attachment file not found in storage.' };
      }
    } catch {
      // Fall through to legacy check
    }
  }

  // Fallback 2 (Legacy tokenized files only, strictly AFTER requireAuth + Firestore RBAC succeeded)
  if (params.legacyDownloadUrl && isLegacyTokenizedStorageUrl(params.legacyDownloadUrl)) {
    try {
      const resp = await fetch(params.legacyDownloadUrl);
      if (resp.ok && resp.body) {
        const lenHeader = resp.headers.get('content-length');
        return {
          ok: true,
          stream: Readable.fromWeb(resp.body as Parameters<typeof Readable.fromWeb>[0]),
          contentType: safeContentType,
          contentLength: lenHeader ? Number(lenHeader) : undefined,
        };
      }
      if (resp.status === 404) {
        return { ok: false, status: 404, error: 'Legacy attachment file not found in storage.' };
      }
    } catch {
      return { ok: false, status: 502, error: 'Failed to retrieve legacy attachment from storage.' };
    }
  }

  return {
    ok: false,
    status: 503,
    error: 'Authenticated file streaming requires Firebase Admin Storage credentials on the server.',
  };
}

function defaultVerifyIdToken(token: string) {
  return getAuth().verifyIdToken(token);
}

async function defaultCommitDocUpdate(params: {
  docId: string;
  idToken: string;
  uid: string;
  title: string;
  content: string;
  excerpt: string;
  wordCount: number;
  editorName: string;
}): Promise<{ ok: boolean; status: number; errorBody?: string }> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docResourceName = `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/documents/${params.docId}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;

  const commitResp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docResourceName,
            fields: {
              title: { stringValue: params.title },
              content: { stringValue: params.content },
              plainTextExcerpt: { stringValue: params.excerpt },
              wordCount: { integerValue: String(params.wordCount) },
              lastEditedBy: { stringValue: params.uid },
              lastEditedByName: { stringValue: params.editorName.slice(0, 100) },
            },
          },
          updateMask: {
            fieldPaths: [
              'title',
              'content',
              'plainTextExcerpt',
              'wordCount',
              'lastEditedBy',
              'lastEditedByName',
            ],
          },
          updateTransforms: [
            {
              fieldPath: 'updatedAt',
              setToServerValue: 'REQUEST_TIME',
            },
          ],
        },
      ],
    }),
  });

  if (!commitResp.ok) {
    return { ok: false, status: commitResp.status, errorBody: await commitResp.text() };
  }
  return { ok: true, status: 200 };
}

async function defaultDeleteDoc(docId: string, idToken: string): Promise<{ ok: boolean; status: number }> {
  const delResp = await fetch(`${firestoreDocBaseUrl()}/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return { ok: delResp.ok, status: delResp.status };
}

async function defaultDeleteDocPath(
  docPath: string,
  idToken: string
): Promise<{ ok: boolean; status: number }> {
  const delResp = await fetch(`${firestoreDocBaseUrl()}/${docPath}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return { ok: delResp.ok, status: delResp.status };
}

function isAllowedCorsOrigin(origin: string, reqHost?: string): boolean {
  try {
    const parsed = new URL(origin);
    if (reqHost && parsed.host === reqHost) return true;
    const appUrl = process.env.APP_URL;
    if (appUrl) {
      const parsedApp = new URL(appUrl);
      if (parsed.origin === parsedApp.origin) return true;
    }
    if (
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function createApp(deps: ServerDependencies = {}) {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const verifyTokenFn = deps.verifyIdToken || defaultVerifyIdToken;
  const fetchDocFn = deps.fetchDoc || fetchFirestoreDoc;
  const listDocsFn = deps.listDocs || listFirestoreDocs;
  const commitDocFn = deps.commitDocUpdate || defaultCommitDocUpdate;
  const deleteDocFn = deps.deleteDoc || defaultDeleteDoc;
  const deleteDocPathFn = deps.deleteDocPath || defaultDeleteDocPath;
  const streamAttachmentFileFn = deps.streamAttachmentFile || defaultStreamAttachmentFile;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Baseline security headers & strict CORS policy (never wildcard on authenticated routes)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = req.headers.origin;
    if (origin) {
      if (isAllowedCorsOrigin(origin, req.headers.host)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
      } else if (req.path.startsWith('/api/')) {
        res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
        return;
      }
    }

    if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      res.status(204).end();
      return;
    }
    next();
  });

  const requireAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          error: 'Authentication required. Missing Bearer token.',
          code: 'AUTH_MISSING_TOKEN',
        });
        return;
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        res.status(401).json({
          error: 'Authentication required. Empty token.',
          code: 'AUTH_EMPTY_TOKEN',
        });
        return;
      }

      const decoded = await verifyTokenFn(token);
      if (!decoded?.uid) {
        res.status(401).json({
          error: 'Unauthorized: Token missing subject UID.',
          code: 'AUTH_INVALID_TOKEN',
        });
        return;
      }

      req.authUser = {
        uid: decoded.uid,
        email: decoded.email || '',
        name: (typeof decoded.name === 'string' && decoded.name.trim()) || decoded.email || 'User',
        emailVerified: Boolean(decoded.email_verified),
      };
      req.idToken = token;
      next();
    } catch (err) {
      const rawCode = (err as { code?: string })?.code || '';
      const message = err instanceof Error ? err.message : 'Invalid authentication token';
      const isExpired =
        rawCode === 'auth/id-token-expired' || message.toLowerCase().includes('expired');
      res.status(401).json({
        error: isExpired ? 'Session token expired. Please refresh authentication.' : `Unauthorized: ${message}`,
        code: isExpired ? 'TOKEN_EXPIRED' : 'AUTH_INVALID_TOKEN',
      });
    }
  };

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'docspace-backend',
      projectId: firebaseConfig.projectId,
    });
  });

  async function resolveDocumentAccess(
    docId: string,
    uid: string,
    idToken: string
  ): Promise<
    | { ok: true; role: 'owner' | 'editor' | 'viewer'; fields: Record<string, Record<string, unknown>> }
    | { ok: false; status: number; error: string }
  > {
    const docResult = await fetchDocFn(`documents/${encodeURIComponent(docId)}`, idToken);
    if (docResult.status === 403) {
      return {
        ok: false,
        status: 403,
        error: 'Access denied. You do not have permission to access this document.',
      };
    }
    if (docResult.status === 404 || !docResult.data) {
      return { ok: false, status: 404, error: 'Document not found.' };
    }

    const fields = docResult.data;
    const ownerId = extractFirestoreString(fields.ownerId);
    if (ownerId === uid) {
      return { ok: true, role: 'owner', fields };
    }

    const collabResult = await fetchDocFn(
      `documents/${encodeURIComponent(docId)}/collaborators/${encodeURIComponent(uid)}`,
      idToken
    );
    if (collabResult.status === 200 && collabResult.data) {
      const r = extractFirestoreString(collabResult.data.role);
      if (r === 'editor' || r === 'viewer') {
        return { ok: true, role: r, fields };
      }
    }

    return {
      ok: false,
      status: 403,
      error: 'Access denied. You are not authorized for this document.',
    };
  }

  function mapAttachmentFields(fields: Record<string, Record<string, unknown>>) {
    return {
      id: extractFirestoreString(fields.id),
      ownerId: extractFirestoreString(fields.ownerId),
      ownerName: extractFirestoreString(fields.ownerName),
      docId: extractFirestoreString(fields.docId),
      docTitle: extractFirestoreString(fields.docTitle),
      fileName: extractFirestoreString(fields.fileName),
      fileSize: extractFirestoreNumber(fields.fileSize),
      mimeType: extractFirestoreString(fields.mimeType),
      storagePath: extractFirestoreString(fields.storagePath),
      downloadUrl: extractFirestoreString(fields.downloadUrl),
      createdAt: extractFirestoreTimestamp(fields.createdAt),
    };
  }

  // Server-side file validation before Firebase Storage upload
  const fileValidateSchema = z.object({
    fileName: z.string().min(1).max(255),
    fileSize: z.number().int().positive().max(MAX_FILE_SIZE_BYTES),
    mimeType: z.string().min(1).max(150),
    docId: z.string().min(1).max(128).optional(),
  });

  app.post('/api/files/validate', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = fileValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid file parameters. Maximum file size is 10 MB.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const { fileName, fileSize, mimeType, docId } = parsed.data;
    const allowedExts = ALLOWED_FILE_TYPES[mimeType];
    if (!allowedExts) {
      res.status(400).json({
        error: 'Unsupported file type. Allowed formats: PDF, DOCX, TXT, PNG, JPG, WEBP, GIF.',
      });
      return;
    }

    const ext = path.extname(fileName).toLowerCase();
    if (!allowedExts.includes(ext)) {
      res.status(400).json({
        error: `File extension "${ext || 'none'}" does not match MIME type "${mimeType}".`,
      });
      return;
    }

    if (fileSize > MAX_FILE_SIZE_BYTES) {
      res.status(400).json({
        error: 'File exceeds the 10 MB upload limit.',
      });
      return;
    }

    if (docId && docId !== 'general') {
      if (!VALID_ID_REGEX.test(docId)) {
        res.status(400).json({ error: 'Invalid document ID format.' });
        return;
      }
      try {
        const access = await resolveDocumentAccess(docId, req.authUser!.uid, req.idToken!);
        if (!access.ok) {
          res.status(access.status).json({ error: access.error });
          return;
        }
        if (access.role !== 'owner' && access.role !== 'editor') {
          res.status(403).json({
            error: 'Forbidden: Viewers cannot upload attachments to this document.',
          });
          return;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to verify document upload permission.';
        res.status(500).json({ error: msg });
        return;
      }
    }

    const safeFileName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
    res.json({
      valid: true,
      safeFileName,
      maxSizeBytes: MAX_FILE_SIZE_BYTES,
    });
  });

  // Server-side authorized document attachments listing
  app.get(
    '/api/documents/:docId/attachments',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const docId = String(req.params.docId || '');
      if (!VALID_ID_REGEX.test(docId)) {
        res.status(400).json({ error: 'Invalid document ID format.' });
        return;
      }

      try {
        const access = await resolveDocumentAccess(docId, req.authUser!.uid, req.idToken!);
        if (!access.ok) {
          res.status(access.status).json({ error: access.error });
          return;
        }

        const listRes = await listDocsFn(
          `documents/${encodeURIComponent(docId)}/attachments`,
          req.idToken!
        );
        if (listRes.status === 403) {
          res.status(403).json({ error: 'Access denied to document attachments.' });
          return;
        }

        const attachments = listRes.items
          .map(mapAttachmentFields)
          .filter((att) => Boolean(att.id) && isSafeHttpDownloadUrl(att.downloadUrl))
          .map((att) => ({
            ...att,
            downloadUrl: `/api/files/${encodeURIComponent(att.id)}/download?docId=${encodeURIComponent(docId)}`,
          }));

        res.json({
          role: access.role,
          attachments,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to list document attachments.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // Server-side attachment access verification (prevents revoked collaborators from accessing future file requests)
  app.get(
    '/api/documents/:docId/attachments/:attachmentId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const docId = String(req.params.docId || '');
      const attachmentId = String(req.params.attachmentId || '');
      if (!VALID_ID_REGEX.test(docId) || !VALID_ID_REGEX.test(attachmentId)) {
        res.status(400).json({ error: 'Invalid document or attachment ID format.' });
        return;
      }

      try {
        const access = await resolveDocumentAccess(docId, req.authUser!.uid, req.idToken!);
        if (!access.ok) {
          res.status(access.status).json({ error: access.error });
          return;
        }

        const attRes = await fetchDocFn(
          `documents/${encodeURIComponent(docId)}/attachments/${encodeURIComponent(attachmentId)}`,
          req.idToken!
        );
        if (attRes.status === 403) {
          res.status(403).json({ error: 'Access denied to attachment.' });
          return;
        }
        if (attRes.status === 404 || !attRes.data) {
          res.status(404).json({ error: 'Attachment not found.' });
          return;
        }

        const attachment = mapAttachmentFields(attRes.data);
        if (!isSafeHttpDownloadUrl(attachment.downloadUrl)) {
          res.status(400).json({ error: 'Attachment URL uses an unsupported protocol.' });
          return;
        }

        const canDelete =
          access.role === 'owner' ||
          (access.role === 'editor' && attachment.ownerId === req.authUser!.uid);

        res.json({
          role: access.role,
          canDelete,
          attachment: {
            ...attachment,
            downloadUrl: `/api/files/${encodeURIComponent(attachment.id)}/download?docId=${encodeURIComponent(docId)}`,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to verify attachment access.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // Server-side owner / active-uploader-editor attachment deletion
  app.delete(
    '/api/documents/:docId/attachments/:attachmentId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const docId = String(req.params.docId || '');
      const attachmentId = String(req.params.attachmentId || '');
      if (!VALID_ID_REGEX.test(docId) || !VALID_ID_REGEX.test(attachmentId)) {
        res.status(400).json({ error: 'Invalid document or attachment ID format.' });
        return;
      }

      try {
        const access = await resolveDocumentAccess(docId, req.authUser!.uid, req.idToken!);
        if (!access.ok) {
          res.status(access.status).json({ error: access.error });
          return;
        }

        const attPath = `documents/${encodeURIComponent(docId)}/attachments/${encodeURIComponent(attachmentId)}`;
        const attRes = await fetchDocFn(attPath, req.idToken!);
        if (attRes.status === 403) {
          res.status(403).json({ error: 'Forbidden: You do not have permission to delete this file.' });
          return;
        }
        if (attRes.status === 404 || !attRes.data) {
          res.status(404).json({ error: 'Attachment not found.' });
          return;
        }

        const attachment = mapAttachmentFields(attRes.data);
        const canDelete =
          access.role === 'owner' ||
          (access.role === 'editor' && attachment.ownerId === req.authUser!.uid);

        if (!canDelete) {
          res.status(403).json({
            error:
              access.role === 'viewer'
                ? 'Forbidden: Viewers cannot delete or modify files.'
                : 'Forbidden: Editors can only delete files they uploaded.',
          });
          return;
        }

        const delRes = await deleteDocPathFn(attPath, req.idToken!);
        if (!delRes.ok) {
          res.status(delRes.status === 403 ? 403 : 400).json({
            error: 'Failed to delete attachment metadata.',
          });
          return;
        }

        res.json({ deleted: true, docId, attachmentId });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete attachment.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // Authenticated server-side attachment streaming (verifies ID token + live Firestore RBAC on every download)
  app.get(
    '/api/files/:attachmentId/download',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const attachmentId = String(req.params.attachmentId || '');
      const docId = String(req.query.docId || 'general');
      const disposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';

      if (!VALID_ID_REGEX.test(attachmentId)) {
        res.status(400).json({ error: 'Invalid attachment ID format.' });
        return;
      }
      if (docId !== 'general' && !VALID_ID_REGEX.test(docId)) {
        res.status(400).json({ error: 'Invalid document ID format.' });
        return;
      }

      try {
        const uid = req.authUser!.uid;
        const idToken = req.idToken!;
        let attFields: Record<string, Record<string, unknown>> | null = null;

        if (docId === 'general') {
          const attRes = await fetchDocFn(
            `attachments/${encodeURIComponent(attachmentId)}`,
            idToken
          );
          if (attRes.status === 403) {
            res.status(403).json({ error: 'Access denied to this personal file.' });
            return;
          }
          if (attRes.status === 404 || !attRes.data) {
            res.status(404).json({ error: 'Attachment not found.' });
            return;
          }
          attFields = attRes.data;
          if (extractFirestoreString(attFields.ownerId) !== uid) {
            res.status(403).json({ error: 'Forbidden: You do not own this personal file.' });
            return;
          }
        } else {
          const access = await resolveDocumentAccess(docId, uid, idToken);
          if (!access.ok) {
            res.status(access.status).json({ error: access.error });
            return;
          }

          const attRes = await fetchDocFn(
            `documents/${encodeURIComponent(docId)}/attachments/${encodeURIComponent(attachmentId)}`,
            idToken
          );
          if (attRes.status === 403) {
            res.status(403).json({ error: 'Access denied to attachment.' });
            return;
          }
          if (attRes.status === 404 || !attRes.data) {
            res.status(404).json({ error: 'Attachment not found.' });
            return;
          }
          attFields = attRes.data;
        }

        const attachment = mapAttachmentFields(attFields);
        if (attachment.id && attachment.id !== attachmentId) {
          res.status(403).json({ error: 'Attachment identifier mismatch.' });
          return;
        }
        if (docId !== 'general' && attachment.docId !== docId) {
          res.status(403).json({ error: 'Attachment document scope mismatch.' });
          return;
        }

        // Prevent Confused Deputy path traversal or cross-user storage path spoofing
        const pathMatch = attachment.storagePath.match(STORAGE_PATH_OWNER_REGEX);
        if (
          !pathMatch ||
          attachment.storagePath.includes('..') ||
          pathMatch[1] !== attachment.ownerId
        ) {
          res.status(403).json({ error: 'Forbidden: Invalid attachment storage path ownership.' });
          return;
        }

        const streamResult = await streamAttachmentFileFn({
          storagePath: attachment.storagePath,
          bucketName: firebaseConfig.storageBucket,
          mimeType: attachment.mimeType,
          idToken,
          isFileOwner: attachment.ownerId === uid,
          legacyDownloadUrl: attachment.downloadUrl,
        });

        if (!streamResult.ok) {
          res.status(streamResult.status).json({ error: streamResult.error });
          return;
        }

        const safeAsciiName = (attachment.fileName || 'download')
          .replace(/[\r\n"]/g, '_')
          .replace(/[^\x20-\x7E]/g, '_');
        const encodedName = encodeURIComponent(attachment.fileName || 'download');

        res.setHeader('Content-Type', streamResult.contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader(
          'Content-Disposition',
          `${disposition}; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`
        );
        if (streamResult.contentLength && Number.isFinite(streamResult.contentLength)) {
          res.setHeader('Content-Length', String(streamResult.contentLength));
        }

        streamResult.stream.on('error', () => {
          if (!res.headersSent) {
            res.status(502).json({ error: 'Error streaming attachment file.' });
          } else {
            res.destroy();
          }
        });
        streamResult.stream.pipe(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to download attachment.';
        if (!res.headersSent) {
          res.status(500).json({ error: msg });
        }
      }
    }
  );

  // Server-side document read & role enforcement
  app.get('/api/documents/:docId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const docId = String(req.params.docId || '');
    if (!VALID_ID_REGEX.test(docId)) {
      res.status(400).json({ error: 'Invalid document ID format.' });
      return;
    }

    try {
      const idToken = req.idToken!;
      const uid = req.authUser!.uid;
      const docResult = await fetchDocFn(`documents/${encodeURIComponent(docId)}`, idToken);

      if (docResult.status === 403) {
        res.status(403).json({ error: 'Access denied. You do not have permission to view this document.' });
        return;
      }
      if (docResult.status === 404 || !docResult.data) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      const fields = docResult.data;
      const ownerId = extractFirestoreString(fields.ownerId);
      let role: 'owner' | 'editor' | 'viewer' | null = null;

      if (ownerId === uid) {
        role = 'owner';
      } else {
        const collabResult = await fetchDocFn(
          `documents/${encodeURIComponent(docId)}/collaborators/${encodeURIComponent(uid)}`,
          idToken
        );
        if (collabResult.status === 200 && collabResult.data) {
          const r = extractFirestoreString(collabResult.data.role);
          if (r === 'editor' || r === 'viewer') {
            role = r;
          }
        }
      }

      if (!role) {
        res.status(403).json({ error: 'Access denied. You are not authorized for this document.' });
        return;
      }

      res.json({
        role,
        document: {
          id: extractFirestoreString(fields.id) || docId,
          ownerId,
          ownerName: extractFirestoreString(fields.ownerName),
          title: extractFirestoreString(fields.title),
          content: extractFirestoreString(fields.content),
          plainTextExcerpt: extractFirestoreString(fields.plainTextExcerpt),
          wordCount: extractFirestoreNumber(fields.wordCount),
          shareLinkEnabled: extractFirestoreBoolean(fields.shareLinkEnabled),
          shareLinkRole: extractFirestoreString(fields.shareLinkRole) === 'editor' ? 'editor' : 'viewer',
          shareToken: role === 'owner' ? extractFirestoreString(fields.shareToken) : '',
          lastEditedBy: extractFirestoreString(fields.lastEditedBy),
          lastEditedByName: extractFirestoreString(fields.lastEditedByName),
          createdAt: extractFirestoreTimestamp(fields.createdAt),
          updatedAt: extractFirestoreTimestamp(fields.updatedAt),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Server error loading document';
      res.status(500).json({ error: msg });
    }
  });

  // Server-side validated & sanitized document update (autosave / save)
  const updateDocSchema = z.object({
    title: z.string().trim().min(1).max(200),
    content: z.string().max(500000),
    editorName: z.string().trim().min(1).max(100).optional(),
  });

  app.patch('/api/documents/:docId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const docId = String(req.params.docId || '');
    if (!VALID_ID_REGEX.test(docId)) {
      res.status(400).json({ error: 'Invalid document ID format.' });
      return;
    }

    const parsed = updateDocSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed for document update.',
        details: parsed.error.flatten(),
      });
      return;
    }

    try {
      const idToken = req.idToken!;
      const uid = req.authUser!.uid;
      const docResult = await fetchDocFn(`documents/${encodeURIComponent(docId)}`, idToken);

      if (docResult.status === 403) {
        res.status(403).json({ error: 'Forbidden: You do not have permission to access this document.' });
        return;
      }
      if (docResult.status === 404 || !docResult.data) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      const ownerId = extractFirestoreString(docResult.data.ownerId);
      let canEdit = ownerId === uid;

      if (!canEdit) {
        const collabResult = await fetchDocFn(
          `documents/${encodeURIComponent(docId)}/collaborators/${encodeURIComponent(uid)}`,
          idToken
        );
        if (collabResult.status === 200 && collabResult.data) {
          const role = extractFirestoreString(collabResult.data.role);
          canEdit = role === 'editor';
        }
      }

      if (!canEdit) {
        res.status(403).json({
          error: 'Forbidden: Viewers have read-only access and cannot modify this document.',
        });
        return;
      }

      const sanitizedContent = sanitizeRichHtml(parsed.data.content);
      const { excerpt, wordCount } = stripHtmlToExcerpt(sanitizedContent);
      const editorName = parsed.data.editorName || req.authUser!.name;

      const commitResp = await commitDocFn({
        docId,
        idToken,
        uid,
        title: parsed.data.title,
        content: sanitizedContent,
        excerpt,
        wordCount,
        editorName,
      });

      if (!commitResp.ok) {
        const status = commitResp.status === 403 ? 403 : 400;
        res.status(status).json({
          error: `Save rejected by Firestore security rules: ${commitResp.errorBody || 'Permission denied'}`,
        });
        return;
      }

      res.json({
        saved: true,
        title: parsed.data.title,
        wordCount,
        plainTextExcerpt: excerpt,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save document';
      res.status(500).json({ error: msg });
    }
  });

  // Server-side owner-only delete endpoint
  app.delete('/api/documents/:docId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const docId = String(req.params.docId || '');
    if (!VALID_ID_REGEX.test(docId)) {
      res.status(400).json({ error: 'Invalid document ID format.' });
      return;
    }

    try {
      const idToken = req.idToken!;
      const uid = req.authUser!.uid;
      const docResult = await fetchDocFn(`documents/${encodeURIComponent(docId)}`, idToken);

      if (docResult.status === 403) {
        res.status(403).json({ error: 'Forbidden: Only the document owner can delete this document.' });
        return;
      }
      if (docResult.status === 404 || !docResult.data) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      const ownerId = extractFirestoreString(docResult.data.ownerId);
      if (ownerId !== uid) {
        res.status(403).json({ error: 'Forbidden: Only the document owner can delete this document.' });
        return;
      }

      const delResp = await deleteDocFn(docId, idToken);

      if (!delResp.ok) {
        res.status(delResp.status).json({ error: 'Failed to delete document.' });
        return;
      }

      res.json({ deleted: true, docId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete document';
      res.status(500).json({ error: msg });
    }
  });

  // Server-side HTML export endpoint (enforces read permissions)
  app.post('/api/documents/:docId/export', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const docId = String(req.params.docId || '');
    if (!VALID_ID_REGEX.test(docId)) {
      res.status(400).json({ error: 'Invalid document ID format.' });
      return;
    }

    try {
      const idToken = req.idToken!;
      const uid = req.authUser!.uid;
      const docResult = await fetchDocFn(`documents/${encodeURIComponent(docId)}`, idToken);

      if (docResult.status === 403) {
        res.status(403).json({ error: 'Forbidden: You do not have read access to export this document.' });
        return;
      }
      if (docResult.status === 404 || !docResult.data) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      const ownerId = extractFirestoreString(docResult.data.ownerId);
      if (ownerId !== uid) {
        const collabResult = await fetchDocFn(
          `documents/${encodeURIComponent(docId)}/collaborators/${encodeURIComponent(uid)}`,
          idToken
        );
        const r = collabResult.status === 200 && collabResult.data
          ? extractFirestoreString(collabResult.data.role)
          : '';
        if (r !== 'editor' && r !== 'viewer') {
          res.status(403).json({ error: 'Forbidden: You do not have read access to export this document.' });
          return;
        }
      }

      const title = escapeHtmlText(extractFirestoreString(docResult.data.title) || 'Untitled Document');
      const ownerName = escapeHtmlText(extractFirestoreString(docResult.data.ownerName) || 'DocSpace User');
      const bodyHtml = sanitizeRichHtml(extractFirestoreString(docResult.data.content));

      const exportHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #18181b; max-width: 780px; margin: 48px auto; padding: 0 24px; line-height: 1.7; }
    h1.doc-title { font-size: 2rem; margin-bottom: 4px; border-bottom: 1px solid #e4e4e7; padding-bottom: 12px; }
    .doc-meta { font-size: 0.85rem; color: #71717a; margin-bottom: 32px; }
    a { color: #2563eb; }
    blockquote { border-left: 2px solid #d4d4d8; padding-left: 16px; color: #52525b; font-style: italic; }
  </style>
</head>
<body>
  <h1 class="doc-title">${title}</h1>
  <div class="doc-meta">Author: ${ownerName} · Exported from DocSpace</div>
  <main>${bodyHtml}</main>
</body>
</html>`;

      res.json({
        fileName: `${title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'document'}.html`,
        html: exportHtml,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export document';
      res.status(500).json({ error: msg });
    }
  });

  // Unknown API route handler
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (deps.enableFrontend !== false) {
    if (!isProd) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

export { sanitizeRichHtml, stripHtmlToExcerpt };

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';
  const app = await createApp({ enableFrontend: true });

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `DocSpace server running on http://0.0.0.0:${port} (${isProd ? 'production' : 'development'})`
    );
  });
}

const isDirectEntry =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  startServer().catch((err) => {
    console.error('Failed to start DocSpace server:', err);
    process.exit(1);
  });
}
