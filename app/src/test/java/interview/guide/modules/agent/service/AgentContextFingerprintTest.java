package interview.guide.modules.agent.service;

import interview.guide.modules.agent.model.AgentSource;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AgentContextFingerprintTest {

    @Test
    void computesDeterministicFingerprintAndBudgetBreakdown() {
        AgentContextService.AgentContext ctx = new AgentContextService.AgentContext(
            "report-body",
            "java-backend",
            "skill-ref",
            "rag-chunk-1",
            "query",
            List.of(new AgentSource("kb", "Java Concurrency", 0.9, "doc-1")),
            "long-term-memory",
            List.of("JVM GC"),
            "session-summary"
        );

        AgentContextFingerprint fp1 = AgentContextFingerprint.compute(ctx);
        AgentContextFingerprint fp2 = AgentContextFingerprint.compute(ctx);

        assertEquals(fp1.fingerprint(), fp2.fingerprint());
        assertEquals(16, fp1.fingerprint().length());
        assertEquals("report-body".length(), fp1.reportChars());
        assertEquals("rag-chunk-1".length(), fp1.ragChars());
        assertEquals(1, fp1.sourceCount());
        assertTrue(fp1.totalChars() > 0);
        assertTrue(fp1.toTraceSummary().contains("fp=" + fp1.fingerprint()));
    }

    @Test
    void fingerprintChangesWhenContextChanges() {
        AgentContextService.AgentContext ctxA = new AgentContextService.AgentContext(
            "report-A", "java", "", "", "", List.of()
        );
        AgentContextService.AgentContext ctxB = new AgentContextService.AgentContext(
            "report-B", "java", "", "", "", List.of()
        );

        assertNotEquals(
            AgentContextFingerprint.compute(ctxA).fingerprint(),
            AgentContextFingerprint.compute(ctxB).fingerprint()
        );
    }
}
