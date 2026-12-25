export type Kind = "deny" | "ask" | "allow";

/** One line of one of the lists, as its settings file has it. */
export interface Entry {
  file: string;
  kind: string;
  rule: string;
}

export interface Rule extends Entry {
  kind: Kind;
  origin: "project" | "yours";
  private: boolean;
}

export interface ExtraFolder extends Entry {
  origin: "project" | "yours";
  private: boolean;
  exists: boolean;
}

/** In the order Claude Code checks them. */
export const KINDS: { kind: Kind; label: string; order: string }[] = [
  { kind: "deny", label: "Never", order: "Checked first" },
  { kind: "ask", label: "Ask first", order: "Checked second" },
  { kind: "allow", label: "Always allow", order: "Checked last" },
];
export const kindLabel = (kind: Kind) => KINDS.find((one) => one.kind === kind)!.label;
const strictness = (kind: Kind) => KINDS.findIndex((one) => one.kind === kind);

export const ruleKey = ({ file, kind, rule }: Entry) => `${file}|${kind}|${rule}`;

export function parseRule(rule: string): { tool: string; spec: string | null } {
  const [, tool, spec] = rule.trim().match(/^([^()]+)\((.*)\)$/s) ?? [];
  if (!tool) return { tool: rule.trim(), spec: null };
  return { tool, spec: spec === "*" || spec === "" ? null : spec };
}

const SHELLS = ["Bash", "PowerShell"];
const isShell = (tool: string) => SHELLS.includes(tool);

/** `npm run:*` is another way to write `npm run *`. */
const plainSpec = (spec: string) => spec.replace(/:\*$/, " *");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function commandPattern(spec: string, anyCase: boolean): RegExp {
  const plain = plainSpec(spec);
  const flags = anyCase ? "is" : "s";
  // A single star at the end after a space also stands for nothing at all.
  if (plain.endsWith(" *") && plain.indexOf("*") === plain.length - 1) {
    return new RegExp(`^${escaped(plain.slice(0, -2))}( .*)?$`, flags);
  }
  return new RegExp(`^${plain.split("*").map(escaped).join(".*")}$`, flags);
}

function hostPattern(spec: string): RegExp | null {
  const host = spec.match(/^domain:(.+)$/)?.[1]?.replace(/\.$/, "");
  if (!host) return null;
  if (host === "*") return /^.*$/;
  const [first, ...rest] = host.split(".");
  const label = (part: string) => part.split("*").map(escaped).join("[^.]*");
  const start = first === "*" && rest.length ? "(?:[^.]+\\.)+" : `${label(first)}${rest.length ? "\\." : ""}`;
  return new RegExp(`^${start}${rest.map(label).join("\\.")}$`, "i");
}

/** The commands in a line, which are each checked. Those inside `$(…)` count for what's forbidden or asked. */
export function commandsIn(line: string): { own: string[]; inside: string[] } {
  const own: string[] = [];
  const inside: string[] = [];
  let part = "";
  let quote = "";
  const end = () => {
    if (part.trim()) own.push(part.trim().replace(/\s+/g, " "));
    part = "";
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && quote !== "'") {
      part += c + (line[++i] ?? "");
    } else if (quote !== "'" && (c === "`" || line.startsWith("$(", i))) {
      const start = i + (c === "`" ? 1 : 2);
      let at = start;
      for (let depth = 1; at < line.length; at++) {
        if (c === "`" ? line[at] === "`" : line[at] === "(") {
          if (c === "`") break;
          depth++;
        } else if (c !== "`" && line[at] === ")" && --depth === 0) break;
      }
      const nested = commandsIn(line.slice(start, at));
      inside.push(...nested.own, ...nested.inside);
      part += line.slice(i, at + 1);
      i = at;
    } else if (quote) {
      if (c === quote) quote = "";
      part += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      part += c;
    } else if (c === "&" && (line[i - 1] === ">" || line[i + 1] === ">")) {
      part += c;
    } else if (/[;|&\n]/.test(c)) end();
    else part += c;
  }
  end();
  return { own, inside };
}

const WRAPPER = /^(?:nohup|time|command|builtin|(?:timeout|nice|stdbuf)(?: -\S+(?: \d+)?)*(?: [\d.]+[smhd]?)?) (?!-)/;
const VARIABLE = /^[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*) /;

function unwrapped(command: string, variables: boolean): string[] {
  const forms = [command];
  for (let now = command; ;) {
    const next = now.replace(WRAPPER, "").replace(variables ? VARIABLE : /^(?!)/, "");
    if (next === now) return forms;
    forms.push((now = next));
  }
}

/** Those can run anything, so only a rule for the exact command allows them. */
const RUNS_OTHERS = /^(?:watch|setsid|ionice|flock) |^find .*-(?:exec|execdir|ok|okdir|delete|fprint\w*|fls)\b/;

function matchesCommand({ kind, rule }: Entry, tool: string, command: string): boolean {
  const { tool: about, spec } = parseRule(rule);
  if (about !== tool && !(kind !== "allow" && about === "*")) return false;
  if (spec === null) return true;
  if (kind === "allow" && spec.includes("*") && RUNS_OTHERS.test(command)) return false;
  const pattern = commandPattern(spec, tool === "PowerShell");
  return unwrapped(command, kind !== "allow").some((form) => pattern.test(form));
}

function matchesPage({ kind, rule }: Entry, host: string): boolean {
  const { tool, spec } = parseRule(rule);
  if (tool === "*") return kind !== "allow";
  if (tool !== "WebFetch") return false;
  return spec === null || !!hostPattern(spec)?.test(host);
}

export interface Verdict {
  /** Null when no rule is about it, and the permission mode decides. */
  kind: Kind | null;
  rule: Rule | null;
  /** The command no rule covers, when others in the line have one. */
  open?: string;
  reads?: boolean;
}

const READS =
  /^(?:ls|cat|echo|pwd|head|tail|grep|wc|which|diff|stat|du|cd)(?: |$)|^git (?:status|log|diff|show)(?: |$)/;
export const onlyReads = (command: string) => READS.test(command) && !/[<>$`]/.test(command);

/** What would happen with a command or a web address. */
export function tryOut(text: string, rules: Rule[]): Verdict | null {
  const line = text.trim();
  if (!line) return null;
  const find = (kind: Kind, test: (rule: Rule) => boolean) => rules.find((rule) => rule.kind === kind && test(rule));
  if (/^https?:\/\//i.test(line) && URL.canParse(line)) {
    const host = new URL(line).hostname;
    for (const { kind } of KINDS) {
      const rule = find(kind, (one) => matchesPage(one, host));
      if (rule) return { kind, rule };
    }
    return { kind: null, rule: null };
  }
  const { own, inside } = commandsIn(line);
  const through = (tool: string): Verdict => {
    for (const kind of ["deny", "ask"] as const) {
      const rule = find(kind, (one) => [line, ...own, ...inside].some((command) => matchesCommand(one, tool, command)));
      if (rule) return { kind, rule };
    }
    const whole = find("allow", (one) => !/[*]/.test(one.rule) && matchesCommand(one, tool, line));
    if (whole) return { kind: "allow", rule: whole };
    const allowed = own.map((command) => find("allow", (one) => matchesCommand(one, tool, command)) ?? null);
    const open = own.findIndex((command, index) => !allowed[index] && !onlyReads(command));
    const rule = allowed.find(Boolean) ?? null;
    if (open >= 0 || inside.length) {
      return { kind: null, rule: null, ...(own.length > 1 && open >= 0 && { open: own[open] }) };
    }
    return rule ? { kind: "allow", rule } : { kind: null, rule: null, reads: true };
  };
  const bash = through("Bash");
  if (bash.kind || bash.reads) return bash;
  const powershell = through("PowerShell");
  return powershell.kind ? powershell : bash;
}

export function verdictText(verdict: Verdict): { title: string; why: string } {
  const { kind, rule, open, reads } = verdict;
  if (kind && rule) {
    const title = { deny: "Never runs.", ask: "Asks you first.", allow: "Runs without asking." }[kind];
    return { title, why: `Because of ${rule.rule} under ${kindLabel(kind)}` };
  }
  if (reads)
    return {
      title: "Usually runs without asking.",
      why: "It only reads, and Claude Code allows that inside the project.",
    };
  if (open) return { title: "No rule for all of it.", why: `Nothing covers ${open}, so the permission mode decides.` };
  return { title: "No rule for this.", why: "The permission mode decides, so usually it asks." };
}

const FILE_ALIASES: Record<string, string> = { Write: "Edit", MultiEdit: "Edit", NotebookEdit: "Edit" };

function serverOf(tool: string): string | null {
  return tool.match(/^mcp__(.+?)(?:__|$)/)?.[1] ?? null;
}

/** Whether everything the other rule is about falls under this one too. */
function covers(strict: Rule, other: Rule): boolean {
  const one = parseRule(strict.rule);
  const two = parseRule(other.rule);
  if (one.tool === "*") return true;
  if (one.tool.startsWith("mcp__") && one.spec === null) {
    const whole = one.tool.replace(/__\*$/, "");
    return two.tool === one.tool || two.tool === whole || two.tool.startsWith(`${whole}__`)
      ? !one.tool.slice(5).includes("__") || one.tool.endsWith("__*") || two.tool === one.tool
      : false;
  }
  // In your own settings a leading / is ~/.claude, in the project's it is the project.
  const isRooted = (spec: string | null) => /^\/(?!\/)/.test(spec ?? "");
  if (strict.origin !== other.origin && [one, two].some(({ spec }) => isRooted(spec))) return false;
  // Claude can't change what it may not read.
  const blocksEdits = strict.kind === "deny" && one.tool === "Read" && two.tool === "Edit" && one.spec !== null;
  if (one.tool !== two.tool && !blocksEdits) return false;
  if (one.spec === null) return true;
  if (two.spec === null) return false;
  if (one.spec === two.spec) return true;
  if (isShell(one.tool)) {
    const sample = plainSpec(two.spec).replaceAll("*", "\u0001");
    const bare = plainSpec(two.spec).endsWith(" *") ? plainSpec(two.spec).slice(0, -2) : sample;
    const pattern = commandPattern(one.spec, one.tool === "PowerShell");
    return pattern.test(sample) && pattern.test(bare);
  }
  if (one.tool === "WebFetch") return !two.spec.includes("*") && !!hostPattern(one.spec)?.test(two.spec.slice(7));
  if (["Read", "Edit"].includes(one.tool)) {
    const folder = one.spec.match(/^([^*?[!]*\/)\*\*$/)?.[1];
    return !!folder && two.spec.startsWith(folder);
  }
  return false;
}

/** The stricter rule that always gets there first. */
export const beatenBy = (rule: Rule, rules: Rule[]): Rule | null =>
  rules.find((other) => strictness(other.kind) < strictness(rule.kind) && covers(other, rule)) ?? null;

/** Programs that run whatever they are given. */
const RUNNERS =
  /^(?:bash|sh|zsh|cmd|powershell|pwsh|python3?|py|node|deno|bun|bunx|npx|uvx|ruby|perl|sudo|env|xargs|eval|ssh|docker|wsl)(?:\.exe)?(?: -[ce]| \/c| run| exec)? \*$/i;

/** What a rule that allows this much means, or null when it's narrow enough. */
export function tooWide(rule: string): { title: string; body: string; action: string } | null {
  const { tool, spec } = parseRule(rule);
  if (isShell(tool)) {
    if (spec === null || /^[\s*:]+$/.test(spec)) {
      return {
        title: "This allows every command",
        body: "Also ones that delete files or send them somewhere. Only your Never and Ask first rules would still stop it.",
        action: "Allow every command",
      };
    }
    const plain = plainSpec(spec);
    if (plain.startsWith("*") || RUNNERS.test(plain)) {
      return {
        title: "This allows nearly any command",
        body: "What it covers can run any other program, so it's close to allowing everything.",
        action: "Allow it anyway",
      };
    }
    return null;
  }
  if (tool === "Edit" && (spec === null || /^(?:\/\/|~\/|\/)?\*+(?:\/\*+)?$/.test(spec))) {
    return {
      title: "This allows changing any file",
      body: "Claude wouldn't ask before it changes or replaces a file.",
      action: "Allow every change",
    };
  }
  return null;
}

/** Why Claude Code passes a rule by, however it was meant. */
export function ruleMistake(rule: string, kind: Kind): string | null {
  const text = rule.trim();
  if (!text) return null;
  const { tool, spec } = parseRule(text);
  if (/[()]/.test(tool) || /\s/.test(tool)) return "It should look like Bash(npm run *) or WebSearch.";
  if (spec !== null && tool in FILE_ALIASES) return `Claude Code only looks at Edit(${spec}) for this.`;
  if (spec !== null && ["Grep", "Glob"].includes(tool)) return `Claude Code only looks at Read(${spec}) for this.`;
  if (kind === "allow" && tool.includes("*") && !/^mcp__[^*]+__/.test(tool)) {
    return "Only Never and Ask first can be about many tools at once.";
  }
  if (kind === "allow" && spec !== null && tool.startsWith("mcp__"))
    return "A connector's tool can't have brackets here.";
  if (tool === "WebFetch" && spec !== null && !spec.startsWith("domain:"))
    return "A website is written as domain:docs.rs.";
  return null;
}

/** `C:\code\x` as rules have it. */
const absolutePath = (path: string) =>
  path.replace(/^([A-Za-z]):\/?/, (_, drive: string) => `//${drive.toLowerCase()}/`);

function placeText(spec: string, yours: boolean): string {
  const path = spec.replace(/^\.\//, "").replace(/^\/\/([a-z])\//, (_, drive: string) => `${drive.toUpperCase()}:/`);
  const fromRoot = path.startsWith("/") && !path.startsWith("//");
  const shown = fromRoot ? `${yours ? "~/.claude" : ""}${path}`.replace(/^\//, "") : path;
  const folder = shown.match(/^(.*?)\/\*\*(?:\/\*)?$/)?.[1];
  if (folder && !/[*?[]/.test(folder)) return `in ${folder}`;
  const start = shown.match(/^(?:\*\*\/)?([^*?[/]+)\*$/)?.[1];
  if (start) return `that start with ${start}`;
  const end = shown.match(/^(?:\*\*\/)?\*(\.[^*?[/]+)$/)?.[1];
  if (end) return `that end with ${end}`;
  return /[*?[]/.test(shown) ? `like ${shown}` : `called ${shown.replace(/^\*\*\//, "")}`;
}

/** A rule in plain words. */
export function describeRule({ rule, origin }: Pick<Rule, "rule" | "origin">): string {
  const { tool, spec } = parseRule(rule);
  if (tool === "*") return "Everything";
  if (isShell(tool)) {
    const where = tool === "PowerShell" ? " in PowerShell" : "";
    if (spec === null) return `Every command${where}`;
    const plain = plainSpec(spec);
    if (!plain.includes("*")) return `Only ${plain}${where}`;
    const start = plain.slice(0, -1).trimEnd();
    return start.includes("*") || !plain.endsWith("*")
      ? `Commands like this${where}`
      : `Commands that start with ${start}${where}`;
  }
  if (tool === "Read") return spec ? `Read files ${placeText(spec, origin === "yours")}` : "Read any file";
  if (tool === "Edit") return spec ? `Change files ${placeText(spec, origin === "yours")}` : "Change any file";
  if (tool === "WebSearch") return "Search the web";
  if (tool === "WebFetch") {
    const host = spec?.replace(/^domain:/, "");
    if (!host || host === "*") return "Open any website";
    return host.startsWith("*.") ? `Open anything under ${host.slice(2)}` : `Open pages on ${host}`;
  }
  const server = serverOf(tool);
  if (server) {
    const name = tool.slice(`mcp__${server}__`.length);
    const words = name.replaceAll("_", " ");
    return name && name !== "*"
      ? `${words.charAt(0).toUpperCase()}${words.slice(1)} in ${server}`
      : `Everything in ${server}`;
  }
  if (tool === "Agent" && spec && !spec.includes(":")) return `Hand work to ${spec}`;
  if (tool === "Skill" && spec) return `Use the skill ${spec.replace(/^skill:/, "")}`;
  return spec ? `${tool} with ${spec}` : `Use ${tool}`;
}

export type About = "command" | "edit" | "read" | "website" | "tool" | "own";

export const ABOUTS: { value: About; label: string; detail?: string; field: string; example: string }[] = [
  { value: "command", label: "Command", detail: "npm run", field: "That starts with", example: "npm run" },
  { value: "edit", label: "Editing files", detail: "src", field: "Folder or file", example: "src" },
  { value: "read", label: "Reading files", detail: ".env", field: "Folder or file", example: ".env" },
  { value: "website", label: "Website", detail: "docs.rs", field: "Address", example: "docs.rs" },
  { value: "tool", label: "Connector tool", detail: "Linear, list_issues", field: "Tool", example: "" },
  { value: "own", label: "Write it myself", field: "Rule", example: "Bash(npm run *)" },
];

/** `src` is that folder in the project, `.env` is a file anywhere in it. */
export function pathSpec(text: string, folder: string, everywhere: boolean): string {
  let path = text.trim().replaceAll("\\", "/");
  const project = `${folder.replaceAll("\\", "/").replace(/\/$/, "")}/`;
  if (folder && path.toLowerCase().startsWith(project.toLowerCase())) path = `/${path.slice(project.length)}`;
  path = absolutePath(path);
  const isFolder = path.endsWith("/") || !/[.*?[]/.test(path.split("/").pop()!);
  if (isFolder) path = `${path.replace(/\/+$/, "")}/**`;
  const relative = !/^(?:\/|~\/|\.\/|\*\*\/)/.test(path);
  // From your own settings a leading / would mean ~/.claude.
  return relative && !everywhere && path.replace(/\/\*\*$/, "").length > 0 && (isFolder || path.includes("/"))
    ? `/${path}`
    : path;
}

/** The rule for what was typed. A command gets one for PowerShell too, as Claude can use either. */
export function writeRules(
  about: About,
  text: string,
  { folder = "", everywhere = false, exact = false, powershell = false } = {},
): string[] {
  const typed = text.trim();
  if (!typed) return [];
  if (about === "own" || about === "tool") return [typed];
  if (about === "command") {
    const command = typed.replace(/\s+/g, " ");
    const spec = exact || command.includes("*") ? command : `${command} *`;
    return ["Bash", ...(powershell ? ["PowerShell"] : [])].map((tool) => (spec === "*" ? tool : `${tool}(${spec})`));
  }
  if (about === "website") {
    const host =
      URL.canParse(typed) && /^https?:/i.test(typed) ? new URL(typed).hostname : typed.replace(/[/?#].*$/, "");
    return [host === "*" ? "WebFetch" : `WebFetch(domain:${host.toLowerCase()})`];
  }
  const spec = pathSpec(typed, folder, everywhere);
  return [`${about === "edit" ? "Edit" : "Read"}(${spec})`];
}

/** What the dialog shows for a rule that's there already. */
export function readRule(rule: string): { about: About; text: string; exact: boolean } {
  const { tool, spec } = parseRule(rule);
  if (tool === "Bash" && spec !== null) {
    const plain = plainSpec(spec);
    const start = plain.endsWith(" *") ? plain.slice(0, -2) : null;
    if (start && !start.includes("*")) return { about: "command", text: start, exact: false };
    if (!plain.includes("*")) return { about: "command", text: plain, exact: true };
  }
  if (tool === "WebFetch" && spec?.startsWith("domain:"))
    return { about: "website", text: spec.slice(7), exact: false };
  if (serverOf(tool) && spec === null) return { about: "tool", text: rule, exact: false };
  return { about: "own", text: rule, exact: false };
}
