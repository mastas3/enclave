/**
 * Minimal Redis surface the gateway needs. Implementations: InMemoryRedis (tests / single
 * process) and UpstashRedis (REST + SSE subscribe).
 */
export interface RedisAdapter {
  /** SET key value [PX ttlMs] */
  set(key: string, value: string, opts?: { ttlMs?: number }): Promise<void>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<void>;
  /** PEXPIRE; resolves false when the key does not exist. */
  pexpire(key: string, ttlMs: number): Promise<boolean>;
  /** Number of members actually added. */
  sadd(key: string, member: string): Promise<number>;
  /** Number of members actually removed. */
  srem(key: string, member: string): Promise<number>;
  smembers(key: string): Promise<string[]>;
  publish(channel: string, message: string): Promise<void>;
  /** Subscribe to a pub/sub channel. Resolves with an unsubscribe function once active. */
  subscribe(channel: string, handler: (message: string) => void): Promise<() => Promise<void> | void>;
}

/** In-memory adapter with TTL support. Uses Date.now(), so vitest fake timers control expiry. */
export class InMemoryRedis implements RedisAdapter {
  private kv = new Map<string, { value: string; expiresAt: number | null }>();
  private sets = new Map<string, Set<string>>();
  private subs = new Map<string, Set<(m: string) => void>>();

  private live(key: string) {
    const e = this.kv.get(key);
    if (e && e.expiresAt !== null && e.expiresAt <= Date.now()) {
      this.kv.delete(key);
      return undefined;
    }
    return e;
  }

  async set(key: string, value: string, opts?: { ttlMs?: number }) {
    this.kv.set(key, { value, expiresAt: opts?.ttlMs ? Date.now() + opts.ttlMs : null });
  }
  async get(key: string) {
    return this.live(key)?.value ?? null;
  }
  async del(key: string) {
    this.kv.delete(key);
  }
  async pexpire(key: string, ttlMs: number) {
    const e = this.live(key);
    if (!e) return false;
    e.expiresAt = Date.now() + ttlMs;
    return true;
  }
  async sadd(key: string, member: string) {
    let s = this.sets.get(key);
    if (!s) this.sets.set(key, (s = new Set()));
    if (s.has(member)) return 0;
    s.add(member);
    return 1;
  }
  async srem(key: string, member: string) {
    return this.sets.get(key)?.delete(member) ? 1 : 0;
  }
  async smembers(key: string) {
    return [...(this.sets.get(key) ?? [])];
  }
  async publish(channel: string, message: string) {
    for (const h of [...(this.subs.get(channel) ?? [])]) {
      try {
        h(message);
      } catch {
        /* a bad subscriber must not break publishers */
      }
    }
  }
  async subscribe(channel: string, handler: (message: string) => void) {
    let s = this.subs.get(channel);
    if (!s) this.subs.set(channel, (s = new Set()));
    s.add(handler);
    return () => {
      s!.delete(handler);
    };
  }
}
