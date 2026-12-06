import threading
import time
from dataclasses import dataclass


@dataclass
class BucketState:
    tokens: float
    updated: float


class TokenBucket:
    def __init__(self, rate_per_second: float, capacity: int) -> None:
        if rate_per_second <= 0 or capacity <= 0:
            raise ValueError("rate and capacity must be positive")
        self._rate = rate_per_second
        self._capacity = capacity
        self._lock = threading.Lock()
        self._buckets: dict[str, BucketState] = {}

    def _refill(self, state: BucketState, now: float) -> None:
        elapsed = max(0.0, now - state.updated)
        state.tokens = min(self._capacity, state.tokens + elapsed * self._rate)
        state.updated = now

    def allow(self, key: str, cost: float = 1.0) -> bool:
        now = time.monotonic()
        with self._lock:
            state = self._buckets.get(key)
            if state is None:
                state = BucketState(tokens=self._capacity, updated=now)
                self._buckets[key] = state
            self._refill(state, now)
            if state.tokens >= cost:
                state.tokens -= cost
                return True
            return False

    def remaining(self, key: str) -> float:
        now = time.monotonic()
        with self._lock:
            state = self._buckets.get(key)
            if state is None:
                return float(self._capacity)
            self._refill(state, now)
            return state.tokens

    def forget_idle(self, idle_seconds: float) -> int:
        cutoff = time.monotonic() - idle_seconds
        with self._lock:
            idle = [key for key, state in self._buckets.items() if state.updated < cutoff]
            for key in idle:
                del self._buckets[key]
        return len(idle)
