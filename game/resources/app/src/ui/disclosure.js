// Small, non-modal HUD menus share dismissal and keyboard behavior.
export function createDisclosure({ id, root, trigger, panel, onChange, onOpen }) {
  let disposed = false;
  const items = () => [...panel.querySelectorAll('button:not(:disabled):not([hidden])')];
  function setOpen(open, restoreFocus = false) {
    if (disposed) return;
    const wasOpen = !panel.hidden;
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open && !wasOpen) {
      document.dispatchEvent(new CustomEvent('perspective:disclosure', { detail: id }));
      onOpen?.();
    }
    onChange?.(open);
    if (!open && restoreFocus) trigger.focus();
  }
  const toggle = () => setOpen(panel.hidden);
  trigger.onclick = toggle;
  function triggerKeys(event) {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); setOpen(true);
      const buttons = items(); (event.key === 'ArrowUp' ? buttons.at(-1) : buttons[0])?.focus();
    }
  }
  function panelKeys(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false, true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const buttons = items(), current = buttons.indexOf(document.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus();
  }
  function outside(event) { if (!panel.hidden && !root.contains(event.target)) setOpen(false); }
  function other(event) { if (event.detail !== id && !panel.hidden) setOpen(false); }
  function escape(event) {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); event.stopPropagation(); setOpen(false, true); }
  }
  trigger.addEventListener('keydown', triggerKeys);
  panel.addEventListener('keydown', panelKeys);
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside);
  document.addEventListener('perspective:disclosure', other);
  document.addEventListener('keydown', escape);
  setOpen(false);
  return {
    toggle,
    close: restoreFocus => setOpen(false, restoreFocus),
    dispose() {
      setOpen(false); disposed = true;
      trigger.removeEventListener('keydown', triggerKeys); panel.removeEventListener('keydown', panelKeys);
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside);
      document.removeEventListener('perspective:disclosure', other); document.removeEventListener('keydown', escape);
      trigger.onclick = null;
    },
  };
}
