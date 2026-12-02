// Keeps browser tabs on the same team/role context. Server-side checks are the
// real boundary; this only stops one tab from showing a context the session no
// longer holds after another tab switched or logged out.

const CHANNEL = 'thc-auth-context';

export type ContextMessage =
  | { kind: 'switched'; levelId: string; teamId?: string }
  | { kind: 'logout' };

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
  channel?.postMessage(message);
  channel?.close();
}

/** Subscribes to messages from other tabs. Returns an unsubscribe function. */
export function subscribeContext(handler: (message: ContextMessage) => void): () => void {
  const channel = open();
  if (!channel) return () => {};
  channel.onmessage = (event: MessageEvent<ContextMessage>) => handler(event.data);
  return () => channel.close();
}
