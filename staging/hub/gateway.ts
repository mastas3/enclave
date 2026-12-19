import { parseClientMessage, CHANNEL_NAME_RE } from './protocol.js';
import type { ClientMessage, ErrorCode, Member, ServerMessage } from './protocol.js';
import type { RedisAdapter } from './redis.js';
import { TokenBucket } from './ratelimit.js';

export interface RateLimitOptions {
  /** Max message+typing frames per second per connection. Default 10. 0 disables. */
  perConnection?: number;
  /** Max message+typing frames per second per channel (per gateway instance). Default 50. 0 disables. */
  perChannel?: number;
}

export interface GatewayOptions {
  /** Presence TTL; a member is online while this key is alive. Default 30000ms. */
  presenceTtlMs?: number;
  /** Typing indicator lifetime without refresh. Default 5000ms. */
  typingTtlMs?: number;
  /** Redis key / pub-sub prefix. Default "gw". */
  keyPrefix?: string;
  rateLimit?: RateLimitOptions;
  /** Max characters in a message text. Default 4096. */
  maxTextLength?: number;
  /** Max channels one connection may be joined to. Default 50. */
  maxChannelsPerConnection?: number;
  /** Background sweep for expired members. 0 disables (lazy cleanup only). Default 5000ms. */
  sweepIntervalMs?: number;
  /** Ignore heartbeat renewals arriving sooner than this after the last one. Default 1000ms. */
  heartbeatMinIntervalMs?: number;
  /** Serve `GET ?channel=x` presence JSON from handleRequest. Default true. */
  httpPresence?: boolean;
}

/** Framework-neutral outbound half of a socket. */
export interface Transport {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** Structural subset of the `ws` WebSocket (what Next.js hands to an UPGRADE handler). */
export interface GatewaySocket extends Transport {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: any, listener: (...args: any[]) => void): unknown;
}

export interface Connection {
  readonly id: string;
  /** Feed one raw inbound frame. Frames are processed in order. */
  receive(data: unknown): void;
  /** Signal the transport closed; leaves all channels. */
  closed(): Promise<void>;
}

export interface Gateway {
  /** Attach a `ws`-style socket (Next.js `UPGRADE(client, server, request)` handler). */
  handleUpgrade(socket: GatewaySocket, request?: unknown): Connection;
  /** Plain HTTP companion: presence JSON, health, and a 426 for un-upgraded WS requests. */
  handleRequest(request: Request): Promise<Response>;
  /** Lower-level entry for non-`ws` transports and tests. */
  connect(transport: Transport): Connection;
  getPresence(channel: string): Promise<Member[]>;
  /** Expire timed-out members now (also runs on the sweep timer). */
  sweep(): Promise<void>;
  close(): Promise<void>;
}

interface Joined {
  member: Member;
  expiresAt: number;
  renewedAt: number;
}
interface Conn {
  id: string;
  transport: Transport;
  channels: Map<string, Joined>;
  bucket: TokenBucket;
  chain: Promise<void>;
  open: boolean;
}
interface LocalChannel {
  conns: Set<Conn>;
  typing: Map<string, { timer: ReturnType<typeof setTimeout>; from: Member }>;
  bucket: TokenBucket;
  unsub?: () => Promise<void> | void;
  ready: Promise<void>;
}
interface Envelope {
  /** origin connection id (not delivered back to it) or null */
  from: string | null;
  ev: ServerMessage;
}

const uuid = () => globalThis.crypto.randomUUID();

function decode(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data as ArrayBufferView);
  if (Array.isArray(data)) return data.map(decode).join('');
  return String(data);
}

export function createGateway({ redis, options = {} }: { redis: RedisAdapter; options?: GatewayOptions }): Gateway {
  const presenceTtl = options.presenceTtlMs ?? 30_000;
  const typingTtl = options.typingTtlMs ?? 5_000;
  const prefix = options.keyPrefix ?? 'gw';
  const connRate = options.rateLimit?.perConnection ?? 10;
  const chanRate = options.rateLimit?.perChannel ?? 50;
  const maxText = options.maxTextLength ?? 4096;
  const maxChannels = options.maxChannelsPerConnection ?? 50;
  const hbMin = options.heartbeatMinIntervalMs ?? 1_000;
  const httpPresence = options.httpPresence ?? true;

  const conns = new Set<Conn>();
  const local = new Map<string, LocalChannel>();

  const presenceKey = (ch: string, id: string) => `${prefix}:presence:${ch}:${id}`;
  const membersKey = (ch: string) => `${prefix}:members:${ch}`;
  const topic = (ch: string) => `${prefix}:ch:${ch}`;

  const send = (c: Conn, msg: ServerMessage) => {
    if (!c.open) return;
    try {
      c.transport.send(JSON.stringify(msg));
    } catch {
      /* socket already dead; close handler will clean up */
    }
  };
  const sendError = (c: Conn, code: ErrorCode, message: string) => send(c, { type: 'error', code, message });
  const publish = (ch: string, from: string | null, ev: ServerMessage) =>
    redis.publish(topic(ch), JSON.stringify({ from, ev } satisfies Envelope));

  // ---- local channel state / fanout ----

  function ensureLocal(ch: string): LocalChannel {
    let lc = local.get(ch);
    if (lc) return lc;
    const created: LocalChannel = {
      conns: new Set(),
      typing: new Map(),
      bucket: new TokenBucket(chanRate),
      ready: Promise.resolve(),
    };
    local.set(ch, created);
    created.ready = redis
      .subscribe(topic(ch), (raw) => onEnvelope(ch, raw))
      .then((u) => {
        created.unsub = u;
      })
      .catch((err) => {
        if (local.get(ch) === created) local.delete(ch);
        throw err;
      });
    return created;
  }

  function releaseIfEmpty(ch: string) {
    const lc = local.get(ch);
    if (!lc || lc.conns.size > 0) return;
    local.delete(ch);
    for (const t of lc.typing.values()) clearTimeout(t.timer);
    lc.typing.clear();
    void lc.ready.then(() => lc.unsub?.()).catch(() => {});
  }

  function broadcastLocal(lc: LocalChannel, ch: string, ev: ServerMessage, skip: string | null) {
    for (const c of [...lc.conns]) {
      if (c.id === skip) continue;
      const j = c.channels.get(ch);
      if (!j) continue;
      if (j.expiresAt <= Date.now()) {
        void leave(c, ch, 'expired'); // lazy cleanup: expired members receive nothing
        continue;
      }
      send(c, ev);
    }
  }

  function stopTyping(lc: LocalChannel, ch: string, memberId: string) {
    const t = lc.typing.get(memberId);
    if (!t) return;
    clearTimeout(t.timer);
    lc.typing.delete(memberId);
    broadcastLocal(lc, ch, { type: 'typing_stop', channel: ch, from: t.from }, memberId);
  }

  function onEnvelope(ch: string, raw: string) {
    const lc = local.get(ch);
    if (!lc) return;
    let env: Envelope;
    try {
      env = JSON.parse(raw) as Envelope;
    } catch {
      return;
    }
    const ev = env.ev;
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'typing') {
      const prev = lc.typing.get(ev.from.id);
      if (prev) clearTimeout(prev.timer);
      const timer = setTimeout(() => stopTyping(lc, ch, ev.from.id), Math.max(0, ev.expiresAt - Date.now()));
      (timer as { unref?: () => void }).unref?.();
      lc.typing.set(ev.from.id, { timer, from: ev.from });
    } else if (ev.type === 'message') {
      stopTyping(lc, ch, ev.from.id);
    } else if (ev.type === 'member_left') {
      stopTyping(lc, ch, ev.member.id);
    }
    broadcastLocal(lc, ch, ev, env.from);
  }

  // ---- presence ----

  async function listMembers(ch: string): Promise<Member[]> {
    const ids = await redis.smembers(membersKey(ch));
    const out = await Promise.all(
      ids.map(async (id): Promise<Member | null> => {
        const v = await redis.get(presenceKey(ch, id));
        if (v === null) {
          // TTL key gone -> offline. Lazy cleanup; only the remover announces.
          if ((await redis.srem(membersKey(ch), id)) > 0) {
            await publish(ch, null, { type: 'member_left', channel: ch, member: { id } });
          }
          return null;
        }
        try {
          return JSON.parse(v) as Member;
        } catch {
          return { id };
        }
      }),
    );
    return out.filter((m): m is Member => m !== null);
  }

  // ---- join / leave ----

  async function join(c: Conn, ch: string, name?: string) {
    const existing = c.channels.get(ch);
    if (!existing && c.channels.size >= maxChannels) {
      return sendError(c, 'too_many_channels', `limit is ${maxChannels} channels per connection`);
    }
    const member: Member = name !== undefined ? { id: c.id, name } : { id: c.id };
    const lc = ensureLocal(ch);
    await lc.ready;
    await redis.set(presenceKey(ch, c.id), JSON.stringify(member), { ttlMs: presenceTtl });
    await redis.sadd(membersKey(ch), c.id);
    const now = Date.now();
    c.channels.set(ch, { member, expiresAt: now + presenceTtl, renewedAt: now });
    lc.conns.add(c);
    const members = await listMembers(ch);
    send(c, { type: 'joined', channel: ch, member, members });
    if (!existing) await publish(ch, c.id, { type: 'member_joined', channel: ch, member });
  }

  async function leave(c: Conn, ch: string, reason: 'left' | 'expired' | 'closed') {
    const j = c.channels.get(ch);
    if (!j) return false;
    c.channels.delete(ch);
    local.get(ch)?.conns.delete(c);
    await redis.del(presenceKey(ch, c.id)).catch(() => {});
    // Only the party that actually removes the member announces it (no duplicate member_left
    // when another instance's lazy presence cleanup got there first).
    const removed = await redis.srem(membersKey(ch), c.id).catch(() => 0);
    if (removed > 0) await publish(ch, c.id, { type: 'member_left', channel: ch, member: j.member }).catch(() => {});
    if (reason !== 'closed') send(c, { type: reason === 'left' ? 'left' : 'expired', channel: ch });
    releaseIfEmpty(ch);
    return true;
  }

  async function heartbeat(c: Conn) {
    const now = Date.now();
    for (const [ch, j] of [...c.channels]) {
      if (j.expiresAt <= now) {
        await leave(c, ch, 'expired');
        continue;
      }
      if (now - j.renewedAt < hbMin) continue;
      if (!(await redis.pexpire(presenceKey(ch, c.id), presenceTtl))) {
        await redis.set(presenceKey(ch, c.id), JSON.stringify(j.member), { ttlMs: presenceTtl });
        await redis.sadd(membersKey(ch), c.id);
      }
      j.expiresAt = now + presenceTtl;
      j.renewedAt = now;
    }
    send(c, { type: 'heartbeat_ack', ts: now });
  }

  // ---- message dispatch ----

  function allow(c: Conn, lc: LocalChannel): boolean {
    // Quiet drop: no error frame is sent when a limit is hit.
    if (!c.bucket.take()) return false;
    return lc.bucket.take();
  }

  async function handle(c: Conn, msg: ClientMessage) {
    if (msg.type === 'heartbeat') return heartbeat(c);
    if (msg.type === 'join') return join(c, msg.channel, msg.name);
    const j = c.channels.get(msg.channel);
    if (!j) return sendError(c, 'not_joined', `not joined to ${msg.channel}`);
    if (j.expiresAt <= Date.now()) {
      await leave(c, msg.channel, 'expired');
      return sendError(c, 'not_joined', `membership of ${msg.channel} expired; join again`);
    }
    const lc = local.get(msg.channel);
    switch (msg.type) {
      case 'leave':
        await leave(c, msg.channel, 'left');
        return;
      case 'presence':
        send(c, { type: 'presence', channel: msg.channel, members: await listMembers(msg.channel) });
        return;
      case 'message':
        if (!lc || !allow(c, lc)) return;
        await publish(msg.channel, c.id, {
          type: 'message',
          channel: msg.channel,
          id: uuid(),
          from: j.member,
          text: msg.text,
          ts: Date.now(),
        });
        return;
      case 'typing': {
        if (!lc || !allow(c, lc)) return;
        const ts = Date.now();
        await publish(msg.channel, c.id, {
          type: 'typing',
          channel: msg.channel,
          from: j.member,
          ts,
          expiresAt: ts + typingTtl,
        });
        return;
      }
    }
  }

  // ---- connections ----

  function connect(transport: Transport): Connection {
    const c: Conn = {
      id: uuid(),
      transport,
      channels: new Map(),
      bucket: new TokenBucket(connRate),
      chain: Promise.resolve(),
      open: true,
    };
    conns.add(c);
    const enqueue = (fn: () => Promise<void>) => {
      c.chain = c.chain.then(fn).catch(() => sendError(c, 'internal', 'internal error'));
    };
    return {
      id: c.id,
      receive(data) {
        enqueue(async () => {
          const parsed = parseClientMessage(decode(data), maxText);
          if (!parsed.ok) return sendError(c, parsed.code, parsed.message);
          await handle(c, parsed.message);
        });
      },
      async closed() {
        c.open = false;
        conns.delete(c);
        enqueue(async () => {
          for (const ch of [...c.channels.keys()]) await leave(c, ch, 'closed');
        });
        await c.chain;
      },
    };
  }

  function handleUpgrade(socket: GatewaySocket): Connection {
    const conn = connect(socket);
    socket.on('message', (data: unknown) => conn.receive(data));
    socket.on('close', () => void conn.closed());
    socket.on('error', () => void conn.closed());
    return conn;
  }

  async function handleRequest(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      return new Response('WebSocket upgrade must be handled by handleUpgrade()', { status: 426 });
    }
    if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405 });
    const channel = new URL(request.url).searchParams.get('channel');
    if (channel !== null) {
      if (!httpPresence) return new Response('Not Found', { status: 404 });
      if (!CHANNEL_NAME_RE.test(channel)) return Response.json({ error: 'invalid channel' }, { status: 400 });
      return Response.json({ channel, members: await listMembers(channel) });
    }
    return Response.json({ ok: true, connections: conns.size, channels: local.size });
  }

  async function sweep() {
    for (const c of [...conns]) {
      for (const [ch, j] of [...c.channels]) {
        if (j.expiresAt <= Date.now()) await leave(c, ch, 'expired');
      }
    }
    // also purge stale remote members (announces member_left for them)
    for (const ch of [...local.keys()]) await listMembers(ch).catch(() => {});
  }

  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  const sweepMs = options.sweepIntervalMs ?? 5_000;
  if (sweepMs > 0) {
    sweepTimer = setInterval(() => void sweep().catch(() => {}), sweepMs);
    (sweepTimer as { unref?: () => void }).unref?.();
  }

  return {
    handleUpgrade,
    handleRequest,
    connect,
    getPresence: listMembers,
    sweep,
    async close() {
      if (sweepTimer) clearInterval(sweepTimer);
      for (const c of [...conns]) {
        try {
          c.transport.close(1001, 'gateway closing');
        } catch {
          /* ignore */
        }
        c.open = false;
        conns.delete(c);
        for (const ch of [...c.channels.keys()]) await leave(c, ch, 'closed');
      }
    },
  };
}
