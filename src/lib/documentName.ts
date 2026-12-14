/** Decode legacy URL-encoded upload names for display without changing stored data. */
export function readableDocumentName(name: string): string {
  if (!/%[0-9a-f]{2}/i.test(name)) return name;
  try {
    const decoded = decodeURIComponent(name);
    return /[\u0000-\u001f\u007f]/.test(decoded) ? name : decoded;
  } catch {
    return name;
  }
}
