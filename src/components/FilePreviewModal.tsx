import React, { useEffect, useState } from 'react';
import { Download, File, FileText, Image as ImageIcon, Loader2, X } from 'lucide-react';
import {
  ALLOWED_FILE_MIMES,
  formatBytes,
  formatRelativeTime,
  getFriendlyErrorMessage,
} from '../lib/validation';
import { downloadAttachmentFile, fetchAttachmentBlob } from '../services/fileService';
import type { FileAttachment } from '../types/docspace';

interface FilePreviewModalProps {
  file: FileAttachment | null;
  onClose: () => void;
}

export function FilePreviewModal({ file, onClose }: FilePreviewModalProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!file) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [file, onClose]);

  useEffect(() => {
    if (!file) {
      setObjectUrl(null);
      setTextPreview(null);
      setLoadingPreview(false);
      setPreviewError('');
      return;
    }

    const isImage = file.mimeType.startsWith('image/');
    const isPdf = file.mimeType === 'application/pdf';
    const isText = file.mimeType === 'text/plain';

    if (!isImage && !isPdf && !isText) {
      setObjectUrl(null);
      setTextPreview(null);
      setLoadingPreview(false);
      setPreviewError('');
      return;
    }

    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    setLoadingPreview(true);
    setPreviewError('');
    setObjectUrl(null);
    setTextPreview(null);

    fetchAttachmentBlob(file, controller.signal)
      .then(async ({ blob }) => {
        if (controller.signal.aborted) return;
        if (isText) {
          const txt = await blob.text();
          if (!controller.signal.aborted) {
            setTextPreview(txt.slice(0, 100000));
          }
        } else {
          createdObjectUrl = URL.createObjectURL(blob);
          setObjectUrl(createdObjectUrl);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setPreviewError(getFriendlyErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingPreview(false);
        }
      });

    return () => {
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [file]);

  if (!file) return null;

  const isImage = file.mimeType.startsWith('image/');
  const isPdf = file.mimeType === 'application/pdf';
  const isText = file.mimeType === 'text/plain';
  const typeLabel = ALLOWED_FILE_MIMES[file.mimeType]?.label || 'FILE';

  const handleDownload = async () => {
    setDownloading(true);
    setPreviewError('');
    try {
      await downloadAttachmentFile(file);
    } catch (err) {
      setPreviewError(getFriendlyErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#101828]/45 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-preview-title"
      onClick={onClose}
    >
      <div
        className="animate-docspace-sheet w-full sm:max-w-3xl bg-white border border-[#E4E7EC] rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-3.5 border-b border-[#EAECF0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#F4F6FA] border border-[#EAECF0] text-[#356AE6] flex items-center justify-center shrink-0">
              {isImage ? (
                <ImageIcon className="w-4 h-4" />
              ) : isPdf || isText ? (
                <FileText className="w-4 h-4" />
              ) : (
                <File className="w-4 h-4 text-[#475467]" />
              )}
            </div>
            <div className="min-w-0">
              <h2 id="file-preview-title" className="text-sm font-semibold text-[#20242C] truncate">
                {file.fileName}
              </h2>
              <p className="text-[11px] text-[#667085] tabular-nums truncate">
                {typeLabel} · {formatBytes(file.fileSize)} · Uploaded{' '}
                {formatRelativeTime(file.createdAt)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#667085] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-lg transition-colors shrink-0"
            aria-label="Close file preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preview Surface */}
        <div className="p-4 sm:p-6 flex-1 overflow-y-auto no-scrollbar bg-[#F8F9FB] flex flex-col items-center justify-center min-h-[240px]">
          {loadingPreview ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#667085]">
              <Loader2 className="w-4 h-4 animate-spin text-[#356AE6]" />
              <span>Verifying access and loading file...</span>
            </div>
          ) : previewError ? (
            <div className="bg-white border border-red-200 rounded-xl p-6 text-center max-w-md w-full">
              <p className="text-xs text-[#B42318]">{previewError}</p>
            </div>
          ) : (
            <>
              {isImage && objectUrl && (
                <img
                  src={objectUrl}
                  alt={file.fileName}
                  className="max-w-full max-h-[58dvh] object-contain rounded-lg border border-[#E4E7EC] bg-white shadow-2xs"
                />
              )}

              {isPdf && objectUrl && (
                <div className="w-full space-y-2.5">
                  <iframe
                    src={objectUrl}
                    title={file.fileName}
                    className="w-full h-[54dvh] sm:h-[60dvh] rounded-lg border border-[#E4E7EC] bg-white"
                  />
                  <p className="text-[11px] text-[#667085] text-center">
                    If your browser does not render embedded PDFs inline, use Download below.
                  </p>
                </div>
              )}

              {isText && (
                <div className="w-full">
                  <pre className="w-full max-h-[58dvh] overflow-y-auto no-scrollbar p-4 bg-white border border-[#E4E7EC] rounded-lg text-xs font-mono text-[#20242C] whitespace-pre-wrap break-words leading-relaxed">
                    {textPreview || '(Empty text file)'}
                  </pre>
                </div>
              )}

              {!isImage && !isPdf && !isText && (
                <div className="bg-white border border-[#E4E7EC] rounded-xl p-6 sm:p-8 text-center max-w-md w-full space-y-3 shadow-2xs">
                  <div className="w-12 h-12 rounded-xl bg-[#F4F6FA] border border-[#E4E7EC] text-[#475467] flex items-center justify-center mx-auto">
                    <File className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#20242C] break-all">{file.fileName}</p>
                    <p className="text-xs text-[#667085] mt-1 tabular-nums">
                      {typeLabel} · {formatBytes(file.fileSize)} · Uploaded by {file.ownerName}
                    </p>
                  </div>
                  <p className="text-xs text-[#667085] leading-relaxed">
                    {typeLabel} files open cleanly via authenticated download for your device&apos;s document viewer.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 bg-white border-t border-[#EAECF0] flex items-center justify-between gap-3 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:pb-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] sm:min-h-0 px-4 py-2 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-[#F8F9FB] rounded-lg transition-colors"
          >
            Close
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={downloading}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? 'Downloading...' : 'Download File'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
