import React, { useEffect, useState } from 'react';
import { Check, Copy, Globe, Lock, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import {
  configureShareLink,
  inviteCollaboratorByEmail,
  listCollaborators,
  revokeCollaboratorAccess,
  updateCollaboratorRole,
} from '../services/docService';
import { copyTextToClipboard, getFriendlyErrorMessage } from '../lib/validation';
import type { CollaboratorRole, DocumentCollaborator, WorkspaceDocument } from '../types/docspace';

interface ShareModalProps {
  open: boolean;
  document: WorkspaceDocument;
  onClose: () => void;
  onDocumentSharingUpdated: (patch: {
    shareLinkEnabled: boolean;
    shareLinkRole: CollaboratorRole;
    shareToken: string;
  }) => void;
}

export function ShareModal({
  open,
  document,
  onClose,
  onDocumentSharingUpdated,
}: ShareModalProps) {
  const { showToast } = useToast();
  const [collaborators, setCollaborators] = useState<DocumentCollaborator[]>([]);
  const [loadingCollabs, setLoadingCollabs] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<CollaboratorRole>('viewer');
  const [submittingInvite, setSubmittingInvite] = useState(false);
  const [savingLink, setSavingLink] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setLoadingCollabs(true);
    listCollaborators(document.id)
      .then((list) => setCollaborators(list))
      .catch((err) => setErrorMsg(getFriendlyErrorMessage(err)))
      .finally(() => setLoadingCollabs(false));
  }, [open, document.id]);

  if (!open) return null;

  const shareUrl =
    document.shareLinkEnabled && document.shareToken
      ? `${window.location.origin}/documents/${document.id}?share=${document.shareToken}`
      : '';

  const getInitials = (name: string) =>
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'U';

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!inviteEmail.trim()) return;

    setSubmittingInvite(true);
    try {
      const added = await inviteCollaboratorByEmail({
        docId: document.id,
        docTitle: document.title,
        ownerId: document.ownerId,
        ownerName: document.ownerName,
        targetEmail: inviteEmail,
        role: inviteRole,
      });
      setCollaborators((prev) => {
        const filtered = prev.filter((c) => c.uid !== added.uid);
        return [added, ...filtered];
      });
      setInviteEmail('');
      showToast(`Invited ${added.displayName} as ${added.role}`, 'success');
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmittingInvite(false);
    }
  };

  const handleRoleChange = async (targetUid: string, nextRole: CollaboratorRole) => {
    setErrorMsg('');
    try {
      await updateCollaboratorRole({
        docId: document.id,
        docTitle: document.title,
        ownerId: document.ownerId,
        ownerName: document.ownerName,
        targetUid,
        role: nextRole,
      });
      setCollaborators((prev) =>
        prev.map((c) => (c.uid === targetUid ? { ...c, role: nextRole } : c))
      );
      showToast(`Updated access to ${nextRole}`, 'success');
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const handleRevoke = async (targetUid: string, name: string) => {
    setErrorMsg('');
    try {
      await revokeCollaboratorAccess(document.id, targetUid);
      setCollaborators((prev) => prev.filter((c) => c.uid !== targetUid));
      showToast(`Revoked access for ${name}`, 'info');
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const handleToggleShareLink = async (enabled: boolean, role: CollaboratorRole) => {
    setErrorMsg('');
    setSavingLink(true);
    try {
      const updated = await configureShareLink({
        docId: document.id,
        ownerId: document.ownerId,
        ownerName: document.ownerName,
        enabled,
        role,
        existingToken: document.shareToken,
      });
      onDocumentSharingUpdated(updated);
      showToast(
        enabled ? `Shareable link enabled (${role})` : 'Shareable link disabled',
        'success'
      );
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSavingLink(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!shareUrl) return;
    const copied = await copyTextToClipboard(shareUrl);
    if (copied) {
      setCopiedLink(true);
      showToast('Share link copied to clipboard', 'success');
      setTimeout(() => setCopiedLink(false), 2000);
    } else {
      showToast('Select the link box below to copy manually', 'info');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#101828]/40 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="animate-docspace-sheet w-full sm:max-w-lg bg-white border border-[#E4E7EC] rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-[#EAECF0] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 id="share-modal-title" className="text-base font-semibold text-[#20242C] truncate">
              Share "{document.title}"
            </h2>
            <p className="text-xs text-[#667085] mt-0.5">
              Control collaborator permissions and link-based access.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#667085] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-lg transition-colors shrink-0"
            aria-label="Close share dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-6 flex-1 overflow-y-auto no-scrollbar pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6">
          {errorMsg && (
            <div className="p-3 text-xs text-[#B42318] bg-red-50 border border-red-200 rounded-lg leading-relaxed">
              {errorMsg}
            </div>
          )}

          {/* Invite by Email */}
          <form onSubmit={handleInvite} className="space-y-2">
            <label htmlFor="invite-email-input" className="block text-xs font-medium text-[#344054]">
              Invite collaborators by email
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="invite-email-input"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="flex-1 min-w-0 px-3 py-2.5 sm:py-2 text-base sm:text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#20242C] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#356AE6]/15 focus:border-[#356AE6]"
              />
              <div className="flex items-center gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as CollaboratorRole)}
                  className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 px-3 py-2 text-base sm:text-xs font-medium bg-white border border-[#D0D5DD] rounded-lg text-[#20242C] focus:outline-none focus:border-[#356AE6]"
                  aria-label="Invite role"
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                </select>
                <button
                  type="submit"
                  disabled={submittingInvite}
                  className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {submittingInvite ? 'Inviting...' : 'Invite'}
                </button>
              </div>
            </div>
          </form>

          {/* Current Access List */}
          <div className="space-y-2">
            <h3 className="text-xs font-medium text-[#344054]">People with access</h3>
            <div className="border border-[#E4E7EC] rounded-xl divide-y divide-[#EAECF0] overflow-hidden">
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-[#F8F9FB]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-full bg-[#EEF2FF] text-[#356AE6] flex items-center justify-center text-[11px] font-semibold shrink-0">
                    {getInitials(document.ownerName)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#20242C] truncate">
                      {document.ownerName} (You)
                    </p>
                    <p className="text-[11px] text-[#667085]">Document owner</p>
                  </div>
                </div>
                <span className="text-xs font-medium text-[#475467] shrink-0">Owner</span>
              </div>

              {loadingCollabs ? (
                <div className="px-3.5 py-4 text-xs text-[#667085]">Loading collaborators...</div>
              ) : collaborators.length === 0 ? (
                <div className="px-3.5 py-4 text-xs text-[#667085]">
                  No collaborators invited yet.
                </div>
              ) : (
                collaborators.map((collab) => (
                  <div
                    key={collab.uid}
                    className="px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-7 h-7 rounded-full bg-[#F2F4F7] text-[#344054] flex items-center justify-center text-[11px] font-semibold shrink-0">
                        {getInitials(collab.displayName)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-[#20242C] truncate">
                          {collab.displayName}
                        </p>
                        <p className="text-[11px] text-[#667085] truncate">
                          {collab.email ||
                            (collab.viaShareToken ? 'Joined via share link' : 'Collaborator')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        value={collab.role}
                        onChange={(e) =>
                          handleRoleChange(collab.uid, e.target.value as CollaboratorRole)
                        }
                        aria-label={`Role for ${collab.displayName}`}
                        className="min-h-[36px] sm:min-h-0 px-2.5 py-1 text-base sm:text-xs font-medium bg-white border border-[#D0D5DD] rounded-md text-[#20242C] focus:outline-none focus:border-[#356AE6]"
                      >
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRevoke(collab.uid, collab.displayName)}
                        title="Remove access"
                        aria-label={`Remove access for ${collab.displayName}`}
                        className="min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 text-[#667085] hover:text-[#B42318] hover:bg-red-50 rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* General Access / Shareable Link */}
          <div className="pt-4 border-t border-[#EAECF0] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                    document.shareLinkEnabled
                      ? 'bg-[#EEF2FF] border-[#D0DBFB] text-[#356AE6]'
                      : 'bg-[#F8F9FB] border-[#E4E7EC] text-[#667085]'
                  }`}
                >
                  {document.shareLinkEnabled ? (
                    <Globe className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-[#20242C]">General link access</p>
                  <p className="text-xs text-[#667085]">
                    {document.shareLinkEnabled
                      ? 'Any signed-in user with the link can open this document.'
                      : 'Restricted — only invited people can open this document.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingLink}
                onClick={() =>
                  handleToggleShareLink(!document.shareLinkEnabled, document.shareLinkRole)
                }
                className={`w-full sm:w-auto min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  document.shareLinkEnabled
                    ? 'bg-white text-[#344054] border-[#D0D5DD] hover:bg-[#F8F9FB]'
                    : 'bg-[#356AE6] text-white border-[#356AE6] hover:bg-[#2957C8]'
                }`}
              >
                {savingLink
                  ? 'Updating...'
                  : document.shareLinkEnabled
                  ? 'Disable Link'
                  : 'Enable Link'}
              </button>
            </div>

            {document.shareLinkEnabled && (
              <div className="p-3.5 bg-[#F8F9FB] border border-[#EAECF0] rounded-xl space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <select
                    value={document.shareLinkRole}
                    disabled={savingLink}
                    onChange={(e) =>
                      handleToggleShareLink(true, e.target.value as CollaboratorRole)
                    }
                    className="w-full sm:w-auto min-h-[40px] sm:min-h-0 px-3 py-1.5 text-base sm:text-xs font-medium bg-white border border-[#D0D5DD] rounded-lg text-[#20242C] focus:outline-none focus:border-[#356AE6]"
                    aria-label="Share link role"
                  >
                    <option value="viewer">Anyone with link: Viewer (read-only)</option>
                    <option value="editor">Anyone with link: Editor (can edit)</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="w-full sm:w-auto min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#20242C] bg-white border border-[#D0D5DD] hover:bg-[#F2F4F7] rounded-lg transition-colors whitespace-nowrap"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </>
                    )}
                  </button>
                </div>
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                  className="w-full px-3 py-2 sm:py-1.5 text-xs font-mono text-[#475467] bg-white border border-[#E4E7EC] rounded-md"
                />
              </div>
            )}

            <div className="flex items-start sm:items-center gap-2 text-[11px] text-[#667085] pt-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#356AE6] shrink-0 mt-0.5 sm:mt-0" />
              <span>
                Roles are enforced by Firestore Security Rules and backend verification on every
                read and save.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
