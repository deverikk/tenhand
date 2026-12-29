/** The file next to the page an address means, or null when it points anywhere else. */
export function localFile(address: string): string | null {
  const plain = address
    .trim()
    .replace(/[?#].*$/s, "")
    .replace(/^(?:\.\/)+/, "");
  if (!plain || plain.startsWith(".") || /[/\\:]/.test(plain)) return null;
  try {
    const name = decodeURIComponent(plain);
    return /[/\\:]/.test(name) ? null : name;
  } catch {
    return null;
  }
}

const IN_CSS =
  /(@import\s+)?(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)|(?<=@import\s+)(?:"([^"]*)"|'([^']*)'))/g;

/** Puts the files a style sheet uses into it. */
export async function inlineCss(css: string, load: (address: string) => Promise<string | null>): Promise<string> {
  const found = [...css.matchAll(IN_CSS)];
  const urls = await Promise.all(found.map((one) => load(one.slice(2, 7).find((part) => part !== undefined) ?? "")));
  let index = 0;
  return css.replace(IN_CSS, (whole, atImport: string | undefined) => {
    const url = urls[index++];
    return url ? `${atImport ?? ""}url("${url}")` : whole;
  });
}

const MIME: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
};

const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

const dataUrl = (bytes: BlobPart, type: string) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type }));
  });

const ADDRESSES = [
  ["[src]", "src"],
  ["link[href]", "href"],
  ["[poster]", "poster"],
  ["image[href]", "href"],
] as const;

/** A page with the files next to it put inside, so one file is all of it. */
export async function singleFile(page: ArrayBuffer, read: (name: string) => Promise<ArrayBuffer>): Promise<Blob> {
  const text = new TextDecoder().decode(page);
  const done = new Map<string, Promise<string | null>>();
  let used = 0;
  const load = (address: string, inside: string[] = []): Promise<string | null> => {
    const name = localFile(address);
    if (!name || inside.includes(name)) return Promise.resolve(null);
    const known = done.get(name);
    if (known) return known;
    const loading = (async () => {
      const bytes = await read(name).catch(() => null);
      if (!bytes) return null;
      used++;
      const type = MIME[extension(name)] ?? "text/plain";
      if (type !== "text/css") return dataUrl(bytes, type);
      const css = new TextDecoder().decode(bytes);
      return dataUrl(await inlineCss(css, (one) => load(one, [...inside, name])), type);
    })();
    done.set(name, loading);
    return loading;
  };

  const parsed = new DOMParser().parseFromString(text, "text/html");
  for (const [selector, attribute] of ADDRESSES) {
    for (const element of parsed.querySelectorAll(selector)) {
      const url = await load(element.getAttribute(attribute) ?? "");
      if (url) element.setAttribute(attribute, url);
    }
  }
  for (const style of parsed.querySelectorAll("style")) style.textContent = await inlineCss(style.textContent, load);
  for (const element of parsed.querySelectorAll("[style*='url(']"))
    element.setAttribute("style", await inlineCss(element.getAttribute("style") ?? "", load));

  const doctype = parsed.doctype ? new XMLSerializer().serializeToString(parsed.doctype) : "";
  const whole = used ? doctype + parsed.documentElement.outerHTML : text;
  // Tenhand serves pages as UTF-8 whether they say so or not. This mark tells a browser the same.
  return new Blob(["\ufeff", whole], { type: "text/html" });
}
