/** What Claude looks for on a page: a CSS selector, or words the user can see. */
export interface Target {
  selector?: string;
  text?: string;
}

export interface Found {
  x: number;
  y: number;
  width: number;
  height: number;
  name: string;
  /** All of it is in view. */
  shown: boolean;
  /** For a password or a sign-in code. */
  secret: boolean;
  /** What is at that place belongs to another site. */
  foreign: boolean;
  view: { width: number; height: number };
}

const VISIBLE = `(el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
}`;

const SECRET = `(el) => {
  const says = (name) => el.getAttribute(name) || "";
  return (el.localName === "input" && el.type === "password")
    || /(^|\\s)(current-password|new-password|one-time-code)(\\s|$)/i.test(says("autocomplete"))
    || (/^(input|textarea)$/.test(el.localName)
      && (/passw|passcode/i.test(says("name") + " " + says("id")) || !["", "none"].includes(getComputedStyle(el).webkitTextSecurity || "")));
}`;

const LABEL = `(el) => ((secret(el) ? "" : el.innerText || el.value) || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.title || "").toString().trim().replace(/\\s+/g, " ")`;

// A page's own elements can stand in for what the document has under the same name, so these are
// asked for in a way that they can't.
const OF_DOCUMENT = `
  const isDocument = (root) => Object.getOwnPropertyDescriptor(Node.prototype, "nodeType").get.call(root) === 9;
  const kindOf = (root) => (isDocument(root) ? Document : ShadowRoot).prototype;
  const active = (root) => Object.getOwnPropertyDescriptor(kindOf(root), "activeElement").get.call(root);
  const at = (root, x, y) => kindOf(root).elementFromPoint.call(root, x, y);
  const FRAMES = ["iframe", "frame", "object", "embed", "fencedframe"];
  const inside = (el) => { try { return el.contentDocument || null; } catch { return null; } };`;

/** Finds an element, and brings it into view only with `bring`. */
export const findScript = ({ selector, text }: Target, bring: boolean) => `((selector, text, bring) => {
  const visible = ${VISIBLE};
  const secret = ${SECRET};
  const label = ${LABEL};${OF_DOCUMENT}
  let el = null;
  if (selector) el = document.querySelector(selector);
  else if (text) {
    const want = text.trim().toLowerCase();
    const named = (c) => label(c).toLowerCase();
    const candidates = [...document.querySelectorAll('button, a, input, textarea, select, label, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [onclick]')].filter(visible);
    el = candidates.find((c) => named(c) === want) || candidates.find((c) => named(c).includes(want))
      || [...document.querySelectorAll("body *")].filter(visible).find((c) => c.children.length === 0 && c.textContent.trim().toLowerCase() === want)
      || null;
  }
  if (!el) return { error: selector ? "Nothing matches " + selector : 'Nothing visible says "' + text + '"' };
  if (bring) el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
  let hit = at(document, x, y);
  let [left, top] = [x, y];
  while (hit) {
    const frame = FRAMES.includes(hit.localName);
    const root = frame ? inside(hit) : hit.shadowRoot;
    if (!root) break;
    if (frame) {
      const box = hit.getBoundingClientRect();
      [left, top] = [left - box.left - hit.clientLeft, top - box.top - hit.clientTop];
    }
    const next = at(root, left, top);
    if (!next || next === hit) break;
    hit = next;
  }
  return {
    x, y, width: r.width, height: r.height,
    name: (label(el) || el.localName).slice(0, 60),
    shown: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
    secret: secret(el),
    foreign: !!hit && FRAMES.includes(hit.localName) && !inside(hit),
    view: { width: innerWidth, height: innerHeight },
  };
})(${JSON.stringify(selector ?? null)}, ${JSON.stringify(text ?? null)}, ${bring})`;

// A brass ring where Claude clicks, drawn in the page since the preview sits above the app.
export const ringScript = (x: number, y: number) => `((x, y) => {
  const ring = document.createElement("div");
  ring.style.cssText = "position:fixed;left:" + (x - 14) + "px;top:" + (y - 14) + "px;width:28px;height:28px;border:2px solid #b8893a;border-radius:50%;pointer-events:none;z-index:2147483647;transition:opacity .6s,transform .6s";
  document.documentElement.appendChild(ring);
  requestAnimationFrame(() => { ring.style.opacity = "0"; ring.style.transform = "scale(1.6)"; });
  setTimeout(() => ring.remove(), 700);
})(${x}, ${y})`;

export const READ_SCRIPT = `(() => {
  const visible = ${VISIBLE};
  const secret = ${SECRET};
  const label = ${LABEL};
  const selector = (el) => {
    if (el.id) return "#" + CSS.escape(el.id);
    for (const attr of ["data-testid", "name", "aria-label"]) {
      const value = el.getAttribute(attr);
      if (value) return el.tagName.toLowerCase() + "[" + attr + '="' + value.replace(/"/g, '\\\\"') + '"]';
    }
    return null;
  };
  const controls = [...document.querySelectorAll('a[href], button, input, textarea, select, [role=button], [role=link], [role=tab], [role=checkbox], [contenteditable=true]')]
    .filter(visible).slice(0, 150).map((el) => {
      const kind = el.getAttribute("role") || el.tagName.toLowerCase() + (el.tagName === "INPUT" ? "[" + el.type + "]" : "");
      const where = el.tagName === "A" ? " -> " + el.getAttribute("href") : "";
      const found = selector(el);
      return kind + ' "' + label(el).slice(0, 80) + '"' + where + (found ? "  " + found : "");
    });
  return { url: location.href, title: String(document.title), text: (document.body ? document.body.innerText : ""), controls };
})()`;

export const TITLE_SCRIPT = `String(document.title)`;

export const VIEW_SCRIPT = `({ width: innerWidth, height: innerHeight })`;

/** Whether the page shows what `target` names. */
export const showsScript = ({ selector, text }: Target) => `((selector, text) => {
  const visible = ${VISIBLE};
  if (selector) return [...document.querySelectorAll(selector)].some(visible);
  const words = (value) => value.replace(/\\s+/g, " ").toLowerCase();
  return !!document.body && words(document.body.innerText).includes(words(text.trim()));
})(${JSON.stringify(selector ?? null)}, ${JSON.stringify(text ?? "")})`;

/** The element that gets what is typed, also inside frames of the same site and shadow roots. */
export const FOCUSED_SCRIPT = `(() => {${OF_DOCUMENT}
  let el = active(document);
  while (el) {
    const root = FRAMES.includes(el.localName) ? inside(el) : el.shadowRoot;
    const next = root && active(root);
    if (!next) break;
    el = next;
  }
  return el;
})()`;

export type FocusKind = "field" | "secret" | "foreign" | "none";

export const FOCUS_KIND = `function () {
  const secret = ${SECRET};
  if (["iframe", "frame", "object", "embed", "fencedframe"].includes(this.localName)) return "foreign";
  if (secret(this)) return "secret";
  if (["input", "textarea", "select"].includes(this.localName) || this.isContentEditable === true) return "field";
  return "none";
}`;

/** The user allowed the script for one site, so it starts by making sure it is there. */
export const onlyOn = (origin: string, expression: string) =>
  `if (location.origin !== ${JSON.stringify(origin)}) throw new Error("The page went to another site."); ${expression}`;
