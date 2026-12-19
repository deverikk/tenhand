export interface FoundLink {
  start: number;
  end: number;
  url: string;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>`]+/g;
const TRAILING = /[.,;:!?)\]}'"]+$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Web addresses in one line of terminal text, without the punctuation that usually follows them. */
export function findLinks(text: string): FoundLink[] {
  const found: FoundLink[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING, "");
    if (!URL.canParse(url)) continue;
    found.push({ start: match.index, end: match.index + url.length, url });
  }
  return found;
}

/** The port of an address on this machine, or null for any other address. */
export function localPort(url: string): number | null {
  if (!URL.canParse(url)) return null;
  const { hostname, port, protocol } = new URL(url);
  if (!LOCAL_HOSTS.has(hostname)) return null;
  return port ? Number(port) : protocol === "https:" ? 443 : 80;
}

/** Two addresses that differ only in path or trailing slash are the same server. */
export const serverOf = (url: string) => new URL(url).origin;
