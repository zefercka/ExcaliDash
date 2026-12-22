// Both arrays are canonical JSON.stringify output. Compare the complete
// prefix, including tombstones and content with unchanged version metadata.
// Non-canonical stored data safely falls back to the full snapshot.
export function appendedElements(
  previous: string,
  next: string,
): unknown[] | null {
  if (previous === next) return [];
  if (
    previous.length < 3 ||
    previous[0] !== "[" ||
    !previous.endsWith("]") ||
    next[previous.length - 1] !== "," ||
    !next.startsWith(previous.slice(0, -1))
  )
    return null;
  try {
    const tail = JSON.parse("[" + next.slice(previous.length));
    return Array.isArray(tail) ? tail : null;
  } catch {
    return null;
  }
}
