import { samePath } from "../session/paths";
import { readList, readValue, setList, setPlain, setValue, slug } from "./skills";
import { folderOf } from "./updates";

export interface AgentFile {
  path: string;
  origin: "project" | "yours" | "plugin";
  plugin: string | null;
  text: string;
}

export interface Agent extends AgentFile {
  /** From the text, as Claude Code goes by it and not by the file. */
  name: string;
}

/** The ones Claude Code brings along. They have no file. */
export const BUILT_IN = [
  {
    name: "Explore",
    about: "Searches the code",
    tools: "Everything but editing files",
    when: "Claude hands it a search that would fill the conversation with files.",
  },
  {
    name: "Plan",
    about: "Works out an approach",
    tools: "Everything but editing files",
    when: "Claude uses it to look around while it plans.",
  },
  {
    name: "general-purpose",
    about: "Anything else",
    tools: "Same tools as Claude",
    when: "Claude hands it work with several steps that no other subagent fits.",
  },
];
export type BuiltIn = (typeof BUILT_IN)[number];

const fileName = (path: string) => path.replace(/^.*[\\/]/, "").replace(/\.md$/, "");

export const namedAgent = (file: AgentFile): Agent => ({
  ...file,
  name: readValue(file.text, "name") || fileName(file.path),
});

/** What a permission rule calls it. */
export const ruleName = ({ name, plugin }: Pick<Agent, "name" | "plugin">) => (plugin ? `${plugin}:${name}` : name);

/** Claude Code takes the nearest one of a name, and they are listed in that order. */
export const beatenBy = (agent: Agent, all: Agent[]): Agent | undefined => {
  if (agent.plugin) return undefined;
  const first = all.find((other) => !other.plugin && other.name === agent.name);
  return first && first.path !== agent.path ? first : undefined;
};

export function agentNameProblem(name: string): string | null {
  if (!name) return "A subagent needs a name.";
  if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) return null;
  const better = slug(name);
  return `Use small letters and dashes.${better ? ` ${better} would work.` : ""}`;
}

export type Access = "read" | "edit" | "all" | "some";

const READ = ["Read", "Grep", "Glob"];
const EDIT = [...READ, "Edit", "Write"];

export const TOOL_GROUPS = [
  { label: "Read files and search", tools: READ },
  { label: "Edit files", tools: ["Edit", "Write"] },
  { label: "Run commands", tools: ["Bash", "PowerShell"] },
  { label: "Use the web", tools: ["WebSearch", "WebFetch"] },
];

const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every((name) => b.includes(name));

export function accessOf(text: string): Access {
  if (readList(text, "disallowedTools").length) return "some";
  const tools = readList(text, "tools");
  if (!tools.length || tools.includes("*")) return "all";
  if (sameNames(tools, READ)) return "read";
  return sameNames(tools, EDIT) ? "edit" : "some";
}

export function setAccess(text: string, access: Access): string {
  if (access === "some") return accessOf(text) === "all" ? setList(text, "tools", READ) : text;
  const allowed = setValue(text, "disallowedTools", null);
  return setList(allowed, "tools", { read: READ, edit: EDIT, all: [] }[access]);
}

/** Turns tools on or off. An empty list would mean every tool, so the last ones stay. */
export function toggleTools(text: string, tools: string[], on: boolean): string {
  const now = readList(text, "tools").filter((tool) => !tools.includes(tool));
  const next = on ? [...now, ...tools] : now;
  return next.length ? setList(text, "tools", next) : text;
}

export function toolsText(text: string): string {
  const tools = readList(text, "tools");
  const without = readList(text, "disallowedTools");
  const list = tools.length && !tools.includes("*") ? tools.join(", ") : "Same tools as Claude";
  return without.length ? `${list}, but not ${without.join(", ")}` : list;
}

/** Works on its own without anyone being asked. */
export const neverAsks = (text: string) => {
  const tools = readList(text, "tools");
  const runs = !tools.length || tools.some((tool) => /^(\*|Bash|PowerShell|Edit|Write)/.test(tool));
  return runs && readValue(text, "permissionMode") === "bypassPermissions";
};

export const modelLabel = (value: string | null) =>
  !value || value === "inherit"
    ? "Same as the session"
    : /^[a-z]+$/.test(value)
      ? value[0].toUpperCase() + value.slice(1)
      : value;

export function aboutAgent(agent: Agent, off: boolean, all: Agent[]): string {
  if (off) return "Off";
  if (beatenBy(agent, all)) return "Another with this name is used";
  if (agent.plugin) return `Part of ${agent.plugin}`;
  if (!readValue(agent.text, "description")) return "Doesn't say when to use it";
  const may = { read: "Reads only", edit: "Reads and edits", all: "All tools", some: "Some tools" }[
    accessOf(agent.text)
  ];
  const model = readValue(agent.text, "model");
  return `${may}, ${!model || model === "inherit" ? "same model" : modelLabel(model)}`;
}

export const agentPath = (place: string, name: string) => `${place}\\agents\\${name}.md`;

/** One that is being written but isn't on disk. Null when the path isn't one in these places. */
export function newAgent(path: string, text: string, home: string, project: string): Agent | null {
  const place = folderOf(path);
  const yours = home !== "" && samePath(place, `${home}\\agents`);
  if (!yours && !(project && samePath(place, `${project}\\.claude\\agents`))) return null;
  return namedAgent({ path, origin: yours ? "yours" : "project", plugin: null, text });
}

export const STEP_LIMITS = ["10", "20", "50", "100"];
export const setSteps = (text: string, steps: string | null) => setPlain(text, "maxTurns", steps);

export interface AgentStart {
  label: string;
  note: string;
  text: string;
}

export const AGENT_STARTS: AgentStart[] = [
  {
    label: "Reviewer",
    note: "Read only",
    text: `---
name: reviewer
description: Use after a change is finished, before it is committed. Looks for bugs and missed cases.
tools: Read, Grep, Glob
---

You review one change at a time. Read the changed files, then the files around them.

Report only problems you can explain, worst first, with the file and line. If there are none, say so.
`,
  },
  {
    label: "Test fixer",
    note: "Runs and edits",
    text: `---
name: test-fixer
description: Use when tests fail. Finds out why and fixes the cause.
tools: Read, Grep, Glob, Edit, Write, Bash, PowerShell
---

You get failing tests to pass. Run them first and read the whole error.

Fix the cause in the code. Change a test only when the test itself is wrong, and say why. Never skip or delete one.

Run the tests again before you finish. Report what was wrong, what you changed and what still fails.
`,
  },
  {
    label: "Researcher",
    note: "Uses the web",
    text: `---
name: researcher
description: Use for questions that need several web pages or files to answer.
tools: Read, Grep, Glob, WebSearch, WebFetch
---

You find answers and say where they come from. Prefer official documentation over articles about it.

Report the answer first, then the sources with links. Say what you couldn't find or confirm.
`,
  },
  {
    label: "Empty",
    note: "",
    text: "---\nname: new-subagent\ntools: Read, Grep, Glob\n---\n\n",
  },
];
