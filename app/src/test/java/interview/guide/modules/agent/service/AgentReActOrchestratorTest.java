package interview.guide.modules.agent.service;

import interview.guide.common.config.LlmProviderProperties;
import interview.guide.common.ai.LlmProviderRegistry;
import interview.guide.common.ai.PromptSanitizer;
import interview.guide.modules.agent.metrics.AgentMetrics;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.chat.model.ToolContext;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AgentReActOrchestratorTest {

    @Test
    void executesMultiTurnToolCallThenFinishes() {
        LlmProviderRegistry registry = mock(LlmProviderRegistry.class);
        AgentToolRegistry toolRegistry = mock(AgentToolRegistry.class);
        ChatClient chatClient = mock(ChatClient.class);
        ChatClient.ChatClientRequestSpec requestSpec = mock(ChatClient.ChatClientRequestSpec.class);
        ChatClient.CallResponseSpec callSpec = mock(ChatClient.CallResponseSpec.class);

        when(registry.resolveChatProviderCandidates(anyString())).thenReturn(List.of("default"));
        when(registry.getPlainChatClient("default")).thenReturn(chatClient);
        when(chatClient.prompt()).thenReturn(requestSpec);
        when(requestSpec.system(anyString())).thenReturn(requestSpec);
        when(requestSpec.user(anyString())).thenReturn(requestSpec);
        when(requestSpec.call()).thenReturn(callSpec);
        when(callSpec.content()).thenReturn(
            "```json\n{\"thought\":\"先查知识库\",\"action\":\"tool\",\"tool\":\"knowledge_base_search\",\"arguments\":{\"query\":\"MySQL 事务隔离级别\"}}\n```",
            "{\"thought\":\"已查到足够资料\",\"action\":\"finish\",\"reason\":\"done\"}"
        );

        AtomicInteger toolCalls = new AtomicInteger();
        ToolCallback kbTool = stubTool("knowledge_base_search", (input, ctx) -> {
            toolCalls.incrementAndGet();
            assertEquals("user-1", ctx.getContext().get("ownerKey"));
            return "{\"hits\":[{\"title\":\"MySQL MVCC\",\"snippet\":\"RR 使用 ReadView 实现可重复读\"}]}";
        });
        AgentToolDescriptor descriptor = new AgentToolDescriptor(
            "knowledge_base_search", "v1", AgentIntentRouter.Capability.RAG,
            AgentToolDescriptor.RiskLevel.READ_ONLY, false, true, "agent:rag:read",
            3_000L, 2, AgentToolDescriptor.RetryPolicy.SAFE_READ_ONLY,
            AgentToolDescriptor.Idempotency.IDEMPOTENT,
            AgentToolDescriptor.ResultContract.DATA_BOUNDARY,
            "{\"type\":\"object\"}", kbTool
        );
        when(toolRegistry.descriptors()).thenReturn(List.of(descriptor));

        AgentRetryProperties props = new AgentRetryProperties();
        props.setReactMaxRounds(5);
        AgentReActOrchestrator orchestrator = new AgentReActOrchestrator(
            registry, toolRegistry, new PromptSanitizer(new LlmProviderProperties()), props, null, null, new ObjectMapper()
        );

        List<AgentLoopEngine.LoopIteration> emitted = new ArrayList<>();
        AgentReActOrchestrator.ReActResult result = orchestrator.execute(
            "default",
            "帮我查知识库里的 MySQL 事务隔离级别",
            null,
            Set.of("knowledge_base_search"),
            Map.of("ownerKey", "user-1"),
            null,
            0,
            () -> false,
            emitted::add
        );

        assertEquals(1, toolCalls.get());
        assertEquals(1, result.iterations().size());
        assertEquals(1, emitted.size());
        assertEquals("finished_by_model", result.termination());
        assertTrue(result.executedTools().contains("knowledge_base_search"));
        assertTrue(result.scratchpad().contains("MySQL MVCC"));
        assertFalse(result.draftWriteExecuted());
    }

    @Test
    void stopsImmediatelyAfterDraftWriteAndDetectsCycles() {
        LlmProviderRegistry registry = mock(LlmProviderRegistry.class);
        AgentToolRegistry toolRegistry = mock(AgentToolRegistry.class);
        ChatClient chatClient = mock(ChatClient.class);
        ChatClient.ChatClientRequestSpec requestSpec = mock(ChatClient.ChatClientRequestSpec.class);
        ChatClient.CallResponseSpec callSpec = mock(ChatClient.CallResponseSpec.class);

        when(registry.resolveChatProviderCandidates(anyString())).thenReturn(List.of("default"));
        when(registry.getPlainChatClient("default")).thenReturn(chatClient);
        when(chatClient.prompt()).thenReturn(requestSpec);
        when(requestSpec.system(anyString())).thenReturn(requestSpec);
        when(requestSpec.user(anyString())).thenReturn(requestSpec);
        when(requestSpec.call()).thenReturn(callSpec);
        when(callSpec.content()).thenReturn(
            "{\"thought\":\"生成训练任务草稿\",\"action\":\"tool\",\"tool\":\"agent_action_draft\",\"arguments\":{\"operation\":\"training_task\",\"title\":\"复习索引\"}}"
        );

        ToolCallback draftTool = stubTool("agent_action_draft", (input, ctx) -> "{\"actionId\":\"act-1\",\"status\":\"PROPOSED\"}");
        AgentToolDescriptor descriptor = new AgentToolDescriptor(
            "agent_action_draft", "v1", AgentIntentRouter.Capability.ACTION,
            AgentToolDescriptor.RiskLevel.DRAFT_WRITE, true, true, "agent:action:draft",
            5_000L, 1, AgentToolDescriptor.RetryPolicy.NONE,
            AgentToolDescriptor.Idempotency.IDEMPOTENCY_KEYED,
            AgentToolDescriptor.ResultContract.ACTION_OR_CONFIRMATION,
            "{\"type\":\"object\"}", draftTool
        );
        when(toolRegistry.descriptors()).thenReturn(List.of(descriptor));

        AgentReActOrchestrator orchestrator = new AgentReActOrchestrator(
            registry, toolRegistry, new PromptSanitizer(new LlmProviderProperties()), new AgentRetryProperties(), null, null, new ObjectMapper()
        );

        AgentReActOrchestrator.ReActResult result = orchestrator.execute(
            "default",
            "帮我创建一个复习索引的训练任务",
            null,
            Set.of("agent_action_draft"),
            Map.of("ownerKey", "user-1"),
            null,
            2,
            () -> false,
            null
        );

        assertEquals("draft_created", result.termination());
        assertTrue(result.draftWriteExecuted());
        assertEquals(3, result.iterations().getFirst().iteration());
    }

    private static ToolCallback stubTool(
        String name, java.util.function.BiFunction<String, ToolContext, String> fn
    ) {
        return new ToolCallback() {
            @Override
            public ToolDefinition getToolDefinition() {
                return ToolDefinition.builder()
                    .name(name)
                    .description("stub " + name)
                    .inputSchema("{\"type\":\"object\"}")
                    .build();
            }

            @Override
            public String call(String toolInput) {
                return fn.apply(toolInput, new ToolContext(Map.of()));
            }

            @Override
            public String call(String toolInput, ToolContext toolContext) {
                return fn.apply(toolInput, toolContext);
            }
        };
    }
}
