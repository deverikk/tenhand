export type Scope = "all" | "commands" | "sessions";

export function parseQuery(raw: string): { scope: Scope; text: string } {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith(">")) return { scope: "commands", text: trimmed.slice(1).trim() };
  if (trimmed.startsWith("#")) return { scope: "sessions", text: trimmed.slice(1).trim() };
  return { scope: "all", text: trimmed.trim() };
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

// 0 means no match. Every query word must appear; matches at the start of the label or of a word rank higher.
export function score(query: string, label: string, extra = ""): number {
  const terms = words(query);
  if (!terms.length) return 1;
  const name = label.toLowerCase();
  const haystack = `${name} ${extra.toLowerCase()}`;
  let total = name.startsWith(terms.join(" ")) ? 10 : 0;
  for (const term of terms) {
    const at = haystack.indexOf(term);
    if (at === -1) return 0;
    const wordStart = at === 0 || /[\s\-_/.]/.test(haystack[at - 1]);
    const inName = at < name.length;
    total += (wordStart ? 3 : 1) + (inName ? 1 : 0);
  }
  return total;
}

export function rank<T>(items: T[], query: string, text: (item: T) => [string, string?]): T[] {
  return items
    .map((item, index) => ({ item, index, score: score(query, ...text(item)) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}

export const keyLabel = (keybinding: string) => keybinding.replace(/\+(?=.)/g, " ");
