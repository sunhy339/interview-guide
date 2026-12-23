import { Pencil, RotateCcw, Trash2 } from 'lucide-react';
import type { InterviewDetail } from '../../api/history';
import type { AgentMemoryItem, AgentMemoryResponse } from '../../types/agent';
import { formatDate, type RunStatus } from '../../pages/agentFormatters';

interface AgentMemoryViewProps {
  memory: AgentMemoryResponse | null;
  memoryLoading: boolean;
  memoryLoadError: string;
  runStatus: RunStatus;
  interview: InterviewDetail | null;
  effectiveMemoryCount: number;
  applicableMemoryItems: AgentMemoryItem[];
  scopedOutMemoryCount: number;
  editingMemoryId: string | null;
  editingMemoryContent: string;
  editingMemoryScope: string;
  onRefresh: () => void;
  onChangeEditingContent: (value: string) => void;
  onChangeEditingScope: (value: string) => void;
  onStartEdit: (item: AgentMemoryItem) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onDelete: (item: AgentMemoryItem) => void;
}

export default function AgentMemoryView({
  memory,
  memoryLoading,
  memoryLoadError,
  runStatus,
  interview,
  effectiveMemoryCount,
  applicableMemoryItems,
  scopedOutMemoryCount,
  editingMemoryId,
  editingMemoryContent,
  editingMemoryScope,
  onRefresh,
  onChangeEditingContent,
  onChangeEditingScope,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
}: AgentMemoryViewProps) {
  return (
    <section className="dark-card px-5 py-4" aria-label="Agent 长期记忆">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold dark-text">长期记忆</h2>
            <span className="text-[11px] rounded-full bg-slate-100 px-2 py-0.5 text-slate-500 dark:bg-slate-700 dark:text-slate-300">
              仅保存结构化摘要
            </span>
          </div>
          <p className="text-xs dark-text-muted mt-1">用于跨面试延续训练重点，当前面试报告始终优先。</p>
        </div>
        <button
          onClick={onRefresh}
          disabled={memoryLoading || runStatus === 'running'}
          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs disabled:opacity-50"
          aria-label="刷新长期记忆"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${memoryLoading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>
      {memoryLoading ? (
        <p className="text-xs dark-text-muted mt-3">正在读取记忆...</p>
      ) : memoryLoadError ? (
        <div className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-600 dark:border-rose-900/60 dark:bg-rose-900/20 dark:text-rose-300" role="alert">
          <div>
            <p className="font-medium">长期记忆暂时无法读取</p>
            <p className="mt-1 opacity-80">{memoryLoadError}</p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="shrink-0 font-medium text-primary-600 hover:underline dark:text-primary-300"
          >
            重试
          </button>
        </div>
      ) : memory ? (
        <div className="space-y-4 mt-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="font-semibold dark-text mb-1">最近方向</p>
              <p className="dark-text-muted break-words">{memory.lastSkillId || '暂无'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="font-semibold dark-text mb-1">反复薄弱点</p>
              <p className="dark-text-muted line-clamp-3">{memory.weaknesses.join('；') || '暂无'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="font-semibold dark-text mb-1">最近训练目标</p>
              <p className="dark-text-muted line-clamp-3">{memory.recentGoals.join('；') || '暂无'}</p>
            </div>
          </div>
          <div role="region" className="rounded-xl border border-primary-100 bg-primary-50/60 p-4 dark:border-primary-900/60 dark:bg-primary-900/15" aria-label="本场记忆应用预览">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-primary-800 dark:text-primary-200">本场面试会怎么使用记忆</p>
                <p className="mt-1 text-xs leading-5 text-primary-700/80 dark:text-primary-300/80">
                  下一次在当前报告上运行 Agent 时，记忆会作为参考上下文注入；当前面试报告始终优先，不会修改原始报告。
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-white/80 px-2.5 py-1 text-xs font-medium text-primary-700 dark:bg-slate-800/70 dark:text-primary-300">
                {interview ? `当前方向：${interview.skillId || '未指定'}` : '未选择面试'}
              </span>
            </div>
            {interview ? (
              <div className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-lg bg-white/70 p-3 dark:bg-slate-800/60">
                  <p className="font-semibold text-primary-800 dark:text-primary-200">本场生效</p>
                  <p className="mt-1 text-primary-700/80 dark:text-primary-300/80">{effectiveMemoryCount} 条记忆会参与参考</p>
                </div>
                <div className="rounded-lg bg-white/70 p-3 dark:bg-slate-800/60">
                  <p className="font-semibold text-primary-800 dark:text-primary-200">作用</p>
                  <p className="mt-1 text-primary-700/80 dark:text-primary-300/80">提醒反复薄弱点和训练目标</p>
                </div>
                <div className="rounded-lg bg-white/70 p-3 dark:bg-slate-800/60">
                  <p className="font-semibold text-primary-800 dark:text-primary-200">不会发生</p>
                  <p className="mt-1 text-primary-700/80 dark:text-primary-300/80">不会覆盖本场报告或简历</p>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-primary-700/80 dark:text-primary-300/80">从对话工作台选择一份面试报告后，这里会显示本场实际生效的记忆。</p>
            )}
            {interview && applicableMemoryItems.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {applicableMemoryItems.slice(0, 8).map((item) => (
                  <span key={item.id} className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-primary-700 dark:bg-slate-800/70 dark:text-primary-300">
                    {item.category === 'goal' ? '目标' : '薄弱点'}：{item.content}
                  </span>
                ))}
              </div>
            ) : null}
            {interview && scopedOutMemoryCount > 0 ? (
              <p className="mt-3 text-[11px] text-amber-700/80 dark:text-amber-300/80">
                另有 {scopedOutMemoryCount} 条记忆的适用方向与本场不一致，本次不会注入。
              </p>
            ) : null}
          </div>
          {memory.items?.length ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between">
                <p className="font-semibold dark-text">可管理的记忆项</p>
                <span className="text-[11px] dark-text-muted">可编辑或删除</span>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-700">
                {memory.items.map((item) => (
                  <div key={item.id} className="px-3 py-3 flex items-start gap-3">
                    {editingMemoryId === item.id ? (
                      <div className="flex-1 space-y-2">
                        <textarea
                          value={editingMemoryContent}
                          onChange={(event) => onChangeEditingContent(event.target.value)}
                          maxLength={160}
                          rows={2}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark-text outline-none focus:border-primary-500"
                          aria-label="编辑记忆内容"
                        />
                        <input
                          value={editingMemoryScope}
                          onChange={(event) => onChangeEditingScope(event.target.value)}
                          maxLength={64}
                          placeholder="适用方向，可选"
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark-text outline-none focus:border-primary-500"
                          aria-label="编辑记忆适用方向"
                        />
                        <div className="flex justify-end gap-2">
                          <button onClick={onCancelEdit} className="btn-secondary px-2.5 py-1 rounded-lg text-xs">取消</button>
                          <button onClick={onSaveEdit} disabled={!editingMemoryContent.trim()} className="btn-primary px-2.5 py-1 rounded-lg text-xs disabled:opacity-50">保存</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="font-semibold dark-text">{item.category === 'goal' ? '训练目标' : '薄弱点'}</span>
                            {item.jobScope ? <span className="text-[11px] dark-text-muted">适用：{item.jobScope}</span> : null}
                          </div>
                          <p className="dark-text-muted break-words">{item.content}</p>
                          <p className="text-[11px] text-slate-400 mt-1">
                            来源：{item.source || 'Agent'}
                            {item.confidence != null ? ` · 置信度 ${Math.round(item.confidence * 100)}%` : ''}
                            {item.updatedAt ? ` · 更新于 ${formatDate(item.updatedAt)}` : ''}
                            {item.expiresAt ? ` · 有效至 ${formatDate(item.expiresAt)}` : ' · 长期有效'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button onClick={() => onStartEdit(item)} className="p-1.5 rounded-lg text-slate-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-900/20" aria-label={`编辑记忆：${item.content}`}>
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => onDelete(item)} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20" aria-label={`删除记忆：${item.content}`}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-xs dark-text-muted mt-3">暂无长期记忆，完成一次 Agent 复盘后会自动积累。</p>
      )}
    </section>
  );
}
