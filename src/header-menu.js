function headerMenuItems(panel) {
  return Array.from(
    panel.querySelectorAll("button:enabled, summary, input:enabled"),
  ).filter(
    (item) =>
      item.getClientRects().length &&
      (item.matches("summary") || !item.closest("details:not([open])")),
  );
}

export function navigateHeaderMenu(event, panel) {
  if (event.metaKey || event.altKey || event.shiftKey) return;
  const key = event.key.toLowerCase();
  const next = event.ctrlKey ? key === "n" : key === "arrowdown";
  const previous = event.ctrlKey ? key === "p" : key === "arrowup";
  const focused = document.activeElement;
  if (
    !event.ctrlKey &&
    key === "enter" &&
    focused?.matches("input[type=checkbox]") &&
    panel.contains(focused)
  ) {
    event.preventDefault();
    if (!event.repeat) focused.click();
    return;
  }
  if (!next && !previous) return;
  event.preventDefault();
  const items = headerMenuItems(panel);
  if (!items.length) return;
  const index = items.indexOf(focused);
  const step = next ? 1 : -1;
  const from = index === -1 && previous ? 0 : index;
  items[(from + step + items.length) % items.length].focus();
}

export function toggleHeaderMenu(trigger) {
  trigger.focus();
  trigger.click();
  const panel = trigger.popoverTargetElement;
  if (!panel?.matches(":popover-open")) return;
  const items = headerMenuItems(panel);
  const current = items.find(
    (item) => item.getAttribute("aria-current") === "true",
  );
  (current ?? items[0])?.focus();
}
