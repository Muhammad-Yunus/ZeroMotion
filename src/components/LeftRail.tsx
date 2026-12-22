import {
  HomeRegular,
  HomeFilled,
  SlideLayoutRegular,
  SlideLayoutFilled,
  ImageMultipleRegular,
  ImageMultipleFilled,
  MusicNote2Regular,
  MusicNote2Filled,
  ColorRegular,
  ColorFilled,
  HistoryRegular,
  HistoryFilled,
  SettingsRegular,
  SettingsFilled,
  QuestionRegular,
} from '@fluentui/react-icons';
import type { NavSection } from '../types/studio';

interface LeftRailProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  onOpenHelp: () => void;
}

const ITEMS: Array<{
  id: NavSection;
  label: string;
  Icon: typeof HomeRegular;
  ActiveIcon: typeof HomeFilled;
}> = [
  { id: 'home', label: 'Projects', Icon: HomeRegular, ActiveIcon: HomeFilled },
  { id: 'storyboard', label: 'Storyboard', Icon: SlideLayoutRegular, ActiveIcon: SlideLayoutFilled },
  { id: 'assets', label: 'Media Assets', Icon: ImageMultipleRegular, ActiveIcon: ImageMultipleFilled },
  { id: 'audio', label: 'Audio & Beat Sync', Icon: MusicNote2Regular, ActiveIcon: MusicNote2Filled },
  { id: 'brand', label: 'Brand Kit', Icon: ColorRegular, ActiveIcon: ColorFilled },
  { id: 'exports', label: 'Export History', Icon: HistoryRegular, ActiveIcon: HistoryFilled },
  { id: 'settings', label: 'Settings', Icon: SettingsRegular, ActiveIcon: SettingsFilled },
];

export function LeftRail({ active, onSelect, onOpenHelp }: LeftRailProps) {
  return (
    <aside className="flex flex-col items-center justify-between gap-3 shrink-0 w-13 py-1">
      <nav
        aria-label="Studio Navigation"
        className="zm-panel rounded-[26px] p-1.5 flex flex-col items-center gap-1.5"
      >
        {ITEMS.map(({ id, label, Icon, ActiveIcon }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(id)}
              className={`w-9.5 h-9.5 rounded-2xl flex items-center justify-center transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-purple-500 ${
                isActive
                  ? 'bg-gradient-to-br from-pink-500/18 to-purple-500/20 text-purple-600 dark:text-pink-300 shadow-[inset_0_0_0_1px_rgba(168,85,247,0.3)]'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-700/40 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {isActive ? <ActiveIcon className="w-[19px] h-[19px]" /> : <Icon className="w-[19px] h-[19px]" />}
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        title="Help & Shortcuts"
        aria-label="Help & Shortcuts"
        onClick={onOpenHelp}
        className="zm-panel w-11 h-11 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-purple-600 dark:hover:text-pink-300 transition-colors cursor-pointer"
      >
        <QuestionRegular className="w-5 h-5" />
      </button>
    </aside>
  );
}
