import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { SelectMenu } from "../../ui/SelectMenu";
import { Strip } from "../../ui/Strip";
import { CHARSETS, findCharset, type Charset, type SheetInfo, type Sort, type Sum } from "./csv";
import { openTable } from "./tableClient";
import { ROW_HEIGHT, scrollFor, windowOf } from "./tableScroll";
import "./TableView.css";

const FILTER_DELAY = 150;
const NARROWEST = 48;
const WIDEST_AT_FIRST = 320;
const WIDEST = 1600;
const CELL_PADDING = 25;
const SAMPLE = 60;
const KEY_STEP = 16;
const ARROW = 16;

interface Range {
  /** Where it was started, and the other corner. */
  from: [number, number];
  to: [number, number];
  /** Whole columns, headings too. */
  whole?: boolean;
}

const number = (value: number) => value.toLocaleString();
const rowsText = (count: number) => `${number(count)} ${count === 1 ? "row" : "rows"}`;
const oneLine = (cell: string) => cell.replace(/\r\n|[\r\n]/g, " ⏎ ");
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function TableView(props: { bytes: ArrayBuffer; name: string; onText(): void }) {
  let host!: HTMLDivElement;
  let scroller!: HTMLDivElement;
  const table = openTable();
  onCleanup(table.close);

  const [info, setInfo] = createSignal<(SheetInfo & { usual: number }) | null>(null);
  const [failed, setFailed] = createSignal<string | null>(null);
  const [chosen, setChosen] = createSignal<Charset | null>(null);
  const [filter, setFilter] = createSignal("");
  const [sort, setSort] = createSignal<Sort | null>(null);
  const [shown, setShown] = createSignal(0);
  const [arranged, setArranged] = createSignal(0);
  const [widths, setWidths] = createSignal<number[]>([]);
  const [scroll, setScroll] = createSignal({ top: 0, height: 0 });
  const [drawn, setDrawn] = createSignal<{ first: number; rows: string[][] }>({ first: 0, rows: [] });
  const [range, setRange] = createSignal<Range | null>(null);
  const [sum, setSum] = createSignal<(Sum & { column: string }) | null>(null);
  const [said, setSaid] = createSignal("");

  const charset = createMemo<Charset>(() => chosen() ?? findCharset(new Uint8Array(props.bytes)));
  const fail = (error: unknown) => setFailed(message(error));

  const canvas = document.createElement("canvas").getContext("2d")!;
  const measure = (texts: string[], most: number) => {
    const { fontSize, fontFamily } = getComputedStyle(host);
    canvas.font = `600 ${fontSize} ${fontFamily}`;
    // Digits in the app all take as much room as a 0, which a canvas can't be told.
    const widest = Math.max(0, ...texts.map((text) => canvas.measureText(oneLine(text).replace(/\d/g, "0")).width));
    return Math.min(most, Math.max(NARROWEST, Math.ceil(widest) + CELL_PADDING));
  };

  const arrange = async () => {
    const [text, order] = [filter(), sort()];
    const left = await table.ask("arrange", { filter: text, sort: order });
    if (text !== filter() || order !== sort()) return;
    setShown(left);
    setArranged((n) => n + 1);
  };

  createEffect(
    on([() => props.bytes, charset], async ([bytes, using]) => {
      try {
        const copy = bytes.slice(0);
        const found = await table.ask(
          "load",
          { bytes: copy, charset: using, ...(/\.tsv$/i.test(props.name) && { separator: "\t" }) },
          [copy],
        );
        if (bytes !== props.bytes || using !== charset()) return;
        const same = info()?.columns.join("\n") === found.columns.join("\n");
        if (!same) {
          const { rows } = found;
          const sample = [
            ...(await table.ask("slice", { from: 0, to: SAMPLE })),
            ...(await table.ask("slice", { from: Math.max(SAMPLE, rows - SAMPLE), to: rows })),
          ];
          setSort(null);
          setRange(null);
          setWidths(
            found.columns.map((name, column) =>
              Math.max(
                measure([name], WIDEST_AT_FIRST) + ARROW,
                measure(
                  sample.map((row) => row[column]),
                  WIDEST_AT_FIRST,
                ),
              ),
            ),
          );
        }
        setFailed(null);
        setInfo(found);
        await arrange();
      } catch (error) {
        fail(error);
      }
    }),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  createEffect(
    on(
      filter,
      () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          setRange((now) => (now?.whole ? now : null));
          scroller.scrollTop = 0;
          void arrange().catch(fail);
        }, FILTER_DELAY);
      },
      { defer: true },
    ),
  );

  onMount(() => {
    const sizes = new ResizeObserver(() =>
      setScroll((now) => ({ ...now, height: scroller.clientHeight - ROW_HEIGHT })),
    );
    sizes.observe(scroller);
    onCleanup(() => sizes.disconnect());
  });

  const view = createMemo(() => windowOf(shown(), scroll().top, Math.max(0, scroll().height)));
  createEffect(
    on([() => view().first, () => view().last, arranged], async ([first, last]) => {
      const rows = await table.ask("slice", { from: first, to: last }).catch(() => null);
      if (rows && first === view().first) setDrawn({ first, rows });
    }),
  );

  const box = () => {
    const now = range();
    if (!now) return null;
    const [top, bottom] = now.whole ? [0, shown() - 1] : [now.from[0], now.to[0]].sort((a, b) => a - b);
    const [left, right] = [now.from[1], now.to[1]].sort((a, b) => a - b);
    return { top, bottom, left, right, whole: !!now.whole };
  };
  createEffect(
    on([box, arranged], async ([now]) => {
      setSaid("");
      if (!now || now.left !== now.right) return setSum(null);
      // One cell on its own stands for its column.
      const part = !now.whole && now.top !== now.bottom;
      const found = await table
        .ask("sum", { column: now.left, ...(part && { from: now.top, to: now.bottom + 1 }) })
        .catch(() => null);
      const still = box();
      if (still?.left === now.left && still.right === now.right && still.top === now.top)
        setSum(found && { ...found, column: info()?.columns[now.left] ?? "" });
    }),
  );

  const sortBy = (column: number) => {
    const now = sort();
    const numeric = info()?.numbers[column];
    // The first click shows the largest numbers, or the start of the alphabet.
    if (now?.column !== column) setSort({ column, down: !!numeric });
    else setSort(now.down === !!numeric ? { column, down: !numeric } : null);
    setRange({ from: [0, column], to: [0, column], whole: true });
    void arrange().catch(fail);
  };

  const setWidth = (column: number, width: number) =>
    setWidths((all) => all.map((one, i) => (i === column ? Math.min(WIDEST, Math.max(NARROWEST, width)) : one)));
  const fit = async (column: number) => {
    const longest = await table.ask("longest", { column });
    const near = drawn().rows.map((row) => row[column] ?? "");
    setWidth(
      column,
      Math.max(measure([longest, ...near], WIDEST), measure([info()?.columns[column] ?? ""], WIDEST) + ARROW),
    );
  };
  const resize = (e: PointerEvent, column: number) => {
    const handle = e.currentTarget as HTMLElement;
    const [start, width] = [e.clientX, widths()[column]];
    handle.setPointerCapture(e.pointerId);
    const move = (moved: PointerEvent) => setWidth(column, width + moved.clientX - start);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), {
      once: true,
    });
  };

  const cellAt = (e: PointerEvent): [number, number] | null => {
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-cell]");
    if (!cell || !host.contains(cell)) return null;
    const [row, column] = cell.dataset.cell!.split(" ").map(Number);
    return [row, column];
  };
  const startRange = (e: PointerEvent) => {
    const at = e.button === 0 ? cellAt(e) : null;
    if (!at) return;
    const now = range();
    setRange({ from: e.shiftKey && now && !now.whole ? now.from : at, to: at });
    const move = (moved: PointerEvent) => {
      const to = cellAt(moved);
      if (to) setRange((one) => one && { ...one, to });
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", () => removeEventListener("pointermove", move), { once: true });
  };

  const copy = async () => {
    const now = box();
    if (!now || now.bottom < now.top) return;
    try {
      const { text, guarded } = await table.ask("copy", {
        from: now.top,
        to: now.bottom + 1,
        columns: [now.left, now.right],
        headings: now.whole,
      });
      await navigator.clipboard.writeText(text);
      const formulas = guarded
        ? `. ${guarded === 1 ? "A cell" : `${number(guarded)} cells`} Excel would run as a formula got a ' in front`
        : "";
      setSaid(`Copied ${rowsText(now.bottom - now.top + 1)}${formulas}`);
    } catch (error) {
      setSaid(`Couldn't copy: ${message(error)}`);
    }
  };

  const ARROWS: Record<string, [number, number]> = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const columns = info()?.columns.length ?? 0;
    if (!columns || !shown()) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "c") {
      if (!range() || !document.getSelection()?.isCollapsed) return;
      void copy();
    } else if (ctrl && e.key.toLowerCase() === "a") {
      setRange({ from: [0, 0], to: [0, columns - 1], whole: true });
    } else if (e.key === "Escape" && range()) {
      setRange(null);
    } else if (ARROWS[e.key] && !ctrl && !e.altKey) {
      const now = range();
      const [down, right] = ARROWS[e.key];
      const [row, column] = now && !now.whole ? now.to : [view().seen[0] - 1 - down, (now?.to[1] ?? 0) - right];
      const to: [number, number] = [
        Math.min(shown() - 1, Math.max(0, row + down)),
        Math.min(columns - 1, Math.max(0, column + right)),
      ];
      setRange({ from: e.shiftKey && now && !now.whole ? now.from : to, to });
      const top = scrollFor(shown(), to[0], scroll().top, scroll().height);
      if (top !== null) scroller.scrollTop = top;
      host.querySelector(`[data-cell="${to[0]} ${to[1]}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const columns = () =>
    widths()
      .map((width) => `${width}px`)
      .join(" ") + " minmax(0, 1fr)";
  const inBox = (row: number, column: number) => {
    const now = box();
    return !!now && row >= now.top && row <= now.bottom && column >= now.left && column <= now.right;
  };
  const counted = () => {
    const found = info();
    if (!found) return failed() ? "" : "Reading…";
    return filter().trim() ? `${number(shown())} of ${rowsText(found.rows)}` : rowsText(found.rows);
  };
  const trouble = () => {
    const found = info();
    if (!found) return null;
    if (found.unclosed !== null) {
      return {
        title: `Row ${number(found.unclosed)} opens a quote that never closes`,
        body: "Everything after it is read as one cell",
      };
    }
    if (!found.misfit) return null;
    const { row, cells, count } = found.misfit;
    return {
      title: count === 1 ? `Row ${number(row)} doesn't fit the others` : `${number(count)} rows don't fit the others`,
      body: `${count === 1 ? "It" : `Row ${number(row)}`} has ${cells} ${cells === 1 ? "column" : "columns"} instead of ${found.usual}`,
    };
  };

  return (
    <div class="table-view" ref={host}>
      <div class="table-top">
        <span class="table-muted" role="status">
          {counted()}
        </span>
        <input
          type="search"
          class="table-filter"
          placeholder="Filter rows"
          aria-label="Filter rows"
          value={filter()}
          onInput={(e) => setFilter(e.currentTarget.value)}
        />
      </div>
      <Show when={failed() ?? trouble()}>
        <Strip
          failed
          title={failed() ? "Couldn't show it as a table" : trouble()!.title}
          body={failed() ?? trouble()!.body}
        >
          <button type="button" class="strip-button" onClick={() => props.onText()}>
            Show as text
          </button>
        </Strip>
      </Show>
      <div
        class="table-scroll"
        ref={scroller}
        role="grid"
        tabIndex={0}
        aria-label={props.name}
        aria-rowcount={shown() + 1}
        aria-colcount={info()?.columns.length}
        aria-multiselectable="true"
        onScroll={() => setScroll((now) => ({ ...now, top: scroller.scrollTop }))}
        onKeyDown={onKeyDown}
        onPointerDown={startRange}
      >
        <div class="table-line table-head" role="row" aria-rowindex={1} style={{ "grid-template-columns": columns() }}>
          <For each={info()?.columns}>
            {(name, column) => (
              <div
                class="table-heading"
                classList={{ number: info()?.numbers[column()], picked: box()?.whole && inBox(box()!.top, column()) }}
                role="columnheader"
                aria-sort={sort()?.column === column() ? (sort()!.down ? "descending" : "ascending") : undefined}
              >
                <button type="button" data-tip={name} data-tip-cut="" onClick={() => sortBy(column())}>
                  <span>{name}</span>
                  <Show when={sort()?.column === column()}>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d={sort()!.down ? "M4 6l4 4 4-4" : "M4 10l4-4 4 4"} />
                    </svg>
                  </Show>
                </button>
                <span
                  class="table-edge"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Width of ${name}`}
                  aria-valuenow={widths()[column()]}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    resize(e, column());
                  }}
                  onDblClick={() => void fit(column()).catch(fail)}
                  onKeyDown={(e) => {
                    const by = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[e.key];
                    if (by) setWidth(column(), widths()[column()] + by);
                    else if (e.key === "Enter") void fit(column()).catch(fail);
                    else return;
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                />
              </div>
            )}
          </For>
        </div>
        <div class="table-body" role="rowgroup" style={{ height: `${view().height}px` }}>
          <div class="table-window" style={{ transform: `translateY(${view().top}px)` }}>
            <For each={drawn().rows}>
              {(row, index) => {
                const at = () => drawn().first + index();
                return (
                  <div
                    class="table-line"
                    role="row"
                    aria-rowindex={at() + 2}
                    style={{ "grid-template-columns": columns() }}
                  >
                    <For each={row}>
                      {(cell, column) => (
                        <span
                          role="gridcell"
                          data-cell={`${at()} ${column()}`}
                          data-tip={cell.trim() ? cell : undefined}
                          data-tip-cut=""
                          aria-selected={inBox(at(), column())}
                          classList={{ number: info()?.numbers[column()] }}
                        >
                          {oneLine(cell)}
                        </span>
                      )}
                    </For>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
        <Show when={info() && !shown()}>
          <p class="table-none">{info()!.rows ? "No row has that" : "There are no rows in this file"}</p>
        </Show>
      </div>
      <div class="table-foot">
        <Show when={shown()}>
          <span>
            Rows {number(view().seen[0])} to {number(view().seen[1])}
          </span>
        </Show>
        <SelectMenu
          label="Character set"
          value={charset()}
          text={`Read as ${CHARSETS.find((one) => one.value === charset())?.label ?? "UTF-16"}`}
          options={[...CHARSETS]}
          onSelect={setChosen}
        />
        <span class="table-gap" />
        <span role="status">{said() || (sum() ? `${sum()!.column}, added up: ${sum()!.text}` : "")}</span>
      </div>
    </div>
  );
}
