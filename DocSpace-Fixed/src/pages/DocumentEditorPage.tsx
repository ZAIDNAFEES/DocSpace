import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  History,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Printer,
  RotateCcw,
  Save,
  Share2,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { FilePreviewModal } from '../components/FilePreviewModal';
import { ShareModal } from '../components/ShareModal';
import { TiptapEditor } from '../components/TiptapEditor';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { exportDocumentHtml } from '../lib/api';
import { evaluateRemoteDocumentSnapshot, hasUnsavedChanges } from '../lib/editorSync';
import { db } from '../lib/firebase';
import {
  ACCEPT_FILE_ATTRIBUTE,
  DOC_TITLE_MAX_LENGTH,
  extractExcerptAndWordCount,
  formatBytes,
  formatRelativeTime,
  getFriendlyErrorMessage,
} from '../lib/validation';
import {
  createDocumentVersion,
  deleteOwnedDocument,
  duplicateDocument,
  getDocumentWithAccess,
  listDocumentVersions,
  removeStaleShareEntry,
  saveDocumentChanges,
} from '../services/docService';
import {
  deleteAttachment,
  downloadAttachmentFile,
  listDocumentAttachments,
  uploadAttachment,
  verifyDocumentAttachmentAccess,
} from '../services/fileService';
import type {
  DocumentAccessRole,
  DocumentCollaborator,
  DocumentVersion,
  FileAttachment,
  WorkspaceDocument,
} from '../types/docspace';

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';

export function DocumentEditorPage() {
  const { docId } = useParams<{ docId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, profile, authReady } = useAuth();
  const { showToast } = useToast();

  const shareParam = new URLSearchParams(location.search).get('share');
  const displayName =
    profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'User';
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;

  const [wideLayout] = useState<boolean>(() => {
    try {
      return localStorage.getItem('docspace_editor_width') === 'wide';
    } catch {
      return false;
    }
  });

  const [documentData, setDocumentData] = useState<WorkspaceDocument | null>(null);
  const [role, setRole] = useState<DocumentAccessRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState('');

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('<p></p>');
  const [externalContentVersion, setExternalContentVersion] = useState(0);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);

  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  const [readingMode, setReadingMode] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [remoteConflict, setRemoteConflict] = useState<{
    editorName: string;
    title: string;
    content: string;
    wordCount: number;
    updatedAt: Date | null;
  } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const paperTitleInputRef = useRef<HTMLInputElement>(null);

  const [drawerTab, setDrawerTab] = useState<'none' | 'attachments' | 'versions'>('none');
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [loadingAttachments, setLoadingAttachments] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [attachmentError, setAttachmentError] = useState('');
  const [previewFile, setPreviewFile] = useState<FileAttachment | null>(null);
  const [deleteAttachmentTarget, setDeleteAttachmentTarget] = useState<FileAttachment | null>(null);
  const [deletingAttachment, setDeletingAttachment] = useState(false);

  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);

  const lastSavedRef = useRef<{ title: string; content: string }>({
    title: '',
    content: '',
  });
  const pendingRef = useRef<{ title: string; content: string }>({
    title: '',
    content: '',
  });
  const debounceTimerRef = useRef<number | null>(null);
  const isDirtyRef = useRef(false);
  const inFlightSaveRef = useRef(false);
  const queuedSaveRef = useRef<{ title: string; content: string; showToast: boolean } | null>(null);
  const remoteConflictRef = useRef(false);

  useEffect(() => {
    remoteConflictRef.current = Boolean(remoteConflict);
  }, [remoteConflict]);

  const canEdit = role === 'owner' || role === 'editor';
  const effectiveEditable = canEdit && !readingMode;
  // Derive ownership from the loaded canonical document as well as the resolved access role.
  // This avoids hiding the Share action during a transient role-state mismatch; Firestore rules
  // and the server remain the authority for every sharing mutation.
  const isOwner = role === 'owner' || Boolean(documentData && user && documentData.ownerId === user.uid);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [moreMenuOpen]);

  useEffect(() => {
    if (!authReady || !user || !docId) return;
    let cancelled = false;
    setLoading(true);
    setAccessError('');

    getDocumentWithAccess(docId, user.uid, displayNameRef.current, shareParam)
      .then(({ document, role: resolvedRole }) => {
        if (cancelled) return;
        setDocumentData(document);
        setRole(resolvedRole);
        const initialContent = document.content || '<p></p>';
        const initialStats = extractExcerptAndWordCount(initialContent);
        setTitle(document.title);
        setContent(initialContent);
        setWordCount(document.wordCount || initialStats.wordCount);
        setCharCount(initialStats.charCount);
        const updatedDate =
          document.updatedAt && typeof document.updatedAt.toDate === 'function'
            ? document.updatedAt.toDate()
            : new Date();
        setLastSavedAt(updatedDate);
        lastSavedRef.current = {
          title: document.title,
          content: initialContent,
        };
        pendingRef.current = {
          title: document.title,
          content: initialContent,
        };
        isDirtyRef.current = false;
        setSaveState('saved');
        setExternalContentVersion((v) => v + 1);

        if (shareParam) {
          showToast(`Opened shared document (${resolvedRole})`, 'success');
          navigate(`/documents/${docId}`, { replace: true });
        }
      })
      .catch(async (err) => {
        if (cancelled) return;
        const msg = getFriendlyErrorMessage(err);
        setAccessError(msg);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('not found')) {
          await removeStaleShareEntry(user.uid, docId);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, docId, shareParam, navigate, showToast]);

  useEffect(() => {
    if (!authReady || !user || !docId || loading || accessError || !documentData) return;

    const docUnsub = onSnapshot(
      doc(db, 'documents', docId),
      (snap) => {
        if (!snap.exists()) {
          setAccessError('This document has been deleted by the owner.');
          return;
        }
        const remote = snap.data() as WorkspaceDocument;
        setDocumentData(remote);

        const decision = evaluateRemoteDocumentSnapshot({
          currentUserId: user.uid,
          remoteEditorId: remote.lastEditedBy,
          remoteEditorName: remote.lastEditedByName || 'A collaborator',
          remoteTitle: remote.title,
          remoteContent: remote.content || '<p></p>',
          remoteWordCount: remote.wordCount || 0,
          lastSavedTitle: lastSavedRef.current.title,
          lastSavedContent: lastSavedRef.current.content,
          isDirty: isDirtyRef.current,
        });

        if (decision.action === 'ignore') return;

        const remoteStats = extractExcerptAndWordCount(decision.content);
        const remoteDate =
          remote.updatedAt && typeof remote.updatedAt.toDate === 'function'
            ? remote.updatedAt.toDate()
            : null;

        if (decision.action === 'apply') {
          setTitle(decision.title);
          setContent(decision.content);
          setWordCount(decision.wordCount || remoteStats.wordCount);
          setCharCount(remoteStats.charCount);
          if (remoteDate) setLastSavedAt(remoteDate);
          lastSavedRef.current = { title: decision.title, content: decision.content };
          pendingRef.current = { title: decision.title, content: decision.content };
          isDirtyRef.current = false;
          setSaveError('');
          setSaveState('saved');
          remoteConflictRef.current = false;
          setRemoteConflict(null);
          setExternalContentVersion((v) => v + 1);
        } else {
          if (debounceTimerRef.current) {
            window.clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = null;
          }
          remoteConflictRef.current = true;
          setRemoteConflict({
            editorName: decision.editorName,
            title: decision.title,
            content: decision.content,
            wordCount: decision.wordCount || remoteStats.wordCount,
            updatedAt: remoteDate,
          });
        }
      },
      (err) => {
        const msg = err.message.includes('Missing or insufficient permissions')
          ? 'Your access to this document was revoked.'
          : err.message;
        setAccessError(msg);
      }
    );

    let collabUnsub: (() => void) | undefined;
    if (documentData.ownerId !== user.uid) {
      collabUnsub = onSnapshot(
        doc(db, 'documents', docId, 'collaborators', user.uid),
        (snap) => {
          if (!snap.exists()) {
            setAccessError('Your access to this document has been revoked by the owner.');
            return;
          }
          const collab = snap.data() as DocumentCollaborator;
          setRole(collab.role);
        },
        () => {
          setAccessError('Your access to this document has been revoked.');
        }
      );
    }

    return () => {
      docUnsub();
      if (collabUnsub) collabUnsub();
    };
  }, [authReady, user, docId, loading, accessError, documentData?.ownerId]);

  const performSave = useCallback(
    async (nextTitle: string, nextContent: string, showSavedToast = false) => {
      if (!user || !docId || !canEdit) return;

      const cleanTitle = nextTitle.trim().slice(0, DOC_TITLE_MAX_LENGTH) || 'Untitled Document';
      if (
        !hasUnsavedChanges(
          cleanTitle,
          nextContent,
          lastSavedRef.current.title,
          lastSavedRef.current.content
        )
      ) {
        isDirtyRef.current = false;
        setSaveState('saved');
        return;
      }

      if (inFlightSaveRef.current) {
        queuedSaveRef.current = {
          title: nextTitle,
          content: nextContent,
          showToast: showSavedToast || Boolean(queuedSaveRef.current?.showToast),
        };
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
        setSaveState('error');
        setSaveError('You are offline. Unsaved edits will autosave automatically when reconnected.');
        return;
      }

      inFlightSaveRef.current = true;
      setSaveState('saving');
      setSaveError('');
      try {
        const previousTitle = lastSavedRef.current.title;
        const res = await saveDocumentChanges(docId, user.uid, displayName, cleanTitle, nextContent, {
          isOwner,
          ownerName: documentData?.ownerName || displayName,
          previousTitle,
        });
        lastSavedRef.current = { title: cleanTitle, content: nextContent };
        setDocumentData((prev) => (prev ? { ...prev, title: cleanTitle } : prev));
        isDirtyRef.current = hasUnsavedChanges(
          pendingRef.current.title,
          pendingRef.current.content,
          cleanTitle,
          nextContent
        );
        const stats = extractExcerptAndWordCount(nextContent);
        setWordCount(res.wordCount);
        setCharCount(stats.charCount);
        setLastSavedAt(new Date());
        setSaveState(isDirtyRef.current ? 'unsaved' : 'saved');
        if (res.syncFailedCount > 0) {
          showToast(
            'Document saved, though some collaborator title indexes will sync when reopened.',
            'info'
          );
        } else if (showSavedToast) {
          showToast('Document saved', 'success');
        }
      } catch (err) {
        isDirtyRef.current = true;
        setSaveState('error');
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOffline(true);
          setSaveError('Connection lost. Changes are preserved locally and will autosave when online.');
        } else {
          setSaveError(getFriendlyErrorMessage(err));
        }
      } finally {
        inFlightSaveRef.current = false;
        const queued = queuedSaveRef.current;
        queuedSaveRef.current = null;
        if (queued && !remoteConflictRef.current) {
          void performSave(queued.title, queued.content, queued.showToast);
        }
      }
    },
    [user, docId, canEdit, isOwner, documentData?.ownerName, displayName, showToast]
  );

  const scheduleAutosave = useCallback(
    (nextTitle: string, nextContent: string) => {
      if (!canEdit) return;
      pendingRef.current = { title: nextTitle, content: nextContent };

      const { wordCount: wc, charCount: cc } = extractExcerptAndWordCount(nextContent);
      setWordCount(wc);
      setCharCount(cc);

      const dirty = hasUnsavedChanges(
        nextTitle,
        nextContent,
        lastSavedRef.current.title,
        lastSavedRef.current.content
      );

      if (!dirty && !remoteConflictRef.current) {
        if (debounceTimerRef.current) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        isDirtyRef.current = false;
        setSaveState('saved');
        return;
      }

      isDirtyRef.current = true;
      setSaveState('unsaved');

      if (remoteConflictRef.current) {
        if (debounceTimerRef.current) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        return;
      }

      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void performSave(pendingRef.current.title, pendingRef.current.content);
      }, 1200);
    },
    [canEdit, performSave]
  );

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      if (canEdit && isDirtyRef.current) {
        if (debounceTimerRef.current) {
          window.clearTimeout(debounceTimerRef.current);
        }
        performSave(pendingRef.current.title, pendingRef.current.content);
      }
    };
    const handleOffline = () => {
      setIsOffline(true);
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (canEdit && isDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [canEdit, performSave]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (canEdit) {
          if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
          performSave(pendingRef.current.title, pendingRef.current.content, true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canEdit, performSave]);

  const handleBackToDashboard = async () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (canEdit && isDirtyRef.current) {
      await performSave(pendingRef.current.title, pendingRef.current.content);
    }
    navigate('/dashboard');
  };

  const handleTitleChange = (val: string) => {
    setTitle(val);
    scheduleAutosave(val, content);
  };

  const handleContentChange = (html: string) => {
    setContent(html);
    scheduleAutosave(title, html);
  };

  const handleOpenAttachments = async () => {
    if (drawerTab === 'attachments') {
      setDrawerTab('none');
      return;
    }
    setDrawerTab('attachments');
    if (!docId) return;
    setLoadingAttachments(true);
    setAttachmentError('');
    try {
      const list = await listDocumentAttachments(docId);
      setAttachments(list);
    } catch (err) {
      setAttachmentError(getFriendlyErrorMessage(err));
    } finally {
      setLoadingAttachments(false);
    }
  };

  const handlePreviewAttachment = async (att: FileAttachment) => {
    if (!docId) return;
    setAttachmentError('');
    try {
      const verifiedUrl = await verifyDocumentAttachmentAccess(docId, att.id);
      setPreviewFile({ ...att, downloadUrl: verifiedUrl });
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setAttachmentError(msg);
    }
  };

  const handleDownloadAttachment = async (att: FileAttachment) => {
    if (!docId) return;
    setAttachmentError('');
    try {
      await downloadAttachmentFile(att);
    } catch (err) {
      setAttachmentError(getFriendlyErrorMessage(err));
    }
  };

  const handleOpenVersions = async () => {
    if (drawerTab === 'versions') {
      setDrawerTab('none');
      return;
    }
    setDrawerTab('versions');
    if (!docId) return;
    setLoadingVersions(true);
    try {
      const list = await listDocumentVersions(docId);
      setVersions(list);
    } catch (err) {
      setSaveError(getFriendlyErrorMessage(err));
    } finally {
      setLoadingVersions(false);
    }
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user || !docId || !canEdit) return;

    setAttachmentError('');
    setUploadProgress(0);
    try {
      const uploaded = await uploadAttachment({
        file,
        ownerId: user.uid,
        ownerName: displayName,
        docId,
        docTitle: title || 'Untitled Document',
        onProgress: (pct) => setUploadProgress(pct),
      });
      setAttachments((prev) => [uploaded, ...prev]);
      showToast(`Attached "${file.name}"`, 'success');
    } catch (err) {
      setAttachmentError(getFriendlyErrorMessage(err));
    } finally {
      setUploadProgress(null);
    }
  };

  const handleConfirmDeleteAttachment = async () => {
    if (!deleteAttachmentTarget) return;
    setDeletingAttachment(true);
    setAttachmentError('');
    try {
      await deleteAttachment(deleteAttachmentTarget);
      setAttachments((prev) => prev.filter((a) => a.id !== deleteAttachmentTarget.id));
      showToast(`Removed "${deleteAttachmentTarget.fileName}"`, 'info');
      setDeleteAttachmentTarget(null);
    } catch (err) {
      setAttachmentError(getFriendlyErrorMessage(err));
    } finally {
      setDeletingAttachment(false);
    }
  };

  const handleDuplicate = async () => {
    if (!user || !documentData || duplicating) return;
    setDuplicating(true);
    setMoreMenuOpen(false);
    try {
      if (canEdit && isDirtyRef.current) {
        if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
        await performSave(pendingRef.current.title, pendingRef.current.content);
      }
      const copyId = await duplicateDocument(
        {
          title,
          content,
          plainTextExcerpt: documentData.plainTextExcerpt,
          wordCount,
        },
        user.uid,
        displayName
      );
      showToast('Document duplicated', 'success');
      navigate(`/documents/${copyId}`);
    } catch (err) {
      setSaveError(getFriendlyErrorMessage(err));
    } finally {
      setDuplicating(false);
    }
  };

  const handlePrintPdf = () => {
    setMoreMenuOpen(false);
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const handleFocusRename = () => {
    setMoreMenuOpen(false);
    if (readingMode) setReadingMode(false);
    window.setTimeout(() => {
      paperTitleInputRef.current?.focus();
      paperTitleInputRef.current?.select();
    }, 50);
  };

  const handleCreateSnapshot = async () => {
    if (!user || !docId || !canEdit || savingVersion) return;
    setSavingVersion(true);
    try {
      await performSave(title, content);
      const snap = await createDocumentVersion({
        docId,
        title,
        content,
        wordCount,
        savedBy: user.uid,
        savedByName: displayName,
      });
      setVersions((prev) => [snap, ...prev]);
      showToast('Version snapshot saved', 'success');
    } catch (err) {
      setSaveError(getFriendlyErrorMessage(err));
    } finally {
      setSavingVersion(false);
    }
  };

  const handleRestoreVersion = async (ver: DocumentVersion) => {
    if (!canEdit) return;
    setTitle(ver.title);
    setContent(ver.content);
    const stats = extractExcerptAndWordCount(ver.content);
    setWordCount(stats.wordCount);
    setCharCount(stats.charCount);
    setExternalContentVersion((v) => v + 1);
    await performSave(ver.title, ver.content);
    showToast(`Restored version "${ver.title}"`, 'success');
  };

  const handleExportHtml = async () => {
    if (!docId || exporting) return;
    setExporting(true);
    try {
      const { fileName, html } = await exportDocumentHtml(docId);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Document exported as HTML', 'success');
    } catch (err) {
      setSaveError(getFriendlyErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!documentData || !isOwner) return;
    setDeleting(true);
    try {
      await deleteOwnedDocument(documentData.id, documentData.shareToken);
      showToast(`Deleted "${documentData.title}"`, 'info');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setSaveError(getFriendlyErrorMessage(err));
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#F8F9FB] flex flex-col">
        <div className="h-14 bg-white border-b border-[#E4E7EC] px-4 sm:px-6 flex items-center justify-between">
          <div className="h-5 w-40 sm:w-48 bg-[#EAECF0] rounded animate-pulse" />
          <div className="h-8 w-20 sm:w-24 bg-[#EAECF0] rounded-lg animate-pulse" />
        </div>
        <div className="px-3 sm:px-6">
          <div className="max-w-[820px] w-full mx-auto mt-4 sm:mt-8 bg-white border border-[#E4E7EC] rounded-xl p-6 sm:p-12 h-[420px] sm:h-[640px] animate-pulse" />
        </div>
      </div>
    );
  }

  if (accessError || !documentData) {
    return (
      <div className="min-h-dvh bg-[#F8F9FB] flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-md w-full bg-white border border-[#E4E7EC] rounded-xl p-6 sm:p-8 text-center shadow-2xs">
          <div className="w-11 h-11 rounded-full bg-red-50 text-[#B42318] flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-semibold text-[#20242C]">Unable to open document</h1>
          <p className="text-sm text-[#667085] mt-2 mb-6 leading-relaxed">
            {accessError || 'You do not have permission to access this document.'}
          </p>
          <Link
            to="/dashboard"
            className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const paperHeader = (
    <div className="space-y-3">
      {effectiveEditable ? (
        <input
          ref={paperTitleInputRef}
          type="text"
          value={title}
          maxLength={DOC_TITLE_MAX_LENGTH}
          onChange={(e) => handleTitleChange(e.target.value)}
          onBlur={() => {
            if (
              !remoteConflictRef.current &&
              hasUnsavedChanges(
                title,
                content,
                lastSavedRef.current.title,
                lastSavedRef.current.content
              )
            ) {
              void performSave(title, content);
            }
          }}
          aria-label="Document title"
          placeholder="Untitled Document"
          className="w-full font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111318] bg-transparent border-0 p-0 focus:outline-none placeholder:text-[#98A2B3]"
        />
      ) : (
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111318]">
          {title}
        </h1>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-[#667085] tabular-nums">
        <span>Owner: {documentData.ownerName}</span>
        <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
        <span>Role: {role === 'owner' ? 'Owner' : role === 'editor' ? 'Editor' : 'Viewer'}</span>
        <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
        <span>{wordCount} words</span>
        <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
        <span>{charCount} chars</span>
        <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
        <span>Updated {formatRelativeTime(documentData.updatedAt)}</span>
      </div>
    </div>
  );

  const savedTimeLabel = lastSavedAt
    ? `Saved at ${lastSavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : 'All changes saved';

  return (
    <div className="min-h-dvh bg-[#F8F9FB] flex flex-col">
      {/* Editor Top Toolbar */}
      <header className="docspace-no-print min-h-14 pt-[env(safe-area-inset-top)] bg-white border-b border-[#E4E7EC] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={handleBackToDashboard}
            aria-label="Back to Dashboard"
            className="min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center gap-1.5 px-2 sm:px-2.5 py-1.5 -ml-1 text-xs font-medium text-[#475467] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-lg transition-colors shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span className="hidden sm:inline">Dashboard</span>
          </button>

          <span aria-hidden="true" className="text-[#E4E7EC] hidden sm:inline">|</span>

          <div className="min-w-0 flex-1 max-w-md">
            {effectiveEditable ? (
              <input
                type="text"
                value={title}
                maxLength={DOC_TITLE_MAX_LENGTH}
                onChange={(e) => handleTitleChange(e.target.value)}
                onBlur={() => {
                  if (
                    !remoteConflictRef.current &&
                    hasUnsavedChanges(
                      title,
                      content,
                      lastSavedRef.current.title,
                      lastSavedRef.current.content
                    )
                  ) {
                    void performSave(title, content);
                  }
                }}
                aria-label="Document title in toolbar"
                placeholder="Untitled Document"
                className="w-full text-base sm:text-sm font-semibold text-[#20242C] bg-transparent border border-transparent hover:border-[#E4E7EC] focus:border-[#356AE6] focus:bg-white rounded-md px-1.5 sm:px-2 py-1 focus:outline-none truncate"
              />
            ) : (
              <span className="text-sm font-semibold text-[#20242C] px-1.5 sm:px-2 py-1 truncate block">
                {title}
              </span>
            )}
          </div>

          {/* Mobile Compact Autosave Indicator */}
          <div className="flex md:hidden items-center shrink-0" aria-live="polite">
            {isOffline ? (
              <WifiOff className="w-4 h-4 text-amber-600" aria-label="Offline" />
            ) : saveState === 'saving' ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#356AE6]" aria-label="Saving" />
            ) : saveState === 'saved' ? (
              <Check className="w-4 h-4 text-emerald-600" aria-label="Saved" />
            ) : saveState === 'unsaved' ? (
              <span
                className="w-2 h-2 rounded-full bg-amber-500"
                title="Pending autosave"
                aria-label="Pending autosave"
              />
            ) : (
              <button
                type="button"
                onClick={() => performSave(title, content, true)}
                className="p-1 text-[#B42318]"
                aria-label="Save failed, tap to retry"
              >
                <AlertCircle className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Desktop Autosave Status Indicator */}
          <div className="hidden md:flex items-center gap-1.5 text-xs text-[#667085] shrink-0 tabular-nums">
            {isOffline ? (
              <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                <WifiOff className="w-3.5 h-3.5" />
                Offline
              </span>
            ) : saveState === 'saving' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#356AE6]" />
                <span>Saving...</span>
              </>
            ) : saveState === 'saved' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Saved</span>
              </>
            ) : saveState === 'unsaved' ? (
              <span className="text-amber-700">Unsaved changes</span>
            ) : (
              <button
                type="button"
                onClick={() => performSave(title, content, true)}
                className="inline-flex items-center gap-1 text-[#B42318] hover:underline font-medium"
              >
                <AlertCircle className="w-3.5 h-3.5" />
                Save failed · Retry
              </button>
            )}
          </div>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={() => setReadingMode((prev) => !prev)}
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                readingMode
                  ? 'bg-[#EEF2FF] text-[#356AE6] border-[#D0DBFB]'
                  : 'bg-white text-[#344054] border-[#E4E7EC] hover:bg-[#F8F9FB]'
              }`}
              title={readingMode ? 'Exit reading mode' : 'Switch to distraction-free reading mode'}
            >
              <BookOpen className="w-3.5 h-3.5" />
              {readingMode ? 'Editing' : 'Read'}
            </button>
          )}

          {isOwner && (
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="relative z-[31] min-h-[40px] sm:min-h-0 min-w-[72px] inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-[#356AE6] hover:bg-[#2957C8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6] focus-visible:ring-offset-2 rounded-lg shadow-sm transition-colors whitespace-nowrap shrink-0"
              aria-label={`Share ${documentData?.title || 'document'}`}
              title="Manage sharing and permissions"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenAttachments}
            className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              drawerTab === 'attachments'
                ? 'bg-[#EEF2FF] text-[#356AE6] border-[#D0DBFB]'
                : 'bg-white text-[#344054] border-[#E4E7EC] hover:bg-[#F8F9FB]'
            }`}
          >
            <Paperclip className="w-3.5 h-3.5" />
            Files
          </button>

          <button
            type="button"
            onClick={handleOpenVersions}
            className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              drawerTab === 'versions'
                ? 'bg-[#EEF2FF] text-[#356AE6] border-[#D0DBFB]'
                : 'bg-white text-[#344054] border-[#E4E7EC] hover:bg-[#F8F9FB]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            History
          </button>

          {/* More Actions Dropdown */}
          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => setMoreMenuOpen((prev) => !prev)}
              aria-expanded={moreMenuOpen}
              aria-haspopup="menu"
              aria-label="More document actions"
              className="min-h-[38px] min-w-[38px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-2 sm:p-1.5 text-[#475467] hover:text-[#20242C] hover:bg-[#F2F4F7] border border-[#E4E7EC] rounded-lg transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {moreMenuOpen && (
              <div
                className="animate-docspace-in absolute right-0 mt-1.5 w-56 max-w-[calc(100vw-1.5rem)] bg-white border border-[#E4E7EC] rounded-xl shadow-lg py-1.5 z-40"
                role="menu"
              >
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
                        performSave(title, content, true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left"
                      role="menuitem"
                    >
                      <Save className="w-3.5 h-3.5 text-[#667085]" />
                      Save now (Ctrl+S)
                    </button>
                    <button
                      type="button"
                      onClick={handleFocusRename}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left"
                      role="menuitem"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#667085]" />
                      Rename document
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setReadingMode((prev) => !prev);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left md:hidden"
                      role="menuitem"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#667085]" />
                      {readingMode ? 'Exit Reading Mode' : 'Reading Mode'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleDuplicate}
                  disabled={duplicating}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left disabled:opacity-50"
                  role="menuitem"
                >
                  <Copy className="w-3.5 h-3.5 text-[#667085]" />
                  {duplicating ? 'Duplicating...' : 'Duplicate document'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    handleOpenAttachments();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left sm:hidden"
                  role="menuitem"
                >
                  <Paperclip className="w-3.5 h-3.5 text-[#667085]" />
                  Document Attachments
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    handleOpenVersions();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left sm:hidden"
                  role="menuitem"
                >
                  <History className="w-3.5 h-3.5 text-[#667085]" />
                  Version History
                </button>
                <button
                  type="button"
                  onClick={handlePrintPdf}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left"
                  role="menuitem"
                >
                  <Printer className="w-3.5 h-3.5 text-[#667085]" />
                  Print / Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    handleExportHtml();
                  }}
                  disabled={exporting}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] text-left"
                  role="menuitem"
                >
                  <Download className="w-3.5 h-3.5 text-[#667085]" />
                  {exporting ? 'Exporting HTML...' : 'Export as HTML'}
                </button>
                {isOwner && (
                  <>
                    <div className="my-1 border-t border-[#EAECF0]" />
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setDeleteOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#B42318] hover:bg-red-50/70 text-left"
                      role="menuitem"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Document
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Role / Reading Mode / Offline / Error Banners */}
      {role === 'viewer' && (
        <div className="docspace-no-print bg-[#EEF2FF] border-b border-[#D0DBFB] px-4 sm:px-6 py-2 flex items-center justify-center gap-2 text-xs text-[#1E40AF] text-center">
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span>
            Read-only mode — You are viewing this document as a <strong>Viewer</strong>. Editing is
            disabled.
          </span>
        </div>
      )}

      {canEdit && readingMode && (
        <div className="docspace-no-print bg-[#EEF2FF] border-b border-[#D0DBFB] px-4 sm:px-6 py-2 flex flex-wrap items-center justify-center gap-2 text-xs text-[#1E40AF] text-center">
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span>Reading mode active</span>
          <button
            type="button"
            onClick={() => setReadingMode(false)}
            className="underline font-semibold hover:text-[#172554]"
          >
            Return to editing
          </button>
        </div>
      )}

      {remoteConflict && canEdit && (
        <div className="docspace-no-print bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-center gap-3 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              <strong>{remoteConflict.editorName}</strong> saved newer changes while you were editing.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const stats = extractExcerptAndWordCount(remoteConflict.content);
                setTitle(remoteConflict.title);
                setContent(remoteConflict.content);
                setWordCount(remoteConflict.wordCount || stats.wordCount);
                setCharCount(stats.charCount);
                if (remoteConflict.updatedAt) setLastSavedAt(remoteConflict.updatedAt);
                lastSavedRef.current = {
                  title: remoteConflict.title,
                  content: remoteConflict.content,
                };
                pendingRef.current = {
                  title: remoteConflict.title,
                  content: remoteConflict.content,
                };
                queuedSaveRef.current = null;
                isDirtyRef.current = false;
                remoteConflictRef.current = false;
                setSaveError('');
                setSaveState('saved');
                setRemoteConflict(null);
                setExternalContentVersion((v) => v + 1);
                showToast('Loaded latest collaborator changes', 'info');
              }}
              className="px-2.5 py-1 bg-white border border-amber-300 hover:bg-amber-100 rounded-md font-medium text-amber-900 transition-colors"
            >
              Load Their Changes
            </button>
            <button
              type="button"
              onClick={() => {
                remoteConflictRef.current = false;
                setRemoteConflict(null);
                void performSave(pendingRef.current.title, pendingRef.current.content, true);
              }}
              className="px-2.5 py-1 bg-amber-700 hover:bg-amber-800 text-white rounded-md font-medium transition-colors"
            >
              Keep My Edits
            </button>
          </div>
        </div>
      )}

      {saveError && (
        <div className="docspace-no-print bg-red-50 border-b border-red-200 px-4 sm:px-6 py-2 text-xs text-[#B42318] flex items-center justify-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Workspace Canvas */}
      <div className="docspace-print-canvas flex-1 flex flex-col lg:flex-row max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-8 gap-4 lg:gap-6 items-stretch lg:items-start">
        <div className="flex-1 min-w-0 w-full">
          <TiptapEditor
            initialContent={content}
            editable={effectiveEditable}
            externalContentVersion={externalContentVersion}
            wideLayout={wideLayout}
            paperHeader={paperHeader}
            paperFooter={
              <div className="docspace-no-print flex flex-wrap items-center justify-between gap-2 text-xs text-[#667085] tabular-nums">
                <span>
                  {wordCount} {wordCount === 1 ? 'word' : 'words'} · {charCount} chars ·{' '}
                  {Math.max(1, Math.ceil(wordCount / 200))} min read
                </span>
                <span>
                  {saveState === 'saving'
                    ? 'Saving changes...'
                    : saveState === 'saved'
                    ? savedTimeLabel
                    : saveState === 'unsaved'
                    ? 'Pending autosave'
                    : isOffline
                    ? 'Offline — waiting to reconnect'
                    : 'Save failed'}
                </span>
              </div>
            }
            onContentChange={handleContentChange}
          />
        </div>

        {/* Responsive Side Drawer: Bottom Sheet on < lg, Sticky Panel on lg+ */}
        {drawerTab !== 'none' && (
          <>
            <div
              className="docspace-no-print fixed inset-0 z-40 bg-[#101828]/35 backdrop-blur-[1px] lg:hidden"
              onClick={() => setDrawerTab('none')}
              aria-hidden="true"
            />
            <aside className="docspace-no-print animate-docspace-sheet fixed inset-x-0 bottom-0 z-50 max-h-[82dvh] flex flex-col bg-white border border-[#E4E7EC] rounded-t-2xl shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] lg:static lg:z-auto lg:w-80 xl:w-96 lg:max-h-[calc(100dvh-96px)] lg:rounded-xl lg:shadow-sm lg:pb-0 lg:shrink-0 lg:sticky lg:top-[76px]">
              <div className="px-4 py-3 border-b border-[#EAECF0] flex items-center justify-between shrink-0">
                <h2 className="text-sm font-semibold text-[#20242C]">
                  {drawerTab === 'attachments' ? 'Document Attachments' : 'Version History'}
                </h2>
                <button
                  type="button"
                  onClick={() => setDrawerTab('none')}
                  className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#667085] hover:text-[#20242C] rounded-md"
                  aria-label="Close panel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar">
                {drawerTab === 'attachments' && (
                  <div className="p-4 space-y-4">
                    {canEdit && (
                      <div>
                        <label className="min-h-[42px] sm:min-h-0 w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#356AE6] bg-[#EEF2FF] hover:bg-[#E0E7FF] border border-[#D0DBFB] rounded-lg cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {uploadProgress !== null
                              ? `Uploading ${uploadProgress}%...`
                              : 'Attach File (PDF, DOCX, TXT, Image)'}
                          </span>
                          <input
                            type="file"
                            accept={ACCEPT_FILE_ATTRIBUTE}
                            disabled={uploadProgress !== null}
                            onChange={handleAttachFile}
                            className="sr-only"
                          />
                        </label>
                        {uploadProgress !== null && (
                          <div className="mt-2 h-1.5 bg-[#EAECF0] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#356AE6] transition-all duration-150"
                              style={{ width: `${uploadProgress}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {attachmentError && (
                      <p className="text-xs text-[#B42318] bg-red-50 border border-red-200 rounded-lg p-2.5">
                        {attachmentError}
                      </p>
                    )}

                    {loadingAttachments ? (
                      <p className="text-xs text-[#667085]">Loading attachments...</p>
                    ) : attachments.length === 0 ? (
                      <p className="text-xs text-[#667085] py-4 text-center">
                        No files attached to this document yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#EAECF0] border border-[#E4E7EC] rounded-lg">
                        {attachments.map((att) => (
                          <div key={att.id} className="p-3 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void handlePreviewAttachment(att)}
                              className="min-w-0 text-left flex-1 group"
                              title="Preview attachment"
                            >
                              <p className="text-xs font-medium text-[#20242C] group-hover:text-[#356AE6] truncate transition-colors">
                                {att.fileName}
                              </p>
                              <p className="text-[11px] text-[#667085] tabular-nums mt-0.5 truncate">
                                {formatBytes(att.fileSize)} · {att.ownerName}
                              </p>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handlePreviewAttachment(att)}
                                className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#475467] hover:text-[#356AE6] hover:bg-[#F2F4F7] rounded-md"
                                title="Preview file"
                                aria-label={`Preview ${att.fileName}`}
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadAttachment(att)}
                                className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#475467] hover:text-[#356AE6] hover:bg-[#F2F4F7] rounded-md"
                                title="Download file"
                                aria-label={`Download ${att.fileName}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              {(isOwner || (canEdit && att.ownerId === user?.uid)) && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteAttachmentTarget(att)}
                                  className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#667085] hover:text-[#B42318] hover:bg-red-50 rounded-md"
                                  title="Remove attachment"
                                  aria-label={`Remove ${att.fileName}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === 'versions' && (
                  <div className="p-4 space-y-4">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={handleCreateSnapshot}
                        disabled={savingVersion}
                        className="min-h-[42px] sm:min-h-0 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#20242C] hover:bg-[#343A46] rounded-lg transition-colors disabled:opacity-50"
                      >
                        <History className="w-3.5 h-3.5" />
                        {savingVersion ? 'Saving Snapshot...' : 'Save Version Snapshot'}
                      </button>
                    )}

                    {loadingVersions ? (
                      <p className="text-xs text-[#667085]">Loading version history...</p>
                    ) : versions.length === 0 ? (
                      <p className="text-xs text-[#667085] py-4 text-center">
                        No saved snapshots yet. Save a snapshot to checkpoint this document.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#EAECF0] border border-[#E4E7EC] rounded-lg">
                        {versions.map((ver) => (
                          <div key={ver.id} className="p-3 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-medium text-[#20242C] truncate">
                                {ver.title}
                              </p>
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleRestoreVersion(ver)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#356AE6] hover:text-[#2957C8] shrink-0"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Restore
                                </button>
                              )}
                            </div>
                            <p className="text-[11px] text-[#667085] tabular-nums">
                              {ver.savedByName} · {ver.wordCount} words ·{' '}
                              {formatRelativeTime(ver.createdAt)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>

      {/* Share Modal */}
      {isOwner && (
        <ShareModal
          open={shareOpen}
          document={documentData}
          onClose={() => setShareOpen(false)}
          onDocumentSharingUpdated={(patch) =>
            setDocumentData((prev) => (prev ? { ...prev, ...patch } : prev))
          }
        />
      )}

      {/* Delete Document Confirmation Modal */}
      <ConfirmModal
        open={deleteOpen}
        title="Delete document?"
        description={`"${documentData.title}" will be permanently removed for you and all collaborators.`}
        confirmLabel="Delete Document"
        destructive
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteOpen(false)}
      />

      {/* Delete Attachment Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteAttachmentTarget)}
        title="Remove attachment?"
        description={`"${deleteAttachmentTarget?.fileName || ''}" will be permanently deleted from Firebase Storage and this document.`}
        confirmLabel="Remove File"
        destructive
        loading={deletingAttachment}
        onConfirm={handleConfirmDeleteAttachment}
        onCancel={() => setDeleteAttachmentTarget(null)}
      />

      {/* In-App File Preview Modal */}
      <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
