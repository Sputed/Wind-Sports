import type { User } from 'firebase/auth';

export type NavTab = 'stage' | 'studio' | 'vault' | 'premium';

interface TopBarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: User | null;
  isBroadcaster: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string }[] = [
  { id: 'stage', label: 'Live Air' },
  { id: 'studio', label: 'Broadcast Desk' },
  { id: 'vault', label: 'Channel Guide' },
  { id: 'premium', label: 'Premium Key' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  user,
  isBroadcaster,
  onSignIn,
  onSignOut,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#0B0D11]/95 backdrop-blur-md border-b border-white/8">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('stage')}
          className="font-display text-lg font-bold tracking-tight text-[#F4F5F7] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          WIND SPORTS
        </button>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-[#F4F5F7]'
                    : 'text-[#9BA1AE] hover:text-[#F4F5F7]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-rose-500" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-2 text-xs font-medium text-[#F4F5F7] bg-[#1A1E28] hover:bg-[#232836] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer max-w-[210px] truncate"
              title={user.email ?? 'Signed in'}
            >
              {isBroadcaster
                ? 'onexavyp · Sign Out'
                : `${user.displayName?.split(' ')[0] || 'Viewer'} · Sign Out`}
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <div className="md:hidden border-t border-white/8 px-4 flex items-center gap-4 overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`py-2.5 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                isActive
                  ? 'text-[#F4F5F7] border-rose-500'
                  : 'text-[#9BA1AE] border-transparent'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </header>
  );
}
