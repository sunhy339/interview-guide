import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  ClipboardCheck,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  Play,
  RotateCcw,
  Send,
  Settings2,
  UserRound,
  XCircle,
} from 'lucide-react';
import { agentApi } from '../api/agent';
import { historyApi, type InterviewDetail } from '../api/history';
import { interviewApi } from '../api/interview';
import { llmProviderApi } from '../api/llmProvider';
import { getErrorMessage } from '../api/request';
import { StreamHttpError } from '../api/stream';
import { downloadBlob } from '../utils/download';
import {
  getRetryableRequest,
  mergeTransientAgentMessages,
  removeLastRunMessages,
  resolveRetryProviderId,
  type AgentRunMessageIds,
  type AgentRunRequest,
} from './agentRun';
import { isNearChatBottom } from './agentChatScroll';
import {
  detectAgentActionIntent,
  detectDocumentExportIntent,
  detectQuickInterviewIntent,
  extractScheduleDetails,
  isScheduleDetailsMessage,
  type AgentActionIntent,
  type DocumentExportFormat,
} from './agentIntent';
import {
  getStoredAgentThreadId,
  getStoredAgentSessionId,
  clearStoredAgentSession,
  getStoredInterviewAgentThreadId,
  isExplicitInterviewAgentMode,
  rememberAgentSessionId,
  rememberAgentThreadId,
  rememberInterviewAgentThreadId,
  resolveAgentThreadId,
} from './agentSession';
import {
  ALL_USAGE_SOURCES,
  MAX_AGENT_MESSAGE_CHARS,
  MAX_RECONCILIATION_ATTEMPTS,
  RECONCILIATION_INTERVAL_MS,
  appendQuickInterviewMessages,
  buildAgentHistory,
  compactMemoryDraft,
  createInitialSteps,
  createWelcomeMessage,
  defaultScheduleTime,
  formatAgentActionStatus,
  goalOptions,
  isAuthenticationError,
  isExportableDocumentContent,
  quickInterviewSummary,
  retryRead,
  stableActionKey,
  suggestInterviewTitle,
  usageSourceKey,
  usageSourceLabel,
  waitingRunNotice,
  type AgentMessage,
  type AgentStep,
  type QuickInterviewDraft,
  type QuickStarterPrompt,
  type RunStatus,
  type ScheduleDraftForm,
} from './agentFormatters';
import {
  isAgentReportExportAction,
  isAgentResumeEditAction,
  isAgentResumeImportAction,
} from '../types/agent';
import type {
  AgentGoal,
  AgentAuditEvent,
  AgentAction,
  AgentConversationResponse,
  AgentConversationSummary,
  AgentMemoryItem,
  AgentMemoryResponse,
  AgentTrainingTask,
  AgentTrainingTaskStatus,
  AgentRunUsage,
  AgentUsageSummary,
  AgentUsageRun,
  AgentSource,
  AgentLoopTraceItem,
  AgentStreamEvent,
} from '../types/agent';
import type { ProviderItem } from '../types/llmProvider';
import AgentSessionList from '../components/AgentSessionList';
import AgentNavigation from '../components/AgentNavigation';
import AgentManagementOverview from '../components/AgentManagementOverview';
import AgentContextPicker from '../components/AgentContextPicker';
import AgentMarkdown from '../components/agent/AgentMarkdown';
import AgentMemoryView from '../components/agent/AgentMemoryView';
import AgentUsageView from '../components/agent/AgentUsageView';
import AgentActionsView from '../components/agent/AgentActionsView';
import AgentQuickStarters from '../components/agent/AgentQuickStarters';
import AgentRunDiagnosticsBar from '../components/agent/AgentRunDiagnosticsBar';
import { ROUTES } from '../constants/routes';
import { createRequestId } from '../utils/requestId';
import { clearAgentDraft, readAgentDraft, writeAgentDraft } from '../utils/agentDraft';
import {
  clearQuickInterviewHandoff,
  markQuickInterviewStarted,
  readQuickInterviewHandoff,
  writeQuickInterviewHandoff,
  type QuickInterviewHandoff,
} from '../utils/agentQuickInterview';

export type AgentView = 'workspace' | 'memory' | 'actions' | 'usage';

interface AgentPageProps {
  view?: AgentView;
}

export default function AgentPage({ view = 'workspace' }: AgentPageProps) {
  const isWorkspaceView = view === 'workspace';
  const viewTitle = view === 'memory'
    ? '记忆管理'
    : view === 'actions'
      ? '动作与训练'
      : view === 'usage'
        ? '用量与活动'
        : 'AI 面试教练';
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const routeSessionId = searchParams.get('sessionId');
  const routeAgentSessionId = searchParams.get('agentSessionId');
  const explicitInterviewMode = isExplicitInterviewAgentMode(searchParams.get('mode'));
  // 这些值会在失效线程被清理、创建新线程或切换报告时变化，不能只在首次
  // 渲染时 useMemo 一次，否则页面仍会拿旧 ID 发起下一轮请求。
  const storedGeneralAgentSessionId = getStoredAgentThreadId('general');
  const storedInterviewReportId = getStoredAgentSessionId();
  const storedInterviewAgentSessionId = getStoredInterviewAgentThreadId(routeSessionId)
    || (routeSessionId && routeSessionId === storedInterviewReportId
      ? getStoredAgentThreadId('interview')
      : null);
  // /agent 默认是通用 Agent；只有链接显式带 sessionId 时才读取面试报告。
  // 只有明确选择“面试复盘”时才读取报告；/agent 默认永远是通用对话。
  const sessionId = explicitInterviewMode ? routeSessionId : null;
  const needsInterviewContext = Boolean(sessionId) && (isWorkspaceView || view === 'actions' || view === 'memory');
  const isGeneralWorkspace = isWorkspaceView && !sessionId;
  // 地址带有报告 ID 时不使用上一次报告的线程；通用 Agent 使用独立的会话线程。
  const agentSessionId = explicitInterviewMode
    ? resolveAgentThreadId(
      routeSessionId, routeAgentSessionId, storedInterviewReportId, storedInterviewAgentSessionId,
    )
    : (routeSessionId ? storedGeneralAgentSessionId : routeAgentSessionId || storedGeneralAgentSessionId);
  const isGeneralAgentSession = !sessionId && Boolean(agentSessionId);
  const [goal, setGoal] = useState<AgentGoal>(isGeneralWorkspace ? 'general' : 'review');
  const [providerId, setProviderId] = useState('');
  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [interview, setInterview] = useState<InterviewDetail | null>(null);
  const [, setLoadingContext] = useState(needsInterviewContext && Boolean(sessionId));
  const [, setContextError] = useState('');
  const [runStatus, setRunStatus] = useState<RunStatus>('idle');
  const [runError, setRunError] = useState('');
  const [steps, setSteps] = useState<AgentStep[]>(() => createInitialSteps(isGeneralWorkspace));
  const [sources, setSources] = useState<AgentSource[]>([]);
  const [loopPlan, setLoopPlan] = useState('');
  const [loopTrace, setLoopTrace] = useState<AgentLoopTraceItem[]>([]);
  const [runNotice, setRunNotice] = useState('');
  const [runUsage, setRunUsage] = useState<AgentRunUsage | null>(null);
  const [usageSummary, setUsageSummary] = useState<AgentUsageSummary | null>(null);
  const [usageSummaryLoading, setUsageSummaryLoading] = useState(true);
  const [usageSummaryNotice, setUsageSummaryNotice] = useState('');
  const [usageRuns, setUsageRuns] = useState<AgentUsageRun[]>([]);
  const [usageRunsLoading, setUsageRunsLoading] = useState(true);
  const [usageRunsNotice, setUsageRunsNotice] = useState('');
  const [usageSourceFilter, setUsageSourceFilter] = useState(ALL_USAGE_SOURCES);
  const [memoryNotice, setMemoryNotice] = useState('');
  const [memoryLoadError, setMemoryLoadError] = useState('');
  const [memory, setMemory] = useState<AgentMemoryResponse | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(true);
  const [auditEvents, setAuditEvents] = useState<AgentAuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditNotice, setAuditNotice] = useState('');
  const usageSourceOptions = useMemo(() => {
    const options = new Map<string, string>();
    usageRuns.forEach((run) => options.set(
      usageSourceKey(run.interviewSessionId, run.agentSessionId),
      usageSourceLabel(run.interviewSessionId, run.interviewTitle, run.agentSessionId, run.agentSessionTitle),
    ));
    auditEvents.forEach((event) => options.set(
      usageSourceKey(event.interviewSessionId, event.agentSessionId),
      usageSourceLabel(event.interviewSessionId, event.interviewTitle, event.agentSessionId, event.agentSessionTitle),
    ));
    return [...options.entries()].sort((left, right) => left[1].localeCompare(right[1], 'zh-CN'));
  }, [auditEvents, usageRuns]);
  const filteredUsageRuns = useMemo(
    () => usageSourceFilter === ALL_USAGE_SOURCES
      ? usageRuns
      : usageRuns.filter((run) => usageSourceKey(run.interviewSessionId, run.agentSessionId) === usageSourceFilter),
    [usageRuns, usageSourceFilter],
  );
  const filteredAuditEvents = useMemo(
    () => usageSourceFilter === ALL_USAGE_SOURCES
      ? auditEvents
      : auditEvents.filter((event) => usageSourceKey(event.interviewSessionId, event.agentSessionId) === usageSourceFilter),
    [auditEvents, usageSourceFilter],
  );
  const [actions, setActions] = useState<AgentAction[]>([]);
  const [documentExporting, setDocumentExporting] = useState<number | null>(null);
  const [documentExportNotice, setDocumentExportNotice] = useState<Record<number, string>>({});
  const [actionsLoading, setActionsLoading] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<Record<string, string>>({});
  const [scheduleDraftForm, setScheduleDraftForm] = useState<ScheduleDraftForm | null>(null);
  const [quickInterviewDraft, setQuickInterviewDraft] = useState<QuickInterviewDraft | null>(null);
  const [quickInterviewStarting, setQuickInterviewStarting] = useState(false);
  const [quickInterviewError, setQuickInterviewError] = useState('');
  const scheduleDraftFormRef = useRef<ScheduleDraftForm | null>(null);
  const scheduleDraftTimeRef = useRef<string | null>(null);
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [editingActionContent, setEditingActionContent] = useState('');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryContent, setEditingMemoryContent] = useState('');
  const [editingMemoryScope, setEditingMemoryScope] = useState('');
  const [trainingTasks, setTrainingTasks] = useState<AgentTrainingTask[]>([]);
  const [trainingTasksLoading, setTrainingTasksLoading] = useState(false);
  const [trainingTaskBusyId, setTrainingTaskBusyId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([createWelcomeMessage()]);
  const messagesRef = useRef<AgentMessage[]>(messages);
  const [input, setInput] = useState('');
  const inputRef = useRef('');
  const draftInputsRef = useRef<Record<string, string>>({});
  const inputDraftKey = agentSessionId
    || (isGeneralWorkspace ? 'general:new' : `interview:new:${sessionId || 'none'}`);
  const draftKeyRef = useRef(inputDraftKey);
  const abortRef = useRef<AbortController | null>(null);
  const reconciliationTimerRef = useRef<number | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const shouldFollowChatRef = useRef(true);
  const lastRunRequestRef = useRef<AgentRunRequest | null>(null);
  const lastRunMessageIdsRef = useRef<AgentRunMessageIds | null>(null);
  const lastRunActionIntentRef = useRef<AgentActionIntent | null>(null);
  const createConversationRequestRef = useRef<{
    sessionId: string;
    key: string;
    promise?: Promise<AgentConversationSummary>;
  } | null>(null);
  const activeAgentSessionIdRef = useRef<string | null>(agentSessionId);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => () => {
    writeAgentDraft(draftKeyRef.current, inputRef.current);
  }, []);

  useEffect(() => {
    if (routeSessionId && explicitInterviewMode) {
      rememberAgentSessionId(routeSessionId);
    }
    if (routeAgentSessionId && (explicitInterviewMode || !routeSessionId)) {
      rememberAgentThreadId(routeAgentSessionId, routeSessionId && explicitInterviewMode ? 'interview' : 'general');
    }
  }, [explicitInterviewMode, routeAgentSessionId, routeSessionId]);

  const clearReconciliationTimer = useCallback(() => {
    if (reconciliationTimerRef.current !== null) {
      window.clearTimeout(reconciliationTimerRef.current);
      reconciliationTimerRef.current = null;
    }
  }, []);

  const restoreConversationMessages = useCallback((
    conversation: AgentConversationResponse,
    fallbackAssistant?: AgentMessage,
    transientMessages: AgentMessage[] = [],
  ) => {
    const quickHandoff = readQuickInterviewHandoff(inputDraftKey);
    if (conversation.messages.length === 0 && !fallbackAssistant && !conversation.runPartialAnswer
      && !quickHandoff && transientMessages.length === 0) return;
    const persistedMessages: AgentMessage[] = [
      {
        id: 1,
        role: 'assistant',
        content: createWelcomeMessage().content,
      },
      ...conversation.messages.map((message, index) => ({
        id: index + 2,
        role: message.role,
        content: message.content,
      })),
    ];
    const restoredMessages: AgentMessage[] = mergeTransientAgentMessages(persistedMessages, transientMessages);
    if (conversation.runPartialAnswer?.trim()) {
      restoredMessages.push({
        id: restoredMessages.length + 1,
        role: 'assistant',
        content: conversation.runPartialAnswer,
      });
    }
    if (fallbackAssistant
      && !conversation.messages.some((message) => message.role === 'assistant')
      && !conversation.runPartialAnswer?.trim()) {
      restoredMessages.push(fallbackAssistant);
    }
    setMessages(appendQuickInterviewMessages(restoredMessages, quickHandoff));
  }, [inputDraftKey]);

  const getTransientRunMessages = useCallback((): AgentMessage[] => {
    const ids = lastRunMessageIdsRef.current;
    if (!ids) return [];
    return [ids.userMessageId, ids.assistantMessageId]
      .map((id) => messagesRef.current.find((message) => message.id === id))
      .filter((message): message is AgentMessage => Boolean(message));
  }, []);

  const restoreRunProgress = useCallback((conversation: AgentConversationResponse) => {
    setSources(conversation.runSources ?? []);
    setLoopPlan(conversation.loopPlan ?? '');
    setLoopTrace(conversation.loopTrace ?? []);
    setRunNotice(conversation.runNotice ?? '');
    setRunUsage(conversation.runUsage ?? null);
    if (!conversation.runStep) return;

    const status = conversation.runStepStatus;
    setSteps((current) => {
      const stepIndex = current.findIndex((step) => step.id === conversation.runStep);
      if (stepIndex < 0) return current;
      return current.map((step, index) => {
      if (index < stepIndex) return { ...step, status: 'completed' };
      if (index > stepIndex) return { ...step, status: 'pending' };
      if (status === 'waiting') return { ...step, status: 'waiting' };
      if (status === 'failed') return { ...step, status: 'failed' };
      if (status === 'cancelled') return { ...step, status: 'cancelled' };
      if (status === 'completed') return { ...step, status: 'completed' };
      return { ...step, status: 'running' };
      });
    });
  }, []);

  const rememberRetryableRequest = useCallback((conversation: AgentConversationResponse) => {
    const retryableRequest = getRetryableRequest(conversation);
    if (!retryableRequest) return;
    lastRunRequestRef.current = retryableRequest;
    lastRunMessageIdsRef.current = null;
  }, []);

  const reconcileConversation = useCallback((
    currentSessionId: string,
    fallbackAssistant?: AgentMessage,
    targetAgentSessionId: string | null = agentSessionId,
  ) => {
    clearReconciliationTimer();
    let attempts = 0;

    const poll = () => {
      attempts += 1;
      const readConversation = currentSessionId
        ? agentApi.getConversation(currentSessionId, targetAgentSessionId)
        : targetAgentSessionId
          ? agentApi.getGeneralConversation(targetAgentSessionId)
          : Promise.reject(new Error('缺少 Agent 会话'));
      void readConversation
        .then((conversation) => {
          restoreRunProgress(conversation);
          if (conversation.runStatus === 'RUNNING' && attempts < MAX_RECONCILIATION_ATTEMPTS) {
            setRunStatus('running');
            setRunError('');
            setRunNotice(conversation.runNotice || '连接已断开，但 Agent 仍在后台执行，正在等待任务完成...');
            reconciliationTimerRef.current = window.setTimeout(poll, RECONCILIATION_INTERVAL_MS);
            return;
          }

          clearReconciliationTimer();
          // 先保存当前页面仍未持久化的消息，再记录可重试请求。
          // rememberRetryableRequest 会清空临时消息 ID，顺序反过来会丢掉刚收到的回答。
          const transientMessages = getTransientRunMessages();
          rememberRetryableRequest(conversation);
          restoreConversationMessages(conversation, fallbackAssistant, transientMessages);
          if (conversation.runStatus === 'WAITING_USER') {
            setRunError('');
            setRunNotice(waitingRunNotice(conversation.runStep, conversation.runNotice));
            setRunStatus('waiting');
          } else if (conversation.runStatus === 'COMPLETED') {
            setRunError('');
            setRunNotice('Agent 已在后台完成，回答内容已恢复。');
            setRunStatus('completed');
          } else if (conversation.runStatus === 'CANCELLED') {
            setRunError('');
            setRunNotice('本次 Agent 任务已取消，可以重新执行。');
            setRunStatus('cancelled');
          } else if (conversation.runStatus === 'FAILED') {
            setRunNotice('');
            setRunError(conversation.runError || 'Agent 执行失败，请稍后重试');
            setRunStatus('error');
          } else {
            setRunNotice('连接已断开，暂时无法确认 Agent 任务状态，请刷新页面后重试。');
            setRunStatus('error');
          }
        })
        .catch(() => {
          if (attempts < MAX_RECONCILIATION_ATTEMPTS) {
            setRunNotice('暂时无法读取 Agent 状态，正在继续等待...');
            reconciliationTimerRef.current = window.setTimeout(poll, RECONCILIATION_INTERVAL_MS);
            return;
          }
          clearReconciliationTimer();
          setRunError('连接已断开，暂时无法确认 Agent 任务状态，请刷新页面后重试。');
          setRunStatus('error');
        });
    };

    poll();
  }, [agentSessionId, clearReconciliationTimer, getTransientRunMessages, rememberRetryableRequest, restoreConversationMessages, restoreRunProgress]);

  useEffect(() => {
    // 同一个页面内切换会话时，先清掉上一份报告的本地状态，避免旧消息和步骤闪现到新会话。
    // 自动创建通用 Agent 线程后，URL 会异步补上 agentSessionId；此时如果当前请求
    // 已经绑定到同一个线程，不能把 URL 同步误判成“切换会话”而中断刚启动的 SSE。
    if (agentSessionId
      && activeAgentSessionIdRef.current === agentSessionId
      && lastRunRequestRef.current?.agentSessionId === agentSessionId) {
      return;
    }
    draftInputsRef.current[draftKeyRef.current] = input;
    writeAgentDraft(draftKeyRef.current, input);
    draftKeyRef.current = inputDraftKey;
    activeAgentSessionIdRef.current = agentSessionId;
    abortRef.current?.abort();
    abortRef.current = null;
    clearReconciliationTimer();
    lastRunRequestRef.current = null;
    lastRunMessageIdsRef.current = null;
    setRunStatus('idle');
    setRunError('');
    setRunNotice('');
    setSources([]);
    setLoopPlan('');
    setLoopTrace([]);
    setRunUsage(null);
    setActions([]);
    setActionNotice('');
    setActionBusyId(null);
    setActionFeedback({});
    setQuickInterviewDraft(null);
    setQuickInterviewStarting(false);
    setQuickInterviewError('');
    setEditingActionId(null);
    setEditingActionContent('');
    setSteps(createInitialSteps(isGeneralWorkspace));
    setMessages([createWelcomeMessage()]);
    const restoredDraft = draftInputsRef.current[inputDraftKey]
      ?? readAgentDraft(inputDraftKey);
    draftInputsRef.current[inputDraftKey] = restoredDraft;
    inputRef.current = restoredDraft;
    setInput(restoredDraft);
    if (createConversationRequestRef.current?.sessionId !== sessionId) {
      createConversationRequestRef.current = null;
    }
  }, [agentSessionId, clearReconciliationTimer, inputDraftKey, isGeneralWorkspace, sessionId]);

  useEffect(() => {
    const handoff = readQuickInterviewHandoff(inputDraftKey);
    if (!handoff) return;
    setMessages((current) => appendQuickInterviewMessages(current, handoff));
    if (handoff.state === 'pending') {
      setQuickInterviewDraft({
        type: handoff.type,
        skillId: handoff.skillId,
        skillLabel: handoff.skillLabel,
        difficulty: handoff.difficulty,
        questionCount: handoff.questionCount,
        useResume: handoff.useResume,
        requestId: handoff.requestId,
        sourceMessage: handoff.sourceMessage,
      });
      setQuickInterviewError('');
    }
  }, [inputDraftKey]);

  useEffect(() => {
    // 面试上下文属于报告，不属于 Agent 线程；同一份报告切换线程时必须保留它。
    setInterview(null);
    setContextError('');
    setLoadingContext(needsInterviewContext && Boolean(sessionId));
  }, [needsInterviewContext, sessionId]);

  useEffect(() => {
    if (!needsInterviewContext || !sessionId) {
      setLoadingContext(false);
      return;
    }

    let cancelled = false;
    setLoadingContext(true);
    setContextError('');
    historyApi.getInterviewDetail(sessionId)
      .then((detail) => {
        if (!cancelled) setInterview(detail);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = getErrorMessage(error);
          const invalidInterviewContext = message === '面试会话不存在'
            || message === '面试会话已过期'
            || message === '禁止访问'
            || message.includes('无权访问');
          if (invalidInterviewContext) {
            // 地址栏可能来自 18083 或旧账号。此时不能让用户继续对着
            // 无效报告点击“新建 Agent 对话”，主动从当前登录环境恢复一份可用报告。
            void interviewApi.listSessions()
              .then((availableSessions) => {
                if (cancelled) return;
                const sorted = [...availableSessions].sort(
                  (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
                );
                const fallback = sorted[0];
                if (fallback && fallback.sessionId !== sessionId) {
                  rememberAgentSessionId(fallback.sessionId);
                  rememberAgentThreadId(null, 'interview');
                  rememberInterviewAgentThreadId(fallback.sessionId, null);
                  setContextError('当前链接来自其他环境或已失效，已切换到当前账号最近的面试记录。');
                  setSearchParams({ mode: 'interview', sessionId: fallback.sessionId }, { replace: true });
                  return;
                }
                if (fallback) {
                  setContextError('当前面试记录暂时无法读取，请刷新后重试。');
                  return;
                }
                // 没有任何可用报告时继续停留在旧 sessionId 会让“新建 Agent 对话”
                // 看起来可点击但永远不会发请求。清掉旧绑定并回到面试中心，
                // 让用户可以选择已有记录或直接创建一场文字面试。
                clearStoredAgentSession();
                navigate('/interview-hub', { replace: true });
              })
              .catch(() => {
                if (!cancelled) setContextError('这份面试记录不在当前环境或已失效，请从当前环境的面试中心重新选择。');
              });
            return;
          }
          setContextError(message || '无法加载面试上下文');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingContext(false);
      });

    return () => {
      cancelled = true;
    };
  }, [navigate, needsInterviewContext, sessionId, setSearchParams]);

  useEffect(() => {
    if (!isWorkspaceView) return;
    let cancelled = false;
    Promise.all([llmProviderApi.list(), llmProviderApi.getDefaultProvider()])
      .then(([providerList, defaultProvider]) => {
        if (cancelled) return;
        const chatProviders = providerList.filter((provider) => {
          if (!provider.model.trim()) return false;
          return !provider.embeddingModel
            || provider.model.trim().toLowerCase() !== provider.embeddingModel.trim().toLowerCase();
        });
        setProviders(chatProviders);
        setProviderId((current) => current || defaultProvider.defaultProvider || chatProviders[0]?.id || '');
      })
      .catch(() => {
        // Agent 仍可使用后端默认 Provider，不让设置页暂时不可用阻断对话。
      });

    return () => {
      cancelled = true;
    };
  }, [isWorkspaceView]);

  useEffect(() => {
    if (!isWorkspaceView || !sessionId) return;

    // 只有面试报告确认加载成功后，才允许读取/创建其下的 Agent 对话。
    // 否则旧环境或已失效的 sessionId 会让页面显示可操作按钮，随后所有创建请求
    // 都会被后端以“面试会话不存在/无权访问”拒绝。
    if (!interview) return;

    let cancelled = false;
    void (async () => {
      try {
        let conversation = await agentApi.getConversation(sessionId, agentSessionId);
        // 没有线程时保持空状态，不在仅打开报告时偷偷创建“默认线程”。
        // 用户点击“新建 Agent 对话”或真正开始执行任务时再创建，避免首次
        // 打开后再点击新建出现两条空会话。
        if (!conversation.agentSessionId) {
          const existing = await agentApi.listConversations(sessionId);
          const target = existing[0];
          if (target) {
            conversation = await agentApi.getConversation(sessionId, target.agentSessionId);
          }
        }
        if (cancelled) return;

        const resolvedAgentSessionId = conversation.agentSessionId || null;
        if (!resolvedAgentSessionId) {
          // 报告仍然有效，但本地保存的 Agent 线程已经不存在时，清掉线程指针。
          // 下次发送会创建一个新的、可追踪的会话，不会让后端静默生成孤立线程。
          rememberAgentThreadId(null, 'interview');
          rememberInterviewAgentThreadId(sessionId, null);
          if (agentSessionId || routeAgentSessionId) {
            setSearchParams({ mode: 'interview', sessionId }, { replace: true });
          }
          return;
        }
        if (resolvedAgentSessionId
          && (!routeAgentSessionId || resolvedAgentSessionId !== routeAgentSessionId)) {
          rememberAgentThreadId(resolvedAgentSessionId, 'interview');
          rememberInterviewAgentThreadId(sessionId, resolvedAgentSessionId);
          setSearchParams((current) => {
            current.set('sessionId', sessionId);
            current.set('agentSessionId', resolvedAgentSessionId);
            return current;
          }, { replace: true });
        }

        rememberRetryableRequest(conversation);
        restoreRunProgress(conversation);

        if (conversation.goal === 'review' || conversation.goal === 'practice' || conversation.goal === 'plan') {
          setGoal(conversation.goal);
        }
        if (conversation.providerId) {
          setProviderId(conversation.providerId);
        }
        if (conversation.runStatus === 'RUNNING') {
          setRunStatus('running');
          setRunNotice(conversation.runNotice || '服务端仍有一个 Agent 任务正在执行，可等待完成或取消任务。');
          reconcileConversation(sessionId, undefined, resolvedAgentSessionId);
        }
        if (conversation.runStatus === 'WAITING_USER') {
          setRunStatus('waiting');
          setRunNotice(waitingRunNotice(conversation.runStep, conversation.runNotice));
        }
        if (conversation.runStatus === 'FAILED') {
          setRunStatus('error');
          if (conversation.runError) setRunError(conversation.runError);
        }
        if (conversation.runStatus === 'COMPLETED') setRunStatus('completed');
        if (conversation.runStatus === 'CANCELLED') {
          setRunStatus('cancelled');
          setRunNotice('上一次 Agent 任务已取消，可以重新执行。');
        }
        restoreConversationMessages(conversation);
      } catch {
        // 会话恢复失败不阻塞当前 Agent，仍允许用户从空白上下文开始。
      }
    })();

    return () => {
      cancelled = true;
      clearReconciliationTimer();
    };
  }, [agentSessionId, interview, isWorkspaceView, reconcileConversation, rememberRetryableRequest, restoreConversationMessages, restoreRunProgress, routeAgentSessionId, sessionId, setSearchParams]);

  useEffect(() => {
    if (!isGeneralWorkspace || !agentSessionId) return;
    let cancelled = false;
    void agentApi.getGeneralConversation(agentSessionId)
      .then(async (conversation) => {
        if (cancelled) return;
        if (!conversation.agentSessionId) {
          const existing = await agentApi.listGeneralConversations();
          const target = existing[0];
          if (target) {
            rememberAgentThreadId(target.agentSessionId, 'general');
            if (!cancelled) {
              setSearchParams({ agentSessionId: target.agentSessionId }, { replace: true });
            }
            return;
          }
          // sessionStorage 里可能残留已经归档、被清理或来自另一套环境的线程。
          // 清掉失效指针，交给会话列表选择已有线程；没有线程时发送消息会创建一次新线程。
          rememberAgentThreadId(null, 'general');
          if (routeAgentSessionId || agentSessionId) {
            setSearchParams({}, { replace: true });
          }
          return;
        }
        rememberRetryableRequest(conversation);
        restoreRunProgress(conversation);
        if (isGeneralWorkspace) {
          setGoal('general');
        } else if (conversation.goal === 'review' || conversation.goal === 'practice' || conversation.goal === 'plan') {
          setGoal(conversation.goal);
        }
        if (conversation.providerId) setProviderId(conversation.providerId);
        if (conversation.runStatus === 'RUNNING') {
          setRunStatus('running');
          setRunNotice(conversation.runNotice || '服务端仍有一个 Agent 任务正在执行，可等待完成或取消任务。');
          reconcileConversation('', undefined, agentSessionId);
        } else if (conversation.runStatus === 'WAITING_USER') {
          setRunStatus('waiting');
          setRunNotice(waitingRunNotice(conversation.runStep, conversation.runNotice));
        } else if (conversation.runStatus === 'FAILED') {
          setRunStatus('error');
          setRunError(conversation.runError || 'Agent 执行失败，请稍后重试');
        } else if (conversation.runStatus === 'COMPLETED') {
          setRunStatus('completed');
        } else if (conversation.runStatus === 'CANCELLED') {
          setRunStatus('cancelled');
        }
        restoreConversationMessages(conversation);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      clearReconciliationTimer();
    };
  }, [agentSessionId, clearReconciliationTimer, isGeneralWorkspace, reconcileConversation, rememberRetryableRequest, restoreConversationMessages, restoreRunProgress, routeAgentSessionId, setSearchParams]);

  useEffect(() => {
    if (!isWorkspaceView || !agentSessionId || runStatus !== 'running') return;

    const reconcileWhenActive = () => {
      if (document.visibilityState === 'hidden') return;
      // 某些代理会保持 TCP 连接但停止转发 SSE；重新获得焦点或网络恢复时，
      // 主动读取持久化状态，避免页面长期停在“执行中”。
      reconcileConversation(sessionId || '', undefined, agentSessionId);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') reconcileWhenActive();
    };

    window.addEventListener('focus', reconcileWhenActive);
    window.addEventListener('online', reconcileWhenActive);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', reconcileWhenActive);
      window.removeEventListener('online', reconcileWhenActive);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [agentSessionId, isWorkspaceView, reconcileConversation, runStatus, sessionId]);

  useEffect(() => () => {
    abortRef.current?.abort();
    clearReconciliationTimer();
  }, [clearReconciliationTimer]);

  const selectedGoal = useMemo(
    () => goalOptions.find((option) => option.id === goal) ?? goalOptions[0],
    [goal],
  );
  const showActionManagement = view === 'actions' || (isWorkspaceView && scheduleDraftForm !== null);
  const managementSearch = searchParams.toString() ? `?${searchParams.toString()}` : '';
  const viewSubtitle = view === 'memory'
    ? '沉淀跨面试的训练重点，支持后续复用和维护'
    : view === 'actions'
      ? '集中确认 Agent 草稿，推进专项训练任务'
      : view === 'usage'
        ? '查看 Token、模型调用、耗时、费用和活动轨迹'
        : isGeneralWorkspace
          ? '直接提问，按需添加简历、面试报告或知识库资料'
          : '把面试报告转成可执行的复盘和训练动作';
  const currentMemoryScope = interview?.skillId?.trim().toLowerCase() || '';
  const applicableMemoryItems = memory?.items.filter((item) => {
    const itemScope = item.jobScope?.trim().toLowerCase() || '';
    return !itemScope || !currentMemoryScope || itemScope === currentMemoryScope;
  }) || [];
  const hasLegacyMemory = Boolean(memory && memory.items.length === 0
    && (memory.weaknesses.length > 0 || memory.recentGoals.length > 0));
  const effectiveMemoryCount = applicableMemoryItems.length
    || (hasLegacyMemory ? memory?.weaknesses.length || 0 : 0);
  const scopedOutMemoryCount = memory && memory.items.length > applicableMemoryItems.length
    ? memory.items.length - applicableMemoryItems.length
    : 0;

  const updateStep = (event: AgentStreamEvent) => {
    if (event.type === 'plan') {
      setLoopPlan(event.content ?? '');
      return;
    }
    if (event.type === 'loop') {
      const iteration = Number.parseInt((event.step ?? '').replace('loop-', ''), 10);
      if (Number.isFinite(iteration) && iteration > 0) {
        setLoopTrace((current) => {
          const previous = current.find((item) => item.iteration === iteration);
          const next: AgentLoopTraceItem = {
            iteration,
            action: event.content ?? previous?.action ?? '',
            status: event.status ?? 'unknown',
            observation: event.status === 'running' ? previous?.observation ?? '' : event.message ?? '',
            attempts: event.attempts ?? previous?.attempts ?? 0,
            durationMillis: event.durationMillis ?? previous?.durationMillis ?? 0,
            failureReason: event.failureReason ?? previous?.failureReason ?? null,
          };
          return [...current.filter((item) => item.iteration !== iteration), next]
            .sort((left, right) => left.iteration - right.iteration);
        });
      }
      if (event.status !== 'running' && event.message) {
        const prefix = event.status === 'completed' ? '执行观察' : '执行异常';
        setLoopPlan((current) => `${current}${current ? '\n\n' : ''}${prefix}：${event.message}`);
      }
      return;
    }
    if (event.type !== 'step' || !event.step || !event.status) return;
    setSteps((current) => {
      const stepIndex = current.findIndex((step) => step.id === event.step);
      if (stepIndex < 0) return current;
      return current.map((step, index) => ({
        ...step,
        status: event.status === 'running'
          ? index < stepIndex ? 'completed' : index === stepIndex ? 'running' : 'pending'
          : index === stepIndex ? event.status! : step.status,
      }));
    });
  };

  const streamAgentMessage = async (
    content: string,
    options?: {
      goal?: AgentGoal;
      providerId?: string;
      retrying?: boolean;
      actionIntent?: AgentActionIntent | null;
      documentExportFormat?: DocumentExportFormat | null;
    },
  ): Promise<void> => {
    if ((!isGeneralWorkspace && (!sessionId || !interview)) || !content || runStatus === 'running') {
      if (!isGeneralWorkspace && (!sessionId || !interview)) setRunError('请先加载一份面试报告，或直接使用通用 Agent');
      return;
    }

    const draftKeyAtStart = draftKeyRef.current;
    let targetAgentSessionId = agentSessionId;
    if (!targetAgentSessionId) {
      try {
        const created = await createAgentConversation();
        targetAgentSessionId = created?.agentSessionId || null;
      } catch (error: unknown) {
        setRunError(getErrorMessage(error) || '新建 Agent 对话失败，请稍后重试');
        return;
      }
      if (!targetAgentSessionId) {
        setRunError('新建 Agent 对话失败，请稍后重试');
        return;
      }
    }
    activeAgentSessionIdRef.current = targetAgentSessionId;

    const runGoal = isGeneralWorkspace
      ? 'general'
      : options?.goal ?? goal;
    const runProviderId = options?.providerId ?? providerId;
    const actionIntent = options?.actionIntent
      ?? (options?.retrying ? lastRunActionIntentRef.current : null);
    lastRunActionIntentRef.current = actionIntent;
    const runRequest: AgentRunRequest = {
      goal: runGoal,
      message: content,
      providerId: runProviderId || undefined,
      agentSessionId: targetAgentSessionId,
    };
    const historyMessages = options?.retrying
      ? removeLastRunMessages(messages, runRequest, lastRunMessageIdsRef.current)
      : messages;
    const history = buildAgentHistory(historyMessages);
    // 新一轮任务开始时，无论用户之前是否上滑，都把视图带到最新问题和回答。
    shouldFollowChatRef.current = true;
    const userMessageId = Date.now();
    const assistantMessageId = userMessageId + 1;
    const controller = new AbortController();
    abortRef.current?.abort();
    clearReconciliationTimer();
    abortRef.current = controller;

    delete draftInputsRef.current[draftKeyAtStart];
    clearAgentDraft(draftKeyAtStart);
    delete draftInputsRef.current[draftKeyRef.current];
    clearAgentDraft(draftKeyRef.current);
    draftKeyRef.current = targetAgentSessionId;
    delete draftInputsRef.current[targetAgentSessionId];
    clearAgentDraft(targetAgentSessionId);
    inputRef.current = '';
    setInput('');
    setRunError('');
    setRunNotice('');
    setSources([]);
    setLoopPlan('');
    setLoopTrace([]);
    setRunStatus('running');
    setSteps(createInitialSteps(isGeneralWorkspace).map((step, index) => ({
      ...step,
      status: index === 0 ? 'running' : 'pending',
    })));
    setMessages((current) => [
      ...(options?.retrying
        ? removeLastRunMessages(current, runRequest, lastRunMessageIdsRef.current)
        : current),
      { id: userMessageId, role: 'user', content },
      { id: assistantMessageId, role: 'assistant', content: '' },
    ]);
    lastRunRequestRef.current = runRequest;
    lastRunMessageIdsRef.current = { userMessageId, assistantMessageId };

    const handleStreamEvent = (event: AgentStreamEvent) => {
      if (activeAgentSessionIdRef.current !== targetAgentSessionId) return;
      updateStep(event);
      if (event.type === 'step' && event.status === 'waiting') {
        setRunNotice(event.message || '模型服务繁忙，正在等待资源后重试...');
      } else if (event.type === 'step' && event.status === 'running') {
        setRunNotice('');
      }
      if (event.type === 'sources') setSources(event.sources ?? []);
      if (event.type === 'delta' && event.content) {
        setMessages((current) => current.map((message) => message.id === assistantMessageId
          ? { ...message, content: message.content + event.content }
          : message));
      }
      if (event.type === 'error') {
        const errorMessage = event.message || 'Agent 执行失败，请稍后重试';
        setRunNotice('');
        setRunError(errorMessage);
        setRunStatus('error');
        setMessages((current) => current.map((item) => item.id === assistantMessageId
          ? { ...item, content: item.content.trim() ? `${item.content}\n\n---\n\n**本次任务未完成**：${errorMessage}` : errorMessage }
          : item));
      }
      if (event.type === 'done') {
        setRunNotice('');
        setRunStatus((current) => current === 'running' ? 'completed' : current);
      }
    };

    const handleStreamComplete = () => {
      const isCurrentAgentSession = activeAgentSessionIdRef.current === targetAgentSessionId;
      if (isCurrentAgentSession) setRunStatus((current) => current === 'running' ? 'completed' : current);
      void loadLongTermMemory();
      void loadAuditEvents();
      void loadUsageSummary();
      if (!isCurrentAgentSession) return;
      const conversationRequest = isGeneralWorkspace
        ? agentApi.getGeneralConversation(targetAgentSessionId)
        : agentApi.getConversation(sessionId!, targetAgentSessionId);
      void conversationRequest.then((conversation) => {
        restoreRunProgress(conversation);
        // SSE 可能只收到 done 事件，正文已经由服务端持久化但没有通过
        // delta 传回浏览器。完成后重新合并持久化消息，避免页面只显示用户输入。
        restoreConversationMessages(conversation, undefined, getTransientRunMessages());
        const actionsRequest = loadAgentActions();
        if (!actionIntent) autoProposeGoalAction(conversation, runGoal);
        autoProposeActionIntent(conversation, actionIntent);
        if (options?.documentExportFormat) {
          const assistantMessage = [...conversation.messages]
            .reverse()
            .find((message) => message.role === 'assistant' && message.content.trim());
          if (assistantMessage && isExportableDocumentContent(assistantMessage.content)) {
            exportAssistantDocument(
              { id: assistantMessageId, role: 'assistant', content: assistantMessage.content },
              options.documentExportFormat,
            );
          } else {
            setDocumentExportNotice((current) => ({
              ...current,
              [assistantMessageId]: '资料不足，未生成空白文件；请先添加或绑定简历',
            }));
          }
        }
        if (actionIntent?.type === 'schedule') {
          const assistantMessage = [...conversation.messages]
            .reverse()
            .find((message) => message.role === 'assistant' && message.content.trim());
          if (assistantMessage && !assistantMessage.content.includes('本次任务未完成')) {
            // 表单只是兼容兜底；真正的日程动作优先由后端 tool_call 生成。
            // 先展示可编辑信息，动作列表返回后若已有后端草稿则自动收起，避免用户重复创建。
            const details = extractScheduleDetails(content);
            if (scheduleDraftFormRef.current && isScheduleDetailsMessage(content) && !actionIntent.suggestedTime) {
              setScheduleDraftForm((current) => {
                if (!current) return current;
                const updated = {
                  ...current,
                  companyName: details.companyName || current.companyName,
                  position: details.position || current.position,
                  timeZone: details.timeZone || current.timeZone,
                  notes: `${current.notes}\n补充信息：${content.trim().replace(/\s+/g, ' ').slice(0, 600)}`.slice(0, 2000),
                };
                scheduleDraftFormRef.current = updated;
                return updated;
              });
              setActionNotice('已补充面试日程信息，请检查后生成待确认动作');
            } else {
              openScheduleDraft({
                id: Date.now(),
                role: 'assistant',
                content: assistantMessage.content,
              }, actionIntent.suggestedTime, actionIntent);
            }
            const actionListFallback = new Promise<AgentAction[]>((resolve) => {
              window.setTimeout(() => resolve([]), 800);
            });
            void Promise.race([actionsRequest, actionListFallback]).then((loadedActions) => {
              const hasScheduleAction = loadedActions.some((action) =>
                action.toolId === 'interview.schedule.create'
                || action.toolId === 'interview.schedule.cancel'
                || action.toolId === 'interview.schedule.update'
              );
              if (hasScheduleAction) {
                scheduleDraftFormRef.current = null;
                setScheduleDraftForm(null);
              }
            });
          }
        }
      }).catch(() => undefined);
    };

    const handleStreamError = (error: unknown) => {
      if (controller.signal.aborted || activeAgentSessionIdRef.current !== targetAgentSessionId) return;
      const message = getErrorMessage(error) || '连接暂时中断';
      if (error instanceof StreamHttpError && error.status < 500) {
        setRunNotice('本次请求没有提交到后台任务，请根据错误提示调整后重试。');
        setRunError(message);
        setRunStatus('error');
        setMessages((current) => current.map((item) => item.id === assistantMessageId ? { ...item, content: message } : item));
        return;
      }
      setRunError('');
      setRunStatus('running');
      setRunNotice(`${message}，正在确认后台任务状态...`);
      reconcileConversation(sessionId || '', {
        id: assistantMessageId,
        role: 'assistant',
        content: 'Agent 连接暂时中断，正在恢复任务状态...',
      }, targetAgentSessionId);
    };

    const stream = isGeneralWorkspace
      ? agentApi.streamGeneralMessage(targetAgentSessionId, {
        goal: runGoal, message: content, history, providerId: runProviderId || undefined,
        agentSessionId: targetAgentSessionId,
      }, {
        onEvent: handleStreamEvent,
        onComplete: handleStreamComplete,
        onError: handleStreamError,
      }, controller.signal)
      : agentApi.streamMessage(
        sessionId!,
       { goal: runGoal, message: content, history, providerId: runProviderId || undefined, agentSessionId: targetAgentSessionId },
        {
          onEvent: handleStreamEvent,
          onComplete: handleStreamComplete,
          onError: handleStreamError,
        },
        controller.signal,
      );

    void stream;
    /*
    void agentApi.streamMessage(
      sessionId,
      {
        onEvent: (event) => {
          // 切换到其他 Agent 会话后，旧会话的 SSE 可能仍在后台完成；
          // 只允许当前会话更新页面，避免并行会话的回答串到一起。
          if (activeAgentSessionIdRef.current !== targetAgentSessionId) return;
          updateStep(event);
          if (event.type === 'step' && event.status === 'waiting') {
            setRunNotice(event.message || '模型服务繁忙，正在等待资源后重试...');
          } else if (event.type === 'step' && event.status === 'running') {
            setRunNotice('');
          }
          if (event.type === 'sources') {
            setSources(event.sources ?? []);
          }
          if (event.type === 'delta' && event.content) {
            setMessages((current) => current.map((message) => message.id === assistantMessageId
              ? { ...message, content: message.content + event.content }
              : message));
          }
          if (event.type === 'error') {
            const message = event.message || 'Agent 执行失败，请稍后重试';
            setRunNotice('');
            setRunError(message);
            setRunStatus('error');
            setMessages((current) => current.map((item) => item.id === assistantMessageId
              ? {
                ...item,
                content: item.content.trim()
                  ? `${item.content}\n\n---\n\n**本次任务未完成**：${message}`
                  : message,
              }
              : item));
          }
          if (event.type === 'done') {
            setRunNotice('');
            setRunStatus((current) => current === 'running' ? 'completed' : current);
          }
        },
        onComplete: () => {
          const isCurrentAgentSession = activeAgentSessionIdRef.current === targetAgentSessionId;
          if (isCurrentAgentSession) {
            setRunStatus((current) => current === 'running' ? 'completed' : current);
          }
          void loadLongTermMemory();
          void loadAuditEvents();
          void loadUsageSummary();
          if (!isCurrentAgentSession) return;
          void agentApi.getConversation(sessionId, targetAgentSessionId)
            .then((conversation) => {
              restoreRunProgress(conversation);
              // 明确的自然语言动作优先，避免“创建训练任务”同时被当前下拉目标再次生成训练计划草稿。
              if (!actionIntent) autoProposeGoalAction(conversation, runGoal);
              autoProposeActionIntent(conversation, actionIntent);
              if (actionIntent?.type === 'schedule') {
                const assistantMessage = [...conversation.messages]
                  .reverse()
                  .find((message) => message.role === 'assistant' && message.content.trim());
                if (assistantMessage && !assistantMessage.content.includes('本次任务未完成')) {
                  openScheduleDraft({
                    id: Date.now(),
                    role: 'assistant',
                    content: assistantMessage.content,
                  }, actionIntent.suggestedTime);
                }
              }
            })
            .catch(() => undefined);
        },
        onError: (error) => {
          if (controller.signal.aborted) return;
          if (activeAgentSessionIdRef.current !== targetAgentSessionId) return;
          const message = getErrorMessage(error) || '连接暂时中断';
          if (error instanceof StreamHttpError && error.status < 500) {
            setRunNotice('本次请求没有提交到后台任务，请根据错误提示调整后重试。');
            setRunError(message);
            setRunStatus('error');
            setMessages((current) => current.map((item) => item.id === assistantMessageId
              ? { ...item, content: message }
              : item));
            return;
          }
          setRunError('');
          setRunStatus('running');
          setRunNotice(`${message}，正在确认后台任务状态...`);
           reconcileConversation(sessionId, {
            id: assistantMessageId,
            role: 'assistant',
            content: 'Agent 连接暂时中断，正在恢复任务状态...',
          });
        },
      },
      controller.signal,
    ); */
  };

  const loadLongTermMemory = useCallback(() => {
    setMemoryLoading(true);
    setMemoryLoadError('');
    return retryRead(() => agentApi.getMemory())
      .then((value) => setMemory(value))
      .catch((error: unknown) => setMemoryLoadError(isAuthenticationError(error)
        ? '登录状态已失效，请重新登录后再查看长期记忆'
        : '长期记忆读取失败，请稍后重试'))
      .finally(() => setMemoryLoading(false));
  }, []);

  const loadAuditEvents = useCallback(() => {
    setAuditLoading(true);
    setAuditNotice('');
    return retryRead(() => agentApi.getAuditEvents(100))
      .then((value) => setAuditEvents(value))
      .catch((error: unknown) => {
        setAuditNotice(isAuthenticationError(error)
          ? '登录状态已失效，请重新登录后再查看活动记录'
          : '活动记录读取失败，请稍后重试');
      })
      .finally(() => setAuditLoading(false));
  }, []);

  const loadUsageSummary = useCallback(() => {
    setUsageSummaryLoading(true);
    setUsageSummaryNotice('');
    return retryRead(() => agentApi.getUsageSummary())
      .then((value) => setUsageSummary(value))
      .catch((error: unknown) => {
        setUsageSummaryNotice(isAuthenticationError(error)
          ? '登录状态已失效，请重新登录后查看累计用量'
          : '累计用量读取失败，请稍后重试');
      })
      .finally(() => setUsageSummaryLoading(false));
  }, []);

  const loadUsageRuns = useCallback(() => {
    setUsageRunsLoading(true);
    setUsageRunsNotice('');
    return retryRead(() => agentApi.getUsageRuns(100))
      .then((value) => setUsageRuns(value))
      .catch((error: unknown) => {
        setUsageRunsNotice(isAuthenticationError(error)
          ? '登录状态已失效，请重新登录后再查看运行明细'
          : '运行明细读取失败，请稍后重试');
      })
      .finally(() => setUsageRunsLoading(false));
  }, []);

  const loadAgentActions = useCallback((): Promise<AgentAction[]> => {
    if (isGeneralAgentSession) {
      setActionsLoading(true);
      return agentApi.listGeneralActions(agentSessionId!)
        .then((value) => {
          setActions(value);
          return value;
        })
        .catch(() => setActionNotice('待确认动作读取失败，请稍后重试'))
        .then((value) => value || [])
        .finally(() => setActionsLoading(false));
    }
    if (!sessionId || (isWorkspaceView && (!interview || !agentSessionId))) {
      setActions([]);
      return Promise.resolve([]);
    }
    setActionsLoading(true);
    return agentApi.listActions(sessionId, agentSessionId)
      .then((value) => {
        setActions(value);
        return value;
      })
      .catch(() => setActionNotice('待确认动作读取失败，请稍后重试'))
      .then((value) => value || [])
      .finally(() => setActionsLoading(false));
  }, [agentSessionId, interview, isGeneralAgentSession, isWorkspaceView, sessionId]);

  const loadTrainingTasks = useCallback(() => {
    if (view !== 'actions') {
      setTrainingTasks([]);
      return Promise.resolve();
    }
    setTrainingTasksLoading(true);
    return agentApi.listTrainingTasks()
      .then((value) => setTrainingTasks(value))
      .catch(() => setActionNotice('训练任务读取失败，请稍后重试'))
      .finally(() => setTrainingTasksLoading(false));
  }, [view]);

  useEffect(() => {
    if (view !== 'memory') return;
    void loadLongTermMemory();
  }, [loadLongTermMemory, view]);

  useEffect(() => {
    if (view !== 'usage') return;
    void loadAuditEvents();
  }, [loadAuditEvents, view]);

  useEffect(() => {
    if (view !== 'usage') return;
    void loadUsageSummary();
  }, [loadUsageSummary, view]);

  useEffect(() => {
    if (view !== 'usage') return;
    void loadUsageRuns();
  }, [loadUsageRuns, view]);

  useEffect(() => {
    if (!isWorkspaceView && view !== 'actions') return;
    void loadAgentActions();
  }, [isWorkspaceView, loadAgentActions, view]);

  useEffect(() => {
    if (view !== 'actions') return;
    void loadTrainingTasks();
  }, [loadTrainingTasks, view]);

  const autoProposeGoalAction = (conversation: AgentConversationResponse, runGoal: AgentGoal) => {
    if ((runGoal !== 'plan' && runGoal !== 'practice') || !conversation.agentSessionId || !sessionId) return;
    const assistantMessage = [...conversation.messages]
      .reverse()
      .find((message) => message.role === 'assistant' && message.content.trim());
    if (!assistantMessage || assistantMessage.content.includes('本次任务未完成')) return;
    const actionRequest = runGoal === 'practice'
      ? agentApi.proposePracticeQuestionsDraft
      : agentApi.proposeTrainingPlanDraft;
    const kind = runGoal === 'practice' ? 'practice' : 'plan';
    void actionRequest(
      sessionId,
      conversation.agentSessionId,
      assistantMessage.content,
      stableActionKey(kind, conversation.agentSessionId, assistantMessage.content),
    )
      .then((action) => {
        setActions((current) => [action, ...current.filter((item) => item.actionId !== action.actionId)]);
        setActionNotice(`本轮已自动生成${action.title}，请确认后保存`);
      })
      .catch((error: unknown) => {
        // 动作建议是附加能力，不能让已完成的 Agent 回答变成失败。
        setActionNotice(getErrorMessage(error) || '动作草稿生成失败，可稍后手动生成');
      });
  };

  const autoProposeActionIntent = (conversation: AgentConversationResponse, actionIntent: AgentActionIntent | null) => {
    if (!actionIntent || actionIntent.type === 'schedule' || actionIntent.type === 'scheduleCancel'
      || actionIntent.type === 'scheduleUpdate' || actionIntent.type === 'mockInterview'
      || !conversation.agentSessionId || !sessionId) return;
    const assistantMessage = [...conversation.messages]
      .reverse()
      .find((message) => message.role === 'assistant' && message.content.trim());
    if (!assistantMessage || assistantMessage.content.includes('本次任务未完成')) return;

    const actionKey = stableActionKey(`intent:${actionIntent.type}`, conversation.agentSessionId, assistantMessage.content);
    let request: Promise<AgentAction>;
    let successMessage: string;
    if (actionIntent.type === 'trainingTask') {
      request = agentApi.proposeTrainingTaskDraft(
        sessionId, conversation.agentSessionId, assistantMessage.content, actionKey,
      );
      successMessage = '训练任务草稿已生成，请确认后创建';
    } else if (actionIntent.type === 'memory') {
      const content = compactMemoryDraft(assistantMessage.content);
      if (!content) return;
      request = agentApi.proposeMemoryDraft(
        sessionId, conversation.agentSessionId, content, 'weakness', interview?.skillId || undefined, actionKey,
      );
      successMessage = '长期记忆草稿已生成，请确认后保存';
    } else if (actionIntent.type === 'title') {
      const title = suggestInterviewTitle(assistantMessage.content, `${selectedGoal.title} · ${interview?.title || '本场面试'}`);
      request = agentApi.proposeInterviewTitleDraft(sessionId, conversation.agentSessionId, title, actionKey);
      successMessage = '面试名称草稿已生成，请确认后应用';
    } else if (actionIntent.type === 'reportExport') {
      request = agentApi.proposeInterviewReportExportDraft(sessionId, conversation.agentSessionId, actionKey);
      successMessage = '报告导出动作已生成，请确认后下载';
    } else {
      if (!interview?.resumeId) {
        setActionNotice('当前面试没有关联简历，暂时不能生成简历优化版');
        return;
      }
      request = agentApi.proposeResumeEditDraft(sessionId, conversation.agentSessionId, assistantMessage.content, actionKey);
      successMessage = '简历优化编辑版已生成，请确认后保存';
    }
    setActionNotice('正在根据你的请求生成待确认动作...');
    void request
      .then((action) => {
        setActions((current) => [action, ...current.filter((item) => item.actionId !== action.actionId)]);
        setActionNotice(successMessage);
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '动作草稿生成失败，可稍后手动生成'));
  };

  const openScheduleDraft = (
    message: AgentMessage,
    suggestedTime?: string,
    details?: Extract<AgentActionIntent, { type: 'schedule' }>,
  ) => {
    const activeSessionId = agentSessionId || activeAgentSessionIdRef.current;
    if ((!isGeneralWorkspace && !sessionId) || !activeSessionId || message.role !== 'assistant' || !message.content.trim()) {
      setActionNotice('当前 Agent 会话还未建立，暂时不能安排面试日程');
      return;
    }
    const fallbackTitle = interview?.title || '面试会议';
    const interviewTime = suggestedTime || scheduleDraftTimeRef.current || defaultScheduleTime();
    scheduleDraftTimeRef.current = interviewTime;
    const draft: ScheduleDraftForm = {
      messageId: message.id,
      companyName: details?.companyName || fallbackTitle,
      position: details?.position || interview?.skillId || '面试',
      interviewTime,
      timeZone: details?.timeZone || 'Asia/Shanghai',
      notes: `时区：${details?.timeZone === 'Asia/Shanghai' ? '北京时间（Asia/Shanghai）' : details?.timeZone || '北京时间（Asia/Shanghai）'}\n基于 Agent 对话安排：${message.content.trim().replace(/\s+/g, ' ').slice(0, 1750)}`,
    };
    scheduleDraftFormRef.current = draft;
    setScheduleDraftForm(draft);
    setActionNotice(details?.companyName || details?.position || details?.timeZone
      ? '已补充面试时间、时区或岗位信息，请检查后生成待确认日程'
      : '请填写面试日程后生成待确认动作');
  };

  const saveScheduleAction = () => {
    const activeSessionId = agentSessionId || activeAgentSessionIdRef.current;
    if ((!isGeneralWorkspace && !sessionId) || !activeSessionId || !scheduleDraftForm) {
      setActionNotice('请先填写面试日程');
      return;
    }
    const { messageId, companyName, position, interviewTime, notes } = scheduleDraftForm;
    if (!companyName.trim() || !position.trim() || !interviewTime) {
      setActionNotice('公司或主题、岗位和面试时间不能为空');
      return;
    }
    const payload = {
      companyName: companyName.trim(),
      position: position.trim(),
      interviewTime,
      interviewType: 'OTHER',
      roundNumber: 1,
      notes: notes.trim().slice(0, 2000),
      idempotencyKey: `schedule:${activeSessionId}:${messageId}:${interviewTime}:${position.trim()}`,
    };
    setActionNotice('正在生成待确认的面试日程...');
    const request = isGeneralWorkspace
      ? agentApi.proposeGeneralInterviewScheduleDraft(activeSessionId, payload)
      : agentApi.proposeInterviewScheduleDraft(sessionId!, activeSessionId, payload);
    void request
      .then((action) => {
        setActions((current) => [action, ...current.filter((item) => item.actionId !== action.actionId)]);
        setScheduleDraftForm(null);
        scheduleDraftFormRef.current = null;
        scheduleDraftTimeRef.current = null;
        setActionNotice('面试日程草稿已生成，请先检查时间和内容再确认');
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '面试日程草稿生成失败，请稍后重试'));
  };

  const confirmAgentAction = (actionId: string) => {
    if (actionBusyId) return;
    const action = actions.find((item) => item.actionId === actionId);
    setActionBusyId(actionId);
    setActionNotice(`正在保存${action?.title || 'Agent 动作'}...`);
    void agentApi.confirmAction(actionId)
      .then((updated) => {
        setActions((current) => current.map((item) => item.actionId === updated.actionId ? updated : item));
        setActionNotice(`${updated.title}已保存，原始面试资料未被修改`);
        if (updated.toolId === 'agent.memory.save') {
          void loadLongTermMemory();
        }
        if (updated.toolId === 'interview.title.rename') {
          setInterview((current) => current ? { ...current, title: updated.draftContent } : current);
        }
        if (updated.toolId === 'training.task.create') {
          void loadTrainingTasks();
        }
        if (isAgentResumeEditAction(updated) && updated.status === 'SUCCEEDED') {
          setActionNotice('简历优化编辑版已保存，请到简历管理中继续编辑或导出');
        }
        if (isAgentResumeImportAction(updated) && updated.status === 'SUCCEEDED') {
          setActionNotice('文件已导入简历管理，分析任务已提交后台处理');
        }
        if (runStatus === 'waiting' && updated.status === 'SUCCEEDED') {
          setRunStatus('completed');
          setRunNotice('待确认动作已完成，当前 Agent 运行已结束。');
        }
        if (isAgentReportExportAction(updated) && updated.status === 'SUCCEEDED' && sessionId) {
          setActionNotice('报告导出已确认，正在下载 PDF...');
          void agentApi.downloadConfirmedInterviewReport(updated.actionId)
            .then((blob) => {
              const safeTitle = (interview?.title || '模拟面试报告')
                .replace(/[\\/:*?"<>|\s]+/g, '-')
                .replace(/^-+|-+$/g, '') || '模拟面试报告';
              downloadBlob(blob, `${safeTitle}.pdf`);
              setActionFeedback((current) => ({ ...current, [updated.actionId]: '已下载 PDF' }));
              setActionNotice('面试报告 PDF 已下载');
            })
            .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '报告下载失败，可稍后重试'));
        }
        void loadAuditEvents();
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '动作确认失败，请稍后重试'))
      .finally(() => setActionBusyId(null));
  };

  const updateTrainingTask = (task: AgentTrainingTask, status: AgentTrainingTaskStatus) => {
    if (trainingTaskBusyId) return;
    setTrainingTaskBusyId(task.taskId);
    void agentApi.updateTrainingTask(task.taskId, status)
      .then((updated) => {
        setTrainingTasks((current) => current.map((item) => item.taskId === updated.taskId ? updated : item));
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '训练任务更新失败，请稍后重试'))
      .finally(() => setTrainingTaskBusyId(null));
  };

  const startTrainingTask = (task: AgentTrainingTask) => {
    if (!interview?.skillId || !task.sourceActionId || (task.status !== 'TODO' && task.status !== 'IN_PROGRESS')) return;
    const openFocusedInterview = () => {
      navigate(ROUTES.interviewCreate(createRequestId()), {
        state: {
          interviewConfig: {
            skillId: interview.skillId,
            difficulty: 'mid',
            questionCount: 6,
            llmProvider: providerId || undefined,
            agentActionId: task.sourceActionId,
          },
        },
      });
    };
    if (task.status === 'IN_PROGRESS') {
      openFocusedInterview();
      return;
    }
    if (trainingTaskBusyId) return;
    setTrainingTaskBusyId(task.taskId);
    void agentApi.updateTrainingTask(task.taskId, 'IN_PROGRESS')
      .then((updated) => {
        setTrainingTasks((current) => current.map((item) => item.taskId === updated.taskId ? updated : item));
        openFocusedInterview();
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '训练任务启动失败，请稍后重试'))
      .finally(() => setTrainingTaskBusyId(null));
  };

  const cancelAgentAction = (actionId: string) => {
    if (actionBusyId) return;
    setActionBusyId(actionId);
    void agentApi.cancelAction(actionId)
      .then((updated) => {
        setActions((current) => current.map((item) => item.actionId === updated.actionId ? updated : item));
        setActionNotice('动作已取消，原始面试资料未被修改');
        if (runStatus === 'waiting') {
          setRunStatus('completed');
          setRunNotice('待确认动作已取消，当前 Agent 运行已结束。');
        }
        void loadAuditEvents();
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '动作取消失败，请稍后重试'))
      .finally(() => setActionBusyId(null));
  };

  const retryAgentAction = (actionId: string) => {
    if (actionBusyId) return;
    const action = actions.find((item) => item.actionId === actionId);
    setActionBusyId(actionId);
    setActionNotice(`正在重试${action?.title || 'Agent 动作'}...`);
    void agentApi.retryAction(actionId)
      .then((updated) => {
        setActions((current) => current.map((item) => item.actionId === updated.actionId ? updated : item));
        setActionNotice(updated.status === 'SUCCEEDED'
          ? `${updated.title}已重试成功`
          : `${updated.title}仍未执行成功，请稍后再试`);
        void loadAuditEvents();
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '动作重试失败，请稍后重试'))
      .finally(() => setActionBusyId(null));
  };

  const startFollowUpInterview = (action: AgentAction) => {
    if (!interview?.skillId || action.status !== 'SUCCEEDED') return;
    navigate(ROUTES.interviewCreate(createRequestId()), {
      state: {
        interviewConfig: {
          skillId: interview.skillId,
          difficulty: 'mid',
          questionCount: 6,
          llmProvider: providerId || undefined,
          agentActionId: action.actionId,
        },
      },
    });
  };

  const copyAgentAction = async (action: AgentAction) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(action.draftContent);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = action.draftContent;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        if (!copied) throw new Error('copy failed');
      }
      setActionFeedback((current) => ({ ...current, [action.actionId]: '已复制' }));
    } catch {
      setActionFeedback((current) => ({ ...current, [action.actionId]: '复制失败，请手动选择内容' }));
    }
  };

  const downloadAgentAction = (action: AgentAction) => {
    const safeTitle = action.title.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'agent-草稿';
    const markdown = `# ${action.title}\n\n${action.draftContent.trim()}\n\n---\n\n来源：Agent 动作草稿\n状态：${formatAgentActionStatus(action.status)}\n说明：${action.previewText}`;
    downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), `${safeTitle}.md`);
    setActionFeedback((current) => ({ ...current, [action.actionId]: '已下载 Markdown' }));
  };

  const downloadInterviewReport = (action: AgentAction) => {
    if (!sessionId) return;
    setActionFeedback((current) => ({ ...current, [action.actionId]: '正在下载...' }));
    void agentApi.downloadConfirmedInterviewReport(action.actionId)
      .then((blob) => {
        const safeTitle = (interview?.title || '模拟面试报告')
          .replace(/[\\/:*?"<>|\s]+/g, '-')
          .replace(/^-+|-+$/g, '') || '模拟面试报告';
        downloadBlob(blob, `${safeTitle}.pdf`);
        setActionFeedback((current) => ({ ...current, [action.actionId]: '已下载 PDF' }));
      })
      .catch((error: unknown) => setActionFeedback((current) => ({
        ...current,
        [action.actionId]: getErrorMessage(error) || '下载失败，请稍后重试',
      })));
  };

  const exportAssistantDocument = (message: AgentMessage, format: 'pdf' | 'docx') => {
    if (message.role !== 'assistant' || !message.content.trim() || documentExporting !== null) return;
    setDocumentExporting(message.id);
    setDocumentExportNotice((current) => ({ ...current, [message.id]: '正在生成文件...' }));
    const title = /简历|求职目标|工作经历|项目经历/.test(message.content)
      ? '简历优化版'
      : isGeneralWorkspace
        ? 'Agent 输出'
        : `${interview?.title || '面试复盘'} Agent 输出`;
    void agentApi.exportDocument(format, title, message.content)
      .then((blob) => {
        const safeTitle = title.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'agent-output';
        downloadBlob(blob, `${safeTitle}.${format}`);
        setDocumentExportNotice((current) => ({
          ...current,
          [message.id]: format === 'pdf' ? 'PDF 已下载' : 'Word 已下载',
        }));
      })
      .catch((error: unknown) => setDocumentExportNotice((current) => ({
        ...current,
        [message.id]: getErrorMessage(error) || '文件生成失败，请稍后重试',
      })))
      .finally(() => setDocumentExporting(null));
  };

  const openResumeEditor = () => {
    if (!interview?.resumeId) return;
    navigate(`/history/${interview.resumeId}`, { state: { initialTab: 'editor' } });
  };

  const startEditAgentAction = (action: AgentAction) => {
    if (action.status !== 'PROPOSED') return;
    setEditingActionId(action.actionId);
    setEditingActionContent(action.draftContent);
    setActionNotice('');
  };

  const cancelEditAgentAction = () => {
    setEditingActionId(null);
    setEditingActionContent('');
  };

  const saveEditedAgentAction = (actionId: string) => {
    if (!editingActionContent.trim()) return;
    setActionNotice('正在保存人工修改...');
    void agentApi.updateActionDraft(actionId, editingActionContent)
      .then((updated) => {
        setActions((current) => current.map((item) => item.actionId === updated.actionId ? updated : item));
        setActionNotice('人工修改已保存，可以继续确认动作');
        cancelEditAgentAction();
        void loadAuditEvents();
      })
      .catch((error: unknown) => setActionNotice(getErrorMessage(error) || '草稿修改失败，请稍后重试'));
  };

  const clearLongTermMemory = () => {
    if (runStatus === 'running' || !window.confirm('确定清除当前浏览器保存的 Agent 长期记忆吗？')) return;
    void agentApi.clearMemory()
      .then(() => {
        setMemory({ lastSkillId: null, weaknesses: [], recentGoals: [], updatedAt: null, items: [] });
        setMemoryNotice('长期记忆已清除');
        void loadAuditEvents();
      })
      .catch(() => setMemoryNotice('长期记忆清除失败，请稍后重试'));
  };

  const startEditMemory = (item: AgentMemoryItem) => {
    if (runStatus === 'running') return;
    setEditingMemoryId(item.id);
    setEditingMemoryContent(item.content);
    setEditingMemoryScope(item.jobScope || '');
    setMemoryNotice('');
  };

  const cancelEditMemory = () => {
    setEditingMemoryId(null);
    setEditingMemoryContent('');
    setEditingMemoryScope('');
  };

  const saveMemoryItem = () => {
    if (!editingMemoryId || !editingMemoryContent.trim()) return;
    void agentApi.updateMemoryItem(editingMemoryId, editingMemoryContent, editingMemoryScope)
      .then((value) => {
        setMemory(value);
        setMemoryNotice('长期记忆已更新');
        void loadAuditEvents();
        cancelEditMemory();
      })
      .catch(() => setMemoryNotice('长期记忆更新失败，请稍后重试'));
  };

  const deleteMemoryItem = (item: AgentMemoryItem) => {
    if (runStatus === 'running' || !window.confirm(`确定删除这条长期记忆吗？\n\n${item.content}`)) return;
    void agentApi.deleteMemoryItem(item.id)
      .then((value) => {
        setMemory(value);
        setMemoryNotice('长期记忆已删除');
        void loadAuditEvents();
        if (editingMemoryId === item.id) cancelEditMemory();
      })
      .catch(() => setMemoryNotice('长期记忆删除失败，请稍后重试'));
  };

  const startRun = () => {
    if (runStatus === 'error' && lastRunRequestRef.current) {
      const lastRequest = lastRunRequestRef.current;
      setGoal(isGeneralWorkspace ? 'general' : lastRequest.goal);
      streamAgentMessage(lastRequest.message, {
        goal: isGeneralWorkspace ? 'general' : lastRequest.goal,
        providerId: resolveRetryProviderId(providerId, lastRequest.providerId),
        retrying: true,
      });
      return;
    }
    streamAgentMessage(`开始${selectedGoal.title}`);
  };

  const cancelRun = () => {
    if ((!sessionId && !isGeneralWorkspace) || !agentSessionId || runStatus !== 'running') return;
    clearReconciliationTimer();
    abortRef.current?.abort();
    setRunNotice('正在取消 Agent 任务...');
    const cancelRequest = isGeneralWorkspace
      ? agentApi.cancelGeneralRun(agentSessionId)
      : agentApi.cancelRun(sessionId!, agentSessionId);
    void cancelRequest
      .then((conversation) => {
        if (conversation.runStatus === 'COMPLETED') {
          restoreConversationMessages(conversation);
          setRunError('');
          setRunNotice('Agent 已在取消前完成，回答内容已恢复。');
          setRunStatus('completed');
        } else if (conversation.runStatus === 'FAILED') {
          setRunNotice('');
          setRunError(conversation.runError || 'Agent 执行失败，请稍后重试');
          setRunStatus('error');
        } else {
          setRunStatus('cancelled');
          setRunNotice('本次 Agent 任务已取消，可以重新执行。');
        }
      })
      .catch((error: unknown) => {
        setRunError(getErrorMessage(error) || '取消 Agent 任务失败');
        setRunStatus('error');
      });
  };

  const queueQuickInterview = (
    content: string,
    intent: Extract<AgentActionIntent, { type: 'mockInterview' }>,
  ) => {
    const messageId = Date.now();
    const handoff: QuickInterviewHandoff = {
      ...intent,
      requestId: createRequestId(),
      sourceMessage: content,
      state: 'pending',
      updatedAt: Date.now(),
    };
    writeQuickInterviewHandoff(inputDraftKey, handoff);
    setMessages((current) => [
      ...current,
      { id: messageId, role: 'user', content, localOnly: true },
      {
        id: messageId + 1,
        role: 'assistant',
        content: quickInterviewSummary(handoff),
        localOnly: true,
      },
    ]);
    setQuickInterviewDraft({
      ...intent,
      requestId: handoff.requestId,
      sourceMessage: content,
    });
    setQuickInterviewError('');
    setActionNotice('快速模拟面试参数已识别，请确认后开始');
  };

  const startQuickInterview = async () => {
    const draft = quickInterviewDraft;
    if (!draft || quickInterviewStarting) return;
    const handoffScope = inputDraftKey;
    const resumeId = draft.useResume ? interview?.resumeId ?? undefined : undefined;
    if (draft.useResume && !resumeId) {
      setQuickInterviewError('当前没有可用的关联简历，请改为不使用简历，或先在输入区添加简历后再开始。');
      return;
    }

    setQuickInterviewStarting(true);
    setQuickInterviewError('');
    try {
      let resumeText = '';
      if (resumeId) {
        const resume = await historyApi.getResumeDetail(resumeId);
        resumeText = resume.resumeText || '';
      }
      const created = await interviewApi.createSession({
        resumeText,
        questionCount: draft.questionCount,
        ...(resumeId ? { resumeId } : {}),
        forceCreate: true,
        llmProvider: providerId || undefined,
        skillId: draft.skillId,
        difficulty: draft.difficulty,
        requestId: draft.requestId,
      });
      markQuickInterviewStarted(handoffScope, created.sessionId);
      navigate(ROUTES.interviewSession(created.sessionId), {
        state: {
          returnTo: `${location.pathname}${location.search}`,
          interviewConfig: {
            skillId: draft.skillId,
            difficulty: draft.difficulty,
            questionCount: draft.questionCount,
            llmProvider: providerId || undefined,
          },
        },
      });
    } catch (error: unknown) {
      setQuickInterviewError(getErrorMessage(error) || '模拟面试创建失败，请确认参数后重试');
    } finally {
      setQuickInterviewStarting(false);
    }
  };

  const enqueueSteeringMessage = async (content: string) => {
    const activeSessionId = agentSessionId || activeAgentSessionIdRef.current;
    if (!activeSessionId) {
      setRunError('当前 Agent 会话还未准备好，请稍后重试');
      return;
    }
    try {
      const queued = isGeneralWorkspace
        ? await agentApi.enqueueGeneralSteeringMessage(activeSessionId, content)
        : sessionId
          ? await agentApi.enqueueSteeringMessage(sessionId, activeSessionId, content)
          : null;
      if (!queued) {
        setRunError('当前 Agent 会话还未准备好，请稍后重试');
        return;
      }
      const draftKey = draftKeyRef.current;
      inputRef.current = '';
      setInput('');
      draftInputsRef.current[draftKey] = '';
      clearAgentDraft(draftKey);
      setRunError('');
      setRunNotice('消息已加入当前会话，Agent 会在下一次工具回合中处理');
      setMessages((current) => current.some((message) => message.id === queued.messageId)
        ? current
        : [...current, { id: queued.messageId, role: 'user', content: queued.content }]);
    } catch (error: unknown) {
      setRunError(getErrorMessage(error) || '补充消息发送失败，请稍后重试');
    }
  };

  const sendMessage = () => {
    const content = input.trim();
    if (content.length > MAX_AGENT_MESSAGE_CHARS) {
      setRunError(`单条消息不能超过 ${MAX_AGENT_MESSAGE_CHARS} 个字符，请分多次发送`);
      return;
    }
    // 当前运行只接受 steering input，不再发起第二个 SSE/Agent 任务。
    if (runStatus === 'running') {
      void enqueueSteeringMessage(content);
      return;
    }
    const quickInterviewIntent = detectQuickInterviewIntent(content);
    if (quickInterviewIntent) {
      inputRef.current = '';
      setInput('');
      draftInputsRef.current[draftKeyRef.current] = '';
      clearAgentDraft(draftKeyRef.current);
      queueQuickInterview(content, quickInterviewIntent);
      return;
    }
    const actionIntent = detectAgentActionIntent(content);
    const documentExportFormat = detectDocumentExportIntent(content);
    streamAgentMessage(content, { actionIntent, documentExportFormat });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  };

  const selectAgentSession = (nextSessionId: string) => {
    if (nextSessionId === sessionId) return;
    const nextAgentSessionId = getStoredInterviewAgentThreadId(nextSessionId);
    rememberAgentThreadId(nextAgentSessionId, 'interview');
    rememberAgentSessionId(nextSessionId);
    rememberInterviewAgentThreadId(nextSessionId, nextAgentSessionId);
    setSearchParams({
      mode: 'interview',
      sessionId: nextSessionId,
      ...(nextAgentSessionId ? { agentSessionId: nextAgentSessionId } : {}),
    });
  };

  const selectAgentConversation = (nextAgentSessionId: string) => {
    if (nextAgentSessionId === agentSessionId) return;
    rememberAgentThreadId(nextAgentSessionId, sessionId ? 'interview' : 'general');
    if (sessionId) rememberInterviewAgentThreadId(sessionId, nextAgentSessionId);
    setSearchParams(sessionId
      ? { mode: 'interview', sessionId, agentSessionId: nextAgentSessionId }
      : { agentSessionId: nextAgentSessionId });
  };

  const clearAgentConversation = () => {
    clearQuickInterviewHandoff(inputDraftKey);
    rememberAgentThreadId(null, sessionId ? 'interview' : 'general');
    if (sessionId) rememberInterviewAgentThreadId(sessionId, null);
    setSearchParams(sessionId ? { mode: 'interview', sessionId } : {});
  };

  const createAgentConversation = async (): Promise<AgentConversationSummary | void> => {
    if (!isGeneralWorkspace && (!sessionId || !interview)) return;
    const current = createConversationRequestRef.current;
    const requestScope = sessionId || 'general';
    if (current?.sessionId === requestScope && current.promise) return current.promise;

    const pending = current?.sessionId === requestScope
      ? { sessionId: current.sessionId, key: current.key }
      : { sessionId: requestScope, key: createRequestId() };
    const request = isGeneralWorkspace
      ? agentApi.createGeneralConversation(undefined, pending.key)
      : agentApi.createConversation(sessionId!, undefined, pending.key);
    let handledRequest: Promise<AgentConversationSummary>;
    handledRequest = request
      .then((conversation) => {
        if (createConversationRequestRef.current?.key === pending.key) {
          createConversationRequestRef.current = null;
        }
        rememberAgentThreadId(conversation.agentSessionId, isGeneralWorkspace ? 'general' : 'interview');
        if (!isGeneralWorkspace && sessionId) {
          rememberInterviewAgentThreadId(sessionId, conversation.agentSessionId);
        }
        setSearchParams(sessionId
          ? { mode: 'interview', sessionId, agentSessionId: conversation.agentSessionId }
          : { agentSessionId: conversation.agentSessionId });
        return conversation;
      })
      .catch((error: unknown) => {
        // 保留同一个键，让按钮重试时可以复用服务端可能已经提交成功的创建请求，
        // 但清掉 promise，避免失败后的重试永远复用已 rejected 的 Promise。
        if (createConversationRequestRef.current?.key === pending.key) {
          createConversationRequestRef.current = pending;
        }
        throw error;
      });
    createConversationRequestRef.current = { ...pending, promise: handledRequest };
    return handledRequest;
  };

  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container || !shouldFollowChatRef.current) return;
    container.scrollTo({ top: container.scrollHeight, behavior: runStatus === 'running' ? 'auto' : 'smooth' });
  }, [messages, runStatus]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/interview-hub')}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            aria-label="返回面试中心"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-primary-500 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-primary-500/25">
            <Bot className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{isWorkspaceView && isGeneralWorkspace ? '通用 Agent' : viewTitle}</h1>
              <span className="status-badge bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-300 border-primary-100 dark:border-primary-800/50">
                Agent 已接入
              </span>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{viewSubtitle}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isWorkspaceView ? <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
            <span className="text-xs dark-text-muted whitespace-nowrap">首选模型</span>
            <span className="relative inline-flex min-w-0 items-center">
              <select
                value={providerId}
                onChange={(event) => setProviderId(event.target.value)}
                disabled={providers.length === 0 || runStatus === 'running'}
                className="w-[190px] appearance-none rounded-lg border border-slate-200 bg-slate-50 pl-3 pr-8 py-1.5 text-sm font-medium text-slate-700 outline-none transition-colors focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                aria-label="选择 Agent 首选模型"
              >
                {providers.length === 0 ? <option value="">使用默认模型</option> : null}
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.id} · {provider.model}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 h-4 w-4 text-slate-400" />
            </span>
          </label> : null}
          <button onClick={() => navigate('/settings')} className="btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm">
            <Settings2 className="w-4 h-4" />
            模型设置
          </button>
          {isWorkspaceView || view === 'memory' ? (
            <button
              onClick={clearLongTermMemory}
              disabled={runStatus === 'running'}
              className="btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm disabled:opacity-50"
            >
              <RotateCcw className="w-4 h-4" />
              清除记忆
            </button>
          ) : null}
        </div>
      </div>
      <AgentNavigation />
      {isWorkspaceView ? <AgentManagementOverview /> : null}
      {isWorkspaceView && (actions.length > 0 || actionNotice) ? (
        <section aria-label="Agent 动作提示" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary-100 bg-primary-50/60 px-4 py-3 dark:border-primary-900/60 dark:bg-primary-900/15">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-primary-800 dark:text-primary-200">动作已移到“动作与训练”页集中处理</p>
            <p className="mt-1 text-xs text-primary-700/80 dark:text-primary-300/80">
              {actionNotice || `当前有 ${actions.length} 个待处理动作，确认后才会写入业务数据。`}
            </p>
          </div>
          <Link
            to={`${ROUTES.agentActions}${managementSearch}`}
            className="inline-flex shrink-0 items-center rounded-lg border border-primary-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-primary-700 transition-colors hover:border-primary-400 hover:bg-primary-50 dark:border-primary-700 dark:bg-slate-800/70 dark:text-primary-300 dark:hover:bg-primary-900/30"
          >
            去处理动作
          </Link>
        </section>
      ) : null}
      {memoryNotice ? <p className="text-xs text-slate-500 dark:text-slate-400 text-right">{memoryNotice}</p> : null}
      {view === 'memory' ? (
        <AgentMemoryView
          memory={memory}
          memoryLoading={memoryLoading}
          memoryLoadError={memoryLoadError}
          runStatus={runStatus}
          interview={interview}
          effectiveMemoryCount={effectiveMemoryCount}
          applicableMemoryItems={applicableMemoryItems}
          scopedOutMemoryCount={scopedOutMemoryCount}
          editingMemoryId={editingMemoryId}
          editingMemoryContent={editingMemoryContent}
          editingMemoryScope={editingMemoryScope}
          onRefresh={() => void loadLongTermMemory()}
          onChangeEditingContent={setEditingMemoryContent}
          onChangeEditingScope={setEditingMemoryScope}
          onStartEdit={startEditMemory}
          onCancelEdit={cancelEditMemory}
          onSaveEdit={() => void saveMemoryItem()}
          onDelete={(item) => void deleteMemoryItem(item)}
        />
      ) : null}

      {view === 'usage' ? (
        <AgentUsageView
          usageSourceFilter={usageSourceFilter}
          usageSourceOptions={usageSourceOptions}
          onChangeUsageSourceFilter={setUsageSourceFilter}
          usageSummary={usageSummary}
          usageSummaryLoading={usageSummaryLoading}
          usageSummaryNotice={usageSummaryNotice}
          onRefreshUsageSummary={() => void loadUsageSummary()}
          usageRuns={usageRuns}
          filteredUsageRuns={filteredUsageRuns}
          usageRunsLoading={usageRunsLoading}
          usageRunsNotice={usageRunsNotice}
          onRefreshUsageRuns={() => void loadUsageRuns()}
          auditEvents={auditEvents}
          filteredAuditEvents={filteredAuditEvents}
          auditLoading={auditLoading}
          auditNotice={auditNotice}
          onRefreshAuditEvents={() => void loadAuditEvents()}
        />
      ) : null}

      {view === 'workspace' || view === 'actions' ? <div className={`grid grid-cols-1 ${isWorkspaceView ? 'xl:grid-cols-[260px_minmax(0,1fr)]' : ''} gap-6 items-start`}>
        {isWorkspaceView ? <AgentSessionList
          generalMode={isGeneralWorkspace}
          selectedSessionId={sessionId}
          onSelect={selectAgentSession}
          onCreate={() => navigate('/interviews')}
          onOpenGeneralAgent={() => navigate('/agent')}
          selectedAgentSessionId={agentSessionId}
          onSelectAgentConversation={selectAgentConversation}
          onCreateAgentConversation={createAgentConversation}
          onClearAgentConversation={clearAgentConversation}
          // 当前线程执行时仍禁止重复提交，但不阻塞创建/切换其他线程。
          agentConversationDisabled={!isGeneralWorkspace && !interview}
        /> : null}

        <div className="grid grid-cols-1 gap-6 items-start min-w-0">
        <section className="dark-card overflow-hidden xl:sticky xl:top-10 min-w-0">
          {isWorkspaceView ? <>
          <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300 flex items-center justify-center">
                <MessageSquare className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-semibold dark-text">{isGeneralWorkspace ? '通用 Agent' : '面试复盘对话'}</h2>
                <p className="text-xs dark-text-muted mt-0.5">{isGeneralWorkspace ? '不绑定面试报告，按需添加资料' : `围绕「${selectedGoal.title}」继续`}</p>
              </div>
            </div>
            <span className={`w-2 h-2 rounded-full ${runStatus === 'running' ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`} />
          </div>

          <div
            ref={chatScrollRef}
            onScroll={(event) => {
              const container = event.currentTarget;
              shouldFollowChatRef.current = isNearChatBottom(
                container.scrollTop,
                container.clientHeight,
                container.scrollHeight,
              );
            }}
            className="h-[480px] overflow-y-auto scrollbar-thin p-6 space-y-4"
          >
            <AnimatePresence initial={false}>
              {messages.map((message) => (
                <motion.div
                  key={message.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`flex gap-3 ${message.role === 'user' ? 'justify-end' : ''}`}
                >
                  {message.role === 'assistant' && (
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-500 to-indigo-600 text-white flex items-center justify-center shrink-0">
                      <Bot className="w-4 h-4" />
                    </div>
                  )}
                  <div className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${message.role === 'assistant'
                    ? 'bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 rounded-tl-md'
                    : 'bg-primary-600 text-white rounded-tr-md'
                    }`}>
                    {message.role === 'assistant' ? (
                      <>
                        <AgentMarkdown content={message.content} />
                      </>
                    ) : (
                      <p className="whitespace-pre-wrap">{message.content}</p>
                    )}
                    {message.role === 'assistant' && message.id !== 1 && message.content.trim() ? (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2 dark:border-slate-600/80">
                        <span className="mr-1 text-[11px] text-slate-400 dark:text-slate-500">输出文件</span>
                        <button
                          type="button"
                          onClick={() => exportAssistantDocument(message, 'docx')}
                          disabled={documentExporting !== null}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-500 hover:bg-white hover:text-primary-600 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-600"
                        >
                          {documentExporting === message.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                          Word
                        </button>
                        <button
                          type="button"
                          onClick={() => exportAssistantDocument(message, 'pdf')}
                          disabled={documentExporting !== null}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-500 hover:bg-white hover:text-primary-600 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-600"
                        >
                          {documentExporting === message.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                          PDF
                        </button>
                        {documentExportNotice[message.id] ? (
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-300">{documentExportNotice[message.id]}</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {message.role === 'user' && (
                    <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <UserRound className="w-4 h-4" />
                    </div>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
            {messages.length <= 1 && runStatus === 'idle' ? (
              <AgentQuickStarters
                generalMode={isGeneralWorkspace}
                disabled={!isGeneralWorkspace && (!sessionId || !interview)}
                onSelect={(starter: QuickStarterPrompt) => {
                  if (starter.goal) {
                    setGoal(starter.goal);
                  }
                  setInput(starter.prompt);
                  inputRef.current = starter.prompt;
                  draftInputsRef.current[draftKeyRef.current] = starter.prompt;
                  writeAgentDraft(draftKeyRef.current, starter.prompt);
                }}
              />
            ) : null}
          </div>
          </> : (
            <div className="border-b border-slate-100 px-6 py-5 dark:border-slate-700">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-100 text-primary-600 dark:bg-primary-900/40 dark:text-primary-300">
                  <ClipboardCheck className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-semibold dark-text">动作与训练管理</h2>
                  <p className="mt-0.5 text-xs dark-text-muted">集中处理 Agent 提议的动作和训练任务，确认后才会写入业务数据。</p>
                </div>
              </div>
            </div>
          )}

          <div className="px-6 pb-6">
            {isWorkspaceView ? <>
            <AgentRunDiagnosticsBar
              runStatus={runStatus}
              steps={steps}
              loopPlan={loopPlan}
              loopTrace={loopTrace}
              sources={sources}
              runUsage={runUsage}
              onCancel={cancelRun}
            />
            {(runNotice || runError) ? (
              <div className={`mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs ${runError
                ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-900/20 dark:text-rose-300'
                : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-900/20 dark:text-amber-300'}`}>
                <span>{runError || runNotice}</span>
                {runStatus === 'error' && lastRunRequestRef.current ? (
                  <button
                    type="button"
                    onClick={startRun}
                    className="shrink-0 rounded-lg border border-current px-2.5 py-1 font-medium hover:bg-white/60 dark:hover:bg-slate-800/50"
                  >
                    重试执行
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="relative">
              <textarea
                value={input}
                onChange={(event) => {
                  const value = event.target.value;
                  setInput(value);
                  inputRef.current = value;
                  draftInputsRef.current[draftKeyRef.current] = value;
                  writeAgentDraft(draftKeyRef.current, value);
                }}
                onKeyDown={handleKeyDown}
                maxLength={MAX_AGENT_MESSAGE_CHARS}
                rows={3}
                placeholder="输入你的问题，按需添加上下文..."
                className="dark-input w-full resize-none rounded-xl px-4 py-3 pr-12 text-sm outline-none"
              />
              <button
                onClick={sendMessage}
                disabled={!input.trim() || ((!isGeneralWorkspace && (!sessionId || !interview)))}
                className="absolute right-3 bottom-3 p-2 rounded-lg text-primary-600 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-900/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="发送消息"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
            <AgentContextPicker
              agentSessionId={agentSessionId}
              disabled={runStatus === 'running'}
              ensureSession={async () => {
                if (agentSessionId) return agentSessionId;
                const created = await createAgentConversation();
                return created?.agentSessionId || null;
              }}
            />
            {quickInterviewDraft ? (
              <div
                className="mt-4 rounded-xl border border-primary-200 bg-primary-50/70 p-4 dark:border-primary-800 dark:bg-primary-900/20"
                aria-label="快速模拟面试确认"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-primary-900 dark:text-primary-100">开始文字模拟面试</p>
                    <p className="mt-1 text-xs leading-5 text-primary-700/80 dark:text-primary-300/80">
                      已按你的描述整理参数，确认后才会创建面试并生成题目。
                    </p>
                    <p className="mt-1 max-w-xl truncate text-[11px] text-slate-500 dark:text-slate-400" title={quickInterviewDraft.sourceMessage}>
                      原始请求：{quickInterviewDraft.sourceMessage}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearQuickInterviewHandoff(inputDraftKey);
                      setQuickInterviewDraft(null);
                      setQuickInterviewError('');
                    }}
                    className="rounded-lg p-1 text-slate-400 hover:bg-white/70 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    aria-label="取消快速模拟面试"
                  >
                    <XCircle className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-lg bg-white/70 px-3 py-2 dark:bg-slate-800/70">
                    <span className="text-slate-500 dark:text-slate-400">面试方向</span>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">{quickInterviewDraft.skillLabel}</p>
                  </div>
                  <div className="rounded-lg bg-white/70 px-3 py-2 dark:bg-slate-800/70">
                    <span className="text-slate-500 dark:text-slate-400">难度</span>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">
                      {quickInterviewDraft.difficulty === 'junior' ? '初级' : quickInterviewDraft.difficulty === 'senior' ? '高级' : '中级'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white/70 px-3 py-2 dark:bg-slate-800/70">
                    <span className="text-slate-500 dark:text-slate-400">题目数量</span>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">{quickInterviewDraft.questionCount} 道</p>
                  </div>
                  <div className="rounded-lg bg-white/70 px-3 py-2 dark:bg-slate-800/70">
                    <span className="text-slate-500 dark:text-slate-400">简历</span>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">
                      {quickInterviewDraft.useResume ? '使用当前简历' : '不使用简历'}
                    </p>
                  </div>
                </div>
                {quickInterviewError ? (
                  <p className="mt-3 text-xs text-rose-600 dark:text-rose-300">{quickInterviewError}</p>
                ) : null}
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      clearQuickInterviewHandoff(inputDraftKey);
                      setQuickInterviewDraft(null);
                      setQuickInterviewError('');
                    }}
                    className="btn-secondary rounded-lg px-3 py-2 text-xs"
                    disabled={quickInterviewStarting}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void startQuickInterview()}
                    className="btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={quickInterviewStarting}
                  >
                    {quickInterviewStarting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    {quickInterviewStarting ? '正在创建...' : '确认并开始面试'}
                  </button>
                </div>
              </div>
            ) : null}
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-2">
              Enter 发送，Shift + Enter 换行 · 单条最多 {MAX_AGENT_MESSAGE_CHARS} 字符 · 已输入 {input.length}/{MAX_AGENT_MESSAGE_CHARS}
            </p>
            </> : null}
            {showActionManagement ? (
              <AgentActionsView
                interview={interview}
                actions={actions}
                actionsLoading={actionsLoading}
                actionNotice={actionNotice}
                actionBusyId={actionBusyId}
                actionFeedback={actionFeedback}
                editingActionId={editingActionId}
                editingActionContent={editingActionContent}
                scheduleDraftForm={scheduleDraftForm}
                trainingTasks={trainingTasks}
                trainingTasksLoading={trainingTasksLoading}
                trainingTaskBusyId={trainingTaskBusyId}
                onChangeScheduleDraft={setScheduleDraftForm}
                onSaveScheduleAction={() => void saveScheduleAction()}
                onChangeEditingActionContent={setEditingActionContent}
                onStartEditAction={startEditAgentAction}
                onCancelEditAction={cancelEditAgentAction}
                onSaveEditedAction={(actionId) => void saveEditedAgentAction(actionId)}
                onConfirmAction={(actionId) => void confirmAgentAction(actionId)}
                onCancelAction={(actionId) => void cancelAgentAction(actionId)}
                onRetryAction={(actionId) => void retryAgentAction(actionId)}
                onCopyAction={(action) => void copyAgentAction(action)}
                onDownloadAction={downloadAgentAction}
                onStartFollowUpInterview={(action) => void startFollowUpInterview(action)}
                onDownloadInterviewReport={(action) => void downloadInterviewReport(action)}
                onOpenResumeEditor={openResumeEditor}
                onOpenSchedulePage={() => navigate('/interview-schedule')}
                onStartTrainingTask={(task) => void startTrainingTask(task)}
                onUpdateTrainingTask={(task, status) => void updateTrainingTask(task, status)}
              />
            ) : null}
          </div>
        </section>
        </div>
      </div> : null}
    </div>
  );
}
