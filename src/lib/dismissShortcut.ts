type DismissKey = Pick<KeyboardEvent,
  "key" | "keyCode" | "isComposing" | "defaultPrevented" | "repeat" |
  "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
>;

export function isDismissKey(event: DismissKey, mac: boolean) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return false;
  if (event.altKey || event.shiftKey) return false;
  if (event.key === "Escape") return !event.ctrlKey && !event.metaKey;
  return event.key.toLowerCase() === "w" && (mac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey);
}
