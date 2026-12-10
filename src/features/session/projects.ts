import type { SessionSummary } from "./history";
import { baseName, comparablePath, projectFolder, splitPath } from "./paths";

const OPEN_KEY = "navarch.session.openProjects";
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

function projectTone(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % TONES;
}

export function groupProjects(sessions: SessionSummary[]): Project[] {
  const byKey = new Map<string, Project>();
  const newestFirst = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const session of newestFirst) {
    const key = projectKey(session.folder);
    let project = byKey.get(key);
    if (!project) {
      const folder = projectFolder(session.folder);
      const name = folder ? baseName(folder) : "No folder";
      const parts = folder ? splitPath(folder) : [];
      project = {
        key,
        path: folder,
        name,
        parent: parts.length > 1 ? (parts.at(-2) ?? null) : null,
        initials: folder ? projectInitials(name) : "··",
        tone: projectTone(key),
        sessions: [],
      };
      byKey.set(key, project);
    }
    project.sessions.push(session);
  }
  return [...byKey.values()];
}

export function loadOpenProjects(): string[] | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null");
    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : null;
  } catch {
    return null;
  }
}

export const saveOpenProjects = (keys: string[]) => localStorage.setItem(OPEN_KEY, JSON.stringify(keys));
