/** Compare immutable store records, not the temporary arrays used to group them. */
export function sameRecords<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((record, index) => record === b[index]));
}

export function nextSceneDpr(current: number, maximum: number, frameSeconds: number): number {
  if (frameSeconds > 1 / 42) return Math.max(1, current - 0.25);
  if (frameSeconds < 1 / 57) return Math.min(maximum, current + 0.25);
  return current;
}
