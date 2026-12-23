package interview.guide.modules.agent.service;

import interview.guide.infrastructure.redis.RedisService;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.redisson.api.RBucket;
import org.redisson.api.RedissonClient;
import org.redisson.client.codec.StringCodec;
import reactor.core.Disposable;
import reactor.core.publisher.Sinks;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AgentRunCoordinatorTest {

    @Test
    void tryAcquirePreventsConcurrentRunAndAllowsReacquireAfterRelease() {
        AgentRunCoordinator coordinator = new AgentRunCoordinator();
        assertTrue(coordinator.tryAcquire("agent-1"));
        assertFalse(coordinator.tryAcquire("agent-1"));
        assertTrue(coordinator.isLocallyActive("agent-1"));

        Sinks.One<Void> signal = coordinator.registerCancellationSignal("agent-1");
        AgentRunCoordinator.AgentTaskHandle handle =
            new AgentRunCoordinator.AgentTaskHandle(10L, "run-1", signal);
        coordinator.registerTask("agent-1", handle);

        coordinator.release("agent-1", "agent-1", signal, handle);
        assertFalse(coordinator.isLocallyActive("agent-1"));
        assertTrue(coordinator.tryAcquire("agent-1"));
    }

    @Test
    void cancelDisposesSubscriptionAndPersistsOnce() {
        AgentRunCoordinator coordinator = new AgentRunCoordinator();
        assertTrue(coordinator.tryAcquire("agent-2"));
        Sinks.One<Void> signal = coordinator.registerCancellationSignal("agent-2");
        AgentRunCoordinator.AgentTaskHandle handle =
            new AgentRunCoordinator.AgentTaskHandle(42L, "run-42", signal);
        AtomicBoolean disposed = new AtomicBoolean(false);
        handle.attachSubscription(new Disposable() {
            @Override
            public void dispose() {
                disposed.set(true);
            }

            @Override
            public boolean isDisposed() {
                return disposed.get();
            }
        });
        coordinator.registerTask("agent-2", handle);

        AtomicInteger persistCount = new AtomicInteger();
        AgentRunCoordinator.CancelPersistenceCallback callback = new AgentRunCoordinator.CancelPersistenceCallback() {
            @Override
            public void persistCancellation(Long assistantMessageId, String runId) {
                assertEquals(42L, assistantMessageId);
                assertEquals("run-42", runId);
                persistCount.incrementAndGet();
            }

            @Override
            public void finishProgress(Long assistantMessageId) {
                assertEquals(42L, assistantMessageId);
            }
        };

        assertTrue(coordinator.cancel("agent-2", callback));
        assertTrue(coordinator.cancel("agent-2", callback));
        assertTrue(disposed.get());
        assertEquals(1, persistCount.get());
    }

    @Test
    @SuppressWarnings("unchecked")
    void distributedLeaseAndRemoteCancelUseRedisWhenConfigured() {
        RedisService redisService = mock(RedisService.class);
        RedissonClient redissonClient = mock(RedissonClient.class);
        RBucket<String> bucket = mock(RBucket.class);
        when(redisService.getClient()).thenReturn(redissonClient);
        when(redissonClient.<String>getBucket(eq("agent:run:lock:agent-3"), eq(StringCodec.INSTANCE)))
            .thenReturn(bucket);
        when(bucket.setIfAbsent(anyString(), any(Duration.class))).thenReturn(true);
        when(redisService.exists("agent:run:cancel:agent-3")).thenReturn(true);

        AgentRunCoordinator coordinator = new AgentRunCoordinator(redisService);
        assertTrue(coordinator.tryAcquire("agent-3"));
        assertTrue(coordinator.isRemotelyCancelled("agent-3"));

        verify(redisService).delete("agent:run:cancel:agent-3");
        verify(bucket).setIfAbsent(anyString(), any(Duration.class));
    }
}
