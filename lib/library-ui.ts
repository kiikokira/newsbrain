export function toggleSelectedId(
  selectedId: string | null,
  id: string,
): string | null {
  return selectedId === id ? null : id;
}
