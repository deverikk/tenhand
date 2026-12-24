// Runs inside the previewed page, over the DevTools protocol, while the user points at a part of it.
(() => {
  window.__tenhandPicking?.stop();

  const KINDS = {
    a: "Link",
    button: "Button",
    summary: "Button",
    img: "Picture",
    picture: "Picture",
    svg: "Icon",
    canvas: "Drawing",
    video: "Video",
    iframe: "Frame",
    input: "Field",
    textarea: "Field",
    select: "Field",
    label: "Label",
    tr: "Row",
    td: "Cell",
    th: "Cell",
    table: "Table",
    ul: "List",
    ol: "List",
    li: "List item",
    p: "Text",
    span: "Text",
    form: "Form",
    nav: "Navigation",
    header: "Header",
    footer: "Footer",
    dialog: "Dialog",
  };
  const ROLES = { button: "Button", link: "Link", tab: "Tab", row: "Row", dialog: "Dialog", checkbox: "Checkbox" };
  const STYLES = [
    "display",
    "width",
    "height",
    "padding",
    "margin",
    "gap",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "color",
    "background-color",
    "border",
    "border-radius",
    "box-shadow",
  ];
  const FIELDS = "input, textarea, select, [contenteditable]";
  const short = (text, most) => {
    const line = String(text ?? "")
      .trim()
      .replace(/\s+/g, " ");
    return line.length > most ? `${line.slice(0, most - 1)}…` : line;
  };

  const kindOf = (el) => {
    const tag = el.localName;
    if (/^h[1-6]$/.test(tag)) return "Heading";
    if (tag === "input" && /^(button|submit|reset)$/.test(el.type)) return "Button";
    if (tag === "input" && /^(checkbox|radio)$/.test(el.type)) return "Checkbox";
    return ROLES[el.getAttribute("role")] ?? KINDS[tag] ?? "Part";
  };

  // What someone typed is never read.
  const wordsOf = (el) => {
    if (kindOf(el) === "Button" && el.localName === "input") return el.value;
    if (el.closest("[contenteditable]") || el.matches(FIELDS)) return "";
    if (!el.querySelector(FIELDS)) return el.innerText ?? el.textContent;
    const words = [];
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const { data, parentElement } = nodes.currentNode;
      if (data.trim() && !parentElement.closest(`${FIELDS}, script, style`)) words.push(data.trim());
    }
    return words.join(" ");
  };
  const labelOf = (el) =>
    el.getAttribute("aria-label") ||
    wordsOf(el) ||
    el.getAttribute("alt") ||
    el.getAttribute("placeholder") ||
    el.labels?.[0]?.innerText ||
    el.getAttribute("title") ||
    el.getAttribute("name") ||
    "";

  const stepOf = (el) => {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const test = el.getAttribute("data-testid");
    if (test) return `[data-testid=${JSON.stringify(test)}]`;
    const alike = [...(el.parentNode?.children ?? [])].filter((other) => other.localName === el.localName);
    return alike.length > 1 ? `${el.localName}:nth-of-type(${alike.indexOf(el) + 1})` : el.localName;
  };
  const pathOf = (el) => {
    const steps = [];
    for (let at = el; at && at !== document.documentElement; at = above(at)) {
      steps.unshift(stepOf(at));
      if (at.id || steps.length === 8) break;
    }
    return steps.join(" > ");
  };

  const tagOf = (el) => {
    const copy = el.cloneNode(false);
    copy.removeAttribute("value");
    copy.removeAttribute("srcdoc");
    copy.textContent = "";
    return short(copy.outerHTML.replace(/<\/[^>]+>$/, ""), 600);
  };

  const sourceOf = (el) => {
    for (let at = el; at; at = above(at)) {
      const svelte = at.__svelte_meta?.loc;
      if (svelte?.file) return { file: svelte.file, line: svelte.line ?? null };
      const marked = at.getAttribute?.("data-inspector-relative-path") ?? at.getAttribute?.("data-source-file");
      if (marked) {
        const line = at.getAttribute("data-inspector-line") ?? at.getAttribute("data-source-line");
        return { file: marked, line: Number(line) || null };
      }
      const key = Object.keys(at).find((name) => name.startsWith("__reactFiber$"));
      for (let fiber = key && at[key]; fiber; fiber = fiber._debugOwner) {
        const source = fiber._debugSource;
        if (source?.fileName) return { file: source.fileName, line: source.lineNumber ?? null };
      }
      const vue = at.__vueParentComponent?.type?.__file;
      if (vue) return { file: vue, line: null };
    }
    return null;
  };
  const componentOf = (el) => {
    for (let at = el; at; at = above(at)) {
      const key = Object.keys(at).find((name) => name.startsWith("__reactFiber$"));
      for (let fiber = key && at[key]; fiber; fiber = fiber.return) {
        const name = fiber.type?.displayName ?? (typeof fiber.type === "function" && fiber.type.name);
        if (name) return name;
      }
      const vue = at.__vueParentComponent?.type;
      if (vue?.name || vue?.__name) return vue.name || vue.__name;
    }
    return null;
  };

  const describe = (el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      kind: kindOf(el),
      label: short(labelOf(el), 80),
      text: short(wordsOf(el), 500),
      path: pathOf(el),
      tag: tagOf(el),
      component: componentOf(el),
      source: sourceOf(el),
      style: STYLES.map((name) => `${name}: ${style.getPropertyValue(name)}`),
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
    };
  };

  const ground = document.createElement("div");
  ground.popover = "manual";
  ground.style.cssText =
    "all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;cursor:crosshair;overflow:hidden;z-index:2147483647";
  const root = ground.attachShadow({ mode: "closed" });
  const frame = () => {
    const el = document.createElement("div");
    el.style.cssText =
      "position:absolute;display:none;box-sizing:border-box;border-radius:4px;box-shadow:0 0 0 2px #fff,0 0 0 4px #7a5c2e;pointer-events:none";
    root.append(el);
    return el;
  };
  const name = document.createElement("div");
  name.style.cssText =
    "position:absolute;display:none;max-width:320px;padding:3px 8px;border-radius:5px;background:#1d1d1f;color:#fff;font:500 12px/1.4 system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none";
  const current = frame();
  root.append(name);

  let at = null;
  const picked = [];

  const above = (el) => el.parentElement ?? el.getRootNode().host ?? null;
  const pickable = (el) => {
    if (!el || el === ground || el === document.documentElement || el === document.body) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const under = (x, y) => {
    let scope = document;
    let found = null;
    for (;;) {
      const next = scope.elementsFromPoint(x, y).find((el) => el !== ground && !ground.contains(el));
      if (!next || next === found) break;
      found = next;
      if (!next.shadowRoot) break;
      scope = next.shadowRoot;
    }
    // A shape inside an icon says less than the icon.
    return found?.closest("svg") ?? found;
  };

  const surround = (el, box) => {
    el.style.display = "block";
    el.style.left = `${box.x}px`;
    el.style.top = `${box.y}px`;
    el.style.width = `${box.width}px`;
    el.style.height = `${box.height}px`;
  };
  const show = (el) => {
    at = pickable(el) ? el : null;
    current.style.display = name.style.display = "none";
    if (!at) return;
    const box = at.getBoundingClientRect();
    surround(current, box);
    const label = short(labelOf(at), 40);
    name.textContent = `${kindOf(at)}${label ? ` “${label}”` : ""} · ${Math.round(box.width)} × ${Math.round(box.height)}`;
    name.style.display = "block";
    const below = box.bottom + 8;
    name.style.top = `${below + 26 < innerHeight ? below : Math.max(4, box.top - 32)}px`;
    name.style.left = `${Math.max(4, Math.min(box.x, innerWidth - name.offsetWidth - 4))}px`;
  };

  const tell = (message) => {
    try {
      window.__tenhandPick(JSON.stringify(message));
    } catch {}
  };
  const stop = () => {
    for (const [type, listener] of listeners) removeEventListener(type, listener, true);
    ground.remove();
    delete window.__tenhandPicking;
  };
  const finish = () => {
    const parts = picked.map(describe);
    const viewport = { width: innerWidth, height: innerHeight };
    stop();
    // The frame is gone from the picture once the page has drawn again.
    requestAnimationFrame(() => requestAnimationFrame(() => tell({ parts, viewport })));
  };
  const take = (more) => {
    if (!at || picked.includes(at)) return;
    picked.push(at);
    if (!more) return finish();
    surround(frame(), at.getBoundingClientRect());
  };

  // A box that only holds others is reached from them, with the arrow up.
  const speaks = (el) =>
    kindOf(el) !== "Part" || [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
  const parts = () =>
    [...document.querySelectorAll("body *")].filter((el) => speaks(el) && pickable(el) && labelOf(el));
  const step = (by) => {
    const all = parts();
    if (!all.length) return;
    const next = all[(all.indexOf(at) + by + all.length) % all.length] ?? all[0];
    next.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    show(next);
  };

  const scrollable = (el, dy) => {
    for (let box = el; box; box = above(box)) {
      if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      if (dy > 0 ? box.scrollTop + box.clientHeight < box.scrollHeight - 1 : box.scrollTop > 0) return box;
    }
    return document.scrollingElement;
  };

  const held = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const listeners = [
    ["pointermove", (e) => (held(e), show(under(e.clientX, e.clientY)))],
    ...["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "contextmenu"].map((type) => [type, held]),
    [
      "click",
      (e) => {
        held(e);
        if (!e.isTrusted) return;
        show(under(e.clientX, e.clientY));
        take(e.shiftKey);
      },
    ],
    [
      "wheel",
      (e) => {
        held(e);
        scrollable(under(e.clientX, e.clientY), e.deltaY)?.scrollBy(e.deltaX, e.deltaY);
        show(under(e.clientX, e.clientY));
      },
    ],
    [
      "keydown",
      (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        held(e);
        if (e.key === "Escape") return (stop(), tell({ left: true }));
        if (e.key === "Tab") step(e.shiftKey ? -1 : 1);
        else if (e.key === "ArrowUp" && at && pickable(above(at))) show(above(at));
        else if (e.key === "Enter") take(e.shiftKey);
      },
    ],
    ["keyup", (e) => (held(e), e.key === "Shift" && picked.length && finish())],
  ];
  for (const [type, listener] of listeners) addEventListener(type, listener, { capture: true, passive: false });
  // Beside an open dialog everything is out of reach, so it goes inside.
  ([...document.querySelectorAll("dialog:modal")].at(-1) ?? document.documentElement).append(ground);
  ground.showPopover();
  window.__tenhandPicking = { stop };
})();
