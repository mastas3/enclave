export interface Message {
  author: string;
  body: string;
}

export function parseMessage(raw: string): Message {
  throw new Error(`not implemented: ${raw}`);
}
