import { Sparkles, ArrowUpRight } from 'lucide-react';
import {
  GENERAL_STARTER_PROMPTS,
  INTERVIEW_STARTER_PROMPTS,
  type QuickStarterPrompt,
} from '../../pages/agentFormatters';

interface AgentQuickStartersProps {
  generalMode: boolean;
  disabled?: boolean;
  onSelect: (starter: QuickStarterPrompt) => void;
}

export default function AgentQuickStarters({
  generalMode,
  disabled = false,
  onSelect,
}: AgentQuickStartersProps) {
  const starters = generalMode ? GENERAL_STARTER_PROMPTS : INTERVIEW_STARTER_PROMPTS;

  return (
    <div className="pt-2" aria-label="快捷提问入口">
      <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
        <Sparkles className="h-3.5 w-3.5 text-primary-500" />
        <span>{generalMode ? '快捷能力入口 · 点击一键填入' : '围绕本场面试快捷开始'}</span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {starters.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(item)}
            className="group flex flex-col items-start rounded-xl border border-slate-200/80 bg-white/80 p-3 text-left transition-all hover:border-primary-300 hover:bg-primary-50/40 hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-primary-600 dark:hover:bg-primary-900/20"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">
                {item.badge}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary-500" />
            </div>
            <p className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-100">{item.title}</p>
            <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{item.prompt}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
