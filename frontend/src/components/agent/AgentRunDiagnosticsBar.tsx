import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock3,
  Cpu,
  Layers,
  Loader2,
  Square,
  XCircle,
} from 'lucide-react';
import type { AgentLoopTraceItem, AgentRunUsage, AgentSource } from '../../types/agent';
import {
  formatDurationMillis,
  promptPrefixLabel,
  type AgentStep,
  type RunStatus,
} from '../../pages/agentFormatters';

interface AgentRunDiagnosticsBarProps {
  runStatus: RunStatus;
  steps: AgentStep[];
  loopPlan: string;
  loopTrace: AgentLoopTraceItem[];
  sources: AgentSource[];
  runUsage: AgentRunUsage | null;
  onCancel: () => void;
}

export default function AgentRunDiagnosticsBar({
  runStatus,
  steps,
  loopPlan,
  loopTrace,
  sources,
  runUsage,
  onCancel,
}: AgentRunDiagnosticsBarProps) {
  const [expanded, setExpanded] = useState(false);

  const hasActivity = runStatus !== 'idle'
    || loopTrace.length > 0
    || sources.length > 0
    || runUsage !== null
    || steps.some((step) => step.status !== 'pending');

  if (!hasActivity) {
    return null;
  }

  const activeStep = steps.find((step) => step.status === 'running')
    || steps.find((step) => step.status === 'waiting')
    || [...steps].reverse().find((step) => step.status === 'completed' || step.status === 'failed');

  const statusTone = runStatus === 'running'
    ? 'border-primary-200 bg-primary-50/70 text-primary-800 dark:border-primary-800 dark:bg-primary-900/25 dark:text-primary-200'
    : runStatus === 'waiting'
      ? 'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-800 dark:bg-amber-900/25 dark:text-amber-200'
      : runStatus === 'error'
        ? 'border-rose-200 bg-rose-50/70 text-rose-800 dark:border-rose-800 dark:bg-rose-900/25 dark:text-rose-200'
        : 'border-slate-200 bg-slate-50/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200';

  return (
    <div className={`mb-3 rounded-xl border transition-colors ${statusTone}`} aria-label="Agent 运行状态与诊断">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={expanded}
        >
          {runStatus === 'running' ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary-500" />
          ) : runStatus === 'waiting' ? (
            <Clock3 className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          ) : runStatus === 'error' ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          )}
          <span className="truncate font-medium">
            {runStatus === 'running'
              ? `执行中 · ${activeStep?.title || '处理请求'}`
              : runStatus === 'waiting'
                ? '等待确认或补充信息'
                : runStatus === 'error'
                  ? '本次运行异常'
                  : runStatus === 'cancelled'
                    ? '已取消运行'
                    : '已完成本轮推理'}
          </span>
          <span className="hidden items-center gap-2 text-[11px] opacity-80 sm:inline-flex">
            {loopTrace.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2 py-0.5 dark:bg-slate-900/50">
                <Layers className="h-3 w-3" />
                {loopTrace.length} 步轨迹
              </span>
            ) : null}
            {sources.length > 0 ? (
              <span className="rounded-full bg-white/70 px-2 py-0.5 dark:bg-slate-900/50">
                {sources.length} 份来源
              </span>
            ) : null}
            {runUsage ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2 py-0.5 dark:bg-slate-900/50">
                <Cpu className="h-3 w-3" />
                {runUsage.totalTokens.toLocaleString()} tok
              </span>
            ) : null}
          </span>
          <ChevronDown
            className={`ml-auto h-3.5 w-3.5 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>

        {runStatus === 'running' ? (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-white/90 px-2.5 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900/70 dark:text-rose-300 dark:hover:bg-rose-900/40"
          >
            <Square className="h-3 w-3 fill-current" />
            停止生成
          </button>
        ) : null}
      </div>

      {expanded ? (
        <div className="space-y-3 border-t border-black/5 px-3 py-3 text-xs dark:border-white/10">
          <div className="flex flex-wrap gap-1.5">
            {steps.map((step) => (
              <span
                key={step.id}
                title={step.description}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] ${
                  step.status === 'completed'
                    ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : step.status === 'running'
                      ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/50 dark:text-primary-200'
                      : step.status === 'failed'
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
                        : 'bg-white/70 text-slate-500 dark:bg-slate-900/50 dark:text-slate-400'
                }`}
              >
                {step.status === 'completed' ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : step.status === 'running' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : step.status === 'failed' ? (
                  <XCircle className="h-3 w-3" />
                ) : (
                  <Circle className="h-3 w-3" />
                )}
                {step.title}
              </span>
            ))}
          </div>

          {loopPlan ? (
            <div className="rounded-lg bg-white/70 px-3 py-2 dark:bg-slate-900/50">
              <p className="font-semibold opacity-90">执行计划</p>
              <p className="mt-1 whitespace-pre-line text-[11px] leading-5 opacity-80">{loopPlan}</p>
            </div>
          ) : null}

          {loopTrace.length > 0 ? (
            <div className="space-y-1.5" aria-label="Agent Loop 轨迹">
              <p className="font-semibold opacity-90">Loop 工具轨迹（{loopTrace.length} 步）</p>
              {loopTrace.map((item) => (
                <div
                  key={item.iteration}
                  className="rounded-lg bg-white/70 px-2.5 py-2 text-[11px] dark:bg-slate-900/50"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">第 {item.iteration} 步</span>
                    <span className={item.status === 'completed' ? 'text-emerald-600 dark:text-emerald-300' : item.status === 'running' ? 'text-primary-600 dark:text-primary-300' : 'text-rose-600 dark:text-rose-300'}>
                      {item.status === 'completed' ? '已完成' : item.status === 'running' ? '执行中' : '异常'}
                    </span>
                    {item.durationMillis > 0 ? <span className="opacity-70">{formatDurationMillis(item.durationMillis)}</span> : null}
                  </div>
                  {item.action ? <p className="mt-1 opacity-85 break-words">动作：{item.action}</p> : null}
                  {item.observation ? <p className="mt-0.5 opacity-75 break-words">观察：{item.observation}</p> : null}
                  {item.failureReason ? <p className="mt-0.5 text-rose-600 dark:text-rose-300 break-words">原因：{item.failureReason}</p> : null}
                </div>
              ))}
            </div>
          ) : null}

          {sources.length > 0 ? (
            <div>
              <p className="mb-1.5 font-semibold opacity-90">本次参考来源</p>
              <div className="flex flex-wrap gap-1.5">
                {sources.map((source) => (
                  <span
                    key={`${source.kind}-${source.reference}`}
                    className="rounded-full bg-white/80 px-2.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-900/60 dark:text-slate-300"
                  >
                    {source.reference} · {source.title}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {runUsage ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] opacity-80">
              <span>模型：{[runUsage.provider, runUsage.model].filter(Boolean).join(' · ') || '默认'}</span>
              <span>Token：{runUsage.totalTokens.toLocaleString()}（入 {runUsage.promptTokens.toLocaleString()} / 出 {runUsage.completionTokens.toLocaleString()}）</span>
              <span>调用：{runUsage.modelCalls} 次</span>
              {runUsage.durationMillis > 0 ? <span>耗时：{(runUsage.durationMillis / 1000).toFixed(1)}s</span> : null}
              {promptPrefixLabel(runUsage.promptVersion, runUsage.promptFingerprint) ? (
                <span>策略：{promptPrefixLabel(runUsage.promptVersion, runUsage.promptFingerprint)}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
