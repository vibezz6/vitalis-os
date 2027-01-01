'use client';

export interface MalexDesktopHandle {
  isDesktop?: boolean;
  post?: (type: string, payload?: Record<string, unknown>) => void;
}

export function getMalexDesktop(): MalexDesktopHandle | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { malexDesktop?: MalexDesktopHandle }).malexDesktop;
  if (!candidate || typeof candidate.post !== 'function') return null;
  return candidate;
}

export function isMalexDesktopApp(): boolean {
  const handle = getMalexDesktop();
  return Boolean(handle?.isDesktop);
}

export function postDesktopBridgeMessage(
  type: string,
  payload?: Record<string, unknown>,
): boolean {
  const handle = getMalexDesktop();
  if (!handle?.post) return false;
  try {
    handle.post(type, payload);
    return true;
  } catch {
    return false;
  }
}
