/** True when the list of reset keys changed (different length, or any item no longer the same value). */
export function resetKeysChanged(previous: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  const a = previous ?? [];
  const b = next ?? [];
  return a.length !== b.length || a.some((item, i) => !Object.is(item, b[i]));
}
