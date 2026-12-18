import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Clock, ExternalLink, FileText, Link2, Users } from 'lucide-react';
import { AppLayout } from '../components/AppLayout';
import { useAuth } from '../contexts/AuthContext';
import { formatRelativeTime, getFriendlyErrorMessage } from '../lib/validation';
import { listSharedWithMe } from '../services/docService';
import type { UserShareEntry } from '../types/docspace';

export function SharedDocumentsPage() {
  const { user, authReady } = useAuth();
  const navigate = useNavigate();

  const [sharedDocs, setSharedDocs] = useState<UserShareEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [linkInput, setLinkInput] = useState('');
  const [linkError, setLinkError] = useState('');

  const loadShared = useCallback(async () => {
    if (!authReady || !user) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const list = await listSharedWithMe(user.uid);
      setSharedDocs(list);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [authReady, user]);

  useEffect(() => {
    loadShared();
  }, [loadShared]);

  const handleOpenShareLink = (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError('');
    const raw = linkInput.trim();
    if (!raw) return;

    try {
      const parsed = raw.startsWith('http')
        ? new URL(raw)
        : new URL(
            raw.startsWith('/') ? `${window.location.origin}${raw}` : `${window.location.origin}/${raw}`
          );
      const match = parsed.pathname.match(/\/documents\/([a-zA-Z0-9_-]+)/);
      const token = parsed.searchParams.get('share');
      if (!match) {
        setLinkError('Enter a valid DocSpace share URL (e.g. /documents/doc_...?share=...).');
        return;
      }
      navigate(`/documents/${match[1]}${token ? `?share=${encodeURIComponent(token)}` : ''}`);
    } catch {
      setLinkError('Invalid URL format. Paste the full shareable document link.');
    }
  };

  return (
    <AppLayout pageTitle="Workspace / Shared with Me">
      <div className="space-y-5 sm:space-y-6">
        <div className="pb-3 border-b border-[#EAECF0]">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#20242C]">
            Shared with Me
          </h1>
          <p className="text-xs sm:text-sm text-[#667085] mt-1 leading-relaxed">
            Documents teammates have shared with your account or via a shareable workspace link.
          </p>
        </div>

        {/* Paste Share Link Bar */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 sm:p-5 shadow-2xs">
          <h2 className="text-sm font-semibold text-[#20242C]">Open via shareable link</h2>
          <p className="text-xs text-[#667085] mt-0.5 mb-3.5">
            Paste a DocSpace document URL shared with you to verify permissions and open it.
          </p>
          <form onSubmit={handleOpenShareLink} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Link2 className="w-4 h-4 text-[#98A2B3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="https://.../documents/doc_123?share=..."
                className="w-full pl-10 pr-3.5 py-2.5 sm:py-2 text-base sm:text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#20242C] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#356AE6]/15 focus:border-[#356AE6]"
              />
            </div>
            <button
              type="submit"
              className="w-full sm:w-auto min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs transition-colors whitespace-nowrap"
            >
              Open Link
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </form>
          {linkError && <p className="text-xs text-[#B42318] mt-2">{linkError}</p>}
        </div>

        {errorMsg && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="bg-white border border-[#E4E7EC] rounded-xl divide-y divide-[#EAECF0]">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-4 sm:p-5 animate-pulse flex justify-between items-center gap-3">
                <div className="flex items-center gap-3.5 flex-1 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#F2F4F7] shrink-0" />
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="h-4 bg-[#EAECF0] rounded w-2/3" />
                    <div className="h-3 bg-[#F2F4F7] rounded w-1/2" />
                  </div>
                </div>
                <div className="h-8 w-20 bg-[#F2F4F7] rounded-md shrink-0" />
              </div>
            ))}
          </div>
        ) : sharedDocs.length === 0 ? (
          <div className="bg-white border border-[#E4E7EC] rounded-xl px-6 py-14 text-center">
            <div className="w-12 h-12 rounded-xl bg-[#F4F6FA] border border-[#E4E7EC] text-[#356AE6] flex items-center justify-center mx-auto mb-4">
              <Users className="w-5 h-5" />
            </div>
            <h2 className="text-base font-semibold text-[#20242C]">No shared documents yet</h2>
            <p className="text-sm text-[#667085] mt-1.5 max-w-md mx-auto leading-relaxed">
              Documents where a teammate invites you as a Viewer or Editor will appear here.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-[#E4E7EC] rounded-xl divide-y divide-[#EAECF0] shadow-2xs">
            {sharedDocs.map((entry) => (
              <div
                key={entry.docId}
                className="group px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 hover:bg-[#FAFBFD] transition-colors duration-150"
              >
                <Link
                  to={`/documents/${entry.docId}`}
                  className="min-w-0 flex-1 flex items-start gap-3 sm:gap-3.5"
                >
                  <div className="w-9 h-9 rounded-lg bg-[#F4F6FA] border border-[#EAECF0] text-[#356AE6] flex items-center justify-center shrink-0 mt-0.5">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[15px] font-semibold text-[#20242C] group-hover:text-[#356AE6] transition-colors truncate">
                      {entry.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#667085] mt-1.5 tabular-nums">
                      <span>Shared by {entry.ownerName}</span>
                      <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                      <span
                        className={
                          entry.role === 'editor'
                            ? 'text-[#356AE6] font-medium'
                            : 'text-[#475467] font-medium'
                        }
                      >
                        {entry.role === 'editor' ? 'Editor (can edit)' : 'Viewer (read-only)'}
                      </span>
                      <span aria-hidden="true" className="text-[#D0D5DD]">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#98A2B3]" />
                        {formatRelativeTime(entry.updatedAt)}
                      </span>
                    </div>
                  </div>
                </Link>

                <Link
                  to={`/documents/${entry.docId}`}
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#E4E7EC] hover:bg-[#F8F9FB] hover:border-[#D0D5DD] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Open Document
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
