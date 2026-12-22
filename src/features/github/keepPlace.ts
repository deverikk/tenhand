import { createComputed, createEffect, on } from "solid-js";

/**
 * Keeps the rows someone is reading where they are when others arrive above them, and brings back the scroll
 * position after a filter is cleared.
 */
export function keepPlace(options: {
  list: () => HTMLElement | undefined;
  rows: () => unknown;
  /** Goes up when a page was added, rather than the list refreshed. */
  added: () => number;
  query: () => string;
}) {
  let seen: { row: Element; top: number }[] = [];
  let addedBefore = options.added();
  let leftAt = 0;
  const topIn = (list: HTMLElement, row: Element) => row.getBoundingClientRect().top - list.getBoundingClientRect().top;

  // A computed runs before the page changes and an effect after it, which is what measuring both sides needs.
  createComputed(
    on(options.rows, () => {
      const list = options.list();
      seen = list
        ? [...list.querySelectorAll(".pr-row")]
            .map((row) => ({ row, top: topIn(list, row) }))
            .filter(({ top }) => top >= 0 && top < list.clientHeight)
        : [];
    }),
  );
  createEffect(
    on(options.rows, () => {
      const list = options.list();
      const added = options.added() !== addedBefore;
      addedBefore = options.added();
      // At the very top a refresh may show what's new; only a page someone asked for has to stay out of the way.
      if (!list || (list.scrollTop === 0 && !added)) return;
      const still = seen.find(({ row }) => list.contains(row));
      if (still) list.scrollTop += topIn(list, still.row) - still.top;
    }),
  );

  const filtering = () => options.query().trim() !== "";
  createComputed(
    on(
      filtering,
      (now) => {
        if (now) leftAt = options.list()?.scrollTop ?? 0;
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      filtering,
      (now) => {
        const list = options.list();
        if (!now && list) list.scrollTop = leftAt;
      },
      { defer: true },
    ),
  );
}
