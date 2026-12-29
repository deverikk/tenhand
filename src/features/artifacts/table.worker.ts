import { Sheet, type Sort } from "./csv";

export interface TableCalls {
  load(args: { bytes: ArrayBuffer; charset: string; separator?: string }): Sheet["info"] & { usual: number };
  arrange(args: { filter: string; sort: Sort | null }): number;
  slice(args: { from: number; to: number }): string[][];
  sum(args: { column: number; from?: number; to?: number }): ReturnType<Sheet["sum"]>;
  longest(args: { column: number }): string;
  copy(args: { from: number; to: number; columns: [number, number]; headings: boolean }): ReturnType<Sheet["copy"]>;
  cell(args: { row: number; column: number }): string;
}

export type TableAnswer = { id: number; value: unknown } | { id: number; error: string };

const MOST_SHOWN = 300;
let sheet = new Sheet("");

const calls: TableCalls = {
  load({ bytes, charset, separator }) {
    sheet = new Sheet(new TextDecoder(charset).decode(bytes), separator);
    return { ...sheet.info, usual: sheet.usual };
  },
  arrange({ filter, sort }) {
    sheet.arrange(filter, sort);
    return sheet.shown;
  },
  slice: ({ from, to }) => sheet.slice(from, to, MOST_SHOWN),
  sum: ({ column, from, to }) => sheet.sum(column, from, to),
  longest: ({ column }) => sheet.longest(column),
  copy: ({ from, to, columns, headings }) => sheet.copy(from, to, columns, headings),
  cell: ({ row, column }) => sheet.slice(row, row + 1)[0]?.[column] ?? "",
};

addEventListener("message", ({ data }: MessageEvent<{ id: number; name: keyof TableCalls; args: never }>) => {
  const { id, name, args } = data;
  try {
    postMessage({ id, value: calls[name](args) } satisfies TableAnswer);
  } catch (error) {
    postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies TableAnswer);
  }
});
