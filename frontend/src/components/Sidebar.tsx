import {
  FileText,
  FolderArchive,
  GitCompareArrows,
  HelpCircle,
  Lock,
  LogOut,
  Settings,
  X,
} from 'lucide-react';
import type { CreditStatus, SessionInfo } from '../../../shared/types';

export type NavTab = 'workspace' | 'documents' | 'sync' | 'settings' | 'help';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  session: SessionInfo | null;
  creditsExhausted: boolean;
  creditStatus: CreditStatus;
  onToggleCredits: (exhausted: boolean) => void;
  documentCount: number;
  syncCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onReload?: () => void;
  onLogout: () => void;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: typeof FileText;
}> = [
  { id: 'workspace', label: 'Workspace', icon: FileText },
  { id: 'documents', label: 'Saved PRDs', icon: FolderArchive },
  { id: 'sync', label: 'Sync Ledger', icon: GitCompareArrows },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'help', label: 'Help', icon: HelpCircle },
];

function formatAmount(amount: number, currency?: string, unit?: string): string {
  if (currency) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return `${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;
    }
  }
  const formatted = amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return unit ? `${formatted} ${unit}` : formatted;
}

function getCreditTooltip(status: CreditStatus): string {
  if (status.source === 'provider' && status.remaining !== undefined) {
    const remainingText = formatAmount(status.remaining, status.currency, status.unit);
    if (status.total !== undefined && status.total > 0) {
      const totalText = formatAmount(status.total, status.currency, status.unit);
      const pct = status.percentRemaining ?? Math.round((status.remaining / status.total) * 100);
      return `Actual balance: ${remainingText} of ${totalText} (${pct}%)`;
    }
    return `Actual balance: ${remainingText}`;
  }
  return (
    status.message ??
    'Live credit balance is not exposed by the active model provider. Configure AI_CREDITS_BALANCE_URL to show live quota.'
  );
}

export function Sidebar({
  activeTab,
  onSelectTab,
  session,
  creditsExhausted,
  creditStatus,
  onToggleCredits,
  documentCount,
  syncCount,
  mobileOpen,
  onCloseMobile,
  onReload,
  onLogout,
}: SidebarProps) {
  const roleLabel = session
    ? session.user.role.charAt(0).toUpperCase() + session.user.role.slice(1)
    : 'User';
  const modeLabel = session?.deploymentMode === 'enterprise' ? 'Enterprise' : 'Personal';
  const liveBalanceTooltip = getCreditTooltip(creditStatus);
  const showDemoButton = creditStatus.demoMode;
  const hasLivePercent =
    !showDemoButton &&
    creditStatus.source === 'provider' &&
    creditStatus.percentRemaining !== undefined;

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex items-center justify-between px-5 h-14 border-b border-slate-200 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            if (onReload) {
              onReload();
            } else {
              window.location.assign(window.location.pathname);
            }
          }}
          aria-label="Reload Kinex"
          title="Reload Kinex"
          className="font-display text-lg font-bold tracking-tight text-slate-900 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0"
        >
          Kinex
        </a>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          const count = id === 'documents' ? documentCount : id === 'sync' ? syncCount : undefined;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                onSelectTab(id);
                onCloseMobile();
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </span>
              {count !== undefined && (
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Account summary & AI Credits */}
      <div className="border-t border-slate-200 p-4 space-y-3 bg-slate-50/70">
        {session && (
          <div className="flex items-center gap-2.5" title={session.user.email}>
            {session.user.avatarUrl ? (
              <img
                src={session.user.avatarUrl}
                alt={session.user.name}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold flex items-center justify-center shrink-0">
                {session.user.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part.charAt(0).toUpperCase())
                  .join('') || 'U'}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {session.user.name}
              </div>
              <div className="text-[11px] text-slate-500 truncate">{modeLabel}</div>
            </div>
          </div>
        )}

        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Role</span>
            <span className="text-xs font-semibold text-slate-900">{roleLabel}</span>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <span className="text-xs font-medium text-slate-600 flex items-center gap-1">
              {creditsExhausted && <Lock className="w-3.5 h-3.5 text-amber-700" />}
              AI credits
            </span>

            {showDemoButton ? (
              <button
                type="button"
                onClick={() => onToggleCredits(!creditsExhausted)}
                aria-pressed={creditsExhausted}
                className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  creditsExhausted
                    ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {creditsExhausted ? 'Exhausted (Locked)' : 'Available'}
              </button>
            ) : (
              <div className="relative group">
                <button
                  type="button"
                  title={liveBalanceTooltip}
                  aria-label={
                    hasLivePercent
                      ? `AI credits remaining: ${creditStatus.percentRemaining}%. ${liveBalanceTooltip}`
                      : `AI credits balance unavailable. ${liveBalanceTooltip}`
                  }
                  className={`px-2 py-1 text-[11px] font-mono tabular-nums font-medium rounded-md border whitespace-nowrap shrink-0 cursor-default ${
                    hasLivePercent
                      ? creditStatus.available
                        ? 'bg-white text-slate-800 border-slate-200'
                        : 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-white text-slate-500 border-slate-200'
                  }`}
                >
                  {hasLivePercent ? `${creditStatus.percentRemaining}%` : 'Unavailable'}
                </button>
                <div
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute bottom-full right-0 mb-2 w-56 rounded-md bg-slate-900 px-2.5 py-2 text-[11px] leading-snug text-slate-100 shadow-lg z-40"
                >
                  {liveBalanceTooltip}
                </div>
              </div>
            )}
          </div>

          <p className="text-[11px] leading-snug text-slate-500">
            Managed by {session?.deploymentMode === 'enterprise' ? 'your org' : 'provider'}. No credit balances stored in database.
          </p>

          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onLogout();
            }}
            className="w-full mt-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 hover:text-slate-900 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 h-full">{sidebarContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[85vw] h-full">{sidebarContent}</aside>
        </div>
      )}
    </>
  );
}
