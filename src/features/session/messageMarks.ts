/** Something an extension underlines in the message box. */
export interface Mark {
  /** The extension it is from. */
  owner: string;
  start: number;
  end: number;
  kind: "spelling" | "hint";
  tip: string;
  /** What the words can be replaced with. */
  choices: string[];
  actions: { label: string; run(): void }[];
}

/** The one stretch that differs between two texts. */
export function changeBetween(before: string, after: string) {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  let same = 0;
  while (same < most - start && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
  return { start, removed: before.length - same - start, added: after.length - same - start };
}

/** Keeps marks on their words while you type elsewhere, and drops those you change. */
export function moveMarks(marks: Mark[], before: string, after: string): Mark[] {
  if (!marks.length || before === after) return marks;
  const { start, removed, added } = changeBetween(before, after);
  return marks.flatMap((mark) => {
    if (mark.end < start) return [mark];
    if (mark.start <= start + removed) return [];
    return [{ ...mark, start: mark.start + added - removed, end: mark.end + added - removed }];
  });
}

/** In order, inside the text, and without those that lie over another. */
export function tidyMarks(marks: Mark[], length: number): Mark[] {
  let last = 0;
  return marks
    .filter(({ start, end }) => start >= 0 && start < end && end <= length)
    .sort((a, b) => a.start - b.start)
    .filter(({ start, end }) => start >= last && ((last = end), true));
}
