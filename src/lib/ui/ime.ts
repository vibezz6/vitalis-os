import type { KeyboardEvent } from 'react';

export function isImeComposing(event: KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

export function isImeSafeEnter(event: KeyboardEvent<HTMLElement>): boolean {
  return event.key === 'Enter' && !isImeComposing(event);
}

export function handleImeSafeEnter(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  onSubmit?: () => void,
): void {
  if (event.key !== 'Enter') return;
  if (isImeComposing(event)) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  if (onSubmit) {
    onSubmit();
  } else {
    event.currentTarget.form?.requestSubmit();
  }
}
