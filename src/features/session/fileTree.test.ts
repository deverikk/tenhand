import { describe, expect, it } from "vitest";
import {
  buildTree,
  changeBetween,
  foldersAbove,
  linesText,
  mayHoldSecrets,
  parentRow,
  spokenRow,
  treeRows,
  withFrontMatter,
  type Listing,
} from "./fileTree";

const listing = (files: string[], more: Partial<Listing> = {}): Listing => ({
  git: true,
  files,
  marks: {},
  ignored: [],
  cut: false,
  ...more,
});
const none = new Map<string, string[]>();
const drawn = (rows: ReturnType<typeof treeRows>) => rows.map(({ level, path }) => `${level} ${path}`);

describe("the tree", () => {
  const files = ["README.md", "src/a10.ts", "src/a2.ts", "src/ui/x.ts", "Zed/z.ts", "app.ts"];

  it("shows folders first and names as people order them", () => {
    const tree = buildTree(listing(files), none);
    expect(drawn(treeRows(tree, new Set()))).toEqual(["1 src/", "1 Zed/", "1 app.ts", "1 README.md"]);
    const rows = treeRows(tree, new Set(["src/", "src/ui/"]));
    expect(drawn(rows)).toEqual([
      "1 src/",
      "2 src/ui/",
      "3 src/ui/x.ts",
      "2 src/a2.ts",
      "2 src/a10.ts",
      "1 Zed/",
      "1 app.ts",
      "1 README.md",
    ]);
    expect(rows[3]).toMatchObject({ name: "a2.ts", folder: false, place: 2, of: 3 });
    expect(parentRow(rows, 3)).toBe(0);
    expect(parentRow(rows, 2)).toBe(1);
    expect(parentRow(rows, 0)).toBe(-1);
  });

  it("keeps an open folder closed inside a closed one", () => {
    const tree = buildTree(listing(files), none);
    expect(drawn(treeRows(tree, new Set(["src/ui/"])))).toHaveLength(4);
  });

  it("can leave out what didn't change", () => {
    const tree = buildTree(listing(files, { marks: { "src/ui/x.ts": "A" }, ignored: ["dist/"] }), none, true);
    const rows = treeRows(tree, new Set(["src/", "src/ui/"]));
    expect(drawn(rows)).toEqual(["1 src/", "2 src/ui/", "3 src/ui/x.ts"]);
    expect(rows[2].mark).toBe("A");
  });

  it("fills a folder git leaves out once it's opened", () => {
    const some = listing(["src/a.ts"], { ignored: ["node_modules/", "src/a.log"] });
    const closed = buildTree(some, none);
    expect([...closed.unlisted]).toEqual(["node_modules/"]);
    const opened = new Map([
      ["node_modules/", ["node_modules/x/", "node_modules/y.js"]],
      ["node_modules/x/", ["node_modules/x/index.js"]],
      ["gone/", ["gone/a"]],
    ]);
    const tree = buildTree(some, opened);
    const rows = treeRows(tree, new Set(["node_modules/", "node_modules/x/", "src/"]));
    expect(drawn(rows)).toEqual([
      "1 node_modules/",
      "2 node_modules/x/",
      "3 node_modules/x/index.js",
      "2 node_modules/y.js",
      "1 src/",
      "2 src/a.log",
      "2 src/a.ts",
    ]);
    expect(rows.map((row) => row.ignored)).toEqual([true, true, true, true, false, true, false]);
  });

  it("stays quick with a lot of files", () => {
    const many = Array.from({ length: 50_000 }, (_, i) => `src/part${i % 40}/group${i % 700}/file${i}.ts`);
    const since = performance.now();
    const tree = buildTree(listing(many), none);
    expect(treeRows(tree, new Set(["src/", "src/part1/"])).length).toBeGreaterThan(40);
    expect(performance.now() - since).toBeLessThan(1000);
  });

  it("names a row for a screen reader", () => {
    expect(spokenRow({ name: "a.ts", mark: "M", ignored: false })).toBe("a.ts, changed");
    expect(spokenRow({ name: "a.log", mark: null, ignored: true })).toBe("a.log, ignored by git");
  });
});

it("knows the folders above a file", () => {
  expect(foldersAbove("src/ui/x.ts")).toEqual(["src/", "src/ui/"]);
  expect(foldersAbove("src/ui/")).toEqual(["src/"]);
  expect(foldersAbove("a.ts")).toEqual([]);
});

it("finds the one stretch that differs", () => {
  const apply = (before: string, after: string) => {
    const change = changeBetween(before, after);
    return change ? before.slice(0, change.from) + change.insert + before.slice(change.to) : before;
  };
  expect(changeBetween("same", "same")).toBeNull();
  expect(changeBetween("one two three", "one 2 three")).toEqual({ from: 4, to: 7, insert: "2" });
  for (const [before, after] of [
    ["aa", "aaa"],
    ["aaa", "aa"],
    ["", "x"],
    ["x", ""],
    ["abc", "xyz"],
  ]) {
    expect(apply(before, after)).toBe(after);
  }
});

it("covers files that may hold secrets", () => {
  for (const path of [
    ".env",
    ".env.local",
    "api/prod.env",
    "deploy/server.pem",
    ".npmrc",
    "id_ed25519",
    "config/secrets.yaml",
    "secret.json",
    "credentials.json",
    "aws_credentials",
    "terraform.tfvars",
    "C:\\Users\\me\\.aws\\credentials",
    "C:\\Users\\me\\.ssh\\work",
  ]) {
    expect(mayHoldSecrets(path), path).toBe(true);
  }
  for (const path of [
    ".env.example",
    ".env.sample",
    "src/environment.ts",
    "src/secrets.ts",
    "keyboard.ts",
    "src/credentials.ts",
    "id_rsa.pub",
    "C:\\Users\\me\\.ssh\\config",
    "tokens.css",
  ]) {
    expect(mayHoldSecrets(path), path).toBe(false);
  }
});

it("shows the notes above a Markdown file as they are", () => {
  expect(withFrontMatter("---\ntitle: A\n---\n# Hi")).toBe("```yaml\ntitle: A\n```\n# Hi");
  expect(withFrontMatter("# Hi\n\n---\ntext\n---\n")).toBe("# Hi\n\n---\ntext\n---\n");
});

it("says which lines are chosen", () => {
  expect(linesText({ from: 4, to: 4 })).toBe("line 4");
  expect(linesText({ from: 4, to: 8 })).toBe("lines 4 to 8");
});
