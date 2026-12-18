import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Lock,
  MoreHorizontal,
  Paperclip,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { AppLayout } from '../components/AppLayout';
import { ConfirmModal } from '../components/ConfirmModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatRelativeTime, getFriendlyErrorMessage } from '../lib/validation';
import {
  createDocument,
  deleteOwnedDocument,
  duplicateDocument,
  listOwnedDocuments,
  listSharedWithMe,
  renameDocument,
} from '../services/docService';
import { listUserAttachments } from '../services/fileService';
import type { FileAttachment, UserShareEntry, WorkspaceDocument } from '../types/docspace';

function timestampToMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

interface ActivityRecord {
  id: string;
  kind: 'doc' | 'shared' | 'file';
  title: string;
  subtitle: string;
  timestampMs: number;
  timeLabel: string;
  to: string;
}

export function DashboardPage() {
  const { user, profile, authReady } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [documents, setDocuments] = useState<WorkspaceDocument[]>([]);
  const [sharedDocs, setSharedDocs] = useState<UserShareEntry[]>([]);
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'recent'>('all');
  const [errorMsg, setErrorMsg] = useState('');

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const [deleteTarget, setDeleteTarget] = useState<WorkspaceDocument | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [renameTarget, setRenameTarget] = useState<WorkspaceDocument | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  const displayName =
    profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'User';
  const firstName = displayName.split(/\s+/)[0] || displayName;

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  const loadWorkspace = useCallback(async () => {
    if (!authReady || !user) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const [ownedList, sharedList, fileList] = await Promise.all([
        listOwnedDocuments(user.uid),
        listSharedWithMe(user.uid),
        listUserAttachments(user.uid),
      ]);
      setDocuments(ownedList);
      setSharedDocs(sharedList);
      setAttachments(fileList);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [authReady, user]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleCreateDocument = useCallback(async () => {
    if (!user || creating) return;
    setCreating(true);
    setErrorMsg('');
    try {
      const newDocId = await createDocument(user.uid, displayName, 'Untitled Document');
      showToast('New document created', 'success');
      navigate(`/documents/${newDocId}`);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
      setCreating(false);
    }
  }, [user, creating, displayName, navigate, showToast]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('new') === '1' && authReady && user && !creating) {
      navigate('/dashboard', { replace: true });
      handleCreateDocument();
    }
  }, [location.search, authReady, user, creating, navigate, handleCreateDocument]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg('');
    try {
      await deleteOwnedDocument(deleteTarget.id, deleteTarget.shareToken);
      setDocuments((prev) => prev.filter((d) => d.id !== deleteTarget.id));
      showToast(`Deleted "${deleteTarget.title}"`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !user || !renameValue.trim()) return;
    setRenaming(true);
    setErrorMsg('');
    try {
      const trimmed = renameValue.trim();
      const result = await renameDocument(
        renameTarget.id,
        user.uid,
        displayName,
        trimmed,
        renameTarget.title
      );
      if (!result.skipped) {
        setDocuments((prev) =>
          prev.map((d) => (d.id === renameTarget.id ? { ...d, title: trimmed } : d))
        );
        if (result.syncFailedCount > 0) {
          showToast(
            'Document renamed, though some collaborator share indexes will refresh on reopen.',
            'info'
          );
        } else {
          showToast('Document renamed', 'success');
        }
      }
      setRenameTarget(null);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setRenaming(false);
    }
  };

  const handleDuplicate = async (docItem: WorkspaceDocument) => {
    if (!user) return;
    setOpenMenuId(null);
    setErrorMsg('');
    try {
      const newDocId = await duplicateDocument(docItem, user.uid, displayName);
      showToast(`Duplicated "${docItem.title}"`, 'success');
      navigate(`/documents/${newDocId}`);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const recentlyEditedCount = useMemo(() => {
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return documents.filter((d) => timestampToMs(d.updatedAt) >= sevenDaysAgoMs).length;
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = documents;
    if (q) {
      list = list.filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          d.plainTextExcerpt.toLowerCase().includes(q)
      );
    }
    if (activeTab === 'recent') {
      return list.slice(0, 8);
    }
    return list;
  }, [documents, searchQuery, activeTab]);

  const recentActivity = useMemo<ActivityRecord[]>(() => {
    const items: ActivityRecord[] = [];
    documents.slice(0, 5).forEach((d) => {
      items.push({
        id: `doc_${d.id}`,
        kind: 'doc',
        title: d.title,
        subtitle: `Edited by ${d.lastEditedByName || d.ownerName}`,
        timestampMs: timestampToMs(d.updatedAt),
        timeLabel: formatRelativeTime(d.updatedAt),
        to: `/documents/${d.id}`,
      });
    });
    sharedDocs.slice(0, 3).forEach((s) => {
      items.push({
        id: `share_${s.docId}`,
        kind: 'shared',
        title: s.title,
        subtitle: `Shared by ${s.ownerName} (${s.role})`,
        timestampMs: timestampToMs(s.updatedAt),
        timeLabel: formatRelativeTime(s.updatedAt),
        to: `/documents/${s.docId}`,
      });
    });
    attachments.slice(0, 3).forEach((f) => {
      items.push({
        id: `file_${f.id}`,
        kind: 'file',
        title: f.fileName,
        subtitle: f.docId !== 'general' ? `Attached to ${f.docTitle || 'document'}` : 'Uploaded file',
        timestampMs: timestampToMs(f.createdAt),
        timeLabel: formatRelativeTime(f.createdAt),
        to: f.docId !== 'general' ? `/documents/${f.docId}` : '/files',
      });
    });
    items.sort((a, b) => b.timestampMs - a.timestampMs);
    return items.slice(0, 6);
  }, [documents, sharedDocs, attachments]);

  return (
    <AppLayout pageTitle="Workspace / My Documents">
      <div className="space-y-5 sm:space-y-7">
        {/* Polished Dashboard Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3.5 sm:gap-4 pb-4 border-b border-[#EAECF0]">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#356AE6] mb-1">
              Welcome back, {firstName}
            </p>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#20242C]">
              My Documents
            </h1>
            <p className="text-xs sm:text-sm text-[#667085] mt-1 leading-relaxed">
              Create, edit, and collaborate across your workspace documents and attachments.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCreateDocument}
            disabled={creating}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 text-sm sm:text-[13px] font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs transition-colors duration-150 whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/50"
          >
            <Plus className="w-4 h-4" />
            {creating ? 'Creating...' : 'New Document'}
          </button>
        </div>

        {/* Compact Workspace Overview Metrics (Live Database Counts) */}
        <section
          aria-label="Workspace overview"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5"
        >
          <div className="bg-white border border-[#E4E7EC] rounded-xl p-3 sm:px-4 sm:py-3.5 shadow-2xs">
            <div className="flex items-center justify-between gap-1.5 text-[11px] sm:text-xs text-[#667085]">
              <span className="truncate">Total Documents</span>
              <FileText className="w-3.5 h-3.5 text-[#356AE6] shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-[#20242C] mt-1.5 tabular-nums">
              {loading ? '—' : documents.length}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('recent')}
            className="text-left bg-white border border-[#E4E7EC] hover:border-[#D0DBFB] rounded-xl p-3 sm:px-4 sm:py-3.5 shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40"
          >
            <div className="flex items-center justify-between gap-1.5 text-[11px] sm:text-xs text-[#667085]">
              <span className="truncate">Edited This Week</span>
              <Clock className="w-3.5 h-3.5 text-[#475467] shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-[#20242C] mt-1.5 tabular-nums">
              {loading ? '—' : recentlyEditedCount}
            </p>
          </button>

          <Link
            to="/shared"
            className="bg-white border border-[#E4E7EC] hover:border-[#D0DBFB] rounded-xl p-3 sm:px-4 sm:py-3.5 shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40"
          >
            <div className="flex items-center justify-between gap-1.5 text-[11px] sm:text-xs text-[#667085]">
              <span className="truncate">Shared Documents</span>
              <Users className="w-3.5 h-3.5 text-[#475467] shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-[#20242C] mt-1.5 tabular-nums">
              {loading ? '—' : sharedDocs.length}
            </p>
          </Link>

          <Link
            to="/files"
            className="bg-white border border-[#E4E7EC] hover:border-[#D0DBFB] rounded-xl p-3 sm:px-4 sm:py-3.5 shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40"
          >
            <div className="flex items-center justify-between gap-1.5 text-[11px] sm:text-xs text-[#667085]">
              <span className="truncate">Uploaded Files</span>
              <FolderOpen className="w-3.5 h-3.5 text-[#475467] shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-[#20242C] mt-1.5 tabular-nums">
              {loading ? '—' : attachments.length}
            </p>
          </Link>
        </section>

        {errorMsg && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-[#B42318]">
            {errorMsg}
          </div>
        )}

        {/* Main Workspace Split: Document List + Recent Activity */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 Columns: Search, Filters & Document List */}
          <div className="lg:col-span-8 space-y-4 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#98A2B3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by document title or content..."
                  className="w-full pl-10 pr-4 py-2.5 sm:py-2 text-base sm:text-sm bg-white border border-[#E4E7EC] rounded-lg text-[#20242C] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#356AE6]/15 focus:border-[#356AE6] transition-all"
                />
              </div>

              <div className="inline-flex items-center gap-1 p-1 bg-[#EEF0F4] rounded-lg self-start sm:self-auto max-w-full overflow-x-auto no-scrollbar shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                    activeTab === 'all'
                      ? 'bg-white text-[#20242C] shadow-2xs'
                      : 'text-[#667085] hover:text-[#20242C]'
                  }`}
                >
                  All ({documents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('recent')}
                  className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    activeTab === 'recent'
                      ? 'bg-white text-[#20242C] shadow-2xs'
                      : 'text-[#667085] hover:text-[#20242C]'
                  }`}
                >
                  Recently Edited
                </button>
              </div>
            </div>

            {loading ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((row) => (
                  <div
                    key={row}
                    className="bg-white border border-[#E4E7EC] rounded-xl p-4 flex items-center justify-between gap-4 animate-pulse"
                  >
                    <div className="flex items-center gap-3.5 flex-1">
                      <div className="w-10 h-12 rounded-lg bg-[#F2F4F7] shrink-0" />
                      <div className="space-y-2 flex-1">
                        <div className="h-4 bg-[#EAECF0] rounded w-1/3" />
                        <div className="h-3 bg-[#F2F4F7] rounded w-2/3" />
                      </div>
                    </div>
                    <div className="h-8 w-16 bg-[#F2F4F7] rounded-md" />
                  </div>
                ))}
              </div>
            ) : filteredDocuments.length === 0 ? (
              <div className="bg-white border border-[#E4E7EC] rounded-xl px-6 py-14 text-center shadow-2xs">
                {/* Minimal CSS Document Sheet Illustration */}
                <div className="relative w-14 h-16 mx-auto mb-5" aria-hidden="true">
                  <div className="absolute inset-0 translate-x-1.5 translate-y-1.5 rounded-lg bg-[#EEF2FF] border border-[#DCE5FD]" />
                  <div className="relative w-full h-full rounded-lg bg-white border border-[#D0D5DD] p-2.5 flex flex-col justify-between shadow-2xs">
                    <div className="space-y-1.5">
                      <div className="h-1.5 w-6 rounded-full bg-[#356AE6]" />
                      <div className="h-1 w-full rounded-full bg-[#E4E7EC]" />
                      <div className="h-1 w-4/5 rounded-full bg-[#E4E7EC]" />
                      <div className="h-1 w-3/5 rounded-full bg-[#F2F4F7]" />
                    </div>
                    <div className="h-1 w-5 rounded-full bg-[#EAECF0] self-end" />
                  </div>
                </div>

                <h2 className="text-base font-semibold text-[#20242C]">
                  {searchQuery ? 'No matching documents found' : 'Create your first document'}
                </h2>
                <p className="text-sm text-[#667085] mt-1.5 max-w-sm mx-auto leading-relaxed">
                  {searchQuery
                    ? `Nothing matched "${searchQuery}". Try another keyword or clear your search.`
                    : 'Draft proposals, engineering notes, and shared briefs with live autosave and role-based access.'}
                </p>
                {!searchQuery && (
                  <button
                    type="button"
                    onClick={handleCreateDocument}
                    disabled={creating}
                    className="mt-6 inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Create Your First Document
                  </button>
                )}
              </div>
            ) : (
              <div ref={menuContainerRef} className="space-y-2.5">
                {filteredDocuments.map((docItem) => {
                  const isMenuOpen = openMenuId === docItem.id;
                  return (
                    <div
                      key={docItem.id}
                      className="group bg-white border border-[#E4E7EC] hover:border-[#C7D4FA] rounded-xl px-3.5 sm:px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 shadow-2xs hover:shadow-sm transition-all duration-150"
                    >
                      <Link
                        to={`/documents/${docItem.id}`}
                        className="min-w-0 flex-1 flex items-start gap-3 sm:gap-3.5 focus-visible:outline-none"
                      >
                        {/* Layered Mini Document Thumbnail */}
                        <div
                          className="w-9 h-11 sm:w-10 sm:h-12 rounded-lg bg-[#FAFBFD] border border-[#E4E7EC] group-hover:border-[#D0DBFB] p-2 flex flex-col justify-between shrink-0 transition-colors"
                          aria-hidden="true"
                        >
                          <div className="space-y-1">
                            <div className="h-1 w-4 rounded-full bg-[#356AE6]/80" />
                            <div className="h-1 w-full rounded-full bg-[#E4E7EC]" />
                            <div className="h-1 w-3/4 rounded-full bg-[#EAECF0]" />
                          </div>
                          <div className="h-1 w-2.5 rounded-full bg-[#EAECF0] self-end" />
                        </div>

                        <div className="min-w-0 flex-1">
                          <h2 className="text-[15px] font-semibold text-[#20242C] group-hover:text-[#356AE6] truncate transition-colors">
                            {docItem.title}
                          </h2>
                          <p className="text-[13px] text-[#667085] mt-0.5 line-clamp-1">
                            {docItem.plainTextExcerpt || 'Blank document — open to begin writing'}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#667085] mt-2 tabular-nums">
                            <span>Owner: {docItem.ownerName}</span>
                            <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 text-[#98A2B3]" />
                              Edited {formatRelativeTime(docItem.updatedAt)}
                            </span>
                            <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                            <span>{docItem.wordCount} words</span>
                            <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                            <span className="inline-flex items-center gap-1">
                              {docItem.shareLinkEnabled ? (
                                <>
                                  <Globe className="w-3 h-3 text-[#356AE6]" />
                                  Link active ({docItem.shareLinkRole})
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3 h-3 text-[#98A2B3]" />
                                  Private
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      </Link>

                      <div className="flex items-center justify-between sm:justify-end gap-2 pt-2.5 border-t border-[#F2F4F7] sm:border-t-0 sm:pt-0 shrink-0 relative">
                        <Link
                          to={`/documents/${docItem.id}`}
                          className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#E4E7EC] hover:bg-[#F8F9FB] hover:border-[#D0D5DD] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40"
                        >
                          Open
                        </Link>

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenMenuId(isMenuOpen ? null : docItem.id)}
                            aria-expanded={isMenuOpen}
                            aria-haspopup="menu"
                            title="Document actions"
                            aria-label={`More actions for ${docItem.title}`}
                            className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 text-[#667085] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>

                          {isMenuOpen && (
                            <div
                              className="animate-docspace-in absolute right-0 mt-1.5 w-44 max-w-[calc(100vw-2rem)] bg-white border border-[#E4E7EC] rounded-xl shadow-lg py-1 z-30"
                              role="menu"
                            >
                              <Link
                                to={`/documents/${docItem.id}`}
                                onClick={() => setOpenMenuId(null)}
                                className="flex items-center gap-2 px-3 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] transition-colors"
                                role="menuitem"
                              >
                                <ExternalLink className="w-3.5 h-3.5 text-[#667085]" />
                                Open document
                              </Link>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setRenameTarget(docItem);
                                  setRenameValue(docItem.title);
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] transition-colors text-left"
                                role="menuitem"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-[#667085]" />
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicate(docItem)}
                                className="w-full flex items-center gap-2 px-3 py-2.5 sm:py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] transition-colors text-left"
                                role="menuitem"
                              >
                                <Copy className="w-3.5 h-3.5 text-[#667085]" />
                                Duplicate
                              </button>
                              <div className="my-1 border-t border-[#EAECF0]" />
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setDeleteTarget(docItem);
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2.5 sm:py-2 text-xs font-medium text-[#B42318] hover:bg-red-50/70 transition-colors text-left"
                                role="menuitem"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right 4 Columns: Refined Real Activity Feed */}
          <aside className="lg:col-span-4 bg-white border border-[#E4E7EC] rounded-xl shadow-2xs overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#EAECF0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#356AE6]" />
                <h2 className="text-sm font-semibold text-[#20242C]">Recent Activity</h2>
              </div>
            </div>

            {loading ? (
              <div className="p-4 space-y-3 animate-pulse">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="space-y-1.5">
                    <div className="h-3.5 bg-[#EAECF0] rounded w-3/4" />
                    <div className="h-3 bg-[#F2F4F7] rounded w-1/2" />
                  </div>
                ))}
              </div>
            ) : recentActivity.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-xs font-medium text-[#344054]">No workspace activity yet</p>
                <p className="text-xs text-[#667085] mt-1 leading-relaxed">
                  Edits, shared documents, and uploaded files will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EAECF0]">
                {recentActivity.map((item) => (
                  <Link
                    key={item.id}
                    to={item.to}
                    className="px-4 py-3 flex items-start gap-3 hover:bg-[#FAFBFD] transition-colors"
                  >
                    <div className="w-7 h-7 rounded-md bg-[#F4F6FA] border border-[#EAECF0] text-[#475467] flex items-center justify-center shrink-0 mt-0.5">
                      {item.kind === 'doc' && <FileText className="w-3.5 h-3.5 text-[#356AE6]" />}
                      {item.kind === 'shared' && <Users className="w-3.5 h-3.5 text-[#356AE6]" />}
                      {item.kind === 'file' && <Paperclip className="w-3.5 h-3.5 text-[#475467]" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#20242C] truncate">{item.title}</p>
                      <p className="text-[11px] text-[#667085] truncate mt-0.5">
                        {item.subtitle} · <span className="tabular-nums">{item.timeLabel}</span>
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Rename Modal (Bottom Sheet on Mobile) */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#101828]/35 backdrop-blur-[1px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmRename}
            className="animate-docspace-sheet w-full sm:max-w-md bg-white border border-[#E4E7EC] rounded-t-2xl sm:rounded-xl shadow-xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6"
          >
            <h2 className="text-base font-semibold text-[#20242C] mb-1">Rename document</h2>
            <p className="text-xs text-[#667085] mb-4">
              Update the title shown across your dashboard and shared collaborators.
            </p>
            <input
              type="text"
              required
              maxLength={200}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full px-3 py-2.5 sm:py-2 text-base sm:text-sm bg-white border border-[#D0D5DD] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#356AE6]/15 focus:border-[#356AE6] mb-5"
              autoFocus
            />
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                disabled={renaming}
                className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 px-4 py-2 text-xs font-medium text-[#344054] bg-white border border-[#E4E7EC] hover:bg-[#F8F9FB] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renaming}
                className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 px-4 py-2 text-xs font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg disabled:opacity-50"
              >
                {renaming ? 'Saving...' : 'Save Title'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete document?"
        description={`"${deleteTarget?.title || ''}" will be permanently deleted and collaborators will lose access. This cannot be undone.`}
        confirmLabel="Delete Document"
        destructive
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </AppLayout>
  );
}
