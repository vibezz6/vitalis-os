import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { useLiveNowMs } from '@/components/AmbientTabController';
import { isSurfaceHidden, useWakeLock } from '@/lib/hooks/useWakeLock';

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

class FakeCustomEvent<T> extends Event {
  readonly detail: T;
  constructor(type: string, init?: { detail?: T }) {
    super(type);
    this.detail = (init?.detail ?? undefined) as T;
  }
}

function installDom() {
  const documentTarget = new FakeEventTarget();
  const windowTarget = new FakeEventTarget();
  const dataset: Record<string, string> = {};
  const documentElement = { dataset };

  const makeNode = (tag: string) => {
    const node = {
      tagName: tag.toUpperCase(),
      nodeName: tag.toUpperCase(),
      nodeType: 1,
      style: {},
      childNodes: [] as unknown[],
      children: [] as unknown[],
      parentNode: null as unknown,
      ownerDocument: null as unknown,
      textContent: '',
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
    };
    return node;
  };

  const documentMock = {
    visibilityState: 'visible' as DocumentVisibilityState,
    documentElement,
    nodeType: 9,
    addEventListener: documentTarget.addEventListener.bind(documentTarget),
    removeEventListener: documentTarget.removeEventListener.bind(documentTarget),
    dispatchEvent: documentTarget.dispatchEvent.bind(documentTarget),
    createElement: (tag: string) => makeNode(tag),
    createElementNS: (_ns: string, tag: string) => makeNode(tag),
    createTextNode: (text: string) => ({ nodeType: 3, nodeName: '#text', textContent: text }),
    createComment: (text: string) => ({ nodeType: 8, textContent: text }),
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
  Object.defineProperty(globalThis, 'CustomEvent', {
    configurable: true,
    writable: true,
    value: FakeCustomEvent,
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

  return { documentMock, windowMock, dataset };
}

function dispatchDesktopVisibility(hidden: boolean, hibernating = false) {
  window.dispatchEvent(
    new CustomEvent('malex-desktop', {
      detail: { name: 'visibility', payload: { hidden, hibernating } },
    }),
  );
}

describe('isSurfaceHidden', () => {
  beforeEach(() => {
    installDom();
  });

  it('is false when the document is visible and data-malex-bg is unset or 0', () => {
    document.documentElement.dataset.malexBg = '0';
    expect(isSurfaceHidden()).toBe(false);
    delete document.documentElement.dataset.malexBg;
    expect(isSurfaceHidden()).toBe(false);
  });

  it('is true when visibilityState is hidden', () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    expect(isSurfaceHidden()).toBe(true);
  });

  it('is true when data-malex-bg is 1 even if the document reports visible', () => {
    document.documentElement.dataset.malexBg = '1';
    expect(isSurfaceHidden()).toBe(true);
  });
});

describe('useLiveNowMs', () => {
  let intervalSpy: ReturnType<typeof vi.spyOn>;
  const roots: Root[] = [];

  beforeEach(() => {
    installDom();
    vi.useFakeTimers();
    intervalSpy = vi.spyOn(window, 'setInterval');
    roots.length = 0;
  });

  afterEach(() => {
    for (const root of roots) {
      act(() => {
        root.unmount();
      });
    }
    intervalSpy.mockRestore();
    vi.useRealTimers();
  });

  function mountLiveClock() {
    const container = document.createElement('div');
    const root = createRoot(container);
    roots.push(root);
    function Probe() {
      useLiveNowMs(true);
      return null;
    }
    act(() => {
      root.render(createElement(Probe));
    });
    return root;
  }

  it('shares a single 1s interval across multiple subscribers', () => {
    mountLiveClock();
    mountLiveClock();
    const oneSecondTimers = intervalSpy.mock.calls.filter((call: unknown[]) => call[1] === 1000);
    expect(oneSecondTimers.length).toBe(1);
  });

  it('pauses the shared interval on data-malex-bg / malex-desktop hide and resumes when visible', () => {
    mountLiveClock();
    expect(intervalSpy.mock.calls.filter((call: unknown[]) => call[1] === 1000).length).toBe(1);

    const clearSpy = vi.spyOn(window, 'clearInterval');
    document.documentElement.dataset.malexBg = '1';
    dispatchDesktopVisibility(true);
    expect(clearSpy).toHaveBeenCalled();

    document.documentElement.dataset.malexBg = '0';
    const beforeResume = intervalSpy.mock.calls.filter((call: unknown[]) => call[1] === 1000).length;
    dispatchDesktopVisibility(false);
    const afterResume = intervalSpy.mock.calls.filter((call: unknown[]) => call[1] === 1000).length;
    expect(afterResume).toBeGreaterThan(beforeResume);
    clearSpy.mockRestore();
  });
});

describe('useWakeLock', () => {
  const roots: Root[] = [];
  let release: ReturnType<typeof vi.fn>;
  let request: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    installDom();
    roots.length = 0;
    release = vi.fn(async () => undefined);
    request = vi.fn(async () => ({ released: false, release }));
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { wakeLock: { request } },
    });
  });

  afterEach(() => {
    for (const root of roots) {
      act(() => {
        root.unmount();
      });
    }
  });

  it('releases the sentinel on malex-desktop hide and re-acquires on show', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    roots.push(root);

    function Probe() {
      useWakeLock(true);
      return null;
    }

    await act(async () => {
      root.render(createElement(Probe));
    });
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => {
      dispatchDesktopVisibility(true);
    });
    expect(release).toHaveBeenCalled();

    request.mockClear();
    await act(async () => {
      dispatchDesktopVisibility(false);
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('never leaks a sentinel across overlapping show/hide while request() is pending', async () => {
    const pending: Array<(sentinel: { released: boolean; release: typeof release }) => void> = [];
    request.mockImplementation(
      () =>
        new Promise<{ released: boolean; release: typeof release }>((resolve) => {
          pending.push(resolve);
        }),
    );

    const container = document.createElement('div');
    const root = createRoot(container);
    roots.push(root);

    function Probe() {
      useWakeLock(true);
      return null;
    }

    await act(async () => {
      root.render(createElement(Probe));
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);

    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: hidden ? 'hidden' : 'visible',
      });
      document.documentElement.dataset.malexBg = hidden ? '1' : '0';
      document.dispatchEvent(new Event('visibilitychange'));
    };

    await act(async () => {
      setHidden(true);
      setHidden(false);
      setHidden(true);
      setHidden(false);
    });
    expect(request).toHaveBeenCalledTimes(1);

    const firstRelease = vi.fn(async () => undefined);
    await act(async () => {
      pending[0]?.({ released: false, release: firstRelease });
    });
    expect(firstRelease).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => {
      setHidden(true);
    });
    expect(firstRelease).toHaveBeenCalledTimes(1);

    request.mockClear();
    pending.length = 0;
    await act(async () => {
      setHidden(false);
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);

    await act(async () => {
      setHidden(true);
    });

    const leakedRelease = vi.fn(async () => undefined);
    await act(async () => {
      pending[0]?.({ released: false, release: leakedRelease });
    });
    expect(leakedRelease).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
