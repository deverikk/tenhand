import { commandsIn, onlyReads, tryOut, type Rule } from "./permissions";

/** A command you allowed by hand. */
export interface Approved {
  tool: string;
  command: string;
}

export interface Suggestion {
  start: string;
  rules: string[];
  count: number;
}

const OFTEN = 3;

const words = (list: string) => new Set(list.split(" "));
const SCRIPT =
  /^(?:test|tests|lint|build|check|typecheck|type-check|types|tsc|format|fmt|coverage|unit|e2e)(?:[:.-][\w:.-]+)?$/;
const REACHES_OUT = /deploy|publish|release|push|upload|send|sync|clean|delete|remove|reset|drop|prod/i;
const TOOLS = words(
  "vitest jest tsc vue-tsc eslint prettier stylelint biome oxlint svelte-check mocha pytest ruff mypy",
);
const SUBCOMMANDS: Record<string, Set<string>> = {
  git: words("diff log show status blame ls-files rev-parse describe shortlog"),
  cargo: words("check test build clippy fmt nextest doc tree"),
  go: words("test vet build fmt"),
  dotnet: words("test build format"),
  deno: words("test lint fmt check"),
  flutter: words("test analyze"),
  mvn: words("test compile"),
  gradle: words("test build check"),
  "./gradlew": words("test build check"),
  make: words("test build check lint"),
};
const RUNS_SCRIPTS = words("npm pnpm yarn bun");
const RUNS_TOOLS = words("npx bunx");

/**
 * What a rule for this command would start with. Null unless it is known to only look, build or test, as
 * nothing that could delete or send should be offered.
 */
export function safeStart(command: string): string | null {
  const [program, second, third] = command.split(" ");
  if (TOOLS.has(program)) return program;
  if (!second) return null;
  if (SUBCOMMANDS[program]?.has(second)) return `${program} ${second}`;
  if (RUNS_TOOLS.has(program)) return TOOLS.has(second) ? `${program} ${second}` : null;
  if (!RUNS_SCRIPTS.has(program)) return null;
  if (second === "test") return `${program} test`;
  if (second !== "run" || !third || !SCRIPT.test(third) || REACHES_OUT.test(third)) return null;
  return `${program} run ${third}`;
}

/** Rules for what you allowed again and again and no rule is about yet, the most frequent first. */
export function suggestRules(approved: Approved[], rules: Rule[]): Suggestion[] {
  const found = new Map<string, Suggestion>();
  for (const { tool, command } of approved) {
    const { own, inside } = commandsIn(command);
    if (inside.length) continue;
    const starts = own
      .filter((part) => !/[<>$`]/.test(part) && !onlyReads(part) && !tryOut(part, rules)?.kind)
      .map(safeStart);
    for (const start of new Set(starts)) {
      if (!start) continue;
      const rule = `${tool}(${start} *)`;
      const one = found.get(start) ?? { start, rules: [], count: 0 };
      if (!one.rules.includes(rule)) one.rules.push(rule);
      one.count++;
      found.set(start, one);
    }
  }
  return [...found.values()].filter(({ count }) => count >= OFTEN).sort((a, b) => b.count - a.count);
}

/** How many of the commands you allowed would have run without asking. */
export function covered(approved: Approved[], written: string[]): number {
  const rules = written.map((rule): Rule => ({ rule, kind: "allow", file: "", origin: "yours", private: true }));
  return approved.filter(({ command }) => tryOut(command, rules)?.kind === "allow").length;
}
