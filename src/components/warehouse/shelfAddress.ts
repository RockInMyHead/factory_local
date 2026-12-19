export function parseShelfLevelQrId(id: string | null) {
  const match = String(id || '').match(/^shelf-level:(.+):(\d+)$/);
  if (!match) return null;
  return {
    shelfId: match[1],
    level: Math.max(0, Math.floor(Number(match[2]) || 0)),
  };
}

export function parseShelfSlotQrId(id: string | null) {
  const match = String(id || '').match(/^shelf-slot:(.+):(\d+):(\d+)$/);
  if (!match) return null;
  return {
    shelfId: match[1],
    level: Math.max(0, Math.floor(Number(match[2]) || 0)),
    slot: Math.max(0, Math.floor(Number(match[3]) || 0)),
  };
}
