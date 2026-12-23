import {
  ClipboardCheck,
  Clock3,
  Copy,
  Download,
  FileText,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { InterviewDetail } from '../../api/history';
import {
  isAgentReportExportAction,
  isAgentResumeEditAction,
  isAgentResumeImportAction,
  isAgentScheduleAction,
  type AgentAction,
  type AgentTrainingTask,
  type AgentTrainingTaskStatus,
} from '../../types/agent';
import {
  agentActionResultClass,
  formatAgentActionEffect,
  formatAgentActionStatus,
  formatDate,
  type ScheduleDraftForm,
} from '../../pages/agentFormatters';

interface AgentActionsViewProps {
  interview: InterviewDetail | null;
  actions: AgentAction[];
  actionsLoading: boolean;
  actionNotice: string;
  actionBusyId: string | null;
  actionFeedback: Record<string, string>;
  editingActionId: string | null;
  editingActionContent: string;
  scheduleDraftForm: ScheduleDraftForm | null;
  trainingTasks: AgentTrainingTask[];
  trainingTasksLoading: boolean;
  trainingTaskBusyId: string | null;
  onChangeScheduleDraft: (updater: (current: ScheduleDraftForm | null) => ScheduleDraftForm | null) => void;
  onSaveScheduleAction: () => void;
  onChangeEditingActionContent: (value: string) => void;
  onStartEditAction: (action: AgentAction) => void;
  onCancelEditAction: () => void;
  onSaveEditedAction: (actionId: string) => void;
  onConfirmAction: (actionId: string) => void;
  onCancelAction: (actionId: string) => void;
  onRetryAction: (actionId: string) => void;
  onCopyAction: (action: AgentAction) => void;
  onDownloadAction: (action: AgentAction) => void;
  onStartFollowUpInterview: (action: AgentAction) => void;
  onDownloadInterviewReport: (action: AgentAction) => void;
  onOpenResumeEditor: () => void;
  onOpenSchedulePage: () => void;
  onStartTrainingTask: (task: AgentTrainingTask) => void;
  onUpdateTrainingTask: (task: AgentTrainingTask, status: AgentTrainingTaskStatus) => void;
}

export default function AgentActionsView({
  interview,
  actions,
  actionsLoading,
  actionNotice,
  actionBusyId,
  actionFeedback,
  editingActionId,
  editingActionContent,
  scheduleDraftForm,
  trainingTasks,
  trainingTasksLoading,
  trainingTaskBusyId,
  onChangeScheduleDraft,
  onSaveScheduleAction,
  onChangeEditingActionContent,
  onStartEditAction,
  onCancelEditAction,
  onSaveEditedAction,
  onConfirmAction,
  onCancelAction,
  onRetryAction,
  onCopyAction,
  onDownloadAction,
  onStartFollowUpInterview,
  onDownloadInterviewReport,
  onOpenResumeEditor,
  onOpenSchedulePage,
  onStartTrainingTask,
  onUpdateTrainingTask,
}: AgentActionsViewProps) {
  return (
    <>
      <div className="mt-4 rounded-xl border border-primary-100 bg-primary-50/60 p-3 dark:border-primary-900/60 dark:bg-primary-900/15" aria-label="Agent 动作草稿">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-primary-800 dark:text-primary-200">可执行动作草稿</p>
            <p className="mt-1 text-[11px] text-primary-700/80 dark:text-primary-300/80">先预览，确认后才保存；不会覆盖原始面试报告或简历。</p>
          </div>
          {actionsLoading ? <Loader2 className="h-4 w-4 animate-spin text-primary-500" /> : null}
        </div>
        {actionNotice ? <p className="mt-2 text-xs text-primary-700 dark:text-primary-300">{actionNotice}</p> : null}
        {scheduleDraftForm ? (
          <div className="mt-3 rounded-xl border border-primary-200 bg-primary-50/70 p-3 dark:border-primary-800 dark:bg-primary-900/20" aria-label="面试日程草稿表单">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-primary-800 dark:text-primary-200">安排面试日程</p>
                <p className="mt-1 text-[11px] text-primary-700/80 dark:text-primary-300/80">先填写并生成预览，确认后才会写入面试日程。</p>
              </div>
              <button
                type="button"
                onClick={() => onChangeScheduleDraft(() => null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/70 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                aria-label="关闭面试日程表单"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="text-[11px] text-slate-500 dark:text-slate-300">
                公司或面试主题
                <input
                  value={scheduleDraftForm.companyName}
                  onChange={(event) => onChangeScheduleDraft((current) => current ? { ...current, companyName: event.target.value } : current)}
                  maxLength={255}
                  className="dark-input mt-1 w-full rounded-lg px-3 py-2 text-xs outline-none"
                />
              </label>
              <label className="text-[11px] text-slate-500 dark:text-slate-300">
                面试岗位
                <input
                  value={scheduleDraftForm.position}
                  onChange={(event) => onChangeScheduleDraft((current) => current ? { ...current, position: event.target.value } : current)}
                  maxLength={255}
                  className="dark-input mt-1 w-full rounded-lg px-3 py-2 text-xs outline-none"
                />
              </label>
              <label className="text-[11px] text-slate-500 dark:text-slate-300">
                面试时间
                <input
                  type="datetime-local"
                  value={scheduleDraftForm.interviewTime}
                  onChange={(event) => onChangeScheduleDraft((current) => current ? { ...current, interviewTime: event.target.value } : current)}
                  className="dark-input mt-1 w-full rounded-lg px-3 py-2 text-xs outline-none"
                />
                <span className="mt-1 block text-[10px] text-slate-400 dark:text-slate-500">
                  时区：{scheduleDraftForm.timeZone === 'Asia/Shanghai' ? '北京时间（Asia/Shanghai）' : scheduleDraftForm.timeZone || '北京时间（Asia/Shanghai）'}
                </span>
              </label>
              <label className="text-[11px] text-slate-500 dark:text-slate-300">
                备注
                <textarea
                  value={scheduleDraftForm.notes}
                  onChange={(event) => onChangeScheduleDraft((current) => current ? { ...current, notes: event.target.value } : current)}
                  maxLength={2000}
                  rows={2}
                  className="dark-input mt-1 w-full resize-y rounded-lg px-3 py-2 text-xs leading-5 outline-none"
                />
              </label>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => onChangeScheduleDraft(() => null)} className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs">
                取消
              </button>
              <button
                type="button"
                onClick={onSaveScheduleAction}
                className="btn-primary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
              >
                <Clock3 className="h-3.5 w-3.5" />
                生成待确认日程
              </button>
            </div>
          </div>
        ) : null}
        {!actionsLoading && actions.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">暂无动作草稿。可从 Agent 回答生成训练计划、长期记忆、面试名称或面试日程。</p>
        ) : null}
        {actions.length > 0 ? (
          <div className="mt-3 space-y-3">
            {actions.slice(0, 5).map((action) => (
              <div key={action.actionId} className="rounded-xl border border-white/80 bg-white/80 p-3 dark:border-slate-700 dark:bg-slate-800/80">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ClipboardCheck className="h-4 w-4 text-primary-500" />
                    <span className="text-xs font-semibold dark-text">{action.title}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500 dark:bg-slate-700 dark:text-slate-300">
                      {formatAgentActionStatus(action.status)}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">{formatDate(action.createdAt)}</span>
                </div>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{action.previewText}</p>
                <details className="mt-2" open={editingActionId === action.actionId || undefined}>
                  <summary className="cursor-pointer text-xs font-medium text-primary-600 dark:text-primary-300">查看草稿内容</summary>
                  {editingActionId === action.actionId ? (
                    <div className="mt-2 space-y-2">
                      <textarea
                        value={editingActionContent}
                        onChange={(event) => onChangeEditingActionContent(event.target.value)}
                        maxLength={action.toolId === 'agent.memory.save' ? 160 : action.toolId === 'interview.title.rename' ? 120 : isAgentScheduleAction(action) ? 4000 : 12000}
                        rows={8}
                        className="dark-input w-full resize-y rounded-lg px-3 py-2 text-xs leading-6 outline-none"
                        aria-label={`编辑${action.title}`}
                      />
                      <div className="flex justify-end gap-2">
                        <button onClick={onCancelEditAction} className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs">取消</button>
                        <button
                          onClick={() => onSaveEditedAction(action.actionId)}
                          disabled={!editingActionContent.trim()}
                          className="btn-primary rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                        >
                          保存修改
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-6 text-slate-600 dark:bg-slate-900/70 dark:text-slate-300">
                      {action.draftContent}
                    </div>
                  )}
                </details>
                {action.resultSummary ? <p className={`mt-2 text-xs ${agentActionResultClass(action.status)}`}>{action.resultSummary}</p> : null}
                {action.resultResourceId ? (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    结果：{formatAgentActionEffect(action.resultEffect)} · {action.resultResourceType || '资源'} #{action.resultResourceId}
                  </p>
                ) : null}
                {action.status === 'SUCCEEDED'
                  && (action.toolId === 'practice.questions.draft' || action.toolId === 'interview.plan.draft') ? (
                  <button
                    type="button"
                    onClick={() => onStartFollowUpInterview(action)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary-50 px-2.5 py-1.5 text-xs font-medium text-primary-700 hover:bg-primary-100 dark:bg-primary-900/30 dark:text-primary-300 dark:hover:bg-primary-900/50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {action.toolId === 'interview.plan.draft' ? '按计划开始面试' : '开始专项练习'}
                  </button>
                ) : null}
                {action.status === 'SUCCEEDED' && isAgentReportExportAction(action) ? (
                  <button
                    type="button"
                    onClick={() => onDownloadInterviewReport(action)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary-50 px-2.5 py-1.5 text-xs font-medium text-primary-700 hover:bg-primary-100 dark:bg-primary-900/30 dark:text-primary-300 dark:hover:bg-primary-900/50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载面试报告 PDF
                  </button>
                ) : null}
                {action.status === 'SUCCEEDED' && isAgentResumeEditAction(action) && interview?.resumeId ? (
                  <button
                    onClick={onOpenResumeEditor}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-2.5 py-1.5 text-xs text-emerald-700 transition-colors hover:border-emerald-400 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-900/20"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    打开简历编辑
                  </button>
                ) : null}
                {action.status === 'SUCCEEDED' && isAgentScheduleAction(action) ? (
                  <button
                    type="button"
                    onClick={onOpenSchedulePage}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-2.5 py-1.5 text-xs text-emerald-700 transition-colors hover:border-emerald-400 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-900/20"
                  >
                    <Clock3 className="h-3.5 w-3.5" />
                    打开面试日程
                  </button>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => onCopyAction(action)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 transition-colors hover:border-primary-300 hover:text-primary-600 dark:border-slate-600 dark:text-slate-300 dark:hover:text-primary-300"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制草稿
                  </button>
                  <button
                    onClick={() => onDownloadAction(action)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 transition-colors hover:border-primary-300 hover:text-primary-600 dark:border-slate-600 dark:text-slate-300 dark:hover:text-primary-300"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载 Markdown
                  </button>
                  {action.status === 'PROPOSED' && editingActionId !== action.actionId
                    && action.toolId !== 'interview.schedule.cancel'
                    && action.toolId !== 'interview.schedule.update'
                    && !isAgentResumeImportAction(action) ? (
                    <button
                      onClick={() => onStartEditAction(action)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 transition-colors hover:border-primary-300 hover:text-primary-600 dark:border-slate-600 dark:text-slate-300 dark:hover:text-primary-300"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {action.toolId === 'interview.title.rename' ? '编辑名称' : action.toolId === 'agent.memory.save' ? '编辑记忆' : isAgentScheduleAction(action) ? '编辑日程' : '编辑草稿'}
                    </button>
                  ) : null}
                  {actionFeedback[action.actionId] ? (
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-300">
                      {actionFeedback[action.actionId]}
                    </span>
                  ) : null}
                </div>
                {action.status === 'PROPOSED' ? (
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      disabled={actionBusyId !== null}
                      onClick={() => onCancelAction(action.actionId)}
                      className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {actionBusyId === action.actionId ? '处理中...' : '取消'}
                    </button>
                    <button
                      disabled={actionBusyId !== null}
                      onClick={() => onConfirmAction(action.actionId)}
                      className="btn-primary rounded-lg px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {actionBusyId === action.actionId
                        ? '处理中...'
                        : action.toolId === 'interview.title.rename' ? '确认应用名称'
                          : action.toolId === 'agent.memory.save' ? '确认保存记忆'
                            : action.toolId === 'training.task.create' ? '确认创建任务'
                              : isAgentReportExportAction(action) ? '确认导出报告'
                                : isAgentResumeEditAction(action) ? '确认保存简历版'
                                  : isAgentResumeImportAction(action) ? '确认导入简历'
                                    : action.toolId === 'interview.schedule.cancel' ? '确认取消面试'
                                      : action.toolId === 'interview.schedule.update' ? '确认修改面试'
                                        : isAgentScheduleAction(action) ? '确认创建日程'
                                          : '确认保存草稿'}
                    </button>
                  </div>
                ) : action.status === 'FAILED' ? (
                  <div className="mt-3 flex justify-end">
                    <button
                      disabled={actionBusyId !== null}
                      onClick={() => onRetryAction(action.actionId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 px-2.5 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-800 dark:text-amber-300 dark:hover:bg-amber-900/20"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {actionBusyId === action.actionId ? '重试中...' : '重试动作'}
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-white/70 p-3 dark:border-slate-700 dark:bg-slate-800/60" aria-label="Agent 训练任务">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold dark-text">训练任务</p>
            <p className="mt-1 text-[11px] dark-text-muted">确认 Agent 动作后，任务会进入这里；完成状态由你手动推进。</p>
          </div>
          {trainingTasksLoading ? <Loader2 className="h-4 w-4 animate-spin text-primary-500" /> : null}
        </div>
        {!trainingTasksLoading && trainingTasks.length === 0 ? (
          <p className="mt-3 text-xs dark-text-muted">暂无训练任务。可以从任意一条 Agent 回答创建。</p>
        ) : null}
        {trainingTasks.length > 0 ? (
          <div className="mt-3 space-y-2">
            {trainingTasks.slice(0, 8).map((task) => (
              <div key={task.taskId} className="rounded-lg border border-slate-100 bg-slate-50/80 p-3 dark:border-slate-700 dark:bg-slate-900/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium dark-text">{task.title}</p>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-5 dark-text-muted">{task.description}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                    {task.status === 'TODO' ? '待开始' : task.status === 'IN_PROGRESS' ? '进行中' : task.status === 'COMPLETED' ? '已完成' : '已取消'}
                  </span>
                </div>
                {task.status === 'TODO' ? (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={trainingTaskBusyId !== null}
                      onClick={() => onStartTrainingTask(task)}
                      className="btn-primary rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                    >
                      {trainingTaskBusyId === task.taskId ? '准备中...' : '开始专项面试'}
                    </button>
                    <button
                      type="button"
                      disabled={trainingTaskBusyId !== null}
                      onClick={() => onUpdateTrainingTask(task, 'CANCELLED')}
                      className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                    >
                      取消
                    </button>
                  </div>
                ) : task.status === 'IN_PROGRESS' ? (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={trainingTaskBusyId !== null}
                      onClick={() => onStartTrainingTask(task)}
                      className="btn-primary rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                    >
                      继续专项面试
                    </button>
                    <button
                      type="button"
                      disabled={trainingTaskBusyId !== null}
                      onClick={() => onUpdateTrainingTask(task, 'COMPLETED')}
                      className="btn-primary rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                    >
                      标记完成
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
}
