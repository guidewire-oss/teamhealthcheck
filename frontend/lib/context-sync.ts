// Keeps browser tabs on the same team/role context. Server-side checks are the
// real boundary; this only stops one tab from showing a context the session no
// longer holds after another tab switched or logged out.

const CHANNEL = 'thc-auth-context';

export type ContextMessage =
  | { kind: 'switched'; levelId: string; teamId?: string }
  | { kind: 'logout' };

// A message is wrapped with the id of the tab that sent it. Every call opens its
// own BroadcastChannel, and a channel with the same name in the sending tab
// still receives the message, so without this the tab that switched context or
// logged out would also react to its own broadcast.
const TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

interface Envelope {
  from: string;
  message: ContextMessage;
}

function open(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(CHANNEL);
  } catch {
    return null;
  }
}

export function broadcastContext(message: ContextMessage): void {
  const channel = open();
  const envelope: Envelope = { from: TAB_ID, message };
  channel?.postMessage(envelope);
  channel?.close();
}

/** Subscribes to messages from other tabs. Returns an unsubscribe function. */
export function subscribeContext(handler: (message: ContextMessage) => void): () => void {
  const channel = open();
  if (!channel) return () => {};
  channel.onmessage = (event: MessageEvent<Envelope>) => {
    if (!event.data || event.data.from === TAB_ID) return; // our own broadcast
    handler(event.data.message);
  };
  return () => channel.close();
}
