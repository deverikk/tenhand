import { readList, readValue, splitSkill } from "./skills";

export interface LookedAt {
  name: string;
  size: number;
  runs: boolean;
  /** Missing when it isn't text. */
  text: string | null;
}

export interface Finding {
  file: string;
  line: number;
  says: string;
}

const NETWORK = String.raw`(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)`;

const PATTERNS: { says: string; test: RegExp }[] = [
  {
    says: "Downloads something and runs it",
    test: new RegExp(
      String.raw`\b${NETWORK}\b.*\|\s*(?:sudo\s+)?(?:\S*/)?(?:(?:ba|z|da|k)?sh|iex|invoke-expression|python\d?|node|perl|ruby)\b|(?:\biex\b|invoke-expression|\beval\b|\b(?:ba|z)?sh\s+-c\b).*\b${NETWORK}\b|\b(?:ba|z)?sh\s+<\(\s*${NETWORK}\b`,
      "i",
    ),
  },
  {
    says: "Reads keys or passwords",
    test: /(?:^|[\s"'`/\\(=])\.env\b(?!\.example|\.sample)|\.ssh\b|\bid_(?:rsa|ed25519)\b|\.aws[\\/]|\.git-credentials|\.npmrc\b|\.credentials\.json|\bcredential manager\b|\bsecurity find-\w+-password/i,
  },
  {
    says: "Hides characters you can't see",
    test: /[\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069]|(?!^)\ufeff|[\u{e0000}-\u{e007f}]/u,
  },
  {
    says: "Unpacks something that's written in code",
    test: /base64\s+(?:-d|-D|--decode)\b|b64decode|FromBase64String|\batob\(|-EncodedCommand\b/i,
  },
  {
    says: "Deletes whole folders",
    test: /\brm\s+-(?:[a-z]*r[a-z]*)\s|Remove-Item\b.*-Recurse|shutil\.rmtree|\brmdir\s+\/s/i,
  },
];

const RUNS_ON_OPENING = /(?:^|\s)!`[^`]+`|^\s*```!/;
const SETS_ITSELF_UP = /(?:^|\/)SKILL\.md$|^(?:commands|agents)\/.*\.md$/i;
const isMarkdown = (name: string) => /\.md$/i.test(name);

/** Places worth reading before adding something. It can miss things, so it never says one is safe. */
export function findings(files: LookedAt[]): Finding[] {
  const found: Finding[] = [];
  for (const { name, text } of files) {
    if (text === null) continue;
    text.split("\n").forEach((line, at) => {
      const say = (says: string) => found.push({ file: name, line: at + 1, says });
      for (const { says, test } of PATTERNS) if (test.test(line)) say(says);
      if (!isMarkdown(name)) return;
      if (RUNS_ON_OPENING.test(line)) say("Runs a command as soon as it's opened");
      if (line.includes("<!--")) say("Has a note that's hidden when it's shown as a page");
    });
    if (SETS_ITSELF_UP.test(name)) found.push(...settingsFindings(name, text));
  }
  return found;
}

/** The same thing said about the same file is one place to read. */
export function byFile(found: Finding[]): (Finding & { more: number })[] {
  const places = new Map<string, Finding & { more: number }>();
  for (const one of found) {
    const key = `${one.file}\n${one.says}`;
    const known = places.get(key);
    if (known) known.more++;
    else places.set(key, { ...one, more: 0 });
  }
  return [...places.values()];
}

function settingsFindings(file: string, text: string): Finding[] {
  const { open, head } = splitSkill(text);
  const lines = `${open}${head}`.split("\n");
  const lineOf = (key: string) => lines.findIndex((line) => line.startsWith(`${key}:`)) + 1;
  const found: Finding[] = [];
  const tools = readList(text, "allowed-tools").filter((tool) => !/^(Read|Grep|Glob)$/.test(tool));
  if (tools.length) {
    found.push({ file, line: lineOf("allowed-tools"), says: `Lets Claude use ${tools.join(", ")} without asking` });
  }
  if (lineOf("hooks")) found.push({ file, line: lineOf("hooks"), says: "Runs commands on its own while Claude works" });
  if (/^agents\//.test(file) && readValue(text, "permissionMode") === "bypassPermissions") {
    found.push({ file, line: lineOf("permissionMode"), says: "Does everything without asking you" });
  }
  return found;
}

const STARTS =
  /(?:subprocess\.\w+|\bPopen|os\.(?:system|popen|exec\w*)|\bexec(?:File)?(?:Sync)?|\bspawn(?:Sync)?|Start-Process)\s*\(?\s*\[?\s*f?["'`]([^"'`\s]+)/g;
const STARTS_SOMETHING =
  /subprocess\.\w+\(|\bPopen\(|os\.(?:system|popen)\(|\bspawn(?:Sync)?\(|\bexecFile(?:Sync)?\(|\bexecSync\(|Start-Process\b/;
const ADDRESS = /\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi;

export interface ScriptFacts {
  /** The programs it starts, by name where the script says it. */
  programs: string[];
  startsUnnamed: boolean;
  hosts: string[];
  /** Lines that start a program or name an address. */
  lines: number[];
}

export function scriptFacts(text: string): ScriptFacts {
  const programs = new Set<string>();
  const hosts = new Set<string>();
  const lines: number[] = [];
  let startsUnnamed = false;
  text.split("\n").forEach((line, at) => {
    const named = [...line.matchAll(STARTS)].map(([, program]) => program);
    const starts = named.length > 0 || STARTS_SOMETHING.test(line);
    const addresses = [...line.matchAll(ADDRESS)].map(([, host]) => host.toLowerCase());
    named.forEach((program) => programs.add(program));
    addresses.forEach((host) => hosts.add(host));
    if (starts && !named.length) startsUnnamed = true;
    if (starts || addresses.length) lines.push(at + 1);
  });
  return { programs: [...programs], startsUnnamed, hosts: [...hosts], lines };
}

export function factLines({ programs, startsUnnamed, hosts }: ScriptFacts): string[] {
  const starts = programs.length
    ? [`Starts another program on your computer: ${programs.join(", ")}`]
    : startsUnnamed
      ? ["Starts other programs on your computer"]
      : [];
  return [...starts, hosts.length ? `Names web addresses: ${hosts.join(", ")}` : "No web addresses found in it"];
}

export const canRunText = (count: number) =>
  count === 1 ? "I looked at the file that can run" : `I looked at the ${count} files that can run`;
