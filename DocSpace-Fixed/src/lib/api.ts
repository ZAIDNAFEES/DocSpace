import { auth } from './firebase';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function getAuthHeaders(forceRefresh = false, includeJsonContentType = false): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('Authentication required.', 401, 'AUTH_MISSING_USER');
  }
  const token = await user.getIdToken(forceRefresh);
  return {
    Authorization: `Bearer ${token}`,
    ...(includeJsonContentType ? { 'Content-Type': 'application/json' } : {}),
  };
}

async function fetchWithTokenRetry(input: string, init: RequestInit): Promise<Response> {
  const hasBody = init.body !== undefined && init.body !== null;
  const headers = await getAuthHeaders(false, hasBody);
  let resp = await fetch(input, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  if (resp.status === 401 && auth.currentUser) {
    const freshHeaders = await getAuthHeaders(true, hasBody);
    resp = await fetch(input, { ...init, headers: { ...freshHeaders, ...(init.headers || {}) } });
  }
  return resp;
}

async function readJsonResponse<T extends Record<string, unknown>>(resp: Response): Promise<T> {
  const contentType = resp.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return (await resp.clone().json()) as T;
    } catch {
      // Fall through to a useful status-based error rather than exposing a JSON parse exception.
    }
  }
  const raw = await resp.text().catch(() => '');
  let message = raw.trim();
  if (message.startsWith('<')) message = 'The server returned an HTML error page instead of JSON.';
  return {
    error: message || `The server returned an unexpected response (HTTP ${resp.status}).`,
    code: 'API_UNEXPECTED_RESPONSE',
  } as unknown as T;
}

export async function validateFileOnServer(params: {
  fileName: string;
  fileSize: number;
  mimeType: string;
  docId?: string;
}): Promise<{ valid: boolean; safeFileName: string }> {
  const resp = await fetchWithTokenRetry('/api/files/validate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await readJsonResponse<{
    valid?: boolean;
    safeFileName?: string;
    error?: string;
    code?: string;
  }>(resp);
  if (!resp.ok || !data.valid) {
    throw new ApiError(data.error || 'Server rejected file validation.', resp.status, data.code);
  }
  return {
    valid: true,
    safeFileName: data.safeFileName || params.fileName,
  };
}

export async function listDocumentAttachmentsViaServer(docId: string): Promise<{
  role: 'owner' | 'editor' | 'viewer';
  attachments: Array<{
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
  }>;
}> {
  const resp = await fetchWithTokenRetry(`/api/documents/${encodeURIComponent(docId)}/attachments`, {
    method: 'GET',
  });
  const data = await readJsonResponse<{
    role?: 'owner' | 'editor' | 'viewer';
    attachments?: Array<{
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
    }>;
    error?: string;
    code?: string;
  }>(resp);
  if (!resp.ok) {
    throw new ApiError(data.error || 'Failed to load attachments.', resp.status, data.code);
  }
  return {
    role: data.role || 'viewer',
    attachments: data.attachments || [],
  };
}

export async function verifyDocumentAttachmentAccessViaServer(
  docId: string,
  attachmentId: string
): Promise<{
  role: 'owner' | 'editor' | 'viewer';
  canDelete: boolean;
  downloadUrl: string;
}> {
  const resp = await fetchWithTokenRetry(
    `/api/documents/${encodeURIComponent(docId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: 'GET' }
  );
  const data = await readJsonResponse<{
    role?: 'owner' | 'editor' | 'viewer';
    canDelete?: boolean;
    attachment?: { downloadUrl?: string };
    error?: string;
    code?: string;
  }>(resp);
  if (!resp.ok || !data.attachment?.downloadUrl) {
    throw new ApiError(
      data.error || 'You do not have permission to access this attachment.',
      resp.status,
      data.code
    );
  }
  return {
    role: data.role || 'viewer',
    canDelete: Boolean(data.canDelete),
    downloadUrl: data.attachment.downloadUrl,
  };
}

export async function deleteDocumentAttachmentViaServer(
  docId: string,
  attachmentId: string
): Promise<void> {
  const resp = await fetchWithTokenRetry(
    `/api/documents/${encodeURIComponent(docId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: 'DELETE' }
  );
  const data = await readJsonResponse<{
    deleted?: boolean;
    error?: string;
    code?: string;
  }>(resp);
  if (!resp.ok || !data.deleted) {
    throw new ApiError(data.error || 'Failed to delete attachment.', resp.status, data.code);
  }
}

export async function fetchAttachmentBlobViaServer(params: {
  attachmentId: string;
  docId?: string;
  disposition?: 'inline' | 'attachment';
  signal?: AbortSignal;
}): Promise<{ blob: Blob; contentType: string }> {
  const docId = params.docId || 'general';
  const disposition = params.disposition === 'attachment' ? 'attachment' : 'inline';
  const url = `/api/files/${encodeURIComponent(params.attachmentId)}/download?docId=${encodeURIComponent(
    docId
  )}&disposition=${disposition}`;

  const resp = await fetchWithTokenRetry(url, {
    method: 'GET',
    headers: { Accept: '*/*' },
    signal: params.signal,
  });

  if (!resp.ok) {
    let errorMsg = 'You do not have permission to access this file.';
    let code: string | undefined;
    try {
      const json = await readJsonResponse<{ error?: string; code?: string }>(resp);
      if (json.error) errorMsg = json.error;
      code = json.code;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(errorMsg, resp.status, code);
  }

  const blob = await resp.blob();
  const contentType = resp.headers.get('content-type') || blob.type || 'application/octet-stream';
  return { blob, contentType };
}

export async function saveDocumentViaServer(
  docId: string,
  payload: { title: string; content: string; editorName?: string }
): Promise<{ saved: boolean; wordCount: number; plainTextExcerpt: string }> {
  const resp = await fetchWithTokenRetry(`/api/documents/${encodeURIComponent(docId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  const data = await readJsonResponse<{
    saved?: boolean;
    wordCount?: number;
    plainTextExcerpt?: string;
    error?: string;
    code?: string;
  }>(resp);
  if (!resp.ok) {
    throw new ApiError(data.error || 'Failed to save document.', resp.status, data.code);
  }
  return {
    saved: Boolean(data.saved),
    wordCount: data.wordCount ?? 0,
    plainTextExcerpt: data.plainTextExcerpt ?? '',
  };
}

export async function exportDocumentHtml(docId: string): Promise<{ fileName: string; html: string }> {
  const resp = await fetchWithTokenRetry(`/api/documents/${encodeURIComponent(docId)}/export`, {
    method: 'POST',
  });
  const data = await readJsonResponse<{
    fileName?: string;
    html?: string;
    error?: string;
    code?: string;
  }>(resp);
  if (!resp.ok || !data.html) {
    throw new ApiError(data.error || 'Failed to export document.', resp.status, data.code);
  }
  return {
    fileName: data.fileName || 'document.html',
    html: data.html,
  };
}
