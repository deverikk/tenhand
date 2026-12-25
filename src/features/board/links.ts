export interface CardLink {
  url: string;
  /** Empty when the page has none, or it couldn't be read. */
  title: string;
  /** Such as "Issue #57 · open". */
  about: string;
}

export const addressIn = (text: string): string | null => {
  const address = text.trim();
  return /^https?:\/\/[^\s/]+\S*$/i.test(address) && URL.canParse(address) ? address : null;
};

export function githubItemIn(url: string): { repo: string; kind: "issue" | "pull"; number: number } | null {
  const found = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d+)(?=[/?#]|$)/i.exec(url);
  return found && { repo: found[1], kind: found[2].toLowerCase() === "pull" ? "pull" : "issue", number: +found[3] };
}

export const shortAddress = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");

export const linkName = (link: Pick<CardLink, "url" | "title">) => link.title || shortAddress(link.url);

export const hostOf = (url: string) => new URL(url).host.replace(/^www\./, "");

export function withLinks(prompt: string, links: readonly CardLink[]): string {
  if (!links.length) return prompt;
  const lines = links.map(({ url, title }) => (title ? `- ${title}: ${url}` : `- ${url}`));
  return `${prompt}\n\nLinks:\n${lines.join("\n")}`;
}
