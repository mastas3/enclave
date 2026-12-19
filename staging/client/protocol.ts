export type ConnectionState = 'connecting' | 'open' | 'closed' | 'reconnecting';

export type ItemStatus = 'pending' | 'sent' | 'read' | 'failed';
export type PresenceStatus = 'online' | 'away' | 'offline';
export type ReceiptKind = 'delivered' | 'read';

export interface Item {
  /** Server id, or the temp id while an optimistic row has not been acked. */
  id: string;
  roomId: string;
  senderId: string;
  body: string;
  ts: number;
  status?: ItemStatus;
  /** Set by the server on echoed items so they can be matched to an optimistic row. */
  tempId?: string;
}

export interface Room {
  id: string;
  name: string;
  lastItem: Item | null;
  unread: number;
  members: readonly string[];
}

/** Events pushed from the server to the client. */
export type ServerEvent =
  | { type: 'item.appended'; item: Item }
  | { type: 'ack'; tempId: string; item: Item }
  | { type: 'presence'; userId: string; status: PresenceStatus }
  | { type: 'typing.start'; roomId: string; userId: string }
  | { type: 'typing.stop'; roomId: string; userId: string }
  | { type: 'receipt'; roomId: string; itemId: string; kind: ReceiptKind; userId: string }
  | { type: 'member.join'; roomId: string; userId: string }
  | { type: 'member.leave'; roomId: string; userId: string }
  | { type: 'error'; code: string; message: string };

/** Messages sent from the client to the server. */
export type OutgoingMessage =
  | { type: 'send'; tempId: string; roomId: string; body: string }
  | { type: 'typing'; roomId: string; typing: boolean }
  | { type: 'read'; roomId: string; itemId: string };

export type Unsubscribe = () => void;
