/** Use the physical letter key so warehouse shortcuts also work in Cyrillic. */
export function shortcutKey(event: Pick<KeyboardEvent, 'code' | 'key'>): string {
  return /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
}

export function isTextInput(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')));
}
