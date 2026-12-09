export function toggleSelectedId(
  selectedId: string | null,
  id: string,
): string | null {
  return selectedId === id ? null : id;
}

export function nextPendingDeleteId(_pendingId: string | null, id: string): string {
  return id;
}

export function isConfirmingDelete(pendingId: string | null, id: string): boolean {
  return pendingId === id;
}
