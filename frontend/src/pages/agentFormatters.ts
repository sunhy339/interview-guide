import { getErrorMessage } from '../api/request';
import { ROUTES } from '../constants/routes';
import type { AgentGoal, AgentHistoryMessage } from '../types/agent';
import type { QuickInterviewIntent } from './agentIntent';
import type { QuickInterviewHandoff } from '../utils/agentQuickInterview';

export type RunStatus = 'idle' | 'running' | 'waiting' | 'completed' | 'error' | 'cancelled';
export type StepStatus = 'pending' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export interface AgentStep {
  id: string;
  title: string;
  description: string;
  status: StepStatus;
}

export interface AgentMessage {
  id: number;
  role: 'assistant' | 'user';
  content: string;
  localOnly?: boolean;
}

export interface ScheduleDraftForm {
  messageId: number;
  companyName: string;
  position: string;
  interviewTime: string;
  timeZone?: string;
  notes: string;
}

export type QuickInterviewDraft = QuickInterviewIntent & {
  requestId: string;
  sourceMessage: string;
};

export interface QuickStarterPrompt {
  id: string;
  badge: string;
  title: string;
  prompt: string;
  goal?: AgentGoal;
}

export const AUDIT_RETRY_DELAYS_MS = [500, 1000, 2000];
export const ALL_USAGE_SOURCES = '__all__';
export const UNLINKED_USAGE_SOURCE = '__unlinked__';
export const MAX_HISTORY_MESSAGES = 32;
export const MAX_AGENT_MESSAGE_CHARS = 4000;
export const MAX_RECONCILIATION_ATTEMPTS = 300;
export const RECONCILIATION_INTERVAL_MS = 3000;

export const GENERAL_STARTER_PROMPTS: QuickStarterPrompt[] = [
  {
    id: 'resume-audit',
    badge: '简历优化',
    title: '诊断简历亮点与风险点',
    prompt: '请帮我梳理一份 Java 后端岗位面试中，简历项目经历最容易被深挖的 5 个问题，并给出 STAR 法则改写模板。',
    goal: 'general',
  },
  {
    id: 'kb-quiz',
    badge: '高频抽测',
    title: '出 5 道核心八股 + 场景题',
    prompt: '请围绕 Spring Boot、MySQL 事务与索引优化、Redis 缓存一致性，给我出 5 道面试高频题并附带考察要点。',
    goal: 'practice',
  },
  {
    id: 'study-plan',
    badge: '突击计划',
    title: '制定 7 天面试冲刺路线',
    prompt: '我一周后有一场 Java 开发工程师面试，请帮我制定一份按天拆解的 7 天面试突击复盘计划，每天包含核心目标与自测题。',
    goal: 'plan',
  },
  {
    id: 'schedule-mock',
    badge: '受控动作',
    title: '安排一场模拟面试日程',
    prompt: '帮我安排明天晚上 8 点的 Java 后端模拟面试日程，重点演练项目深挖和 MySQL 优化。',
    goal: 'general',
  },
];

export const INTERVIEW_STARTER_PROMPTS: QuickStarterPrompt[] = [
  {
    id: 'deep-review',
    badge: '深度复盘',
    title: '定位本场核心失分点',
    prompt: '请结合本场面试报告，按优先级列出我最需要补齐的 3 个薄弱点，并说明面试官真正的考察意图。',
    goal: 'review',
  },
  {
    id: 'targeted-drill',
    badge: '专项追问',
    title: '针对薄弱项生成追问题',
    prompt: '请围绕本场得分偏低的题目，为我生成 5 道递进式追问题，并给出高分回答思路。',
    goal: 'practice',
  },
  {
    id: 'action-plan',
    badge: '提升计划',
    title: '生成可落地的 7 天训练计划',
    prompt: '基于本场面试表现，帮我制定一份 7 天针对性提升计划，明确每天的复习主题和检验标准。',
    goal: 'plan',
  },
  {
    id: 'resume-alignment',
    badge: '表达重构',
    title: '重构我的高分回答话术',
    prompt: '请挑出本场回答最薄弱的 2 道题，帮我改写成结构清晰、有指标有原理的面试高分回答范本。',
    goal: 'review',
  },
];

export const goalOptions: Array<{ id: AgentGoal; title: string; description: string }> = [
  { id: 'general', title: '通用对话', description: '直接回答问题，按需使用已添加的资料' },
  { id: 'review', title: '复盘本场面试', description: '分析表现，提炼优势和改进点' },
  { id: 'practice', title: '针对性训练', description: '围绕薄弱知识点生成练习题' },
  { id: 'plan', title: '制定训练计划', description: '拆解目标，安排下一步行动' },
];

export const createWelcomeMessage = (): AgentMessage => ({
  id: 1,
  role: 'assistant',
  content: '你好，我是你的 AI 面试教练。你可以直接提问，也可以在输入区添加简历、面试报告或上传文件作为本轮资料。',
});

export const createInitialSteps = (general = false): AgentStep[] => general ? [
  { id: 'context', title: '整理当前问题', description: '读取本轮消息和已明确添加的资料', status: 'pending' },
  { id: 'planning', title: '判断是否需要工具', description: '仅在用户明确需要时查询资料或执行动作', status: 'pending' },
  { id: 'loop', title: '执行受控 Agent Loop', description: '按有限步骤处理当前请求', status: 'pending' },
  { id: 'insight', title: '组织回答', description: '围绕当前问题整理可靠信息', status: 'pending' },
  { id: 'action', title: '直接输出结果', description: '用清晰的 Markdown 回复，不套用面试复盘模板', status: 'pending' },
] : [
  { id: 'context', title: '整理面试上下文', description: '读取本场面试的问题、回答和评分', status: 'pending' },
  { id: 'planning', title: '规划处理路径', description: '确定是否需要 Skill 或知识库资料支持', status: 'pending' },
  { id: 'loop', title: '执行受控 Agent Loop', description: '按有限步骤调用工具并汇总可验证上下文', status: 'pending' },
  { id: 'insight', title: '识别表现模式', description: '归纳回答中的优势、风险和知识盲区', status: 'pending' },
  { id: 'retrieval', title: '检索相关知识', description: '结合 Skill 和知识库补充训练依据', status: 'pending' },
  { id: 'action', title: '生成下一步建议', description: '给出可执行的训练任务和追问方向', status: 'pending' },
];

export function errorMessage(error: unknown) {
  return getErrorMessage(error);
}

export function isAuthenticationError(error: unknown) {
  return errorMessage(error) === '请先登录';
}

export function isRetryableReadError(error: unknown) {
  const message = errorMessage(error);
  return message.startsWith('网络连接失败') || /HTTP (429|5\d\d)/.test(message);
}

export function retryRead<T>(read: () => Promise<T>, delays = AUDIT_RETRY_DELAYS_MS): Promise<T> {
  let attempt = 0;
  const run = (): Promise<T> => read().catch((error: unknown) => {
    if (!isRetryableReadError(error) || attempt >= delays.length) throw error;
    const delay = delays[attempt];
    attempt += 1;
    return new Promise<void>((resolve) => window.setTimeout(resolve, delay)).then(run);
  });
  return run();
}

export function usageSourceKey(interviewSessionId?: string | null, agentSessionId?: string | null) {
  return interviewSessionId && agentSessionId
    ? `${interviewSessionId}::${agentSessionId}`
    : UNLINKED_USAGE_SOURCE;
}

export function usageSourceLabel(
  interviewSessionId?: string | null,
  interviewTitle?: string | null,
  agentSessionId?: string | null,
  agentSessionTitle?: string | null,
) {
  const interview = interviewTitle || interviewSessionId || '未关联面试';
  const agent = agentSessionTitle || agentSessionId || '未关联会话';
  return `${interview} · ${agent}`;
}

export function formatDate(value?: string | null) {
  if (!value) return '暂无时间';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDurationMillis(value: number) {
  const totalSeconds = Math.max(0, Math.round(value / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

export function promptPrefixLabel(version?: string | null, fingerprint?: string | null) {
  if (!version && !fingerprint) return null;
  const shortFingerprint = fingerprint ? `${fingerprint.slice(0, 12)}…` : null;
  return `${version || '未知版本'}${shortFingerprint ? ` · 指纹 ${shortFingerprint}` : ''}`;
}

export function formatRunStatus(status?: string | null) {
  const labels: Record<string, string> = {
    WAITING_USER: '等待确认',
    COMPLETED: '已完成',
    FAILED: '失败',
    CANCELLED: '已取消',
  };
  return labels[status || ''] || status || '未知状态';
}

export function waitingRunNotice(runStep?: string | null, notice?: string | null) {
  if (notice) return notice;
  if (runStep === 'waiting_input') return 'Agent 需要补充信息，请直接在输入框继续回复；补充后会接着当前任务处理。';
  return 'Agent 已生成待确认动作，请在动作卡片中确认或取消。';
}

export function runStatusClass(status?: string | null) {
  if (status === 'FAILED') return 'text-rose-600 dark:text-rose-300';
  if (status === 'CANCELLED') return 'text-slate-500 dark:text-slate-400';
  if (status === 'WAITING_USER') return 'text-amber-600 dark:text-amber-300';
  return 'text-emerald-600 dark:text-emerald-300';
}

export function agentSessionHref(interviewSessionId?: string | null, agentSessionId?: string | null) {
  if (!interviewSessionId) return null;
  const params = new URLSearchParams({ sessionId: interviewSessionId });
  if (agentSessionId) params.set('agentSessionId', agentSessionId);
  return `${ROUTES.agent}?${params.toString()}`;
}

export function formatAuditAction(action: string) {
  const labels: Record<string, string> = {
    RUN_STARTED: '开始运行',
    RUN_COMPLETED: '运行完成',
    RUN_FAILED: '运行失败',
    RUN_CANCELLED: '取消运行',
    MEMORY_REMEMBERED: '写入记忆',
    MEMORY_UPDATED: '更新记忆',
    MEMORY_DELETED: '删除记忆',
    MEMORY_CLEARED: '清除记忆',
    ACTION_PROPOSED: '提出动作',
    ACTION_CONFIRMED: '确认动作',
    ACTION_RUNNING: '执行动作',
    ACTION_RETRY: '重试动作',
    ACTION_SUCCEEDED: '动作完成',
    ACTION_DRAFT_UPDATED: '修改动作草稿',
    ACTION_CANCELLED: '取消动作',
    ACTION_FAILED: '动作失败',
    TOOL_STARTED: '工具开始',
    TOOL_CALLED: '工具完成',
    PROMPT_INJECTION_DETECTED: '请求已净化',
    CONTEXT_INJECTION_DETECTED: '资料已净化',
    TOOL_SECURITY_REJECTED: '工具安全拒绝',
    ACTION_RECOVERED: '恢复中断动作',
    TRAINING_TASK_CREATED: '创建训练任务',
    TRAINING_TASK_STATUS_UPDATED: '更新训练任务',
  };
  return labels[action] || action;
}

export function formatAuditResult(result?: string | null) {
  const labels: Record<string, string> = {
    success: '成功',
    rejected: '已拒绝',
    sanitized: '已净化',
    failure: '失败',
  };
  return result ? (labels[result] || result) : '';
}

export function formatAgentActionStatus(status: string) {
  const labels: Record<string, string> = {
    PROPOSED: '待确认',
    CONFIRMED: '已确认',
    RUNNING: '执行中',
    SUCCEEDED: '已保存',
    FAILED: '失败',
    CANCELLED: '已取消',
  };
  return labels[status] || status;
}

export function agentActionResultClass(status: string) {
  if (status === 'FAILED') return 'text-rose-700 dark:text-rose-300';
  if (status === 'CANCELLED') return 'text-slate-500 dark:text-slate-400';
  return 'text-emerald-700 dark:text-emerald-300';
}

export function formatAgentActionEffect(effect?: string | null) {
  const labels: Record<string, string> = {
    DRAFT_SAVED: '已保存为独立草稿',
    DRAFT_WRITE: '已写入编辑草稿',
    MEMORY_WRITE: '已写入长期记忆',
    RESOURCE_CREATED: '已创建资源',
    RESOURCE_UPDATED: '已更新资源',
    RESOURCE_CANCELLED: '已取消资源',
    RESOURCE_REUSED: '已复用已有资源',
    READ_ONLY: '已校验，可读取',
    NO_EFFECT: '未产生业务副作用',
  };
  return effect ? (labels[effect] || effect) : '';
}

export function compactMemoryDraft(content: string) {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function defaultScheduleTime() {
  const next = new Date(Date.now() + 24 * 60 * 60 * 1000);
  next.setMinutes(0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:${pad(next.getMinutes())}`;
}

export function suggestInterviewTitle(content: string, fallback: string) {
  const heading = content
    .split('\n')
    .map((line) => line.replace(/^\s*#+\s*/, '').replace(/^[-*]\s*/, '').trim())
    .find((line) => line.length >= 4);
  const candidate = (heading || fallback).replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
  return candidate.slice(0, 120);
}

export function stableActionKey(kind: string, agentSessionId: string, content: string) {
  let hash = 2166136261;
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `auto:${kind}:${agentSessionId}:${(hash >>> 0).toString(16)}`;
}

export function getScoreTone(score: number | null | undefined) {
  if (score == null) return 'text-slate-400';
  if (score >= 80) return 'text-emerald-500';
  if (score >= 60) return 'text-amber-500';
  return 'text-rose-500';
}

export function buildAgentHistory(messages: AgentMessage[]): AgentHistoryMessage[] {
  return messages
    .filter((message) => !message.localOnly)
    .filter((message) => message.content.trim().length > 0)
    .slice(-MAX_HISTORY_MESSAGES)
    .map(({ role, content }) => ({ role, content }));
}

export function isExportableDocumentContent(content: string) {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (normalized.length < 120) return false;
  return !/(无法直接生成|不能直接生成|当前不能|暂时不能|请先.*(?:上传|绑定|添加).*(?:简历|资料)|只能输出.*(?:文字|文本)|没有可用.*(?:简历|资料))/i.test(normalized);
}

export function quickInterviewSummary(handoff: QuickInterviewHandoff) {
  const difficulty = handoff.difficulty === 'junior'
    ? '初级'
    : handoff.difficulty === 'senior' ? '高级' : '中级';
  return `已识别为快速模拟面试：${handoff.skillLabel} · ${difficulty} · ${handoff.questionCount} 道题 · ${handoff.useResume ? '使用当前简历' : '不使用简历'}。请确认后开始。`;
}

export function quickInterviewStartedSummary(handoff: QuickInterviewHandoff) {
  const difficulty = handoff.difficulty === 'junior'
    ? '初级'
    : handoff.difficulty === 'senior' ? '高级' : '中级';
  return `已创建快速模拟面试：${handoff.skillLabel} · ${difficulty} · ${handoff.questionCount} 道题 · ${handoff.useResume ? '使用当前简历' : '不使用简历'}，已进入面试流程。`;
}

export function appendQuickInterviewMessages(messages: AgentMessage[], handoff: QuickInterviewHandoff | null) {
  if (!handoff || messages.some((message) => message.localOnly && message.content === handoff.sourceMessage)) {
    return messages;
  }
  const assistantContent = handoff.state === 'started'
    ? quickInterviewStartedSummary(handoff)
    : quickInterviewSummary(handoff);
  const lastId = messages.reduce((max, message) => Math.max(max, message.id), 0);
  return [
    ...messages,
    { id: lastId + 1, role: 'user' as const, content: handoff.sourceMessage, localOnly: true },
    { id: lastId + 2, role: 'assistant' as const, content: assistantContent, localOnly: true },
  ];
}
