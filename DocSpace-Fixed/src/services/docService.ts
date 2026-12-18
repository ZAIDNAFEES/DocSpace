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
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ApiError, saveDocumentViaServer } from '../lib/api';
import { syncCollaboratorShareTitles } from '../lib/editorSync';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DOC_CONTENT_MAX_LENGTH,
  DOC_TITLE_MAX_LENGTH,
  extractExcerptAndWordCount,
  generateId,
  generateShareToken,
  sanitizeHtmlContent,
  sha256EmailHash,
} from '../lib/validation';
import type {
  CollaboratorRole,
  DocumentAccessRole,
  DocumentCollaborator,
  DocumentVersion,
  UserShareEntry,
  WorkspaceDocument,
} from '../types/docspace';

function timestampToMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function listOwnedDocuments(uid: string): Promise<WorkspaceDocument[]> {
  const path = 'documents';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const docs = snap.docs.map((d) => d.data() as WorkspaceDocument);
    docs.sort((a, b) => timestampToMs(b.updatedAt) - timestampToMs(a.updatedAt));
    return docs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listSharedWithMe(uid: string): Promise<UserShareEntry[]> {
  const path = `userShares/${uid}/docs`;
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserShareEntry);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createDocument(
  uid: string,
  ownerName: string,
  initialTitle = 'Untitled Document'
): Promise<string> {
  const docId = generateId('doc');
  const cleanTitle = initialTitle.trim().slice(0, DOC_TITLE_MAX_LENGTH) || 'Untitled Document';
  const cleanOwnerName = ownerName.trim().slice(0, 100) || 'DocSpace User';
  const path = `documents/${docId}`;

  try {
    await setDoc(doc(db, 'documents', docId), {
      id: docId,
      ownerId: uid,
      ownerName: cleanOwnerName,
      title: cleanTitle,
      content: '<p></p>',
      plainTextExcerpt: '',
      wordCount: 0,
      shareLinkEnabled: false,
      shareLinkRole: 'viewer',
      shareToken: '',
      lastEditedBy: uid,
      lastEditedByName: cleanOwnerName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function duplicateDocument(
  sourceDoc: Pick<WorkspaceDocument, 'title' | 'content' | 'plainTextExcerpt' | 'wordCount'>,
  uid: string,
  ownerName: string
): Promise<string> {
  const docId = generateId('doc');
  const baseTitle = sourceDoc.title.trim() || 'Untitled Document';
  const copyTitle = `${baseTitle} (Copy)`.slice(0, DOC_TITLE_MAX_LENGTH);
  const cleanOwnerName = ownerName.trim().slice(0, 100) || 'DocSpace User';
  const sanitizedContent = sanitizeHtmlContent(sourceDoc.content || '<p></p>').slice(
    0,
    DOC_CONTENT_MAX_LENGTH
  );
  const { plainTextExcerpt, wordCount } = extractExcerptAndWordCount(sanitizedContent);
  const path = `documents/${docId}`;

  try {
    await setDoc(doc(db, 'documents', docId), {
      id: docId,
      ownerId: uid,
      ownerName: cleanOwnerName,
      title: copyTitle,
      content: sanitizedContent || '<p></p>',
      plainTextExcerpt,
      wordCount,
      shareLinkEnabled: false,
      shareLinkRole: 'viewer',
      shareToken: '',
      lastEditedBy: uid,
      lastEditedByName: cleanOwnerName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function redeemShareLinkIfNeeded(
  docId: string,
  uid: string,
  displayName: string,
  shareToken: string
): Promise<void> {
  const cleanToken = shareToken.trim();
  if (cleanToken.length < 24) {
    throw new Error('Invalid share link token.');
  }

  let linkSnap;
  try {
    linkSnap = await getDoc(doc(db, 'shareLinks', cleanToken));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `shareLinks/${cleanToken}`);
  }

  if (!linkSnap.exists()) {
    throw new Error('This share link is invalid or has been revoked.');
  }

  const linkData = linkSnap.data() as {
    docId: string;
    ownerId: string;
    role: CollaboratorRole;
    active: boolean;
  };

  if (!linkData.active || linkData.docId !== docId) {
    throw new Error('This share link is no longer active for this document.');
  }

  if (linkData.ownerId === uid) {
    return; // Owner already has full control
  }

  const collabRef = doc(db, 'documents', docId, 'collaborators', uid);
  const safeName = displayName.trim().slice(0, 100) || 'Collaborator';

  try {
    const existingCollab = await getDoc(collabRef);
    if (!existingCollab.exists()) {
      await setDoc(collabRef, {
        uid,
        displayName: safeName,
        role: linkData.role,
        addedBy: uid,
        viaShareToken: cleanToken,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const currentData = existingCollab.data() as DocumentCollaborator;
      if (currentData.role !== linkData.role || currentData.viaShareToken !== cleanToken) {
        await updateDoc(collabRef, {
          role: linkData.role,
          viaShareToken: cleanToken,
          displayName: safeName,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `documents/${docId}/collaborators/${uid}`
    );
  }
}

export async function getDocumentWithAccess(
  docId: string,
  uid: string,
  displayName: string,
  shareTokenParam?: string | null
): Promise<{ document: WorkspaceDocument; role: DocumentAccessRole }> {
  if (shareTokenParam) {
    await redeemShareLinkIfNeeded(docId, uid, displayName, shareTokenParam);
  }

  const path = `documents/${docId}`;
  let docSnap;
  try {
    docSnap = await getDoc(doc(db, 'documents', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!docSnap.exists()) {
    throw new Error('Document not found.');
  }

  const documentData = docSnap.data() as WorkspaceDocument;
  if (documentData.ownerId === uid) {
    return { document: documentData, role: 'owner' };
  }

  const collabPath = `documents/${docId}/collaborators/${uid}`;
  let collabSnap;
  try {
    collabSnap = await getDoc(doc(db, 'documents', docId, 'collaborators', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, collabPath);
  }

  if (!collabSnap.exists()) {
    throw new Error('You do not have permission to access this document.');
  }

  const collabData = collabSnap.data() as DocumentCollaborator;

  // Ensure userShares index exists and reflects live title/role without duplicate writes
  try {
    const userShareRef = doc(db, 'userShares', uid, 'docs', docId);
    const existingShareSnap = await getDoc(userShareRef);
    const existingShare = existingShareSnap.exists()
      ? (existingShareSnap.data() as UserShareEntry)
      : null;

    const needsSync =
      !existingShare ||
      existingShare.title !== documentData.title ||
      existingShare.role !== collabData.role ||
      existingShare.ownerName !== documentData.ownerName;

    if (needsSync && (shareTokenParam || existingShareSnap.exists())) {
      await setDoc(userShareRef, {
        docId,
        ownerId: documentData.ownerId,
        ownerName: documentData.ownerName,
        title: documentData.title,
        role: collabData.role,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-fatal if index sync is delayed
  }

  return { document: documentData, role: collabData.role };
}

export async function saveDocumentChanges(
  docId: string,
  uid: string,
  editorName: string,
  rawTitle: string,
  rawContent: string,
  options?: { isOwner?: boolean; ownerName?: string; previousTitle?: string }
): Promise<{ wordCount: number; plainTextExcerpt: string; syncFailedCount: number }> {
  const title = rawTitle.trim().slice(0, DOC_TITLE_MAX_LENGTH) || 'Untitled Document';
  const content = sanitizeHtmlContent(rawContent).slice(0, DOC_CONTENT_MAX_LENGTH);

  let savedResult: { wordCount: number; plainTextExcerpt: string };

  // Use authenticated Express API first (enforces server-side Zod validation, sanitization, and RBAC)
  try {
    const serverResult = await saveDocumentViaServer(docId, {
      title,
      content,
      editorName: editorName.trim().slice(0, 100) || 'User',
    });
    savedResult = {
      wordCount: serverResult.wordCount,
      plainTextExcerpt: serverResult.plainTextExcerpt,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    // Propagate explicit 4xx client/auth/permission errors immediately without fallback
    if (
      (err instanceof ApiError && err.status >= 400 && err.status < 500) ||
      msg.includes('Forbidden') ||
      msg.includes('Viewers') ||
      msg.includes('Validation') ||
      msg.includes('Unauthorized')
    ) {
      throw err;
    }
    // Fallback to direct Firestore update only if API proxy is unreachable or returned 5xx
    const { plainTextExcerpt, wordCount } = extractExcerptAndWordCount(content);
    try {
      await updateDoc(doc(db, 'documents', docId), {
        title,
        content,
        plainTextExcerpt,
        wordCount,
        lastEditedBy: uid,
        lastEditedByName: editorName.trim().slice(0, 100) || 'User',
        updatedAt: serverTimestamp(),
      });
      savedResult = { wordCount, plainTextExcerpt };
    } catch (fsErr) {
      handleFirestoreError(fsErr, OperationType.UPDATE, `documents/${docId}`);
    }
  }

  let syncFailedCount = 0;
  if (
    options?.isOwner &&
    options.previousTitle !== undefined &&
    options.previousTitle.trim() !== title
  ) {
    const syncRes = await syncCollaboratorShareTitles({
      docId,
      ownerId: uid,
      ownerName: (options.ownerName || editorName).trim().slice(0, 100) || 'DocSpace User',
      previousTitle: options.previousTitle,
      newTitle: title,
      listCollaboratorsFn: listCollaborators,
      updateUserShareFn: async (entry) => {
        await setDoc(doc(db, 'userShares', entry.targetUid, 'docs', entry.docId), {
          docId: entry.docId,
          ownerId: entry.ownerId,
          ownerName: entry.ownerName,
          title: entry.title,
          role: entry.role,
          updatedAt: serverTimestamp(),
        });
      },
    });
    syncFailedCount = syncRes.failedUids.length;
  }

  return {
    ...savedResult,
    syncFailedCount,
  };
}

export async function renameDocument(
  docId: string,
  uid: string,
  editorName: string,
  newTitle: string,
  previousTitle?: string
): Promise<{ skipped: boolean; syncFailedCount: number }> {
  const title = newTitle.trim().slice(0, DOC_TITLE_MAX_LENGTH);
  if (!title) throw new Error('Document title cannot be empty.');
  if (previousTitle !== undefined && previousTitle.trim() === title) {
    return { skipped: true, syncFailedCount: 0 };
  }

  const cleanEditorName = editorName.trim().slice(0, 100) || 'User';
  try {
    await updateDoc(doc(db, 'documents', docId), {
      title,
      lastEditedBy: uid,
      lastEditedByName: cleanEditorName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `documents/${docId}`);
  }

  const syncRes = await syncCollaboratorShareTitles({
    docId,
    ownerId: uid,
    ownerName: cleanEditorName,
    previousTitle,
    newTitle: title,
    listCollaboratorsFn: listCollaborators,
    updateUserShareFn: async (entry) => {
      await setDoc(doc(db, 'userShares', entry.targetUid, 'docs', entry.docId), {
        docId: entry.docId,
        ownerId: entry.ownerId,
        ownerName: entry.ownerName,
        title: entry.title,
        role: entry.role,
        updatedAt: serverTimestamp(),
      });
    },
  });

  return {
    skipped: false,
    syncFailedCount: syncRes.failedUids.length,
  };
}

export async function deleteOwnedDocument(docId: string, shareToken?: string): Promise<void> {
  const path = `documents/${docId}`;
  try {
    if (shareToken && shareToken.length >= 24) {
      try {
        await deleteDoc(doc(db, 'shareLinks', shareToken));
      } catch {
        // Ignore if already removed
      }
    }
    await deleteDoc(doc(db, 'documents', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listCollaborators(docId: string): Promise<DocumentCollaborator[]> {
  const path = `documents/${docId}/collaborators`;
  try {
    const q = query(collection(db, 'documents', docId, 'collaborators'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DocumentCollaborator);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function inviteCollaboratorByEmail(params: {
  docId: string;
  docTitle: string;
  ownerId: string;
  ownerName: string;
  targetEmail: string;
  role: CollaboratorRole;
}): Promise<DocumentCollaborator> {
  const normalizedEmail = params.targetEmail.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }

  const emailHash = await sha256EmailHash(normalizedEmail);
  let dirSnap;
  try {
    dirSnap = await getDoc(doc(db, 'emailDirectory', emailHash));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `emailDirectory/${emailHash}`);
  }

  if (!dirSnap.exists()) {
    throw new Error(
      `No DocSpace account found for "${normalizedEmail}". Ask them to register first, or turn on a shareable link below.`
    );
  }

  const target = dirSnap.data() as { uid: string; displayName: string };
  if (target.uid === params.ownerId) {
    throw new Error('You are already the owner of this document.');
  }

  const batch = writeBatch(db);
  const collabRef = doc(db, 'documents', params.docId, 'collaborators', target.uid);
  const shareRef = doc(db, 'userShares', target.uid, 'docs', params.docId);

  const collabPayload = {
    uid: target.uid,
    displayName: target.displayName || normalizedEmail,
    email: normalizedEmail,
    role: params.role,
    addedBy: params.ownerId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(collabRef, collabPayload);
  batch.set(shareRef, {
    docId: params.docId,
    ownerId: params.ownerId,
    ownerName: params.ownerName,
    title: params.docTitle,
    role: params.role,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    const savedSnap = await getDoc(collabRef);
    return savedSnap.data() as DocumentCollaborator;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `documents/${params.docId}/collaborators/${target.uid}`
    );
  }
}

export async function updateCollaboratorRole(params: {
  docId: string;
  docTitle: string;
  ownerId: string;
  ownerName: string;
  targetUid: string;
  role: CollaboratorRole;
}): Promise<void> {
  const batch = writeBatch(db);
  const collabRef = doc(db, 'documents', params.docId, 'collaborators', params.targetUid);
  const shareRef = doc(db, 'userShares', params.targetUid, 'docs', params.docId);

  batch.update(collabRef, {
    role: params.role,
    updatedAt: serverTimestamp(),
  });

  batch.set(shareRef, {
    docId: params.docId,
    ownerId: params.ownerId,
    ownerName: params.ownerName,
    title: params.docTitle,
    role: params.role,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `documents/${params.docId}/collaborators/${params.targetUid}`
    );
  }
}

export async function revokeCollaboratorAccess(docId: string, targetUid: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'documents', docId, 'collaborators', targetUid));
  batch.delete(doc(db, 'userShares', targetUid, 'docs', docId));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `documents/${docId}/collaborators/${targetUid}`
    );
  }
}

export async function configureShareLink(params: {
  docId: string;
  ownerId: string;
  ownerName: string;
  enabled: boolean;
  role: CollaboratorRole;
  existingToken: string;
}): Promise<{ shareLinkEnabled: boolean; shareLinkRole: CollaboratorRole; shareToken: string }> {
  const docRef = doc(db, 'documents', params.docId);

  if (params.enabled) {
    const token =
      params.existingToken && params.existingToken.length >= 24
        ? params.existingToken
        : generateShareToken();
    const linkRef = doc(db, 'shareLinks', token);

    try {
      const existingLink = await getDoc(linkRef);
      const batch = writeBatch(db);
      if (existingLink.exists()) {
        batch.update(linkRef, {
          role: params.role,
          active: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(linkRef, {
          token,
          docId: params.docId,
          ownerId: params.ownerId,
          role: params.role,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.update(docRef, {
        shareLinkEnabled: true,
        shareLinkRole: params.role,
        shareToken: token,
        lastEditedBy: params.ownerId,
        lastEditedByName: params.ownerName.slice(0, 100) || 'Owner',
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      return { shareLinkEnabled: true, shareLinkRole: params.role, shareToken: token };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `shareLinks/${token}`);
    }
  } else {
    try {
      const batch = writeBatch(db);
      batch.update(docRef, {
        shareLinkEnabled: false,
        shareLinkRole: params.role,
        shareToken: '',
        lastEditedBy: params.ownerId,
        lastEditedByName: params.ownerName.slice(0, 100) || 'Owner',
        updatedAt: serverTimestamp(),
      });

      if (params.existingToken && params.existingToken.length >= 24) {
        batch.delete(doc(db, 'shareLinks', params.existingToken));
      }

      await batch.commit();
      return { shareLinkEnabled: false, shareLinkRole: params.role, shareToken: '' };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `documents/${params.docId}`);
    }
  }
}

export async function removeStaleShareEntry(uid: string, docId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'userShares', uid, 'docs', docId));
  } catch {
    // Best-effort cleanup
  }
}

// Stretch Feature: Document Version History
export async function listDocumentVersions(docId: string): Promise<DocumentVersion[]> {
  const path = `documents/${docId}/versions`;
  try {
    const q = query(
      collection(db, 'documents', docId, 'versions'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DocumentVersion);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createDocumentVersion(params: {
  docId: string;
  title: string;
  content: string;
  wordCount: number;
  savedBy: string;
  savedByName: string;
}): Promise<DocumentVersion> {
  const versionId = generateId('ver');
  const verRef = doc(db, 'documents', params.docId, 'versions', versionId);
  try {
    await setDoc(verRef, {
      id: versionId,
      docId: params.docId,
      title: params.title.trim().slice(0, DOC_TITLE_MAX_LENGTH) || 'Untitled Document',
      content: sanitizeHtmlContent(params.content).slice(0, DOC_CONTENT_MAX_LENGTH),
      wordCount: params.wordCount,
      savedBy: params.savedBy,
      savedByName: params.savedByName.trim().slice(0, 100) || 'User',
      createdAt: serverTimestamp(),
    });
    const snap = await getDoc(verRef);
    return snap.data() as DocumentVersion;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `documents/${params.docId}/versions/${versionId}`
    );
  }
}
