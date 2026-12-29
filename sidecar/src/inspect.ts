import { createReadStream } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import type { FoundPull } from "./protocol.ts";

const HEAD_BYTES = 8 * 1024;

export interface Inspected {
  spawned: boolean;
  /** The session this one was launched from, as a session of its own. */
  parent?: string;
  cwd?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function records(head: string): Record<string, unknown>[] {
  const parsed: Record<string, unknown>[] = [];
  for (const line of head.split("\n")) {
    try {
      const record: unknown = JSON.parse(line);
      if (isRecord(record)) parsed.push(record);
    } catch {
      // The head can end mid-line.
    }
  }
  return parsed;
}

// Claude Code writes this record first when another Claude Code session started this one: via
// "subprocess" for `claude -p` from a tool call, via "launch" for a session of its own.
// It isn't in the SDK, so it is read from the transcript.
const sources = (head: string) =>
  records(head)
    .filter((record) => record.type === "derived-from")
    .flatMap((record) => (Array.isArray(record.sessions) ? record.sessions.filter(isRecord) : []));

export const startedBySession = (head: string) => sources(head).some((source) => source.via === "subprocess");

export function launchedFrom(head: string): string | undefined {
  const id = sources(head).find((source) => source.via === "launch")?.id;
  return typeof id === "string" ? id : undefined;
}

// A session run from Git Bash records its folder as /c/Users/…, which the SDK can't read back.
export function windowsPath(path: string, platform = process.platform) {
  const drive = /^\/([a-z])(?:\/(.*))?$/i.exec(path);
  if (platform !== "win32" || !drive) return path;
  return `${drive[1]!.toUpperCase()}:\\${(drive[2] ?? "").replaceAll("/", "\\")}`;
}

// The first prompt can hold pasted images, so the folder may come long after the head.
export async function transcriptCwd(path: string): Promise<string | undefined> {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const cwd = records(line)[0]?.cwd;
      if (typeof cwd === "string") return windowsPath(cwd);
    }
  } catch {
    // An unreadable transcript simply has no folder.
  } finally {
    lines.close();
  }
  return undefined;
}

const comparable = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .replaceAll("/", "\\")
    .toLowerCase();

// Claude Code agents keep their scratch work under the temp folder; nobody opens a project there.
export function inAgentScratch(cwd: string | undefined, temp = tmpdir()) {
  return !!cwd && comparable(cwd).startsWith(`${comparable(join(temp, "claude"))}\\`);
}

const projectsDir = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");

async function transcriptPaths(): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  const root = projectsDir();
  const projects = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const files = await readdir(join(root, project.name)).catch(() => []);
    for (const file of files) {
      if (file.endsWith(".jsonl")) paths.set(file.slice(0, -".jsonl".length), join(root, project.name, file));
    }
  }
  return paths;
}

export const transcriptPath = async (sessionId: string) => (await transcriptPaths()).get(sessionId);

async function readHead(path: string): Promise<string> {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await file.read(buffer, 0, HEAD_BYTES, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

// Enough to keep the disk busy without running into the open-file limit on a long history.
const OPEN_AT_ONCE = 16;

export async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Claude Code notes the pull requests a session opened, over and over, in records the SDK leaves out.
async function pullsIn(sessionId: string, path: string): Promise<FoundPull[]> {
  const pulls = new Map<string, FoundPull>();
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes('"type":"pr-link"')) continue;
    const { type, prUrl } = records(line)[0] ?? {};
    if (type !== "pr-link" || typeof prUrl !== "string") continue;
    const [, repo, number] = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(prUrl) ?? [];
    if (repo && number) pulls.set(prUrl, { sessionId, repo, number: Number(number) });
  }
  return [...pulls.values()];
}

export async function openedPulls(sessionIds: string[]): Promise<FoundPull[]> {
  const paths = await transcriptPaths();
  const found: FoundPull[] = [];
  await eachLimited(sessionIds, OPEN_AT_ONCE, async (sessionId) => {
    const path = paths.get(sessionId);
    if (path) found.push(...(await pullsIn(sessionId, path).catch(() => [])));
  });
  return found;
}

export async function inspectSessions(
  sessions: { sessionId: string; cwd?: string }[],
): Promise<Map<string, Inspected>> {
  const paths = await transcriptPaths();
  const inspected = new Map<string, Inspected>();
  await eachLimited(sessions, OPEN_AT_ONCE, async ({ sessionId, cwd }) => {
    const path = paths.get(sessionId);
    const head = path ? await readHead(path).catch(() => "") : "";
    const folder = cwd || (path ? await transcriptCwd(path) : undefined);
    inspected.set(sessionId, {
      spawned: startedBySession(head) || inAgentScratch(folder),
      parent: launchedFrom(head),
      cwd: folder,
    });
  });
  return inspected;
}
