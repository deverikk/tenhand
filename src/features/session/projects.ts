import type { GitStatus } from "./feature";
import type { SessionSummary } from "./history";
import { baseName, comparablePath, projectFolder, splitPath } from "./paths";

const TONES = 4;

export interface Project {
  key: string;
  path: string | null;
  name: string;
  parent: string | null;
  initials: string;
  tone: number;
  sessions: SessionSummary[];
}

export const projectKey = (folder: string | null) => {
  const project = projectFolder(folder);
  return project ? comparablePath(project) : "";
};

export function projectInitials(name: string) {
  const words = name.split(/[^\p{L}\p{N}]+|(?<=\p{Ll})(?=\p{Lu})/u).filter(Boolean);
  const [first = "", second = ""] = words;
  const letters = second ? first[0] + second[0] : first.slice(0, 2);
  return (letters[0] ?? "?").toUpperCase() + letters.slice(1).toLowerCase();
}

export function projectTone(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % TONES;
}

export function projectFor(folder: string | null): Project {
  const path = projectFolder(folder);
  const key = projectKey(path);
  const name = path ? baseName(path) : "Without a project";
  const parts = path ? splitPath(path) : [];
  return {
    key,
    path,
    name,
    parent: parts.length > 1 ? (parts.at(-2) ?? null) : null,
    initials: path ? projectInitials(name) : "",
    tone: projectTone(key),
    sessions: [],
  };
}

export function groupProjects(sessions: SessionSummary[]): Project[] {
  const byKey = new Map<string, Project>();
  const newestFirst = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const session of newestFirst) {
    const key = projectKey(session.folder);
    let project = byKey.get(key);
    if (!project) {
      project = projectFor(session.folder);
      byKey.set(key, project);
    }
    project.sessions.push(session);
  }
  return [...byKey.values()];
}

export interface SessionTree {
  tops: SessionSummary[];
  subs: Map<string, SessionSummary[]>;
}

// Subsessions sit under the topmost session listed with them, so one level holds a whole chain.
// A family takes the place of its first session, so a busy subsession keeps its parent in reach.
export function sessionTree(sessions: SessionSummary[]): SessionTree {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const topOf = (session: SessionSummary) => {
    const seen = new Set([session.id]);
    let top = session;
    for (;;) {
      const parent = top.parent ? byId.get(top.parent) : undefined;
      if (!parent) return top;
      if (seen.has(parent.id)) return session;
      seen.add(parent.id);
      top = parent;
    }
  };
  const tops = new Set<SessionSummary>();
  const subs = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    const top = topOf(session);
    tops.add(top);
    if (top !== session) subs.set(top.id, [...(subs.get(top.id) ?? []), session]);
  }
  return { tops: [...tops], subs };
}

// Sorted by name so the list and its Ctrl 1–9 shortcuts stay put while sessions change.
const byName = (a: Project, b: Project) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

export function switcherProjects(sessions: SessionSummary[], current: string): Project[] {
  const projects = groupProjects(sessions).filter((project) => project.path);
  const key = projectKey(current);
  if (key && !projects.some((project) => project.key === key)) projects.push(projectFor(current));
  return projects.sort(byName);
}

export function projectsByName(sessions: SessionSummary[]): Project[] {
  const projects = groupProjects(sessions);
  return [...projects.filter((project) => project.path).sort(byName), ...projects.filter((project) => !project.path)];
}

export function branchLabel(status: GitStatus) {
  const ahead = status.ahead ? ` ↑${status.ahead}` : "";
  const behind = status.behind ? ` ↓${status.behind}` : "";
  return `${status.branch ?? "Detached HEAD"}${ahead}${behind}`;
}

export function gitSummary(status: GitStatus) {
  const sync = [status.ahead && `${status.ahead} ahead`, status.behind && `${status.behind} behind`]
    .filter(Boolean)
    .join(", ");
  return {
    branch: status.branch ?? `Detached at ${status.commit ?? "an unknown commit"}`,
    detached: !status.branch,
    changed: status.changes ? `${status.changes} changed` : "",
    sync,
    title: [
      status.branch ? `Branch ${status.branch}` : "Detached HEAD",
      status.changes
        ? `${status.changes} uncommitted ${status.changes === 1 ? "file" : "files"}`
        : "No uncommitted changes",
      status.ahead && `${status.ahead} ${status.ahead === 1 ? "commit" : "commits"} ahead of upstream`,
      status.behind && `${status.behind} ${status.behind === 1 ? "commit" : "commits"} behind upstream`,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

export function changesLabel(status: GitStatus) {
  if (!status.changes) return "Clean";
  return `${status.changes} uncommitted ${status.changes === 1 ? "file" : "files"}`;
}
