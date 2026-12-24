const POPOVER_EVENT = 'sg:popover-open';

/**
 * Coordinates HUD popovers (Weather, Sound, Quality) so only one popover can be
 * open at any time and opening Search or Full Map dismisses all popovers cleanly.
 */
export function notifyPopoverOpen(id: string): void {
  window.dispatchEvent(new CustomEvent<string>(POPOVER_EVENT, { detail: id }));
}

export function closeAllPopovers(): void {
  notifyPopoverOpen('');
}

export function onOtherPopoverOpen(myId: string, closeSelf: () => void): () => void {
  const handler = (event: Event) => {
    const custom = event as CustomEvent<string>;
    if (custom.detail !== myId) {
      closeSelf();
    }
  };
  window.addEventListener(POPOVER_EVENT, handler);
  return () => window.removeEventListener(POPOVER_EVENT, handler);
}
