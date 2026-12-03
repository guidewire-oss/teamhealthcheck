import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Same delivery rule as the browser: a message reaches every other open channel
// with the same name, including ones in the sending tab, but not the sender.
const open = new Set<FakeChannel>();
class FakeChannel {
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor(public name: string) {
    open.add(this);
  }
  postMessage(data: unknown) {
    for (const c of open) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    open.delete(this);
  }
}

type Sync = typeof import('../context-sync');
const loadTab = async (): Promise<Sync> => {
  vi.resetModules(); // a fresh module instance gets its own tab id
  return import('../context-sync');
};

beforeEach(() => {
  open.clear();
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});
afterEach(() => vi.unstubAllGlobals());

describe('context-sync', () => {
  it('delivers a broadcast to another tab as the plain message', async () => {
    const tabA = await loadTab();
    const tabB = await loadTab();
    const received = vi.fn();
    tabB.subscribeContext(received);

    tabA.broadcastContext({ kind: 'switched', levelId: 'level-4', teamId: 'a' });

    expect(received).toHaveBeenCalledTimes(1);
    expect(received).toHaveBeenCalledWith({ kind: 'switched', levelId: 'level-4', teamId: 'a' });
  });

  it('ignores its own broadcast, so the tab that switched does not reload itself', async () => {
    const tab = await loadTab();
    const received = vi.fn();
    tab.subscribeContext(received);

    tab.broadcastContext({ kind: 'logout' });
    tab.broadcastContext({ kind: 'switched', levelId: 'level-5' });

    expect(received).not.toHaveBeenCalled();
  });

  it('ignores a message that is not wrapped', async () => {
    const tab = await loadTab();
    const received = vi.fn();
    tab.subscribeContext(received);

    new FakeChannel('thc-auth-context').postMessage(undefined);

    expect(received).not.toHaveBeenCalled();
  });

  it('stops delivering after unsubscribe', async () => {
    const tabA = await loadTab();
    const tabB = await loadTab();
    const received = vi.fn();
    tabB.subscribeContext(received)();

    tabA.broadcastContext({ kind: 'logout' });

    expect(received).not.toHaveBeenCalled();
  });
});
