import { copyFile, mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { tool, type Options } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { AppRequests } from "./appRequests.ts";

export const ARTIFACT_TOOL = "mcp__tenhand__show_artifact";

const FOLDER = ".artifacts";
const MAX_BYTES = 64 * 1024 * 1024;

const EXTENSIONS = {
  markdown: "md",
  html: "html",
  react: "tsx",
  svg: "svg",
  mermaid: "mmd",
  csv: "csv",
  json: "json",
  text: "txt",
} as const;

const KEEP_TIMEOUT_MS = 10_000;
const WRITERS = ["Write", "Edit", "MultiEdit", "Bash", "PowerShell", ARTIFACT_TOOL].join("|");

export const artifactRequests = new AppRequests<{ error?: string }>("The versions took too long.", KEEP_TIMEOUT_MS);

/** Holds Claude's next step until the app has a copy of what the last one wrote. */
export function keepVersions(cwd: string, sessionId: string, written: (requestId: string) => void): Options["hooks"] {
  const keep = async () => {
    const some = await stat(join(cwd, FOLDER)).catch(() => null);
    if (some?.isDirectory()) await artifactRequests.ask(sessionId, written);
    return {};
  };
  return { PostToolUse: [{ matcher: WRITERS, hooks: [keep] }] };
}

export type ArtifactType = keyof typeof EXTENSIONS;

export interface ShowArtifact {
  path?: string;
  content?: string;
  name?: string;
  type?: ArtifactType;
}

/** A plain file name for the artifact: no folders, nothing Windows refuses, and an extension for its type. */
export function artifactName(args: ShowArtifact): string {
  const wanted = args.name ?? args.path ?? "";
  // Split by hand: on Windows, basename would read "a:b" as a drive.
  let name = (wanted.split(/[\\/]/).pop() ?? "")
    .replace(/[<>:"|?*\u0000-\u001f]/g, "-")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 100);
  const ext = args.type ? EXTENSIONS[args.type] : "txt";
  if (!name) name = `artifact.${ext}`;
  else if (!extname(name) && (args.type || args.content !== undefined)) name = `${name}.${ext}`;
  return name;
}

async function inside(root: string, path: string) {
  const [realRoot, realPath] = await Promise.all([realpath(root), realpath(path)]);
  const rel = relative(realRoot, realPath);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Puts the artifact into the session's `.artifacts` folder, where the Artifacts pane picks it up. A path may also be from `start`. */
export async function showArtifact(cwd: string, args: ShowArtifact, start = cwd): Promise<string> {
  if ((args.path === undefined) === (args.content === undefined)) {
    throw new Error("Pass either path or content, not both.");
  }
  const folder = join(cwd, FOLDER);
  await mkdir(folder, { recursive: true });
  // Artifacts are for looking at, so they stay out of git and out of the session's diff.
  await writeFile(join(folder, ".gitignore"), "*\n", { flag: "wx" }).catch(() => {});
  const name = artifactName(args);
  const target = join(folder, name);

  if (args.content !== undefined) {
    if (Buffer.byteLength(args.content) > MAX_BYTES) throw new Error("The content is larger than 64 MB.");
    await writeFile(target, args.content);
    return name;
  }

  const own = resolve(cwd, args.path!);
  const source = (await stat(own).catch(() => null)) ? own : resolve(start, args.path!);
  if (!(await inside(cwd, source)) && !(await inside(start, source)))
    throw new Error(`${args.path} is not a file in this project.`);
  const info = await stat(source);
  if (!info.isFile()) throw new Error(`${args.path} is not a file.`);
  if (info.size > MAX_BYTES) throw new Error(`${args.path} is larger than 64 MB.`);
  if (resolve(source) !== resolve(target)) await copyFile(source, target);
  return name;
}

const DESCRIPTION = `Show a page, picture or document to the user in the Artifacts pane beside the chat.
Pass \`path\` to show a file from the project (HTML, a React component, Markdown, SVG, PNG/JPEG/GIF/WebP, PDF, or text), or \`content\` with a \`name\` to show something you write now.
HTML runs sandboxed with no network access: inline every script, style and image (or keep them as separate artifacts next to it), and don't load anything from a CDN.
A React component (.tsx or .jsx) is one file with a default export and no props. It can import react, react-dom, recharts and lucide-react, and nothing else: no other packages, files or Tailwind, so style it with inline styles or a <style> element.
Showing the same name again replaces it, and the pane updates live. Use it for reports, diagrams, mockups and previews the user should look at; don't use it for ordinary code changes.`;

export function artifactTool(cwd: string, start: string) {
  return tool(
    "show_artifact",
    DESCRIPTION,
    {
      path: z.string().optional().describe("A file in the project to show, relative to the working directory."),
      content: z.string().optional().describe("The text of the artifact, when it isn't a file yet."),
      name: z.string().optional().describe("The file name to show it as, e.g. release-notes.md."),
      type: z.enum(Object.keys(EXTENSIONS) as [ArtifactType, ...ArtifactType[]]).optional(),
    },
    async (args) => {
      try {
        const name = await showArtifact(cwd, args, start);
        return { content: [{ type: "text", text: `Showing ${name} in the Artifacts pane.` }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: message }], isError: true };
      }
    },
    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  );
}
