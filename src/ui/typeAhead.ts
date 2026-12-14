const RESET_AFTER = 600;

export function nextMatch(labels: string[], query: string, from: number): number {
  const wanted = query.toLowerCase();
  const repeat = [...wanted].every((char) => char === wanted[0]);
  const start = repeat || from < 0 ? from + 1 : from;
  for (let step = 0; step < labels.length; step++) {
    const index = (start + step) % labels.length;
    const label = labels[index].trim().toLowerCase();
    if (label.startsWith(wanted) || (repeat && label.startsWith(wanted[0]))) return index;
  }
  return -1;
}

export function createTypeAhead() {
  let query = "";
  let last = 0;
  return (e: KeyboardEvent, items: HTMLElement[]): boolean => {
    const typing = (e.target as Element | null)?.closest("input, textarea, select, [contenteditable]");
    if (typing || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey || (e.key === " " && !query)) return false;
    const now = performance.now();
    query = now - last > RESET_AFTER ? e.key : query + e.key;
    last = now;
    const from = items.indexOf(document.activeElement as HTMLElement);
    const index = nextMatch(
      items.map((item) => item.textContent ?? ""),
      query,
      from,
    );
    if (index >= 0) items[index].focus();
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
}
