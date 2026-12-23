import { Link } from 'react-router-dom';
import { Activity, RotateCcw } from 'lucide-react';
import type { AgentAuditEvent, AgentUsageRun, AgentUsageSummary } from '../../types/agent';
import {
  ALL_USAGE_SOURCES,
  agentSessionHref,
  formatAuditAction,
  formatAuditResult,
  formatDate,
  formatDurationMillis,
  formatRunStatus,
  promptPrefixLabel,
  runStatusClass,
} from '../../pages/agentFormatters';

interface AgentUsageViewProps {
  usageSourceFilter: string;
  usageSourceOptions: Array<[string, string]>;
  onChangeUsageSourceFilter: (value: string) => void;
  usageSummary: AgentUsageSummary | null;
  usageSummaryLoading: boolean;
  usageSummaryNotice: string;
  onRefreshUsageSummary: () => void;
  usageRuns: AgentUsageRun[];
  filteredUsageRuns: AgentUsageRun[];
  usageRunsLoading: boolean;
  usageRunsNotice: string;
  onRefreshUsageRuns: () => void;
  auditEvents: AgentAuditEvent[];
  filteredAuditEvents: AgentAuditEvent[];
  auditLoading: boolean;
  auditNotice: string;
  onRefreshAuditEvents: () => void;
}

export default function AgentUsageView({
  usageSourceFilter,
  usageSourceOptions,
  onChangeUsageSourceFilter,
  usageSummary,
  usageSummaryLoading,
  usageSummaryNotice,
  onRefreshUsageSummary,
  usageRuns,
  filteredUsageRuns,
  usageRunsLoading,
  usageRunsNotice,
  onRefreshUsageRuns,
  auditEvents,
  filteredAuditEvents,
  auditLoading,
  auditNotice,
  onRefreshAuditEvents,
}: AgentUsageViewProps) {
  return (
    <>
      <section className="dark-card px-5 py-4" aria-label="Agent 累计用量">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold dark-text">累计用量</h2>
              <span className="text-[11px] rounded-full bg-slate-100 px-2 py-0.5 text-slate-500 dark:bg-slate-700 dark:text-slate-300">
                当前账号
              </span>
            </div>
            <p className="text-xs dark-text-muted mt-1">统计已记录的 Agent 运行，覆盖当前账号下的多个面试和对话。</p>
          </div>
          <button
            onClick={onRefreshUsageSummary}
            disabled={usageSummaryLoading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs disabled:opacity-50"
            aria-label="刷新 Agent 累计用量"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${usageSummaryLoading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="agent-usage-source-filter" className="dark-text-muted">查看来源</label>
          <select
            id="agent-usage-source-filter"
            value={usageSourceFilter}
            onChange={(event) => onChangeUsageSourceFilter(event.target.value)}
            className="max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark-text"
            aria-label="筛选 Agent 来源会话"
          >
            <option value={ALL_USAGE_SOURCES}>全部面试与 Agent 会话</option>
            {usageSourceOptions.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
          {usageSourceFilter !== ALL_USAGE_SOURCES ? (
            <button type="button" onClick={() => onChangeUsageSourceFilter(ALL_USAGE_SOURCES)} className="text-primary-600 hover:underline dark:text-primary-300">
              清除筛选
            </button>
          ) : null}
        </div>
        {usageSummaryNotice ? (
          <p className="text-xs text-rose-500 dark:text-rose-300 mt-3">{usageSummaryNotice}</p>
        ) : usageSummaryLoading && !usageSummary ? (
          <p className="text-xs dark-text-muted mt-3">正在读取累计用量...</p>
        ) : usageSummary ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <span className="dark-text-muted">运行次数</span>
                <p className="mt-1 text-lg font-semibold dark-text">{usageSummary.runCount.toLocaleString()}</p>
                <p className="text-[11px] dark-text-muted mt-1">完成 {usageSummary.completedRunCount} 次</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <span className="dark-text-muted">累计 Token</span>
                <p className="mt-1 text-lg font-semibold dark-text">{usageSummary.totalTokens.toLocaleString()}</p>
                <p className="text-[11px] dark-text-muted mt-1">实际输入 {usageSummary.promptTokens.toLocaleString()} · 估算输入 {usageSummary.estimatedPromptTokens.toLocaleString()} · 输出 {usageSummary.completionTokens.toLocaleString()}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <span className="dark-text-muted">模型调用</span>
                <p className="mt-1 text-lg font-semibold dark-text">{usageSummary.modelCalls.toLocaleString()} 次</p>
                <p className="text-[11px] dark-text-muted mt-1">包含重试与降级调用</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <span className="dark-text-muted">累计耗时</span>
                <p className="mt-1 text-lg font-semibold dark-text">{formatDurationMillis(usageSummary.durationMillis)}</p>
                <p className="text-[11px] dark-text-muted mt-1">失败 {usageSummary.failedRunCount} · 取消 {usageSummary.cancelledRunCount}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] dark-text-muted">
              <span>累计费用：</span>
              {usageSummary.costs.length === 0 ? (
                <span>未配置单价</span>
              ) : usageSummary.costs.map((cost) => (
                <span key={`${cost.provider || 'unknown'}-${cost.currency || 'unknown'}`}>
                  {[cost.provider, cost.currency].filter(Boolean).join(' · ') || '未知价格组'} {cost.amount}
                </span>
              ))}
            </div>
          </>
        ) : null}
      </section>

      <section className="dark-card px-5 py-4" aria-label="Agent 运行明细">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold dark-text">按运行明细</h2>
              <span className="text-[11px] rounded-full bg-primary-50 px-2 py-0.5 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300">
                可定位到面试和 Agent 会话
              </span>
            </div>
            <p className="text-xs dark-text-muted mt-1">每一行对应一次 Agent 执行，不把重试和其他面试的消耗混在一起。</p>
          </div>
          <button
            onClick={onRefreshUsageRuns}
            disabled={usageRunsLoading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs disabled:opacity-50"
            aria-label="刷新 Agent 运行明细"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${usageRunsLoading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
        {usageRunsNotice ? (
          <p className="text-xs text-rose-500 dark:text-rose-300 mt-3">{usageRunsNotice}</p>
        ) : usageRunsLoading ? (
          <p className="text-xs dark-text-muted mt-3">正在读取运行明细...</p>
        ) : usageRuns.length === 0 ? (
          <p className="text-xs dark-text-muted mt-3">还没有可展示的 Agent 运行。完成一次复盘后，这里会显示它具体属于哪场面试。</p>
        ) : filteredUsageRuns.length === 0 ? (
          <p className="text-xs dark-text-muted mt-3">当前来源下暂无运行明细，请切换其他面试或 Agent 会话。</p>
        ) : (
          <div className="mt-3 space-y-2">
            <p className="text-[11px] dark-text-muted">显示 {filteredUsageRuns.length} / {usageRuns.length} 条运行记录</p>
            {filteredUsageRuns.map((run) => {
              const href = agentSessionHref(run.interviewSessionId, run.agentSessionId);
              return (
                <div key={run.runId} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {href ? (
                          <Link to={href} className="truncate text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
                            {run.interviewTitle || run.interviewSessionId}
                          </Link>
                        ) : <span className="text-sm font-semibold dark-text">{run.interviewTitle || '未关联面试'}</span>}
                        <span className={`text-xs font-medium ${runStatusClass(run.runStatus)}`}>{formatRunStatus(run.runStatus)}</span>
                      </div>
                      <p className="mt-1 text-xs dark-text-muted">
                        Agent 会话：{run.agentSessionTitle || run.agentSessionId || '未命名会话'}
                        {run.skillId ? ` · 方向：${run.skillId}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">{formatDate(run.runFinishedAt || run.createdAt)}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                    <div><span className="dark-text-muted">Token</span><p className="mt-1 font-semibold dark-text">{run.totalTokens.toLocaleString()}</p><p className="text-[11px] dark-text-muted">实际入 {run.promptTokens.toLocaleString()} · 估算入 {run.estimatedPromptTokens.toLocaleString()} · 出 {run.completionTokens.toLocaleString()}</p></div>
                    <div><span className="dark-text-muted">模型调用</span><p className="mt-1 font-semibold dark-text">{run.modelCalls} 次</p></div>
                    <div><span className="dark-text-muted">耗时</span><p className="mt-1 font-semibold dark-text">{formatDurationMillis(run.durationMillis)}</p></div>
                    <div><span className="dark-text-muted">模型</span><p className="mt-1 truncate font-semibold dark-text" title={run.model || undefined}>{run.model || run.provider || '默认模型'}</p></div>
                    <div><span className="dark-text-muted">费用</span><p className="mt-1 font-semibold dark-text">{run.cost == null ? '未计价' : `${run.currency || ''} ${run.cost}`.trim()}</p></div>
                  </div>
                  {promptPrefixLabel(run.promptVersion, run.promptFingerprint) ? (
                    <p className="mt-2 text-[11px] dark-text-muted" title="仅展示安全策略版本和截短指纹，不展示系统提示内容">
                      Prompt 安全策略：{promptPrefixLabel(run.promptVersion, run.promptFingerprint)}
                    </p>
                  ) : null}
                  {href ? <Link to={href} className="mt-3 inline-flex text-xs font-medium text-primary-600 hover:underline dark:text-primary-300">打开这场 Agent 对话</Link> : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="dark-card px-5 py-4" aria-label="Agent 最近活动">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-primary-500" />
            <h2 className="text-sm font-semibold dark-text">活动轨迹</h2>
            <span className="text-[11px] rounded-full bg-slate-100 px-2 py-0.5 text-slate-500 dark:bg-slate-700 dark:text-slate-300">
              可定位来源
            </span>
          </div>
          <button
            onClick={onRefreshAuditEvents}
            disabled={auditLoading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs disabled:opacity-50"
            aria-label="刷新 Agent 活动记录"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
        {auditNotice ? (
          <p className="text-xs text-rose-500 dark:text-rose-300 mt-3">{auditNotice}</p>
        ) : auditLoading ? (
          <p className="text-xs dark-text-muted mt-3">正在读取活动记录...</p>
        ) : auditEvents.length === 0 ? (
          <p className="text-xs dark-text-muted mt-3">暂无活动记录。</p>
        ) : filteredAuditEvents.length === 0 ? (
          <p className="text-xs dark-text-muted mt-3">当前来源下暂无活动记录。</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-700">
            <p className="px-0 py-2 text-[11px] dark-text-muted">显示最近 {Math.min(filteredAuditEvents.length, 12)} / {auditEvents.length} 条活动</p>
            {filteredAuditEvents.slice(0, 12).map((event, index) => {
              const href = agentSessionHref(event.interviewSessionId, event.agentSessionId);
              return (
                <div key={`${event.createdAt}-${event.action}-${index}`} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary-400 shrink-0" />
                      <span className="font-medium dark-text">{formatAuditAction(event.action)}</span>
                      <span className="dark-text-muted">{event.resourceType}</span>
                      {event.runId ? <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-700 dark:text-slate-300">Run {event.runId.slice(0, 8)}</span> : null}
                      {event.result ? <span className={event.result === 'success' || event.result === 'sanitized' ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}>{formatAuditResult(event.result)}</span> : null}
                    </div>
                    <p className="mt-1 truncate dark-text-muted">
                      面试：{event.interviewTitle || event.interviewSessionId || '未关联面试'}
                      {' · '}Agent 会话：{event.agentSessionTitle || event.agentSessionId || '未关联会话'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-[11px] text-slate-400">{formatDate(event.createdAt)}</span>
                    {href ? <Link to={href} className="font-medium text-primary-600 hover:underline dark:text-primary-300">打开</Link> : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
