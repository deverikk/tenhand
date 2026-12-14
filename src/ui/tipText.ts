export interface Tip {
  text: string;
  sub: string;
  keys: string[];
}

const KEYS = /^(?:(?:Ctrl|Alt|Shift|Win)\+)+.+$|^F\d{1,2}$|^Esc$/;

const splitKeys = (binding: string) => binding.split(/\+(?!$)/);

export function parseTip(title: string): Tip {
  const [first = "", ...rest] = title.split("\n");
  const sub = rest.join(" ").trim();
  const line = first.trim();
  if (KEYS.test(line)) return { text: "", sub, keys: splitKeys(line) };
  const match = /^(.*\S)\s+\(([^()]+)\)$/.exec(line);
  if (match && KEYS.test(match[2])) return { text: match[1], sub, keys: splitKeys(match[2]) };
  return { text: line, sub, keys: [] };
}
