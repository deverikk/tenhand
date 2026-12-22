export type EditorChoice =
  { kind: "default" } | { kind: "known"; id: string; name: string } | { kind: "custom"; program: string; args: string };

export interface EditorSettings {
  editor: EditorChoice;
  /** The last program chosen by hand, which stays in the list. */
  custom: { program: string; args: string } | null;
}

export type Opened = { kind: "done" } | { kind: "gone" } | { kind: "runs"; app: string };

export interface EditorProblem {
  kind: "gone" | "runs";
  title: string;
  body: string;
}

export const DEFAULT_ARGS = "{file}:{line}";

export const EDITOR_KEYWORDS = [
  "editor",
  "files",
  "open",
  "vs code",
  "vscode",
  "cursor",
  "zed",
  "sublime text",
  "notepad++",
  "jetbrains",
  "rider",
  "webstorm",
  "intellij",
  "pycharm",
];

const text = (value: unknown): value is string => typeof value === "string" && value !== "";

function parseCustom(value: unknown): EditorSettings["custom"] {
  const { program, args } = (value ?? {}) as Record<string, unknown>;
  return text(program) && text(args) ? { program, args } : null;
}

export function parseEditor(raw: string | null): EditorSettings {
  try {
    const saved = JSON.parse(raw ?? "{}") as Record<string, unknown> | null;
    const editor = (saved?.editor ?? {}) as Record<string, unknown>;
    const custom = parseCustom(saved?.custom);
    if (editor.kind === "known" && text(editor.id) && text(editor.name)) {
      return { editor: { kind: "known", id: editor.id, name: editor.name }, custom };
    }
    const program = editor.kind === "custom" ? parseCustom(editor) : null;
    return { editor: program ? { kind: "custom", ...program } : { kind: "default" }, custom: custom ?? program };
  } catch {
    return { editor: { kind: "default" }, custom: null };
  }
}

export function programName(program: string): string {
  const file = program.split(/[\\/]/).at(-1) ?? program;
  const name = file.replace(/\.exe$/i, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function editorName(editor: EditorChoice): string {
  if (editor.kind === "default") return "Windows default app";
  return editor.kind === "known" ? editor.name : programName(editor.program);
}

export function problemOf(result: Opened, editor: EditorChoice, path: string): EditorProblem | null {
  if (result.kind === "gone") {
    return {
      kind: "gone",
      title: `${editorName(editor)} didn't open`,
      body: "It isn't where Tenhand found it. It may have been moved or removed.",
    };
  }
  if (result.kind === "runs") {
    const file = path.split(/[\\/]/).at(-1);
    const why =
      result.app === "Windows"
        ? "Files of this type start when they're opened."
        : `Its default app on this computer is ${result.app}.`;
    return {
      kind: "runs",
      title: `Windows would run ${file}, not open it`,
      body: `${why} Choose an editor to open files like this.`,
    };
  }
  return null;
}
