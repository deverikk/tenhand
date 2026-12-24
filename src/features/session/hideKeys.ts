const HIDDEN = "[hidden]";

const NAME = "[\\w-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)";

/** Each finds one kind of secret. What is kept around it is captured as `before` and `after`. */
const PATTERNS = [
  /(?<before>-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]+?(?<after>-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /(?<before>\b[a-z][a-z\d+.-]*:\/\/[^\s/:@]*:)[^\s/@]+(?<after>@)/gi,
  /(?<before>\bBearer\s+)[\w.~+/-]{8,}=*/gi,
  /\b(?:gh[opusr]_|github_pat_|sk-|xox[a-z]-|npm_|glpat-|AKIA|AIza)[\w-]{12,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g,
  new RegExp(`(?<before>\\b${NAME}["']?\\s*[:=]\\s*(?<quote>["'\`]))[^"'\`\\n]{6,}(?<after>\\k<quote>)`, "gi"),
  new RegExp(`(?<before>(?:^|[\\s;"'])--?${NAME}[= ])(?![-$<])[^\\s"'\`]{6,}`, "gi"),
  /(?<before>\b[A-Z][A-Z\d_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY|PRIVATE_KEY)=)(?![$<"'`])[^\s"'`;&|]{6,}/g,
];

const RANDOM = /[\w-]{32,}/g;
// Session ids and commit hashes are long too, but never mix upper and lower case.
const looksRandom = (word: string) =>
  /[A-Z]/.test(word) && /[a-z]/.test(word) && (word.match(/\d/g)?.length ?? 0) >= 4 && !word.includes("__");

/** Hides what looks like a password or key, and remembers how many different ones there were. */
export function createKeyHider() {
  const found = new Set<string>();
  const hide = (text: string) => {
    let shown = text;
    for (const pattern of PATTERNS) {
      shown = shown.replace(pattern, (match: string, ...rest: unknown[]) => {
        const groups = rest.at(-1);
        const { before = "", after = "" } =
          typeof groups === "object" && groups !== null ? (groups as Record<string, string | undefined>) : {};
        const secret = match.slice(before.length, match.length - after.length);
        if (secret === HIDDEN) return match;
        found.add(secret);
        return `${before}${HIDDEN}${after}`;
      });
    }
    return shown.replace(RANDOM, (word) => {
      if (!looksRandom(word)) return word;
      found.add(word);
      return HIDDEN;
    });
  };
  return { hide, count: () => found.size };
}
