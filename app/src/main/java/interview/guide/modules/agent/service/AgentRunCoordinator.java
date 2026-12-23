package interview.guide.modules.agent.service;

import interview.guide.infrastructure.redis.RedisService;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.extern.slf4j.Slf4j;
import org.redisson.api.RBucket;
import org.redisson.client.codec.StringCodec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import reactor.core.Disposable;
import reactor.core.publisher.Sinks;

/**
 * Agent 运行协调器（会话级运行互斥锁、任务句柄与跨实例取消信号）。
 *
 * <p>默认同时维护进程内状态与可选的 Redis 租约/取消标记：
 * <ul>
 *   <li>本地使用 {@link ConcurrentHashMap} 保证零延迟响应与单元测试兼容；</li>
 *   <li>配置 {@link RedisService} 时，使用基于 {@code setIfAbsent} + TTL 的无线程亲和性租约，
 *       避免 Reactive 线程切换导致的 {@code RLock} 解锁异常，并支持跨实例观测取消信号。</li>
 * </ul>
 * </p>
 */
@Slf4j
@Service
public class AgentRunCoordinator {
    private static final String LOCK_KEY_PREFIX = "agent:run:lock:";
    private static final String CANCEL_KEY_PREFIX = "agent:run:cancel:";
    private static final Duration LOCK_LEASE_TTL = Duration.ofMinutes(10);
    private static final Duration CANCEL_FLAG_TTL = Duration.ofMinutes(5);

    private final Set<String> activeSessions = ConcurrentHashMap.newKeySet();
    private final Map<String, String> leaseTokens = new ConcurrentHashMap<>();
    private final Map<String, Sinks.One<Void>> cancellationSignals = new ConcurrentHashMap<>();
    private final Map<String, AgentTaskHandle> activeTasks = new ConcurrentHashMap<>();
    private final RedisService redisService;

    public AgentRunCoordinator() {
        this(null);
    }

    @Autowired
    public AgentRunCoordinator(@Autowired(required = false) RedisService redisService) {
        this.redisService = redisService;
    }

    /**
     * 尝试获取指定会话的运行租约。
     *
     * @param activeKey 会话标识（优先 agentSessionId，兜底 interviewSessionId）
     * @return 成功获取返回 true；若本地或分布式已有进行中的运行返回 false
     */
    public boolean tryAcquire(String activeKey) {
        if (activeKey == null || activeKey.isBlank()) {
            return false;
        }
        if (!activeSessions.add(activeKey)) {
            return false;
        }
        String token = UUID.randomUUID().toString();
        if (!acquireDistributedLease(activeKey, token)) {
            activeSessions.remove(activeKey);
            return false;
        }
        leaseTokens.put(activeKey, token);
        clearRemoteCancelFlag(activeKey);
        return true;
    }

    public Sinks.One<Void> registerCancellationSignal(String activeKey) {
        Sinks.One<Void> signal = Sinks.one();
        cancellationSignals.put(activeKey, signal);
        return signal;
    }

    public void registerTask(String sessionKey, AgentTaskHandle taskHandle) {
        if (sessionKey != null && !sessionKey.isBlank() && taskHandle != null) {
            activeTasks.put(sessionKey, taskHandle);
        }
    }

    /**
     * 释放会话租约、取消信号与任务句柄。
     *
     * @param lockKey 获取租约时使用的键
     * @param taskKey 注册任务句柄时使用的键（可能与 lockKey 相同或为解析后的 agentSessionId）
     * @param cancellationSignal 当前运行的取消信号
     * @param taskHandle 当前运行的任务句柄，可为空
     */
    public void release(
        String lockKey,
        String taskKey,
        Sinks.One<Void> cancellationSignal,
        AgentTaskHandle taskHandle
    ) {
        if (lockKey != null && !lockKey.isBlank()) {
            activeSessions.remove(lockKey);
            String token = leaseTokens.remove(lockKey);
            releaseDistributedLease(lockKey, token);
            if (cancellationSignal != null) {
                cancellationSignals.remove(lockKey, cancellationSignal);
            } else {
                cancellationSignals.remove(lockKey);
            }
        }
        if (taskKey != null && !taskKey.isBlank()) {
            if (taskHandle == null) {
                activeTasks.remove(taskKey);
            } else {
                activeTasks.remove(taskKey, taskHandle);
            }
        }
    }

    /**
     * 发出取消信号。若任务在本实例运行，立即中断本地订阅并触发持久化回调；
     * 若不在本实例运行，则写入分布式取消标记，供持有任务的实例感知。
     */
    public boolean cancel(String sessionId, CancelPersistenceCallback persistenceCallback) {
        if (sessionId == null || sessionId.isBlank()) {
            return false;
        }
        markRemoteCancelFlag(sessionId);
        AgentTaskHandle taskHandle = activeTasks.get(sessionId);
        if (taskHandle != null) {
            boolean shouldPersist = taskHandle.markCancellationPersisted();
            taskHandle.cancel();
            if (shouldPersist && persistenceCallback != null) {
                persistenceCallback.persistCancellation(taskHandle.assistantMessageId(), taskHandle.runId());
            }
            if (persistenceCallback != null) {
                persistenceCallback.finishProgress(taskHandle.assistantMessageId());
            }
            return true;
        }
        Sinks.One<Void> signal = cancellationSignals.get(sessionId);
        return signal != null && signal.tryEmitEmpty().isSuccess();
    }

    /** 检查是否收到跨实例的分布式取消标记。 */
    public boolean isRemotelyCancelled(String sessionId) {
        if (redisService == null || sessionId == null || sessionId.isBlank()) {
            return false;
        }
        try {
            return redisService.exists(CANCEL_KEY_PREFIX + sessionId);
        } catch (RuntimeException error) {
            log.debug("读取分布式取消标记失败，回退数据库状态检查: sessionId={}", sessionId, error);
            return false;
        }
    }

    public boolean isLocallyActive(String sessionId) {
        return sessionId != null && activeSessions.contains(sessionId);
    }

    public boolean isLocallyActive(String interviewSessionId, String agentSessionId) {
        return isLocallyActive(interviewSessionId) || isLocallyActive(agentSessionId);
    }

    private boolean acquireDistributedLease(String activeKey, String token) {
        if (redisService == null) {
            return true;
        }
        try {
            RBucket<String> bucket = redisService.getClient()
                .getBucket(LOCK_KEY_PREFIX + activeKey, StringCodec.INSTANCE);
            return bucket.setIfAbsent(token, LOCK_LEASE_TTL);
        } catch (RuntimeException error) {
            log.warn("获取 Redis Agent 运行租约失败，降级为单节点互斥: key={}", activeKey, error);
            return true;
        }
    }

    private void releaseDistributedLease(String activeKey, String expectedToken) {
        if (redisService == null || expectedToken == null) {
            return;
        }
        try {
            RBucket<String> bucket = redisService.getClient()
                .getBucket(LOCK_KEY_PREFIX + activeKey, StringCodec.INSTANCE);
            String current = bucket.get();
            if (expectedToken.equals(current)) {
                bucket.delete();
            }
        } catch (RuntimeException error) {
            log.debug("释放 Redis Agent 运行租约失败（将随 TTL 自动过期）: key={}", activeKey, error);
        }
    }

    private void markRemoteCancelFlag(String sessionId) {
        if (redisService == null) {
            return;
        }
        try {
            redisService.set(CANCEL_KEY_PREFIX + sessionId, "1", CANCEL_FLAG_TTL);
        } catch (RuntimeException error) {
            log.debug("写入 Redis 取消标记失败: sessionId={}", sessionId, error);
        }
    }

    private void clearRemoteCancelFlag(String sessionId) {
        if (redisService == null) {
            return;
        }
        try {
            redisService.delete(CANCEL_KEY_PREFIX + sessionId);
        } catch (RuntimeException error) {
            log.debug("清理 Redis 取消标记失败: sessionId={}", sessionId, error);
        }
    }

    public interface CancelPersistenceCallback {
        void persistCancellation(Long assistantMessageId, String runId);

        void finishProgress(Long assistantMessageId);
    }

    public static final class AgentTaskHandle {
        private final Long assistantMessageId;
        private final String runId;
        private final Sinks.One<Void> cancellationSignal;
        private final AtomicBoolean cancellationPersisted = new AtomicBoolean();
        private volatile Disposable subscription;

        public AgentTaskHandle(
            Long assistantMessageId, String runId, Sinks.One<Void> cancellationSignal
        ) {
            this.assistantMessageId = assistantMessageId;
            this.runId = runId;
            this.cancellationSignal = cancellationSignal;
        }

        public Long assistantMessageId() {
            return assistantMessageId;
        }

        public String runId() {
            return runId;
        }

        public void attachSubscription(Disposable subscription) {
            this.subscription = subscription;
        }

        public boolean cancel() {
            cancellationSignal.tryEmitEmpty();
            Disposable current = subscription;
            if (current != null) {
                current.dispose();
                return true;
            }
            return false;
        }

        public boolean markCancellationPersisted() {
            return cancellationPersisted.compareAndSet(false, true);
        }
    }
}
