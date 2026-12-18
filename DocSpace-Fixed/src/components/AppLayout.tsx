import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  ChevronsUpDown,
  FileText,
  FolderOpen,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface AppLayoutProps {
  pageTitle: string;
  primaryAction?: React.ReactNode;
  children: React.ReactNode;
}

export function AppLayout({ pageTitle, primaryAction, children }: AppLayoutProps) {
  const { user, profile, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('docspace_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  const displayName =
    profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'User';
  const initials =
    displayName
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'U';

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('docspace_sidebar_collapsed', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [accountMenuOpen]);

  // Lock background scroll cleanly while mobile drawer is open
  useEffect(() => {
    if (!mobileNavOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', onEsc);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onEsc);
    };
  }, [mobileNavOpen]);

  const handleLogout = async () => {
    setAccountMenuOpen(false);
    setMobileNavOpen(false);
    await logout();
    navigate('/login');
  };

  const navItems = [
    { to: '/dashboard', label: 'My Documents', icon: FileText },
    { to: '/shared', label: 'Shared with Me', icon: Users },
    { to: '/files', label: 'File Attachments', icon: FolderOpen },
    { to: '/settings', label: 'Account Settings', icon: Settings },
  ];

  const renderSidebar = (isMobileDrawer: boolean) => {
    const isCollapsed = !isMobileDrawer && collapsed;

    return (
      <div
        className={`flex flex-col h-full bg-[#FDFDFE] border-r border-[#E4E7EC] ${
          isMobileDrawer ? 'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]' : ''
        }`}
      >
        {/* Brand Header */}
        <div
          className={`h-14 flex items-center border-b border-[#EAECF0] shrink-0 ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <Link
            to="/dashboard"
            title="DocSpace"
            onClick={() => setMobileNavOpen(false)}
            className="flex items-center gap-2.5 text-[#20242C] font-display font-bold text-[15.5px] tracking-tight whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40 rounded-md"
          >
            <span className="w-7 h-7 rounded-lg bg-[#356AE6] text-white flex items-center justify-center shadow-2xs shrink-0">
              <svg className="w-4 h-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path
                  d="M5 3.5A1.5 1.5 0 0 1 6.5 2h4.879a1.5 1.5 0 0 1 1.06.44l2.622 2.62a1.5 1.5 0 0 1 .439 1.061V16.5A1.5 1.5 0 0 1 14 18H6.5A1.5 1.5 0 0 1 5 16.5v-13Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M8 9.5h4M8 12.5h4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            {!isCollapsed && <span>DocSpace</span>}
          </Link>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#667085] hover:text-[#20242C] rounded-lg"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            !isCollapsed && (
              <button
                type="button"
                onClick={toggleCollapse}
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
                className="p-1.5 text-[#98A2B3] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-md transition-colors"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )
          )}
        </div>

        {/* Expand Button when collapsed */}
        {isCollapsed && (
          <div className="pt-3 px-2 flex justify-center">
            <button
              type="button"
              onClick={toggleCollapse}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="p-2 text-[#667085] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-lg transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Primary Action */}
        <div className={isCollapsed ? 'p-2.5' : 'p-3.5'}>
          <Link
            to="/dashboard?new=1"
            onClick={() => setMobileNavOpen(false)}
            title="New Document"
            className={`inline-flex items-center justify-center gap-2 text-[13px] font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] active:bg-[#2249AD] rounded-lg shadow-2xs transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/50 ${
              isCollapsed ? 'w-10 h-10 p-0 mx-auto flex' : 'w-full min-h-[40px] px-3.5 py-2'
            }`}
          >
            <Plus className="w-4 h-4 shrink-0" />
            {!isCollapsed && <span>New Document</span>}
          </Link>
        </div>

        {/* Navigation Links */}
        <nav
          className={`flex-1 overflow-y-auto no-scrollbar space-y-1 ${isCollapsed ? 'px-2' : 'px-3'}`}
          aria-label="Workspace navigation"
        >
          {!isCollapsed && (
            <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-[#98A2B3]">
              Workspace
            </p>
          )}
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={isCollapsed ? item.label : undefined}
                onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `group flex items-center gap-2.5 rounded-lg text-[13.5px] font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40 ${
                    isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0'
                  } ${
                    isActive
                      ? 'bg-[#EEF2FF]/75 text-[#20242C] border border-[#DCE5FD]'
                      : 'text-[#475467] hover:text-[#20242C] hover:bg-[#F3F5F8] border border-transparent'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        isActive
                          ? 'text-[#356AE6]'
                          : 'text-[#667085] group-hover:text-[#20242C]'
                      }`}
                    />
                    {!isCollapsed && <span>{item.label}</span>}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom User Profile & Account Menu */}
        <div
          className={`border-t border-[#EAECF0] relative shrink-0 ${isCollapsed ? 'p-2' : 'p-3'}`}
          ref={!isMobileDrawer ? accountMenuRef : undefined}
        >
          {!isMobileDrawer && accountMenuOpen && (
            <div
              className={`animate-docspace-in absolute bottom-full mb-2 bg-white border border-[#E4E7EC] rounded-xl shadow-lg py-1.5 z-50 ${
                isCollapsed ? 'left-2 w-52' : 'left-3 right-3'
              }`}
              role="menu"
            >
              <div className="px-3 py-2 border-b border-[#EAECF0]">
                <p className="text-xs font-semibold text-[#20242C] truncate">{displayName}</p>
                <p className="text-[11px] text-[#667085] truncate">{user?.email || ''}</p>
              </div>
              <Link
                to="/settings"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setMobileNavOpen(false);
                }}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] hover:text-[#20242C] transition-colors"
                role="menuitem"
              >
                <Settings className="w-3.5 h-3.5 text-[#667085]" />
                Account Settings
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#B42318] hover:bg-red-50/70 transition-colors text-left"
                role="menuitem"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              if (isMobileDrawer) {
                setMobileNavOpen(false);
                navigate('/settings');
              } else {
                setAccountMenuOpen((prev) => !prev);
              }
            }}
            aria-expanded={!isMobileDrawer ? accountMenuOpen : undefined}
            aria-haspopup={!isMobileDrawer ? 'menu' : undefined}
            title={isCollapsed ? `${displayName} (${user?.email || ''})` : undefined}
            className={`w-full flex items-center gap-2.5 rounded-lg hover:bg-[#F3F5F8] transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40 ${
              isCollapsed ? 'justify-center p-1.5' : 'p-2'
            }`}
          >
            <div className="w-8 h-8 rounded-full bg-[#EEF2FF] border border-[#D9E2FF] text-[#356AE6] flex items-center justify-center text-xs font-semibold shrink-0">
              {initials}
            </div>
            {!isCollapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-[#20242C] truncate">{displayName}</p>
                  <p className="text-[11px] text-[#667085] truncate">{user?.email || ''}</p>
                </div>
                {!isMobileDrawer && <ChevronsUpDown className="w-3.5 h-3.5 text-[#98A2B3] shrink-0" />}
              </>
            )}
          </button>

          {!isCollapsed && (
            <button
              type="button"
              onClick={handleLogout}
              className="mt-1 w-full flex items-center gap-2 px-2.5 py-2 sm:py-1.5 text-xs font-medium text-[#667085] hover:text-[#20242C] hover:bg-[#F3F5F8] rounded-md transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-[#F8F9FB] text-[#20242C] flex w-full">
      {/* Desktop Collapsible Sidebar (adapts width for 1024px vs 1280px+) */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-dvh transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-56 xl:w-64'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile / Tablet Slide-Out Drawer */}
      <div
        className={`fixed inset-0 z-40 lg:hidden flex transition-opacity duration-200 ${
          mobileNavOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!mobileNavOpen}
      >
        <div
          className="fixed inset-0 bg-[#101828]/35 backdrop-blur-[1px]"
          onClick={() => setMobileNavOpen(false)}
        />
        <div
          className={`relative w-[272px] max-w-[84vw] h-dvh z-50 transition-transform duration-200 ease-out ${
            mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {renderSidebar(true)}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 pt-[env(safe-area-inset-top)] box-content bg-white/95 backdrop-blur-sm border-b border-[#E4E7EC] px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center -ml-1 text-[#475467] hover:text-[#20242C] hover:bg-[#F2F4F7] rounded-lg transition-colors"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-[13px] font-medium text-[#667085] truncate">{pageTitle}</span>
          </div>
          {primaryAction && <div className="shrink-0">{primaryAction}</div>}
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-5 sm:py-7 max-w-6xl w-full mx-auto pb-[max(2rem,env(safe-area-inset-bottom))]">
          {children}
        </main>
      </div>
    </div>
  );
}
