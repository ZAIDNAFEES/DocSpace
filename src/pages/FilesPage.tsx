import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Download,
  ExternalLink,
  Eye,
  File,
  FileText,
  Image as ImageIcon,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { AppLayout } from '../components/AppLayout';
import { ConfirmModal } from '../components/ConfirmModal';
import { FilePreviewModal } from '../components/FilePreviewModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  ACCEPT_FILE_ATTRIBUTE,
  ALLOWED_FILE_MIMES,
  formatBytes,
  formatRelativeTime,
  getFriendlyErrorMessage,
} from '../lib/validation';
import { listOwnedDocuments } from '../services/docService';
import {
  deleteAttachment,
  downloadAttachmentFile,
  listUserAttachments,
  uploadAttachment,
} from '../services/fileService';
import type { FileAttachment, WorkspaceDocument } from '../types/docspace';

export function FilesPage() {
  const { user, profile, authReady } = useAuth();
  const { showToast } = useToast();
  const displayName =
    profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'User';

  const [files, setFiles] = useState<FileAttachment[]>([]);
  const [docs, setDocs] = useState<WorkspaceDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>('general');
  const [loading, setLoading] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadingName, setUploadingName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<FileAttachment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<FileAttachment | null>(null);

  const loadData = useCallback(async () => {
    if (!authReady || !user) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const [attList, docList] = await Promise.all([
        listUserAttachments(user.uid),
        listOwnedDocuments(user.uid),
      ]);
      setFiles(attList);
      setDocs(docList);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [authReady, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleUploadFile = async (file: File) => {
    if (!user) return;
    setErrorMsg('');
    setUploadProgress(0);
    setUploadingName(file.name);

    const linkedDoc = docs.find((d) => d.id === selectedDocId);
    try {
      const created = await uploadAttachment({
        file,
        ownerId: user.uid,
        ownerName: displayName,
        docId: linkedDoc ? linkedDoc.id : 'general',
        docTitle: linkedDoc ? linkedDoc.title : '',
        onProgress: (pct) => setUploadProgress(pct),
      });
      setFiles((prev) => [created, ...prev]);
      showToast(`Uploaded "${file.name}"`, 'success');
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setUploadProgress(null);
      setUploadingName('');
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleUploadFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleUploadFile(file);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg('');
    try {
      await deleteAttachment(deleteTarget);
      setFiles((prev) => prev.filter((f) => f.id !== deleteTarget.id));
      showToast(`Deleted "${deleteTarget.fileName}"`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleDownload = async (file: FileAttachment) => {
    setErrorMsg('');
    try {
      await downloadAttachmentFile(file);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const renderFileIcon = (mimeType: string) => {
    if (mimeType.startsWith('image/')) {
      return <ImageIcon className="w-4 h-4 text-[#356AE6] shrink-0" />;
    }
    if (mimeType === 'application/pdf' || mimeType === 'text/plain') {
      return <FileText className="w-4 h-4 text-[#475467] shrink-0" />;
    }
    return <File className="w-4 h-4 text-[#475467] shrink-0" />;
  };

  return (
    <AppLayout pageTitle="Workspace / File Attachments">
      <div className="space-y-5 sm:space-y-6">
        <div className="pb-3 border-b border-[#EAECF0]">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#20242C]">
            File Attachments
          </h1>
          <p className="text-xs sm:text-sm text-[#667085] mt-1 leading-relaxed">
            Upload, organize, and attach reference documents and media to your DocSpace files.
          </p>
        </div>

        {/* Upload Dropzone Card */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 sm:p-6 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#20242C]">Upload attachment</h2>
              <p className="text-xs text-[#667085] mt-0.5 leading-relaxed">
                Allowed formats: PDF, DOCX, TXT, PNG, JPEG, WEBP, GIF · Maximum size: 10 MB
              </p>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              <label htmlFor="doc-link-select" className="text-xs font-medium text-[#475467]">
                Destination:
              </label>
              <select
                id="doc-link-select"
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
                className="w-full sm:w-auto sm:max-w-[230px] px-3 py-2 sm:py-1.5 text-base sm:text-xs font-medium bg-white border border-[#D0D5DD] rounded-lg text-[#20242C] focus:outline-none focus:border-[#356AE6]"
              >
                <option value="general">Personal File Library</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-xl px-4 sm:px-6 py-7 sm:py-10 text-center transition-colors duration-150 ${
              dragActive
                ? 'border-[#356AE6] bg-[#EEF2FF]/50'
                : 'border-[#D0D5DD] bg-[#F8F9FB]/70 hover:border-[#98A2B3]'
            }`}
          >
            <div className="w-11 h-11 rounded-xl bg-white border border-[#E4E7EC] text-[#356AE6] flex items-center justify-center mx-auto mb-3 shadow-2xs">
              <UploadCloud className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-[#20242C]">
              Drag and drop a file here, or browse your device
            </p>
            <p className="text-xs text-[#667085] mt-1 mb-4">
              Verified against MIME type, file extension, and 10 MB size rules before upload
            </p>
            <label className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 text-[13px] font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs cursor-pointer transition-colors">
              <span>Choose File to Upload</span>
              <input
                type="file"
                accept={ACCEPT_FILE_ATTRIBUTE}
                disabled={uploadProgress !== null}
                onChange={handleFileInput}
                className="sr-only"
              />
            </label>
          </div>

          {uploadProgress !== null && (
            <div className="p-3.5 bg-[#F8F9FB] border border-[#EAECF0] rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs text-[#20242C] tabular-nums">
                <span className="truncate font-medium">Uploading {uploadingName}...</span>
                <span className="font-semibold text-[#356AE6]">{uploadProgress}%</span>
              </div>
              <div className="h-2 bg-[#E4E7EC] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#356AE6] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-xs text-[#B42318]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Uploaded Files List / Table */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl shadow-2xs overflow-hidden">
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#EAECF0] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#20242C] tabular-nums">
              Uploaded files ({files.length})
            </h2>
          </div>

          {loading ? (
            <div className="p-4 sm:p-6 space-y-3 animate-pulse">
              {[1, 2, 3].map((r) => (
                <div key={r} className="h-12 bg-[#F2F4F7] rounded-lg" />
              ))}
            </div>
          ) : files.length === 0 ? (
            <div className="p-8 sm:p-12 text-center text-sm text-[#667085]">
              No files uploaded yet. Upload a PDF, DOCX, TXT, or image above to store it here.
            </div>
          ) : (
            <>
              {/* Mobile & Small Tablet Cards */}
              <div className="md:hidden divide-y divide-[#EAECF0]">
                {files.map((file) => {
                  const typeLabel = ALLOWED_FILE_MIMES[file.mimeType]?.label || 'FILE';
                  return (
                    <div key={file.id} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-md bg-[#F4F6FA] border border-[#EAECF0] flex items-center justify-center shrink-0 mt-0.5">
                          {renderFileIcon(file.mimeType)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#20242C] truncate">
                            {file.fileName}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#667085] mt-1 tabular-nums">
                            <span className="font-mono text-[#475467]">{typeLabel}</span>
                            <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                            <span>{formatBytes(file.fileSize)}</span>
                            <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                            <span>{formatRelativeTime(file.createdAt)}</span>
                          </div>
                          <div className="mt-1.5 text-xs">
                            {file.docId !== 'general' ? (
                              <Link
                                to={`/documents/${file.docId}`}
                                className="inline-flex items-center gap-1 text-[#356AE6] hover:underline truncate max-w-full"
                              >
                                {file.docTitle || 'Open Document'}
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </Link>
                            ) : (
                              <span className="text-[#667085]">Personal Library</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPreviewTarget(file)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#356AE6] bg-[#EEF2FF] border border-[#D0DBFB] hover:bg-[#E0E7FF] rounded-lg transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownload(file)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#E4E7EC] hover:bg-[#F8F9FB] rounded-lg transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(file)}
                          title="Delete file"
                          aria-label={`Delete ${file.fileName}`}
                          className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center p-2 text-[#667085] hover:text-[#B42318] hover:bg-red-50 border border-[#E4E7EC] rounded-lg transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto no-scrollbar">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#EAECF0] bg-[#F8F9FB] text-xs font-medium text-[#667085]">
                      <th className="py-3 px-6">File Name</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4 text-right">Size</th>
                      <th className="py-3 px-4">Linked Document</th>
                      <th className="py-3 px-4">Upload Date</th>
                      <th className="py-3 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAECF0] text-sm">
                    {files.map((file) => {
                      const typeLabel = ALLOWED_FILE_MIMES[file.mimeType]?.label || 'FILE';
                      return (
                        <tr key={file.id} className="hover:bg-[#FAFBFD] transition-colors">
                          <td className="py-3.5 px-6">
                            <div className="flex items-center gap-2.5 max-w-xs">
                              <div className="w-7 h-7 rounded-md bg-[#F4F6FA] border border-[#EAECF0] flex items-center justify-center shrink-0">
                                {renderFileIcon(file.mimeType)}
                              </div>
                              <span className="font-medium text-[#20242C] truncate">
                                {file.fileName}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[#475467] font-mono">
                            {typeLabel}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[#475467] text-right tabular-nums whitespace-nowrap">
                            {formatBytes(file.fileSize)}
                          </td>
                          <td className="py-3.5 px-4 text-xs">
                            {file.docId !== 'general' ? (
                              <Link
                                to={`/documents/${file.docId}`}
                                className="inline-flex items-center gap-1 text-[#356AE6] hover:underline truncate max-w-[180px]"
                              >
                                {file.docTitle || 'Open Document'}
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </Link>
                            ) : (
                              <span className="text-[#667085]">Personal Library</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[#667085] tabular-nums whitespace-nowrap">
                            {formatRelativeTime(file.createdAt)}
                          </td>
                          <td className="py-3.5 px-6 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewTarget(file)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#356AE6] bg-[#EEF2FF] border border-[#D0DBFB] hover:bg-[#E0E7FF] rounded-md transition-colors whitespace-nowrap"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Preview
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownload(file)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#E4E7EC] hover:bg-[#F8F9FB] rounded-md transition-colors whitespace-nowrap"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Download
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(file)}
                                title="Delete file"
                                aria-label={`Delete ${file.fileName}`}
                                className="p-1.5 text-[#667085] hover:text-[#B42318] hover:bg-red-50 rounded-md transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete uploaded file?"
        description={`"${deleteTarget?.fileName || ''}" will be permanently removed from Firebase Storage and your attachments library.`}
        confirmLabel="Delete File"
        destructive
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <FilePreviewModal file={previewTarget} onClose={() => setPreviewTarget(null)} />
    </AppLayout>
  );
}
