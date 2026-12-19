/** Typed client/server message protocol. All frames are JSON text. */

export interface Member {
  id: string;
  name?: string;
}

export type ClientMessage =
  | { type: 'join'; channel: string; name?: string }
  | { type: 'leave'; channel: string }
  | { type: 'message'; channel: string; text: string }
  | { type: 'typing'; channel: string }
  | { type: 'presence'; channel: string }
  | { type: 'heartbeat' };

export type ErrorCode =
  | 'invalid_json'
  | 'invalid_message'
  | 'not_joined'
  | 'too_many_channels'
  | 'internal';

export type ServerMessage =
  | { type: 'joined'; channel: string; member: Member; members: Member[] }
  | { type: 'left'; channel: string }
  | { type: 'expired'; channel: string }
  | { type: 'member_joined'; channel: string; member: Member }
  | { type: 'member_left'; channel: string; member: Member }
  | { type: 'message'; channel: string; id: string; from: Member; text: string; ts: number }
  | { type: 'typing'; channel: string; from: Member; ts: number; expiresAt: number }
  | { type: 'typing_stop'; channel: string; from: Member }
  | { type: 'presence'; channel: string; members: Member[] }
  | { type: 'heartbeat_ack'; ts: number }
  | { type: 'error'; code: ErrorCode; message: string };

export const CHANNEL_NAME_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export type ParseResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; code: 'invalid_json' | 'invalid_message'; message: string };

export function parseClientMessage(raw: string, maxTextLength = 4096): ParseResult {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, code: 'invalid_json', message: 'frame is not valid JSON' };
  }
  const bad = (message: string): ParseResult => ({ ok: false, code: 'invalid_message', message });
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('frame must be an object');
  const o = v as Record<string, unknown>;
  if (o.type === 'heartbeat') return { ok: true, message: { type: 'heartbeat' } };
  if (typeof o.channel !== 'string' || !CHANNEL_NAME_RE.test(o.channel)) return bad('invalid channel');
  const channel = o.channel;
  switch (o.type) {
    case 'join': {
      if (o.name !== undefined && (typeof o.name !== 'string' || o.name.length > 64)) return bad('invalid name');
      return { ok: true, message: { type: 'join', channel, ...(o.name !== undefined ? { name: o.name as string } : {}) } };
    }
    case 'leave':
    case 'typing':
    case 'presence':
      return { ok: true, message: { type: o.type, channel } };
    case 'message': {
      if (typeof o.text !== 'string' || o.text.length === 0) return bad('text must be a non-empty string');
      if (o.text.length > maxTextLength) return bad(`text exceeds ${maxTextLength} characters`);
      return { ok: true, message: { type: 'message', channel, text: o.text } };
    }
    default:
      return bad('unknown message type');
  }
}
