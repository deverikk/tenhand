(() => {
  const MOST = 5000;
  const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);
  const root = document.scrollingElement ?? document.documentElement;
  const tell = (data) => parent.postMessage({ artifactCompare: data }, "*");
  let blocks = [];
  let quietUntil = 0;

  const style = document.createElement("style");
  style.textContent =
    "[data-compare-new]{background-color:rgb(46 125 79/.16)!important;box-shadow:0 0 0 3px rgb(46 125 79/.16)!important;border-radius:3px}";

  const ownText = (element) =>
    [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.data.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .slice(0, 300);

  const read = () => {
    blocks = [];
    const texts = [];
    for (const element of document.body?.querySelectorAll("*") ?? []) {
      if (SKIP.has(element.tagName)) continue;
      const text = ownText(element);
      if (!text) continue;
      blocks.push(element);
      texts.push(text);
      if (texts.length === MOST) break;
    }
    tell({ texts });
  };

  let waiting;
  const readSoon = () => {
    clearTimeout(waiting);
    waiting = setTimeout(read, 150);
  };

  addEventListener("message", ({ source, data }) => {
    const asked = source === parent ? data?.artifactCompare : null;
    if (!asked) return;
    if (asked.marks) {
      const marks = new Set(asked.marks);
      blocks.forEach((element, index) => element.toggleAttribute("data-compare-new", marks.has(index)));
    }
    if (asked.go !== undefined) {
      quietUntil = Date.now() + 300;
      blocks[asked.go]?.scrollIntoView({ block: "center" });
    }
    if (asked.scroll !== undefined) {
      quietUntil = Date.now() + 100;
      root.scrollTop = asked.scroll * (root.scrollHeight - root.clientHeight);
    }
  });
  addEventListener(
    "scroll",
    () => {
      const room = root.scrollHeight - root.clientHeight;
      if (room > 0 && Date.now() > quietUntil) tell({ scroll: root.scrollTop / room });
    },
    { passive: true },
  );
  document.head?.append(style);
  new MutationObserver(readSoon).observe(document.body ?? document, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  read();
})();
