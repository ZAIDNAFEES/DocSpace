import type { CollaboratorRole } from '../types/docspace';

export interface RemoteSnapshotInput {
  currentUserId: string;
  remoteEditorId: string;
  remoteEditorName: string;
  remoteTitle: string;
  remoteContent: string;
  remoteWordCount: number;
  lastSavedTitle: string;
  lastSavedContent: string;
  isDirty: boolean;
}

export type RemoteSnapshotDecision =
  | { action: 'ignore' }
  | {
      action: 'apply';
      title: string;
      content: string;
      wordCount: number;
    }
  | {
      action: 'conflict';
      editorName: string;
      title: string;
      content: string;
      wordCount: number;
    };

export function hasUnsavedChanges(
  nextTitle: string,
  nextContent: string,
  savedTitle: string,
  savedContent: string
): boolean {
  const normalizedNextTitle = nextTitle.trim() || 'Untitled Document';
  const normalizedSavedTitle = savedTitle.trim() || 'Untitled Document';
  return normalizedNextTitle !== normalizedSavedTitle || nextContent !== savedContent;
}

export function evaluateRemoteDocumentSnapshot(
  input: RemoteSnapshotInput
): RemoteSnapshotDecision {
  const remoteContent = input.remoteContent || '<p></p>';
  const remoteTitle = input.remoteTitle || 'Untitled Document';
  const remoteChanged =
    remoteTitle !== input.lastSavedTitle || remoteContent !== input.lastSavedContent;

  if (input.remoteEditorId === input.currentUserId || !remoteChanged) {
    return { action: 'ignore' };
  }

  if (!input.isDirty) {
    return {
      action: 'apply',
      title: remoteTitle,
      content: remoteContent,
      wordCount: input.remoteWordCount,
    };
  }

  return {
    action: 'conflict',
    editorName: input.remoteEditorName || 'A collaborator',
    title: remoteTitle,
    content: remoteContent,
    wordCount: input.remoteWordCount,
  };
}

export interface CollaboratorShareSyncTarget {
  uid: string;
  role: CollaboratorRole;
}

export interface SyncShareTitlesParams {
  docId: string;
  ownerId: string;
  ownerName: string;
  previousTitle?: string;
  newTitle: string;
  listCollaboratorsFn: (docId: string) => Promise<CollaboratorShareSyncTarget[]>;
  updateUserShareFn: (entry: {
    targetUid: string;
    docId: string;
    ownerId: string;
    ownerName: string;
    title: string;
    role: CollaboratorRole;
  }) => Promise<void>;
}

export interface SyncShareTitlesResult {
  skipped: boolean;
  updatedCount: number;
  failedUids: string[];
}

export async function syncCollaboratorShareTitles(
  params: SyncShareTitlesParams
): Promise<SyncShareTitlesResult> {
  const cleanNewTitle = params.newTitle.trim().slice(0, 200) || 'Untitled Document';
  const cleanPrevTitle = params.previousTitle?.trim().slice(0, 200);

  if (cleanPrevTitle !== undefined && cleanPrevTitle === cleanNewTitle) {
    return { skipped: true, updatedCount: 0, failedUids: [] };
  }

  let collaborators: CollaboratorShareSyncTarget[] = [];
  try {
    collaborators = await params.listCollaboratorsFn(params.docId);
  } catch {
    return { skipped: false, updatedCount: 0, failedUids: ['*'] };
  }

  if (collaborators.length === 0) {
    return { skipped: false, updatedCount: 0, failedUids: [] };
  }

  let updatedCount = 0;
  const failedUids: string[] = [];

  for (const collab of collaborators) {
    if (!collab.uid || collab.uid === params.ownerId) continue;
    try {
      await params.updateUserShareFn({
        targetUid: collab.uid,
        docId: params.docId,
        ownerId: params.ownerId,
        ownerName: params.ownerName,
        title: cleanNewTitle,
        role: collab.role,
      });
      updatedCount += 1;
    } catch {
      failedUids.push(collab.uid);
    }
  }

  return { skipped: false, updatedCount, failedUids };
}
