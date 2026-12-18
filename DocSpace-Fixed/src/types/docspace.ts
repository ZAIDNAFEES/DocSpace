import type { Timestamp } from 'firebase/firestore';

export type CollaboratorRole = 'viewer' | 'editor';
export type DocumentAccessRole = 'owner' | CollaboratorRole;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface WorkspaceDocument {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  content: string;
  plainTextExcerpt: string;
  wordCount: number;
  shareLinkEnabled: boolean;
  shareLinkRole: CollaboratorRole;
  shareToken: string;
  lastEditedBy: string;
  lastEditedByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface DocumentCollaborator {
  uid: string;
  displayName: string;
  email?: string;
  role: CollaboratorRole;
  addedBy: string;
  viaShareToken?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserShareEntry {
  docId: string;
  ownerId: string;
  ownerName: string;
  title: string;
  role: CollaboratorRole;
  updatedAt: Timestamp;
}

export interface DocumentVersion {
  id: string;
  docId: string;
  title: string;
  content: string;
  wordCount: number;
  savedBy: string;
  savedByName: string;
  createdAt: Timestamp;
}

export interface FileAttachment {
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
  createdAt: Timestamp;
}
