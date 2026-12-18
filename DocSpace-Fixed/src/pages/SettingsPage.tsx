import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, LogOut, Mail, RefreshCw, ShieldCheck, Sliders } from 'lucide-react';
import { AppLayout } from '../components/AppLayout';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { DISPLAY_NAME_MAX_LENGTH, getFriendlyErrorMessage } from '../lib/validation';

export function SettingsPage() {
  const {
    user,
    profile,
    logout,
    updateDisplayName,
    resendVerificationEmail,
    refreshUserState,
  } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(
    profile?.displayName || user?.displayName || ''
  );
  const [editorWidth, setEditorWidth] = useState<'standard' | 'wide'>(() => {
    try {
      return localStorage.getItem('docspace_editor_width') === 'wide' ? 'wide' : 'standard';
    } catch {
      return 'standard';
    }
  });
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [verifMessage, setVerifMessage] = useState('');

  useEffect(() => {
    setDisplayName(profile?.displayName || user?.displayName || '');
  }, [profile?.displayName, user?.displayName]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSaveFeedback('');
    setSaving(true);
    try {
      await updateDisplayName(displayName);
      setSaveFeedback('Profile details saved.');
      showToast('Profile updated', 'success');
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleEditorWidthChange = (nextWidth: 'standard' | 'wide') => {
    setEditorWidth(nextWidth);
    try {
      localStorage.setItem('docspace_editor_width', nextWidth);
      showToast(
        nextWidth === 'wide'
          ? 'Editor page width set to Wide'
          : 'Editor page width set to Standard',
        'info'
      );
    } catch {
      // Ignore storage quota issues
    }
  };

  const handleResendVerification = async () => {
    setVerifMessage('');
    setErrorMsg('');
    try {
      await resendVerificationEmail();
      setVerifMessage('Verification email sent. Check your inbox and click Refresh Status.');
      showToast('Verification email sent', 'info');
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const handleRefreshStatus = async () => {
    setVerifMessage('');
    await refreshUserState();
    showToast('Account status refreshed', 'info');
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <AppLayout pageTitle="Workspace / Account Settings">
      <div className="max-w-3xl space-y-5 sm:space-y-6">
        <div className="pb-3 border-b border-[#EAECF0]">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#20242C]">
            Account Settings
          </h1>
          <p className="text-xs sm:text-sm text-[#667085] mt-1 leading-relaxed">
            Manage your profile identity, editor preferences, and session security.
          </p>
        </div>

        {/* Profile Information */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 sm:p-6 shadow-2xs">
          <h2 className="text-base font-semibold text-[#20242C]">Profile information</h2>
          <p className="text-xs text-[#667085] mt-1 mb-5">
            Your display name appears to collaborators on shared documents and version snapshots.
          </p>

          {errorMsg && (
            <div className="mb-4 p-3 text-xs text-[#B42318] bg-red-50 border border-red-200 rounded-lg">
              {errorMsg}
            </div>
          )}
          {saveFeedback && (
            <div className="mb-4 p-3 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveFeedback}</span>
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="settings-name"
                  className="block text-xs font-medium text-[#344054] mb-1.5"
                >
                  Display name
                </label>
                <input
                  id="settings-name"
                  type="text"
                  required
                  maxLength={DISPLAY_NAME_MAX_LENGTH}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2.5 sm:py-2 text-base sm:text-sm bg-white border border-[#D0D5DD] rounded-lg text-[#20242C] focus:outline-none focus:ring-2 focus:ring-[#356AE6]/15 focus:border-[#356AE6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#344054] mb-1.5">
                  Account email
                </label>
                <input
                  type="text"
                  readOnly
                  value={user?.email || ''}
                  className="w-full px-3 py-2.5 sm:py-2 text-base sm:text-sm text-[#667085] bg-[#F8F9FB] border border-[#E4E7EC] rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">
                Account UID
              </label>
              <input
                type="text"
                readOnly
                value={user?.uid || ''}
                className="w-full px-3 py-2.5 sm:py-2 text-xs font-mono text-[#667085] bg-[#F8F9FB] border border-[#E4E7EC] rounded-lg"
              />
            </div>

            <div className="pt-1">
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[42px] sm:min-h-0 px-4 py-2 text-xs font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg shadow-2xs transition-colors disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>

        {/* User Preferences */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 sm:p-6 shadow-2xs">
          <div className="flex items-start gap-3 mb-4">
            <Sliders className="w-4 h-4 text-[#356AE6] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#20242C]">Editor preferences</h2>
              <p className="text-xs text-[#667085] mt-0.5">
                Choose the default paper width used in the document workspace.
              </p>
            </div>
          </div>
          <div className="flex sm:inline-flex items-center gap-1 p-1 bg-[#EEF0F4] rounded-lg w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleEditorWidthChange('standard')}
              className={`flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                editorWidth === 'standard'
                  ? 'bg-white text-[#20242C] shadow-2xs'
                  : 'text-[#667085] hover:text-[#20242C]'
              }`}
            >
              Standard (68ch)
            </button>
            <button
              type="button"
              onClick={() => handleEditorWidthChange('wide')}
              className={`flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                editorWidth === 'wide'
                  ? 'bg-white text-[#20242C] shadow-2xs'
                  : 'text-[#667085] hover:text-[#20242C]'
              }`}
            >
              Wide (84ch)
            </button>
          </div>
        </div>

        {/* Email Verification & Account Security */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 sm:p-6 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#356AE6] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-[#20242C]">
                  Email verification & access security
                </h2>
                <p className="text-xs text-[#667085] mt-1 leading-relaxed">
                  {user?.emailVerified
                    ? 'Your email address is verified. Document ownership and Firestore Security Rules isolate your private records.'
                    : 'Your email address is currently unverified. Verify your inbox link to confirm account ownership.'}
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-semibold shrink-0 pl-8 sm:pl-0 ${
                user?.emailVerified ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {user?.emailVerified ? 'Verified' : 'Unverified'}
            </span>
          </div>

          {!user?.emailVerified && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleResendVerification}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-[#F8F9FB] rounded-lg"
              >
                <Mail className="w-3.5 h-3.5" />
                Resend Verification Email
              </button>
              <button
                type="button"
                onClick={handleRefreshStatus}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-[#F8F9FB] rounded-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Status
              </button>
            </div>
          )}

          {verifMessage && <p className="text-xs text-[#356AE6]">{verifMessage}</p>}
        </div>

        {/* Account Management */}
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 sm:p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#20242C]">Account session</h2>
            <p className="text-xs text-[#667085] mt-0.5">
              Sign out of DocSpace on this browser while keeping all documents saved in the cloud.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[#344054] bg-white border border-[#D0D5DD] hover:bg-[#F8F9FB] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </AppLayout>
  );
}
