import { invoke } from "@tauri-apps/api/core";
import { attachText, itemText, type Attachment, type GithubItem } from "../session";
import type { Card } from "./cards";
import { withoutBlanks } from "./templates";
import { githubItemIn, hostOf, withLinks, type CardLink } from "./links";

function listIn<T>(saved: string | null): T[] {
  try {
    const list: unknown = JSON.parse(saved ?? "[]");
    return Array.isArray(list) ? (list as T[]) : [];
  } catch {
    return [];
  }
}

export const savedFiles = (card: Pick<Card, "attachments">) => listIn<Attachment>(card.attachments);
export const savedLinks = (card: Pick<Card, "links">) => listIn<CardLink>(card.links);

/** The folder a task's copies are in, and the one each copy has in it. */
export function copyPlace(file: Attachment): { owner: string; id: string } | null {
  const [owner, id] = file.path.split(/[\\/]/).slice(-3);
  return file.kind === "project" || !owner || !id ? null : { owner, id };
}

async function githubItem(url: string): Promise<{ repo: string; item: GithubItem } | null> {
  const found = githubItemIn(url);
  if (!found) return null;
  const { repo, kind, number } = found;
  if (kind === "issue") {
    const issue = await invoke<{ title: string; closed: boolean }>("github_issue", { repo, number });
    return { repo, item: { kind, number, title: issue.title, state: issue.closed ? "Closed" : "Open" } };
  }
  type Pull = { title: string; draft: boolean; merged: boolean; closed: boolean };
  const pull = await invoke<Pull>("github_pull_detail", { repo, number });
  const state = pull.merged ? "Merged" : pull.closed ? "Closed" : pull.draft ? "Draft" : "Open";
  return { repo, item: { kind, number, title: pull.title, state } };
}

/** Finds out what an address is called. */
export async function readLink(url: string): Promise<CardLink> {
  const known = await githubItem(url).catch(() => null);
  if (known) {
    const { kind, number, title, state } = known.item;
    const about = `${kind === "pull" ? "Pull request" : "Issue"} #${number} · ${state.toLowerCase()}`;
    return { url, title, about };
  }
  const title = await invoke<string | null>("page_title", { url }).catch(() => null);
  return { url, title: title ?? "", about: title ? hostOf(url) : "No title" };
}

/** What a session starts with: the task, its own copies of the files, and what the links say. */
export async function takeAlong(card: Card, sessionId: string): Promise<{ prompt: string; attachments: Attachment[] }> {
  const files = savedFiles(card).map(async (file) => {
    if (file.kind === "project") return file;
    const path = await invoke<string>("copy_attachment", {
      sessionId,
      id: crypto.randomUUID(),
      path: file.path,
    }).catch(() => {
      throw new Error(`“${file.name}” couldn't be attached. Edit the task to remove it or add it again.`);
    });
    return { ...file, path };
  });
  const links = savedLinks(card).map(async (link) => {
    try {
      const known = await githubItem(link.url);
      if (!known) return link;
      const { repo, item } = known;
      return await attachText(sessionId, `#${item.number} ${item.title}`, await itemText(repo, item));
    } catch {
      return link;
    }
  });
  const read = await Promise.all(links);
  return {
    prompt: withLinks(
      withoutBlanks(card.prompt || card.title),
      read.filter((one): one is CardLink => "url" in one),
    ),
    attachments: [...(await Promise.all(files)), ...read.filter((one): one is Attachment => "kind" in one)],
  };
}
