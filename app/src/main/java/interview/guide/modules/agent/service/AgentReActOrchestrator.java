package interview.guide.modules.agent.service;

import interview.guide.common.ai.LlmProviderRegistry;
import interview.guide.common.ai.PromptSanitizer;
import interview.guide.common.ai.PromptSecurityConstants;
import interview.guide.modules.agent.metrics.AgentMetrics;
import interview.guide.modules.agent.metrics.AgentRunBudgetExceededException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.chat.model.ToolContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * 动态多轮 ReAct 编排器（Think -> Tool Call -> Observe -> Reflect）。
 *
 * <p>与静态预规划核对不同，本编排器在每一轮把当前已获得的真实工具观察结果反馈给模型，
 * 由模型动态决定继续调用下一个受控工具（含修正参数）或结束收集进入最终流式回答：
 * <ul>
 *   <li>严格遵守 {@link AgentToolRegistry} 能力白名单、超时、只读重试与写操作不重试策略；</li>
 *   <li>透传服务端构造的 {@link ToolContext}（owner/session/runTracker），杜绝越权；</li>
 *   <li>内置循环检测、写草稿后即时止步、取消感知与总预算熔断；</li>
 *   <li>不依赖第三方网关的流式 tool-call continuation，兼容各类 OpenAI 协议模型。</li>
 * </ul>
 * </p>
 */
@Slf4j
@Service
public class AgentReActOrchestrator {
    private static final int MAX_OBSERVATION_CHARS = 1_800;
    private static final int MAX_TRACE_OBSERVATION_CHARS = 240;
    private static final int MAX_ARGS_PREVIEW_CHARS = 120;
    private static final ExecutorService TOOL_EXECUTOR = Executors.newVirtualThreadPerTaskExecutor();

    private final LlmProviderRegistry llmProviderRegistry;
    private final AgentToolRegistry toolRegistry;
    private final PromptSanitizer promptSanitizer;
    private final AgentRetryProperties retryProperties;
    private final AgentMetrics agentMetrics;
    private final AgentAuditService agentAuditService;
    private final ObjectMapper objectMapper;

    @Autowired
    public AgentReActOrchestrator(
        LlmProviderRegistry llmProviderRegistry,
        AgentToolRegistry toolRegistry,
        PromptSanitizer promptSanitizer,
        AgentRetryProperties retryProperties,
        AgentMetrics agentMetrics,
        @Autowired(required = false) AgentAuditService agentAuditService,
        ObjectMapper objectMapper
    ) {
        this.llmProviderRegistry = llmProviderRegistry;
        this.toolRegistry = toolRegistry;
        this.promptSanitizer = promptSanitizer;
        this.retryProperties = retryProperties;
        this.agentMetrics = agentMetrics;
        this.agentAuditService = agentAuditService;
        this.objectMapper = objectMapper;
    }

    public ReActResult execute(
        String providerId,
        String userMessage,
        AgentContextService.AgentContext context,
        Set<String> allowedToolNames,
        Map<String, Object> toolContextMap,
        AgentMetrics.RunTracker runTracker,
        int stepOffset,
        BooleanSupplier isCancelled,
        Consumer<AgentLoopEngine.LoopIteration> progressListener
    ) {
        if (allowedToolNames == null || allowedToolNames.isEmpty()) {
            return ReActResult.skipped("no_tools_allowed");
        }
        List<AgentToolDescriptor> availableTools = toolRegistry.descriptors().stream()
            .filter(descriptor -> allowedToolNames.contains(descriptor.name()))
            .toList();
        if (availableTools.isEmpty()) {
            return ReActResult.skipped("no_registered_tools");
        }

        int maxRounds = Math.max(1, retryProperties.getReactMaxRounds());
        List<AgentLoopEngine.LoopIteration> iterations = new ArrayList<>();
        List<String> scratchpadEntries = new ArrayList<>();
        Set<String> executedTools = new LinkedHashSet<>();
        boolean draftWriteExecuted = false;
        String lastCallSignature = null;
        String termination = "completed";

        for (int round = 1; round <= maxRounds; round++) {
            if (isCancelled != null && isCancelled.getAsBoolean()) {
                termination = "cancelled";
                break;
            }
            Decision decision = decideNextAction(
                providerId, userMessage, context, availableTools, scratchpadEntries, round, maxRounds, runTracker
            );
            if (decision == null || !"tool".equalsIgnoreCase(decision.action()) || decision.tool() == null || decision.tool().isBlank()) {
                termination = decision == null ? "decision_fallback" : "finished_by_model";
                break;
            }

            AgentToolDescriptor descriptor = availableTools.stream()
                .filter(item -> item.name().equals(decision.tool()))
                .findFirst()
                .orElse(null);
            int iterationNumber = stepOffset + round;
            if (descriptor == null) {
                String reason = "工具不在本轮白名单内: " + decision.tool();
                AgentLoopEngine.LoopIteration rejected = new AgentLoopEngine.LoopIteration(
                    iterationNumber,
                    "react:" + decision.tool(),
                    reason,
                    "failed",
                    1,
                    0L,
                    "tool_not_allowed"
                );
                iterations.add(rejected);
                notifyProgress(progressListener, rejected);
                scratchpadEntries.add("第 " + round + " 轮：尝试调用未授权工具 " + decision.tool() + "，已拒绝。");
                termination = "tool_rejected";
                break;
            }

            String argumentsJson = decision.argumentsJson() == null || decision.argumentsJson().isBlank()
                ? "{}" : decision.argumentsJson();
            String signature = descriptor.name() + "|" + argumentsJson;
            if (signature.equals(lastCallSignature)) {
                termination = "cycle_detected";
                break;
            }
            lastCallSignature = signature;

            ToolExecutionOutcome outcome = invokeTool(descriptor, argumentsJson, toolContextMap, runTracker);
            String actionLabel = descriptor.name() + "(" + preview(argumentsJson, MAX_ARGS_PREVIEW_CHARS) + ")";
            String safeObservation = promptSanitizer.sanitize(outcome.observation());
            AgentLoopEngine.LoopIteration iteration = new AgentLoopEngine.LoopIteration(
                iterationNumber,
                actionLabel,
                preview(safeObservation, MAX_TRACE_OBSERVATION_CHARS),
                outcome.success() ? "completed" : "failed",
                outcome.attempts(),
                outcome.durationMillis(),
                outcome.failureReason()
            );
            iterations.add(iteration);
            notifyProgress(progressListener, iteration);
            if (agentMetrics != null) {
                agentMetrics.recordLoopStep(iteration.status(), Duration.ofMillis(outcome.durationMillis()));
            }

            StringBuilder entry = new StringBuilder();
            entry.append("第 ").append(round).append(" 轮 [").append(descriptor.name()).append("]");
            if (decision.thought() != null && !decision.thought().isBlank()) {
                entry.append(" 意图：").append(preview(decision.thought(), 120));
            }
            entry.append("\n观察结果：").append(preview(safeObservation, MAX_OBSERVATION_CHARS));
            scratchpadEntries.add(entry.toString());

            if (outcome.success()) {
                executedTools.add(descriptor.name());
                if (descriptor.riskLevel() == AgentToolDescriptor.RiskLevel.DRAFT_WRITE) {
                    draftWriteExecuted = true;
                    termination = "draft_created";
                    break;
                }
            } else if ("budget_exceeded".equals(outcome.failureReason())) {
                termination = "budget_exceeded";
                break;
            }
        }

        if (iterations.size() >= maxRounds && "completed".equals(termination)) {
            termination = "max_rounds_reached";
        }
        String scratchpad = scratchpadEntries.isEmpty()
            ? ""
            : "以下是动态 ReAct 工具循环真实执行的观察结果（按时间顺序，请严格基于真实结果作答，不得编造未查到的数据）：\n"
                + String.join("\n\n", scratchpadEntries);
        return new ReActResult(
            List.copyOf(iterations),
            scratchpad,
            termination,
            Set.copyOf(executedTools),
            draftWriteExecuted
        );
    }

    private Decision decideNextAction(
        String providerId,
        String userMessage,
        AgentContextService.AgentContext context,
        List<AgentToolDescriptor> availableTools,
        List<String> scratchpadEntries,
        int round,
        int maxRounds,
        AgentMetrics.RunTracker runTracker
    ) {
        String systemPrompt = """
            你是面试教练 Agent 的 ReAct 决策器。请根据用户问题、已有观察结果和可用工具，决定下一步动作。
            只输出一个合法 JSON 对象，不要输出任何额外解释或 Markdown 文本：
            - 需要调用工具时输出：{"thought":"简短理由","action":"tool","tool":"工具名","arguments":{...}}
            - 信息已经足够回答、或不需要调用工具时输出：{"thought":"简短理由","action":"finish","reason":"已具备回答条件"}
            规则：
            1. 只能从可用工具列表中选择 tool，且 arguments 必须符合该工具的 JSON Schema。
            2. 不要重复调用完全相同的工具与参数；查不到数据时直接 finish 并如实说明。
            3. 写草稿类工具（DRAFT_WRITE）仅在用户明确要求创建草稿/日程/任务/记忆时调用。
            """ + PromptSecurityConstants.ANTI_INJECTION_INSTRUCTION;

        StringBuilder userPrompt = new StringBuilder();
        userPrompt.append("当前轮次：").append(round).append("/").append(maxRounds).append("\n");
        userPrompt.append("用户请求：").append(promptSanitizer.wrapWithDelimiters("react-user", userMessage)).append("\n");
        if (context != null && context.skillId() != null && !context.skillId().isBlank()) {
            userPrompt.append("当前面试方向：").append(context.skillId()).append("\n");
        }
        userPrompt.append("可用工具列表：\n");
        for (AgentToolDescriptor tool : availableTools) {
            userPrompt.append("- ").append(tool.name())
                .append(" [").append(tool.riskLevel().name()).append("] ")
                .append("schema=").append(tool.inputSchema()).append("\n");
        }
        if (!scratchpadEntries.isEmpty()) {
            userPrompt.append("\n已完成的工具观察：\n").append(String.join("\n\n", scratchpadEntries));
        }

        for (String candidate : llmProviderRegistry.resolveChatProviderCandidates(providerId)) {
            AgentMetrics.ModelCallTracker callTracker = null;
            try {
                if (agentMetrics != null) {
                    callTracker = agentMetrics.startModelCall(candidate, runTracker);
                }
                ChatClient client = llmProviderRegistry.getPlainChatClient(candidate);
                String raw = client.prompt()
                    .system(systemPrompt)
                    .user(userPrompt.toString())
                    .call()
                    .content();
                if (agentMetrics != null) {
                    agentMetrics.finishModelCall(callTracker, "success");
                }
                Decision parsed = parseDecision(raw);
                if (parsed != null) {
                    return parsed;
                }
            } catch (AgentRunBudgetExceededException budgetExceeded) {
                if (agentMetrics != null) {
                    agentMetrics.finishModelCall(callTracker, "failure");
                }
                return new Decision("达到模型调用预算上限", "finish", null, null, "budget_exceeded");
            } catch (Throwable error) {
                if (agentMetrics != null) {
                    agentMetrics.finishModelCall(callTracker, "failure");
                }
                log.debug("ReAct 决策轮次失败，尝试下一个 Provider: provider={}", candidate, error);
            }
        }
        return null;
    }

    Decision parseDecision(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.startsWith("```")) {
            int firstNewline = trimmed.indexOf('\n');
            int lastFence = trimmed.lastIndexOf("```");
            if (firstNewline > 0 && lastFence > firstNewline) {
                trimmed = trimmed.substring(firstNewline + 1, lastFence).trim();
            }
        }
        int start = trimmed.indexOf('{');
        int end = trimmed.lastIndexOf('}');
        if (start < 0 || end <= start) {
            return null;
        }
        String jsonCandidate = trimmed.substring(start, end + 1);
        try {
            JsonNode node = objectMapper.readTree(jsonCandidate);
            if (node == null || !node.isObject()) {
                return null;
            }
            String action = text(node.get("action"));
            if (action.isBlank()) {
                return null;
            }
            String thought = text(node.get("thought"));
            String tool = text(node.get("tool"));
            String reason = text(node.get("reason"));
            JsonNode argsNode = node.get("arguments");
            String argsJson = argsNode == null || argsNode.isNull()
                ? "{}"
                : argsNode.isString() ? argsNode.asString() : objectMapper.writeValueAsString(argsNode);
            return new Decision(thought, action, tool, argsJson, reason);
        } catch (RuntimeException error) {
            log.debug("解析 ReAct 决策 JSON 失败: {}", preview(jsonCandidate, 160), error);
            return null;
        }
    }

    private ToolExecutionOutcome invokeTool(
        AgentToolDescriptor descriptor,
        String argumentsJson,
        Map<String, Object> toolContextMap,
        AgentMetrics.RunTracker runTracker
    ) {
        long startedNanos = System.nanoTime();
        int maxAttempts = descriptor.retryPolicy() == AgentToolDescriptor.RetryPolicy.SAFE_READ_ONLY
            ? Math.max(1, descriptor.maxAttempts())
            : 1;
        int attempts = 0;
        String lastFailure = null;
        while (attempts < maxAttempts) {
            attempts++;
            try {
                if (runTracker != null) {
                    runTracker.reserveToolCall();
                }
                recordAudit(runTracker, "TOOL_STARTED", descriptor.name(), "running");
                String result = executeWithTimeout(
                    descriptor, argumentsJson, toolContextMap, descriptor.timeoutMillis()
                );
                long durationMillis = elapsedMillis(startedNanos);
                recordAudit(runTracker, "TOOL_CALLED", descriptor.name(), "success");
                return new ToolExecutionOutcome(
                    true,
                    result == null || result.isBlank() ? "(工具返回空结果)" : result,
                    attempts,
                    durationMillis,
                    null
                );
            } catch (AgentRunBudgetExceededException budgetExceeded) {
                long durationMillis = elapsedMillis(startedNanos);
                recordAudit(runTracker, "TOOL_CALLED", descriptor.name(), "budget_exceeded");
                return new ToolExecutionOutcome(
                    false,
                    "已达到单次运行工具调用预算上限。",
                    attempts,
                    durationMillis,
                    "budget_exceeded"
                );
            } catch (TimeoutException timeout) {
                lastFailure = "timeout";
                recordAudit(runTracker, "TOOL_CALLED", descriptor.name(), "timeout");
            } catch (Throwable error) {
                lastFailure = error.getClass().getSimpleName();
                recordAudit(runTracker, "TOOL_CALLED", descriptor.name(), "failure");
                log.debug("ReAct 工具调用失败: tool={}, attempt={}", descriptor.name(), attempts, error);
            }
        }
        return new ToolExecutionOutcome(
            false,
            "工具 " + descriptor.name() + " 调用失败（" + lastFailure + "）。",
            attempts,
            elapsedMillis(startedNanos),
            lastFailure
        );
    }

    private String executeWithTimeout(
        AgentToolDescriptor descriptor,
        String argumentsJson,
        Map<String, Object> toolContextMap,
        long timeoutMillis
    ) throws Exception {
        ToolContext toolContext = toolContextMap == null || toolContextMap.isEmpty()
            ? new ToolContext(Map.of())
            : new ToolContext(toolContextMap);
        Future<String> future = TOOL_EXECUTOR.submit(
            () -> descriptor.callback().call(argumentsJson, toolContext)
        );
        try {
            return future.get(Math.max(500L, timeoutMillis), TimeUnit.MILLISECONDS);
        } catch (TimeoutException timeout) {
            future.cancel(true);
            throw timeout;
        } catch (ExecutionException execution) {
            Throwable cause = execution.getCause();
            if (cause instanceof Exception exception) {
                throw exception;
            }
            throw new IllegalStateException("工具执行异常", cause);
        } catch (InterruptedException interrupted) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw interrupted;
        }
    }

    private void recordAudit(
        AgentMetrics.RunTracker runTracker, String action, String toolName, String result
    ) {
        if (agentAuditService != null) {
            agentAuditService.recordRunTrace(runTracker, action, "agent-react-tool", toolName, result);
        }
    }

    private void notifyProgress(
        Consumer<AgentLoopEngine.LoopIteration> listener, AgentLoopEngine.LoopIteration iteration
    ) {
        if (listener != null && iteration != null) {
            try {
                listener.accept(iteration);
            } catch (RuntimeException error) {
                log.debug("通知 ReAct 进度监听器失败", error);
            }
        }
    }

    private static String text(JsonNode node) {
        return node == null || node.isNull() ? "" : node.asString("").trim();
    }

    private static long elapsedMillis(long startedNanos) {
        return Math.max(0L, (System.nanoTime() - startedNanos) / 1_000_000L);
    }

    private static String preview(String value, int maxChars) {
        if (value == null) {
            return "";
        }
        String compact = value.replaceAll("\\s+", " ").trim();
        return compact.length() <= maxChars ? compact : compact.substring(0, maxChars) + "...";
    }

    record Decision(
        String thought,
        String action,
        String tool,
        String argumentsJson,
        String reason
    ) {
    }

    private record ToolExecutionOutcome(
        boolean success,
        String observation,
        int attempts,
        long durationMillis,
        String failureReason
    ) {
    }

    public record ReActResult(
        List<AgentLoopEngine.LoopIteration> iterations,
        String scratchpad,
        String termination,
        Set<String> executedTools,
        boolean draftWriteExecuted
    ) {
        public static ReActResult skipped(String reason) {
            return new ReActResult(List.of(), "", reason, Set.of(), false);
        }
    }
}
