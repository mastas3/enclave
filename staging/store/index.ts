import type { SqlClient } from "./client.js";
import { SCHEMA_SQL } from "./schema.js";

export { createClient } from "./client.js";
export type { SqlClient } from "./client.js";
export { SCHEMA_SQL } from "./schema.js";

export interface Channel { id: string; name: string; isPrivate: boolean; createdAt: Date }
export interface ChannelSummary extends Channel { recentMessageCount: number }
export interface Member {
  id: string; displayName: string; age: number; avatarUrl: string | null; isActive: boolean; createdAt: Date;
}
export interface Message {
  id: string; channelId: string | null; directKey: string | null; senderId: string;
  body: string; kind: string; createdAt: Date;
}
export interface Block { blockerId: string; blockedId: string; createdAt: Date }

/** Applies migrations/up.sql (idempotent). The text is a constant, never user input. */
export async function ensureSchema(sql: SqlClient): Promise<void> {
  await sql.unsafe(SCHEMA_SQL);
}

/** Suggested direct_key: the two member ids sorted and joined, so both sides derive the same key. */
export function directKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export async function createChannel(
  sql: SqlClient, input: { name: string; isPrivate?: boolean },
): Promise<Channel> {
  const [row] = await sql<Channel>`
    insert into channels (name, is_private)
    values (${input.name}, ${input.isPrivate ?? false})
    returning id, name, is_private, created_at`;
  return row!;
}

/** Channels with the number of messages posted in the last `windowMinutes` (default 60). */
export async function listChannels(sql: SqlClient, windowMinutes = 60): Promise<ChannelSummary[]> {
  return sql<ChannelSummary>`
    select c.id, c.name, c.is_private, c.created_at,
           (select count(*)::int from messages m
             where m.channel_id = c.id
               and m.created_at > now() - make_interval(mins => ${windowMinutes})) as recent_message_count
    from channels c
    order by c.created_at desc`;
}

/** Creates the member, or (same active display_name, case-insensitive) updates age/avatar. */
export async function upsertMember(
  sql: SqlClient, input: { displayName: string; age: number; avatarUrl?: string | null },
): Promise<Member> {
  const [row] = await sql<Member>`
    insert into members (display_name, age, avatar_url)
    values (${input.displayName}, ${input.age}, ${input.avatarUrl ?? null})
    on conflict (lower(display_name)) where is_active
    do update set age = excluded.age, avatar_url = excluded.avatar_url
    returning id, display_name, age, avatar_url, is_active, created_at`;
  return row!;
}

export async function getMemberByName(sql: SqlClient, displayName: string): Promise<Member | null> {
  const [row] = await sql<Member>`
    select id, display_name, age, avatar_url, is_active, created_at
    from members
    where lower(display_name) = lower(${displayName}) and is_active
    limit 1`;
  return row ?? null;
}

/** Exactly one of channelId / directKey must be set (also enforced by a CHECK constraint). */
export async function appendMessage(
  sql: SqlClient,
  input: { channelId?: string | null; directKey?: string | null; senderId: string; body: string; kind?: string },
): Promise<Message> {
  const channelId = input.channelId ?? null;
  const key = input.directKey ?? null;
  if ((channelId === null) === (key === null)) {
    throw new Error("appendMessage: provide exactly one of channelId or directKey");
  }
  const [row] = await sql<Message>`
    insert into messages (channel_id, direct_key, sender_id, body, kind)
    values (${channelId}, ${key}, ${input.senderId}, ${input.body}, ${input.kind ?? "text"})
    returning id, channel_id, direct_key, sender_id, body, kind, created_at`;
  return row!;
}

/** Newest first. */
export async function lastChannelMessages(sql: SqlClient, channelId: string, limit = 50): Promise<Message[]> {
  return sql<Message>`
    select id, channel_id, direct_key, sender_id, body, kind, created_at
    from messages where channel_id = ${channelId}
    order by created_at desc limit ${limit}`;
}

/** Newest first. */
export async function lastDirectMessages(sql: SqlClient, directKey: string, limit = 50): Promise<Message[]> {
  return sql<Message>`
    select id, channel_id, direct_key, sender_id, body, kind, created_at
    from messages where direct_key = ${directKey}
    order by created_at desc limit ${limit}`;
}

/** Idempotent; self-blocks are rejected. */
export async function createBlock(sql: SqlClient, blockerId: string, blockedId: string): Promise<void> {
  if (blockerId === blockedId) throw new Error("createBlock: cannot block yourself");
  await sql`
    insert into member_blocks (blocker_id, blocked_id)
    values (${blockerId}, ${blockedId})
    on conflict (blocker_id, blocked_id) do nothing`;
}

/** Ids of members that `memberId` has blocked. */
export async function listBlockedIds(sql: SqlClient, memberId: string): Promise<string[]> {
  const rows = await sql<{ blockedId: string }>`
    select blocked_id from member_blocks where blocker_id = ${memberId}`;
  return rows.map((r) => r.blockedId);
}

/** Deletes only messages sent by requesterId; returns the ids actually deleted. */
export async function deleteMessages(sql: SqlClient, ids: string[], requesterId: string): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await sql<{ id: string }>`
    delete from messages
    where id in ${sql(ids)} and sender_id = ${requesterId}
    returning id`;
  return rows.map((r) => r.id);
}
