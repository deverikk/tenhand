export interface Parsed {
  value: number;
  decimals: number;
  /** A currency sign or `%`, as adding up is only right within one. */
  unit: string;
}

export type Decimal = "." | ",";

const NUMBER = /^([$€£¥]?)([-+−]?)([$€£¥]?)(\d[\d.,'’]*(?:e[-+]?\d+)?|[.,]\d+)([%$€£¥]?)$/i;
const GROUPED = { ".": /^\d{1,3}(?:([,'’])\d{3})(?:\1\d{3})*$/, ",": /^\d{1,3}(?:([.'’])\d{3})(?:\1\d{3})*$/ };

export function parseNumber(text: string, decimal: Decimal): Parsed | null {
  const found = NUMBER.exec(text.replace(/[\s\u00a0\u202f]/g, ""));
  if (!found) return null;
  const [, before, sign, inner, digits, after] = found;
  const [plain, power] = digits.split(/e/i);
  const parts = plain.split(decimal);
  if (parts.length > 2) return null;
  const [whole, fraction = ""] = parts;
  if (!/^\d*$/.test(fraction)) return null;
  if (!/^\d*$/.test(whole) && !GROUPED[decimal].test(whole)) return null;
  const value = Number(
    `${sign === "-" || sign === "−" ? "-" : ""}${whole.replace(/\D/g, "") || "0"}.${fraction || "0"}${power ? `e${power}` : ""}`,
  );
  if (!Number.isFinite(value)) return null;
  return { value, decimals: power ? 0 : fraction.length, unit: before || inner || after };
}

/** Which sign a value on its own can only have as its decimal one. */
function tellsDecimal(text: string): Decimal | null {
  const digits = text.replace(/[^\d.,]/g, "");
  const last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  if (last < 0) return null;
  const sign = digits[last] as Decimal;
  const other = sign === "." ? "," : ".";
  if (digits.includes(other)) return sign;
  if (digits.indexOf(sign) !== last) return other;
  return digits.length - last - 1 === 3 && last > 0 && last <= 3 && digits[0] !== "0" ? null : sign;
}

class Growing {
  #items = new Uint32Array(1024);
  length = 0;
  push(value: number) {
    if (this.length === this.#items.length) {
      const bigger = new Uint32Array(this.length * 2);
      bigger.set(this.#items);
      this.#items = bigger;
    }
    this.#items[this.length++] = value;
  }
  done = () => this.#items.slice(0, this.length);
}

const QUOTE = 34;
const LF = 10;
const CR = 13;
const SEPARATORS = [",", ";", "\t", "|"];
const SAMPLE_ROWS = 50;
const SAMPLE_SIZE = 200_000;

interface Cells {
  starts: Uint32Array;
  ends: Uint32Array;
  /** The first cell of each row, and one past the last. */
  rows: Uint32Array;
  unclosed: number | null;
}

function split(text: string, separator: string, mostRows = Infinity): Cells {
  const [starts, ends, rows] = [new Growing(), new Growing(), new Growing()];
  const sep = separator.charCodeAt(0);
  const { length } = text;
  let unclosed: number | null = null;
  let at = 0;
  while (at < length && rows.length < mostRows) {
    const code = text.charCodeAt(at);
    if (code === LF || code === CR) {
      at++;
      continue;
    }
    rows.push(starts.length);
    for (;;) {
      starts.push(at);
      if (text.charCodeAt(at) === QUOTE) {
        let close = text.indexOf('"', at + 1);
        while (close >= 0 && text.charCodeAt(close + 1) === QUOTE) close = text.indexOf('"', close + 2);
        if (close < 0) unclosed ??= rows.length - 1;
        at = close < 0 ? length : close + 1;
      }
      let next = at < length ? text.charCodeAt(at) : LF;
      while (next !== sep && next !== LF && next !== CR) {
        at++;
        next = at < length ? text.charCodeAt(at) : LF;
      }
      ends.push(at);
      at++;
      if (next === sep) continue;
      if (next === CR && text.charCodeAt(at) === LF) at++;
      break;
    }
  }
  rows.push(starts.length);
  return { starts: starts.done(), ends: ends.done(), rows: rows.done(), unclosed };
}

/** The separator that gives the most rows the same number of cells. */
export function findSeparator(text: string): string {
  const sample = text.slice(0, SAMPLE_SIZE);
  let best = { separator: ",", score: 0 };
  for (const separator of SEPARATORS) {
    const { rows } = split(sample, separator, SAMPLE_ROWS);
    const widths = new Map<number, number>();
    for (let row = 0; row < rows.length - 1; row++) {
      const width = rows[row + 1] - rows[row];
      if (width > 1) widths.set(width, (widths.get(width) ?? 0) + 1);
    }
    const score = Math.max(0, ...widths.values());
    if (score > best.score) best = { separator, score };
  }
  return best.separator;
}

export interface Misfit {
  /** Counted from 1, without the headings. */
  row: number;
  cells: number;
  count: number;
}

export interface SheetInfo {
  columns: string[];
  rows: number;
  numbers: boolean[];
  misfit: Misfit | null;
  /** The row in which a quote is opened and never closed. */
  unclosed: number | null;
}

export interface Sort {
  column: number;
  down: boolean;
}

export interface Sum {
  text: string;
  count: number;
}

interface Column {
  isNumber: boolean;
  decimal: Decimal;
}

const MOST_COLUMNS = 2000;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Excel runs what starts like this as a formula, also when it is pasted. */
export const looksLikeFormula = (cell: string) =>
  /^[=+\-@\t\r＝＋－＠]/.test(cell) && !parseNumber(cell, ".") && !parseNumber(cell, ",") && cell.trim() !== "-";

/** A CSV or TSV file. Cells stay in the text and are only cut out when something needs them. */
export class Sheet {
  readonly info: SheetInfo;
  readonly #text: string;
  readonly #separator: string;
  readonly #cells: Cells;
  readonly #headings: 0 | 1;
  readonly #columns = new Map<number, Column>();
  #order: Uint32Array;

  constructor(text: string, separator = findSeparator(text)) {
    this.#text = text;
    this.#separator = separator;
    this.#cells = split(text, separator);
    const { rows, unclosed } = this.#cells;
    const all = rows.length - 1;
    const first = all ? this.#row(0) : [];
    this.#headings = first.length && !first.every((cell) => parseNumber(cell, ".")) ? 1 : 0;
    const count = Math.max(0, all - this.#headings);
    const usual = first.length;
    let widest = usual;
    let misfit: Misfit | null = null;
    for (let row = 0; row < count; row++) {
      const cells = this.#width(row);
      if (cells === usual) continue;
      widest = Math.max(widest, cells);
      if (misfit) misfit.count++;
      else misfit = { row: row + 1, cells, count: 1 };
    }
    widest = Math.min(widest, MOST_COLUMNS);
    this.info = {
      columns: Array.from({ length: widest }, (_, i) => (this.#headings && first[i]?.trim()) || `Column ${i + 1}`),
      rows: count,
      numbers: [],
      misfit,
      unclosed: unclosed === null ? null : Math.max(1, unclosed + 1 - this.#headings),
    };
    this.#order = Uint32Array.from({ length: count }, (_, i) => i);
    this.info.numbers = this.info.columns.map((_, column) => this.#looksNumeric(column));
  }

  get usual() {
    return this.#cells.rows.length > 1 ? this.#cells.rows[1] : 0;
  }

  /** How many rows the filter leaves. */
  get shown() {
    return this.#order.length;
  }

  #row(row: number): string[] {
    const cells: string[] = [];
    for (let i = this.#cells.rows[row]; i < this.#cells.rows[row + 1]; i++) cells.push(this.#cut(i));
    return cells;
  }

  #cut(index: number): string {
    const [start, end] = [this.#cells.starts[index], this.#cells.ends[index]];
    if (this.#text.charCodeAt(start) !== QUOTE || end <= start) return this.#text.slice(start, end);
    const close = this.#text.lastIndexOf('"', end - 1);
    const inside = close > start ? this.#text.slice(start + 1, close) + this.#text.slice(close + 1, end) : "";
    return (close > start ? inside : this.#text.slice(start + 1, end)).replaceAll('""', '"');
  }

  #width(row: number) {
    const at = row + this.#headings;
    return this.#cells.rows[at + 1] - this.#cells.rows[at];
  }

  /** A cell by its row in the file, without the headings. */
  #cell(row: number, column: number): string {
    return column < this.#width(row) ? this.#cut(this.#cells.rows[row + this.#headings] + column) : "";
  }

  /** From the first rows, which is enough to line it up. */
  #looksNumeric(column: number) {
    let numbers = 0;
    for (let row = 0; row < Math.min(this.info.rows, 200); row++) {
      const cell = this.#cell(row, column);
      if (!cell.trim() || cell.trim() === "-") continue;
      if (!parseNumber(cell, ".") && !parseNumber(cell, ",")) return false;
      numbers++;
    }
    return numbers > 0;
  }

  #column(column: number): Column {
    const known = this.#columns.get(column);
    if (known) return known;
    const told = { ".": 0, ",": 0 };
    for (let row = 0; row < this.info.rows; row++) {
      const sign = tellsDecimal(this.#cell(row, column));
      if (sign) told[sign]++;
    }
    const decimal: Decimal = told[","] > told["."] || (!told["."] && this.#separator === ";") ? "," : ".";
    let isNumber = false;
    for (let row = 0; row < this.info.rows; row++) {
      const cell = this.#cell(row, column).trim();
      if (!cell || cell === "-") continue;
      isNumber = parseNumber(cell, decimal) !== null;
      if (!isNumber) break;
    }
    const found = { isNumber, decimal };
    this.#columns.set(column, found);
    return found;
  }

  /** Chooses the rows to show and their order. Empty cells stay at the end either way. */
  arrange(filter: string, sort: Sort | null) {
    const wanted = filter.trim().toLowerCase();
    const order = new Growing();
    for (let row = 0; row < this.info.rows; row++) if (!wanted || this.#has(row, wanted)) order.push(row);
    this.#order = order.done();
    if (!sort) return;
    const { column, down } = sort;
    const { isNumber, decimal } = this.#column(column);
    const way = down ? -1 : 1;
    if (isNumber) {
      const values = new Float64Array(this.info.rows).fill(NaN);
      for (const row of this.#order) values[row] = parseNumber(this.#cell(row, column), decimal)?.value ?? NaN;
      this.#order.sort((a, b) => {
        const [left, right] = [values[a], values[b]];
        if (left !== left || right !== right) return Number(left !== left) - Number(right !== right) || a - b;
        return (left - right) * way || a - b;
      });
      return;
    }
    const values: string[] = [];
    for (const row of this.#order) values[row] = this.#cell(row, column).trim();
    this.#order.sort((a, b) => {
      const [left, right] = [values[a], values[b]];
      if (!left || !right) return Number(!left) - Number(!right) || a - b;
      return collator.compare(left, right) * way || a - b;
    });
  }

  #has(row: number, wanted: string) {
    const { rows, starts, ends } = this.#cells;
    const at = row + this.#headings;
    if (!wanted.includes('"')) {
      const whole = this.#text.slice(starts[rows[at]], ends[rows[at + 1] - 1]);
      if (!whole.toLowerCase().includes(wanted)) return false;
    }
    for (let i = rows[at]; i < rows[at + 1]; i++) if (this.#cut(i).toLowerCase().includes(wanted)) return true;
    return false;
  }

  /** The rows shown from `from` up to `to`, with cells no longer than `most`. */
  slice(from: number, to: number, most = Infinity): string[][] {
    const rows: string[][] = [];
    for (let at = Math.max(0, from); at < Math.min(to, this.#order.length); at++) {
      const cells = this.info.columns.map((_, column) => this.#cell(this.#order[at], column));
      rows.push(
        most === Infinity ? cells : cells.map((cell) => (cell.length > most ? `${cell.slice(0, most)}…` : cell)),
      );
    }
    return rows;
  }

  /** The longest text in a column, to fit its width. */
  longest(column: number): string {
    let longest = "";
    for (let row = 0; row < this.info.rows; row++) {
      const cell = this.#cell(row, column);
      if (cell.length > longest.length) longest = cell;
    }
    return longest;
  }

  /** Adds up part of a column. Null for text, or when the values have different units. */
  sum(column: number, from = 0, to = this.#order.length): Sum | null {
    const { isNumber, decimal } = this.#column(column);
    if (!isNumber) return null;
    let [total, lost, decimals, count] = [0, 0, 0, 0];
    let unit: string | null = null;
    for (let at = from; at < Math.min(to, this.#order.length); at++) {
      const number = parseNumber(this.#cell(this.#order[at], column), decimal);
      if (!number) continue;
      if (number.unit === "%" || (unit !== null && unit !== number.unit)) return null;
      unit = number.unit;
      decimals = Math.max(decimals, number.decimals);
      count++;
      // Neumaier's sum, so what each step rounds away isn't lost.
      const next = total + number.value;
      lost += Math.abs(total) >= Math.abs(number.value) ? total - next + number.value : number.value - next + total;
      total = next;
    }
    if (!count) return null;
    const digits = Math.min(decimals, 20);
    const text = (total + lost).toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    return { text: `${unit}${text}`, count };
  }

  /** Part of what is shown, as Excel reads it from the clipboard, with formulas made harmless. */
  copy(from: number, to: number, columns: [number, number], headings: boolean): { text: string; guarded: number } {
    let guarded = 0;
    const field = (cell: string) => {
      const formula = looksLikeFormula(cell);
      if (formula) guarded++;
      const safe = formula ? `'${cell}` : cell;
      return /["\t\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
    };
    const line = (cells: string[]) => cells.map(field).join("\t");
    const lines: string[] = headings ? [line(this.info.columns.slice(columns[0], columns[1] + 1))] : [];
    for (let at = from; at < Math.min(to, this.#order.length); at++) {
      const row = this.#order[at];
      const cells: string[] = [];
      for (let column = columns[0]; column <= columns[1]; column++) cells.push(this.#cell(row, column));
      lines.push(line(cells));
    }
    return { text: lines.join("\r\n"), guarded };
  }

  /** How many cells of the whole file Excel would run. */
  formulas(): number {
    let count = 0;
    for (let i = 0; i < this.#cells.starts.length; i++) {
      const code = this.#text.charCodeAt(this.#cells.starts[i]);
      // Most cells start with a letter or digit, so this rules them out cheaply.
      if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) continue;
      if (looksLikeFormula(this.#cut(i))) count++;
    }
    return count;
  }
}

export const CHARSETS = [
  { value: "utf-8", label: "UTF-8" },
  { value: "utf-16le", label: "UTF-16" },
  { value: "windows-1252", label: "Western European" },
  { value: "windows-1250", label: "Central European" },
  { value: "windows-1257", label: "Baltic" },
  { value: "windows-1251", label: "Cyrillic" },
  { value: "shift_jis", label: "Japanese" },
  { value: "gb18030", label: "Chinese" },
] as const;

export type Charset = (typeof CHARSETS)[number]["value"] | "utf-16be";

export function findCharset(bytes: Uint8Array): Charset {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}
