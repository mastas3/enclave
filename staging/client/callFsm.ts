import { createStore, type ReadableStore } from './store';

export const CALL_STATES = ['idle', 'ringing', 'connecting', 'connected', 'reconnecting', 'ended', 'failed'] as const;
export const CALL_EVENTS = [
  'offer',
  'accept',
  'decline',
  'timeout',
  'ice-connected',
  'ice-disconnect',
  'ice-reconnect',
  'hangup',
  'error',
] as const;

export type CallState = (typeof CALL_STATES)[number];
export type CallEvent = (typeof CALL_EVENTS)[number];

export type TransitionTable = Readonly<Record<CallState, Readonly<Partial<Record<CallEvent, CallState>>>>>;

/** Anything not listed is an invalid transition and is ignored. ended/failed are terminal. */
export const CALL_TRANSITIONS: TransitionTable = {
  idle: { offer: 'ringing' },
  ringing: { accept: 'connecting', decline: 'ended', timeout: 'ended', hangup: 'ended', error: 'failed' },
  connecting: { 'ice-connected': 'connected', timeout: 'failed', hangup: 'ended', error: 'failed' },
  connected: { 'ice-disconnect': 'reconnecting', hangup: 'ended', error: 'failed' },
  reconnecting: { 'ice-reconnect': 'connected', timeout: 'failed', hangup: 'ended', error: 'failed' },
  ended: {},
  failed: {},
};

/** Pure reducer: returns the same state (===) for invalid transitions. */
export function callReducer(state: CallState, event: CallEvent): CallState {
  return CALL_TRANSITIONS[state][event] ?? state;
}

/** True iff `event` in state `prev` is a defined transition leading to `next`. */
export function isTransitionValid(prev: CallState, event: CallEvent, next: CallState): boolean {
  return CALL_TRANSITIONS[prev][event] === next;
}

export interface CallMachine extends ReadableStore<CallState> {
  dispatch(event: CallEvent): CallState;
}

/** Store-backed wrapper so UI can subscribe to call state. */
export function createCallMachine(initial: CallState = 'idle'): CallMachine {
  const store = createStore<CallState>(initial);
  return {
    subscribe: store.subscribe,
    getSnapshot: store.getSnapshot,
    dispatch(event) {
      store.set((s) => callReducer(s, event));
      return store.getSnapshot();
    },
  };
}
