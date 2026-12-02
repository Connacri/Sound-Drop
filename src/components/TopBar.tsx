import type { ActiveTab } from '../types/bot.ts';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onQuickTest: () => void;
}

export function TopBar({ activeTab, onSelectTab, onQuickTest }: TopBarProps) {
  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'extractor', label: 'Extracteur' },
    { id: 'simulator', label: 'Simulateur Bot' },
    { id: 'config', label: 'Configuration' },
  ];

  return (
    <header className="border-b border-[#E6E4DF] bg-white">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-4 sm:px-6">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('extractor');
          }}
          className="font-display text-lg font-bold tracking-tight text-[#161615] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#D43E00]"
        >
          SoundDrop Bot
        </a>

        <nav
          aria-label="Navigation principale"
          className="order-3 flex w-full items-center gap-6 border-t border-[#F0EEE9] pt-3 sm:order-2 sm:w-auto sm:border-t-0 sm:pt-0"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#D43E00] ${
                  isActive
                    ? 'text-[#161615] after:absolute after:right-0 after:bottom-0 after:left-0 after:h-0.5 after:bg-[#D43E00]'
                    : 'text-[#63605A] hover:text-[#161615]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="order-2 flex items-center shrink-0 sm:order-3">
          <button
            type="button"
            onClick={onQuickTest}
            className="min-h-[40px] rounded-lg bg-[#D43E00] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#B83600] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
          >
            Tester un morceau
          </button>
        </div>
      </div>
    </header>
  );
}
