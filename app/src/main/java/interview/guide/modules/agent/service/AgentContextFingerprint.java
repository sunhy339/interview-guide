package interview.guide.modules.agent.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Agent 上下文快照指纹与字符预算统计。
 *
 * <p>只输出截短 SHA-256 指纹与各段字符数，不记录任何原始业务正文，
 * 用于在 Run Trace 中观测上下文稳定性、Prefix Cache 复用率与 Token 增长趋势。</p>
 */
public record AgentContextFingerprint(
    String fingerprint,
    int reportChars,
    int skillChars,
    int ragChars,
    int memoryChars,
    int summaryChars,
    int sourceCount
) {
    private static final int SHORT_HASH_LEN = 16;

    public int totalChars() {
        return reportChars + skillChars + ragChars + memoryChars + summaryChars;
    }

    public String toTraceSummary() {
        return "fp=" + fingerprint
            + ",total=" + totalChars()
            + ",report=" + reportChars
            + ",rag=" + ragChars
            + ",mem=" + memoryChars
            + ",sum=" + summaryChars
            + ",src=" + sourceCount;
    }

    public static AgentContextFingerprint compute(AgentContextService.AgentContext context) {
        if (context == null) {
            return new AgentContextFingerprint(sha256Short("empty"), 0, 0, 0, 0, 0, 0);
        }
        String skillId = safe(context.skillId());
        String report = safe(context.interviewReport());
        String skillRef = safe(context.skillReference());
        String rag = safe(context.ragContext());
        String memory = safe(context.longTermMemory());
        String summary = safe(context.sessionSummary());
        int sources = context.sources() == null ? 0 : context.sources().size();

        String canonical = skillId + "\n---\n" + report + "\n---\n" + skillRef
            + "\n---\n" + rag + "\n---\n" + memory + "\n---\n" + summary;
        return new AgentContextFingerprint(
            sha256Short(canonical),
            report.length(),
            skillRef.length(),
            rag.length(),
            memory.length(),
            summary.length(),
            sources
        );
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private static String sha256Short(String input) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash).substring(0, SHORT_HASH_LEN);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 不可用", error);
        }
    }
}
