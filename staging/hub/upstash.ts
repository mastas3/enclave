import type { RedisAdapter } from './redis.js';

export interface UpstashOptions {
  /** e.g. https://xxx.upstash.io */
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** Delay before re-opening a dropped subscribe stream. Default 1000ms. */
  reconnectMs?: number;
}

/**
 * Upstash REST adapter. Commands go through `POST <url>` with a JSON command array;
 * pub/sub uses Upstash's SSE endpoint `GET <url>/subscribe/<channel>`, which yields
 * lines of the form `data: message,<channel>,<payload>`.
 */
export class UpstashRedis implements RedisAdapter {
  private f: typeof fetch;
  private base: string;

  constructor(private opts: UpstashOptions) {
    this.f = opts.fetch ?? ((...a) => fetch(...a));
    this.base = opts.url.replace(/\/+$/, '');
  }

  private async cmd<T>(...args: (string | number)[]): Promise<T> {
    const res = await this.f(this.base, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.opts.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const body = (await res.json().catch(() => ({}))) as { result?: T; error?: string };
    if (!res.ok || body.error) throw new Error(`upstash: ${body.error ?? res.status}`);
    return body.result as T;
  }

  async set(key: string, value: string, opts?: { ttlMs?: number }) {
    await (opts?.ttlMs ? this.cmd('SET', key, value, 'PX', Math.ceil(opts.ttlMs)) : this.cmd('SET', key, value));
  }
  async get(key: string) {
    return (await this.cmd<string | null>('GET', key)) ?? null;
  }
  async del(key: string) {
    await this.cmd('DEL', key);
  }
  async pexpire(key: string, ttlMs: number) {
    return (await this.cmd<number>('PEXPIRE', key, Math.ceil(ttlMs))) === 1;
  }
  sadd(key: string, member: string) {
    return this.cmd<number>('SADD', key, member);
  }
  srem(key: string, member: string) {
    return this.cmd<number>('SREM', key, member);
  }
  async smembers(key: string) {
    return (await this.cmd<string[]>('SMEMBERS', key)) ?? [];
  }
  async publish(channel: string, message: string) {
    await this.cmd('PUBLISH', channel, message);
  }

  async subscribe(channel: string, handler: (message: string) => void) {
    const ctrl = new AbortController();
    let active = true;
    const reconnectMs = this.opts.reconnectMs ?? 1000;
    let onReady!: () => void;
    const ready = new Promise<void>((r) => (onReady = r));

    const run = async () => {
      while (active) {
        try {
          const res = await this.f(`${this.base}/subscribe/${encodeURIComponent(channel)}`, {
            headers: { Authorization: `Bearer ${this.opts.token}`, Accept: 'text/event-stream' },
            signal: ctrl.signal,
          });
          if (!res.ok || !res.body) throw new Error(`subscribe failed: ${res.status}`);
          onReady();
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          while (active) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let i: number;
            while ((i = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, i).replace(/\r$/, '');
              buf = buf.slice(i + 1);
              const m = parseSseLine(line);
              if (m !== null) handler(m);
            }
          }
        } catch {
          if (!active) return;
        }
        if (active) await new Promise((r) => setTimeout(r, reconnectMs));
      }
    };
    void run();
    // Don't block forever if the first connect fails; the loop keeps retrying.
    await Promise.race([ready, new Promise((r) => setTimeout(r, 2000))]);
    return () => {
      active = false;
      ctrl.abort();
    };
  }
}

/** `data: message,<channel>,<payload>` -> payload (payload may contain commas). */
export function parseSseLine(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const d = line.slice(5).trimStart();
  if (!d.startsWith('message,')) return null;
  const second = d.indexOf(',', 'message,'.length);
  return second < 0 ? null : d.slice(second + 1);
}
