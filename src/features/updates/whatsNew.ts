import type { Release } from "./releases";

const compareVersions = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export function parseSeen(raw: string | null): { version: string | null } {
  try {
    const { version } = JSON.parse(raw ?? "{}");
    return { version: typeof version === "string" ? version : null };
  } catch {
    return { version: null };
  }
}

/** The releases to show first, and the older ones. Without `since`, only the version in use comes first. */
export function splitReleases(all: Release[], current: string, since?: string) {
  const installed = all.filter(({ version }) => compareVersions(version, current) <= 0);
  const newer = since ? installed.filter(({ version }) => compareVersions(version, since) > 0) : [];
  const count = newer.length || 1;
  return { shown: installed.slice(0, count), earlier: installed.slice(count) };
}

export const newsTitle = (shown: Release[], since?: string) =>
  since && shown.length > 1 ? `What’s new since ${since}` : `What’s new in Tenhand ${shown[0]?.version ?? ""}`.trim();

/** What to say on the first start of a newer version. Null on a first install, or with nothing to tell. */
export function updateNews(all: Release[], current: string, seen: string | null) {
  if (!seen || compareVersions(current, seen) <= 0) return null;
  const notes = all
    .filter(({ version }) => compareVersions(version, seen) > 0 && compareVersions(version, current) <= 0)
    .flatMap((release) => release.notes);
  if (!notes.length) return null;
  const others = notes.length - 1;
  const rest = others ? ` and ${others} other ${others === 1 ? "change" : "changes"}` : "";
  return { title: `Tenhand is now ${current}`, body: `${notes[0].title}${rest}.` };
}
