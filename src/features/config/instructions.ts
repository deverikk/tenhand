import { baseName, isWithin, relativePath, samePath } from "../session/paths";

export interface InstructionFile {
  path: string;
  kind: "yours" | "project" | "private" | "rule" | "import" | "memory" | "note";
  when: "always" | "folder" | "files";
  /** The folder it's about. */
  folder: string;
  globs: string[];
  /** The file that pulls this one in. */
  parent: string | null;
  /** Others get it through git. */
  shared: boolean;
  text: string;
}

export interface InstructionRow {
  file: InstructionFile;
  name: string;
  about: string;
  tokens: number;
}

export interface InstructionGroup {
  title: string;
  tokens: number;
  rows: InstructionRow[];
}

const CHARS_PER_TOKEN = 4;
const MEMORY_LINES = 200;
const MEMORY_CHARS = 25_000;

/** Close enough to compare files. Only Claude Code knows the exact number. */
export const countTokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

/** Claude reads only the start of its index of notes. */
export const readPart = (file: InstructionFile) =>
  file.kind === "memory" ? file.text.split("\n").slice(0, MEMORY_LINES).join("\n").slice(0, MEMORY_CHARS) : file.text;

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function instructionName(file: InstructionFile, files: InstructionFile[], lookFrom: string): string {
  switch (file.kind) {
    case "yours":
      return "Yours";
    case "private":
      return "Private notes";
    case "memory":
      return "Memory";
    case "rule":
    case "note":
      return baseName(file.path).replace(/\.md$/i, "");
    case "import": {
      const parent = files.find(({ path }) => path === file.parent);
      return relativePath(file.path, parent?.folder ?? file.folder).replaceAll("\\", "/");
    }
    case "project":
      return file.when === "folder" ? relativePath(file.folder, lookFrom).replaceAll("\\", "/") : baseName(file.folder);
  }
}

function aboutFile(file: InstructionFile, files: InstructionFile[], lookFrom: string): string {
  if (file.kind === "import") {
    const parent = files.find(({ path }) => path === file.parent);
    return parent ? `Pulled in by ${instructionName(parent, files, lookFrom)}` : "Pulled in by another file";
  }
  if (file.kind === "memory") {
    return `${plural(files.filter(({ kind }) => kind === "note").length, "note")} about this project`;
  }
  if (file.when === "files") return `For files like ${file.globs.join(", ")}`;
  if (file.when === "folder") return "When Claude works in that folder";
  if (file.kind === "yours") return "Every project, only you";
  if (file.kind === "private") return "This project, only you";
  if (samePath(file.folder, lookFrom)) return file.kind === "rule" ? "A rule of this project" : "This folder";
  return file.kind === "rule" ? `A rule from ${baseName(file.folder)}` : "A folder above";
}

export function instructionGroups(
  files: InstructionFile[],
  lookFrom: string,
  size = (file: InstructionFile) => countTokens(readPart(file)),
): InstructionGroup[] {
  const group = (title: string, belongs: (file: InstructionFile) => boolean): InstructionGroup => {
    const rows = files.filter(belongs).map((file) => ({
      file,
      name: instructionName(file, files, lookFrom),
      about: aboutFile(file, files, lookFrom),
      tokens: size(file),
    }));
    return { title, rows, tokens: rows.reduce((sum, { tokens }) => sum + tokens, 0) };
  };
  const isNotes = ({ kind }: InstructionFile) => kind === "memory" || kind === "note";
  return [
    group("Every session", (file) => file.when === "always" && !isNotes(file)),
    group("Only when needed", (file) => file.when !== "always"),
    group("Written by Claude", ({ kind }) => kind === "memory"),
  ].filter(({ rows }) => rows.length > 0);
}

export const everySession = (groups: InstructionGroup[]) =>
  groups.filter(({ title }) => title !== "Only when needed").reduce((sum, { tokens }) => sum + tokens, 0);

/** Folders whose own instructions make them worth looking from. */
export const placesToLook = (files: InstructionFile[]) => [
  ...new Set(files.filter(({ when, kind }) => when === "folder" && kind === "project").map(({ folder }) => folder)),
];

export function whoReads(file: InstructionFile): string {
  if (file.kind === "memory" || file.kind === "note") return "written by Claude";
  if (file.shared) return "shared through git";
  return "only on this computer";
}

/** The text without the settings at the top. */
export const bodyOf = (text: string) => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[^\S\n]*(?:\r?\n|$)/, "");

const PRIVATE_NOTES = "CLAUDE.local.md";

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

/** A file that is being written but isn't on disk. Null when it isn't an instruction file. */
export function newInstructions(path: string, home: string, lookFrom: string): InstructionFile | null {
  const folder = folderOf(path);
  const name = baseName(path);
  if (name !== "CLAUDE.md" && name !== PRIVATE_NOTES) return null;
  const yours = home !== "" && samePath(folder, home);
  const inside = isWithin(folder, lookFrom) && !samePath(folder, lookFrom);
  return {
    path,
    kind: yours ? "yours" : name === PRIVATE_NOTES ? "private" : "project",
    when: inside ? "folder" : "always",
    folder,
    globs: [],
    parent: null,
    shared: false,
    text: "",
  };
}

export interface NewPlace {
  label: string;
  path: string;
}

export const newPlaces = (home: string, project: string | null, name: string): NewPlace[] => [
  { label: "For every project", path: `${home}\\CLAUDE.md` },
  ...(project
    ? [
        { label: `For ${name}`, path: `${project}\\CLAUDE.md` },
        { label: "Private notes", path: `${project}\\${PRIVATE_NOTES}` },
      ]
    : []),
];

export interface CheckedImport {
  written: string;
  path: string;
  length: number | null;
  suggestion: string | null;
}

export const swapImport = (text: string, written: string, instead: string) =>
  text.replace(`@${written.replaceAll(" ", "\\ ")}`, () => `@${instead.replaceAll(" ", "\\ ")}`);

/** The part of a preview that isn't only about pulling in files. */
export const withoutImports = (text: string) => text.replace(/^[^\S\n]*@\S+[^\S\n]*$/gm, "");

export function sizeChange(now: number, before: number, format: (count: number) => string): string {
  if (now === before) return "";
  return `, ${format(Math.abs(now - before))} ${now > before ? "more" : "less"} than before`;
}
