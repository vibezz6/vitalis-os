import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import type { ActiveFocusSession } from '@/types/os';

const playQuietFocusChime = vi.fn();
const sendFocusCompleteNotification = vi.fn();
const readFocusAlertPrefs = vi.fn(() => ({ sound: true, notify: true }));

const osState: {
  data: {
    todayDate: string;
    tasks: unknown[];
    currentVitals: { primary: { recovery_score: number } | null };
  };
  activeFocus: ActiveFocusSession | null;
  pauseFocus: () => void;
  resumeFocus: () => void;
  completeFocus: () => Promise<{ ok: boolean }>;
  discardFocus: () => void;
} = {
  data: {
    todayDate: '2026-12-31',
    tasks: [],
    currentVitals: { primary: { recovery_score: 72 } },
  },
  activeFocus: null,
  pauseFocus: () => undefined,
  resumeFocus: () => undefined,
  completeFocus: async () => ({ ok: true }),
  discardFocus: () => undefined,
};

vi.mock('next/navigation', () => ({
  usePathname: () => '/today',
}));

vi.mock('@/components/OSProvider', () => ({
  useOS: () => osState,
  useOSData: () => osState,
  useOSFocus: () => osState,
  useOSActions: () => osState,
}));

vi.mock('@/lib/focus-alerts', () => ({
  playQuietFocusChime: (...args: unknown[]) => playQuietFocusChime(...args),
  sendFocusCompleteNotification: (...args: unknown[]) => sendFocusCompleteNotification(...args),
  readFocusAlertPrefs: () => readFocusAlertPrefs(),
}));

type Listener = EventListenerOrEventListenerObject;

class FakeEventTarget {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener | null): void {
    if (!listener) return;
    const bucket = this.listeners.get(type) ?? new Set<Listener>();
    bucket.add(listener);
    this.listeners.set(type, bucket);
  }

  removeEventListener(type: string, listener: Listener | null): void {
    if (!listener) return;
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    const bucket = this.listeners.get(event.type);
    if (!bucket) return true;
    for (const listener of bucket) {
      if (typeof listener === 'function') listener.call(this, event);
      else listener.handleEvent(event);
    }
    return true;
  }
}

function installDom() {
  const documentTarget = new FakeEventTarget();
  const windowTarget = new FakeEventTarget();
  const dataset: Record<string, string> = {};
  const documentElement = { dataset };
  const nodes: Array<{ rel?: string; dataset: Record<string, string>; href?: string }> = [];

  const makeNode = (tag: string) => ({
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    nodeType: 1,
    style: {},
    childNodes: [] as unknown[],
    children: [] as unknown[],
    parentNode: null as unknown,
    ownerDocument: null as unknown,
    textContent: '',
    rel: '',
    href: '',
    dataset: {} as Record<string, string>,
    appendChild(child: unknown) {
      this.childNodes.push(child);
      this.children.push(child);
      return child;
    },
    removeChild(child: unknown) {
      this.childNodes = this.childNodes.filter((item) => item !== child);
      this.children = this.children.filter((item) => item !== child);
      return child;
    },
    insertBefore(child: unknown) {
      this.childNodes.push(child);
      return child;
    },
    setAttribute() {
      return undefined;
    },
    removeAttribute() {
      return undefined;
    },
    addEventListener() {
      return undefined;
    },
    removeEventListener() {
      return undefined;
    },
  });

  const head = makeNode('head');
  const documentMock = {
    visibilityState: 'visible' as DocumentVisibilityState,
    documentElement,
    title: '',
    nodeType: 9,
    head,
    addEventListener: documentTarget.addEventListener.bind(documentTarget),
    removeEventListener: documentTarget.removeEventListener.bind(documentTarget),
    dispatchEvent: documentTarget.dispatchEvent.bind(documentTarget),
    createElement: (tag: string) => {
      const node = makeNode(tag);
      nodes.push(node);
      return node;
    },
    createElementNS: (_ns: string, tag: string) => makeNode(tag),
    createTextNode: (text: string) => ({ nodeType: 3, nodeName: '#text', textContent: text }),
    createComment: (text: string) => ({ nodeType: 8, textContent: text }),
    querySelector: (selector: string) => {
      if (selector.includes('data-malex-dynamic')) {
        return nodes.find((node) => node.dataset.malexDynamic === '1') ?? null;
      }
      return null;
    },
  };

  const windowMock = {
    document: documentMock,
    addEventListener: windowTarget.addEventListener.bind(windowTarget),
    removeEventListener: windowTarget.removeEventListener.bind(windowTarget),
    dispatchEvent: windowTarget.dispatchEvent.bind(windowTarget),
    setInterval: ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      globalThis.setInterval(handler, timeout, ...args)) as typeof setInterval,
    clearInterval: ((id?: number) => globalThis.clearInterval(id)) as typeof clearInterval,
    setTimeout: ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      globalThis.setTimeout(handler, timeout, ...args)) as typeof setTimeout,
    clearTimeout: ((id?: number) => globalThis.clearTimeout(id)) as typeof clearTimeout,
    malexDesktop: undefined as unknown,
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: documentMock,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: windowMock,
  });
  Object.defineProperty(globalThis, 'MutationObserver', {
    configurable: true,
    writable: true,
    value: class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    },
  });
  class FakeNode {}
  class FakeElement extends FakeNode {}
  class FakeHTMLElement extends FakeElement {}
  class FakeDocument extends FakeNode {}
  class FakeWindow {}
  for (const [name, value] of [
    ['Node', FakeNode],
    ['Element', FakeElement],
    ['HTMLElement', FakeHTMLElement],
    ['HTMLIFrameElement', class extends FakeHTMLElement {}],
    ['HTMLBodyElement', class extends FakeHTMLElement {}],
    ['SVGElement', class extends FakeElement {}],
    ['Document', FakeDocument],
    ['Window', FakeWindow],
    ['ShadowRoot', class extends FakeDocument {}],
    ['DocumentFragment', class extends FakeNode {}],
  ] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    configurable: true,
    writable: true,
    value: true,
  });
  (windowMock as { HTMLIFrameElement?: unknown }).HTMLIFrameElement = (
    globalThis as { HTMLIFrameElement?: unknown }
  ).HTMLIFrameElement;
  (documentMock as { defaultView?: unknown }).defaultView = windowMock;
  (documentMock as { body?: unknown }).body = makeNode('body');

  return { documentMock, windowMock };
}

function makeFocus(overrides: Partial<ActiveFocusSession> = {}): ActiveFocusSession {
  return {
    id: 'focus-1',
    startedAt: new Date().toISOString(),
    pausedAt: null,
    accumulatedMs: 0,
    mode: 'countdown',
    plannedMin: 1,
    kind: 'deep_work',
    subject: 'Wave 19.5B',
    taskId: null,
    goalId: null,
    ...overrides,
  };
}

describe('web focus-complete chime', () => {
  const roots: Root[] = [];

  beforeEach(() => {
    installDom();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T17:00:00.000Z'));
    playQuietFocusChime.mockClear();
    sendFocusCompleteNotification.mockClear();
    osState.activeFocus = makeFocus();
    roots.length = 0;
  });

  afterEach(() => {
    for (const root of roots) {
      act(() => {
        root.unmount();
      });
    }
    vi.useRealTimers();
  });

  async function mountController() {
    const { AmbientTabController } = await import('@/components/AmbientTabController');
    const container = document.createElement('div');
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(createElement(AmbientTabController));
    });
    return root;
  }

  it('fires the completion chime from setTimeout while the live clock is paused in a background tab', async () => {
    await mountController();
    expect(playQuietFocusChime).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(playQuietFocusChime).toHaveBeenCalledTimes(1);
    expect(sendFocusCompleteNotification).toHaveBeenCalledTimes(1);
  });

  it('skips the web chime in a hidden MalexOS desktop window where native AppKit already chimed', async () => {
    (window as { malexDesktop?: unknown }).malexDesktop = { shell: true };
    await mountController();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(playQuietFocusChime).not.toHaveBeenCalled();
    expect(sendFocusCompleteNotification).not.toHaveBeenCalled();
  });
});
