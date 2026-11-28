export function prActionShortcut(
  event,
  { inDialog = false, editing = false } = {},
) {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.nativeEvent?.isComposing ||
    event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229 ||
    event.altKey ||
    event.shiftKey
  )
    return null;
  if (editing) return null;
  if (inDialog)
    return event.key === "Enter" &&
      Boolean(event.metaKey) !== Boolean(event.ctrlKey)
      ? "confirm"
      : null;
  if (event.metaKey || event.ctrlKey) return null;
  return (
    { d: "draft", m: "merge", c: "close" }[event.key?.toLowerCase()] || null
  );
}
