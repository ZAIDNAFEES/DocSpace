import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, ref, uploadBytesResumable } from 'firebase/storage';
import {
  ApiError,
  deleteDocumentAttachmentViaServer,
  fetchAttachmentBlobViaServer,
  listDocumentAttachmentsViaServer,
  validateFileOnServer,
  verifyDocumentAttachmentAccessViaServer,
} from '../lib/api';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  generateId,
  isSafeHttpUrl,
  resolveFileMimeType,
  validateFileSelection,
} from '../lib/validation';
import type { FileAttachment } from '../types/docspace';

function timestampToMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function listUserAttachments(uid: string): Promise<FileAttachment[]> {
  const path = 'attachments';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as FileAttachment);
    list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listDocumentAttachments(docId: string): Promise<FileAttachment[]> {
  try {
    const serverList = await listDocumentAttachmentsViaServer(docId);
    const mapped = serverList.attachments.map((att) => {
      const parsedDate = att.createdAt ? new Date(att.createdAt) : new Date();
      return {
        ...att,
        createdAt: Timestamp.fromDate(Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate),
      };
    });
    mapped.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
    return mapped;
  } catch (err) {
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
      throw err;
    }
    const path = `documents/${docId}/attachments`;
    try {
      const q = query(
        collection(db, 'documents', docId, 'attachments'),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as FileAttachment)
        .filter((att) => isSafeHttpUrl(att.downloadUrl));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
}

function isAllowedAttachmentRefUrl(url: string): boolean {
  return Boolean(url && (url.startsWith('/api/files/') || isSafeHttpUrl(url)));
}

export async function verifyDocumentAttachmentAccess(
  docId: string,
  attachmentId: string
): Promise<string> {
  try {
    const res = await verifyDocumentAttachmentAccessViaServer(docId, attachmentId);
    if (!isAllowedAttachmentRefUrl(res.downloadUrl)) {
      throw new Error('Attachment URL uses an unsupported protocol.');
    }
    return res.downloadUrl;
  } catch (err) {
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
      throw err;
    }
    const path = `documents/${docId}/attachments/${attachmentId}`;
    try {
      const snap = await getDoc(doc(db, 'documents', docId, 'attachments', attachmentId));
      if (!snap.exists()) {
        throw new Error('Attachment not found.');
      }
      const att = snap.data() as FileAttachment;
      if (!isAllowedAttachmentRefUrl(att.downloadUrl)) {
        throw new Error('Attachment URL uses an unsupported protocol.');
      }
      return att.downloadUrl;
    } catch (fsErr) {
      handleFirestoreError(fsErr, OperationType.GET, path);
    }
  }
}

export async function fetchAttachmentBlob(
  attachment: Pick<FileAttachment, 'id' | 'docId'>,
  signal?: AbortSignal
): Promise<{ blob: Blob; contentType: string }> {
  return fetchAttachmentBlobViaServer({
    attachmentId: attachment.id,
    docId: attachment.docId || 'general',
    disposition: 'inline',
    signal,
  });
}

export async function downloadAttachmentFile(
  attachment: Pick<FileAttachment, 'id' | 'docId' | 'fileName'>
): Promise<void> {
  const { blob } = await fetchAttachmentBlobViaServer({
    attachmentId: attachment.id,
    docId: attachment.docId || 'general',
    disposition: 'attachment',
  });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = attachment.fileName || 'download';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 60_000);
}

export async function uploadAttachment(params: {
  file: File;
  ownerId: string;
  ownerName: string;
  docId?: string;
  docTitle?: string;
  onProgress?: (percent: number) => void;
}): Promise<FileAttachment> {
  const { file, ownerId, ownerName, docId = 'general', docTitle = '', onProgress } = params;

  // 1. Client validation
  const clientCheck = validateFileSelection(file);
  if (!clientCheck.valid) {
    throw new Error(clientCheck.error || 'Invalid file.');
  }
  const resolvedMime = resolveFileMimeType(file);

  // 2. Server validation (including docId owner/editor RBAC check when attaching to a document)
  const serverCheck = await validateFileOnServer({
    fileName: file.name,
    fileSize: file.size,
    mimeType: resolvedMime,
    docId,
  });

  const fileId = generateId('att');
  const safeName = serverCheck.safeFileName.slice(0, 200);
  const storagePath = `users/${ownerId}/files/${fileId}/${safeName}`;
  const storageRef = ref(storage, storagePath);

  const bucket = storage.app.options.storageBucket || '';
  if (!bucket) {
    throw new Error('Firebase Storage bucket is not configured.');
  }

  // 3. Upload to Firebase Storage without creating a public/long-lived download token
  await new Promise<void>((resolve, reject) => {
    const uploadTask = uploadBytesResumable(storageRef, file, {
      contentType: resolvedMime,
    });

    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0 && onProgress) {
          const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
          onProgress(pct);
        }
      },
      (error) => {
        if (error.code === 'storage/unauthorized') {
          reject(
            new Error(
              'Firebase Storage denied this upload. Ensure Firebase Storage is initialized and storage.rules are deployed.'
            )
          );
        } else {
          reject(new Error(error.message || 'File upload failed in Firebase Storage.'));
        }
      },
      () => {
        resolve();
      }
    );
  });

  // Tokenless canonical Storage object URI (authenticated downloads stream through /api/files/:id/download)
  const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
    bucket
  )}/o/${encodeURIComponent(storagePath)}`;

  // 4. Persist metadata in Firestore
  const batch = writeBatch(db);
  const personalRef = doc(db, 'attachments', fileId);
  const payload = {
    id: fileId,
    ownerId,
    ownerName: ownerName.trim().slice(0, 100) || 'User',
    docId,
    docTitle: docTitle.trim().slice(0, 200),
    fileName: file.name.slice(0, 255),
    fileSize: file.size,
    mimeType: resolvedMime,
    storagePath,
    downloadUrl,
    createdAt: serverTimestamp(),
  };

  batch.set(personalRef, payload);

  if (docId !== 'general') {
    const docAttRef = doc(db, 'documents', docId, 'attachments', fileId);
    batch.set(docAttRef, payload);
  }

  try {
    await batch.commit();
  } catch (error) {
    // The metadata write did not commit, so remove the uploaded object to avoid an orphan.
    try {
      await deleteObject(storageRef);
    } catch {
      // Cleanup is best-effort; preserve the original Firestore error for the caller.
    }
    handleFirestoreError(error, OperationType.CREATE, `attachments/${fileId}`);
  }

  // Do not perform a second Firestore read after a successful commit. A transient read denial
  // used to report the upload as failed (and could leave metadata behind after storage cleanup).
  return { ...payload, createdAt: Timestamp.now() } as FileAttachment;
}

export async function deleteAttachment(attachment: FileAttachment): Promise<void> {
  // 1. Delete document-scoped attachment first (enforced by Express RBAC + Firestore Rules)
  if (attachment.docId && attachment.docId !== 'general') {
    try {
      await deleteDocumentAttachmentViaServer(attachment.docId, attachment.id);
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      try {
        await deleteDoc(doc(db, 'documents', attachment.docId, 'attachments', attachment.id));
      } catch (fsErr) {
        handleFirestoreError(
          fsErr,
          OperationType.DELETE,
          `documents/${attachment.docId}/attachments/${attachment.id}`
        );
      }
    }
  }

  // 2. Delete uploader's personal library metadata (non-fatal if doc owner is deleting collaborator's upload)
  try {
    await deleteDoc(doc(db, 'attachments', attachment.id));
  } catch (error) {
    if (!attachment.docId || attachment.docId === 'general') {
      handleFirestoreError(error, OperationType.DELETE, `attachments/${attachment.id}`);
    }
  }

  // 3. Delete object from Firebase Storage (non-fatal if doc owner is deleting collaborator's upload)
  if (attachment.storagePath) {
    try {
      await deleteObject(ref(storage, attachment.storagePath));
    } catch {
      // Storage rules restrict deleteObject to uploader UID
    }
  }
}
