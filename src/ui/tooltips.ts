import { parseTip } from "./tipText";
import "./Tooltip.css";

const HOVER_DELAY = 500;
const WARM_FOR = 300;
const GAP = 6;
const EDGE = 8;

function isCut(el: HTMLElement) {
  const selector = el.dataset.tipCut;
  if (selector === undefined) return true;
  const text = (selector && el.querySelector<HTMLElement>(selector)) || el;
  return text.scrollWidth > text.clientWidth + 1;
}

const tipTarget = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null;

export function installTooltips() {
  const tip = document.createElement("div");
  tip.id = "tooltip";
  tip.className = "tooltip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.append(tip);

  let target: HTMLElement | null = null;
  let timer: number | undefined;
  let hiddenAt = -Infinity;

  const fill = (title: string) => {
    const { text, sub, keys } = parseTip(title);
    tip.replaceChildren();
    tip.classList.toggle("wrap", Boolean(sub));
    if (text) tip.append(Object.assign(document.createElement("span"), { textContent: text }));
    if (keys.length) {
      const group = Object.assign(document.createElement("span"), { className: "tooltip-keys" });
      for (const key of keys) group.append(Object.assign(document.createElement("kbd"), { textContent: key }));
      tip.append(group);
    }
    if (sub) tip.append(Object.assign(document.createElement("span"), { className: "tooltip-sub", textContent: sub }));
    tip.append(Object.assign(document.createElement("i"), { className: "tooltip-arrow" }));
  };

  const place = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const size = tip.getBoundingClientRect();
    const above = box.bottom + GAP + size.height > innerHeight - EDGE && box.top - GAP - size.height > EDGE;
    const left = Math.min(Math.max(box.left + box.width / 2 - size.width / 2, EDGE), innerWidth - size.width - EDGE);
    tip.style.left = `${left}px`;
    tip.style.top = `${above ? box.top - GAP - size.height : box.bottom + GAP}px`;
    tip.classList.toggle("above", above);
    tip.style.setProperty("--arrow-x", `${box.left + box.width / 2 - left}px`);
  };

  const show = (el: HTMLElement) => {
    const title = el.dataset.tip;
    if (!title || !el.isConnected || !isCut(el)) return;
    target = el;
    fill(title);
    tip.hidden = false;
    tip.classList.remove("leaving");
    place(el);
    el.setAttribute("aria-describedby", tip.id);
  };

  const hide = () => {
    clearTimeout(timer);
    if (!target) return;
    target.removeAttribute("aria-describedby");
    target = null;
    hiddenAt = performance.now();
    tip.classList.add("leaving");
  };

  tip.addEventListener("animationend", () => {
    if (tip.classList.contains("leaving")) tip.hidden = true;
  });

  const soon = (el: HTMLElement) => {
    clearTimeout(timer);
    if (performance.now() - hiddenAt < WARM_FOR) show(el);
    else timer = window.setTimeout(() => show(el), HOVER_DELAY);
  };

  addEventListener("pointerover", (e) => {
    if (tip.contains(e.target as Node)) return clearTimeout(timer);
    const el = tipTarget(e.target);
    if (el === target) return;
    if (target) hide();
    if (el) soon(el);
    else clearTimeout(timer);
  });

  addEventListener("pointerout", (e) => {
    const into = e.relatedTarget as Node | null;
    if (into && (tip.contains(into) || target?.contains(into))) return;
    if (tipTarget(e.target)) hide();
  });

  addEventListener("focusin", (e) => {
    const el = tipTarget(e.target);
    if (el && el.matches(":focus-visible")) show(el);
  });
  addEventListener("focusout", hide);
  addEventListener("pointerdown", hide, true);
  addEventListener("scroll", hide, true);
  addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !target) return;
      hide();
      e.stopPropagation();
    },
    true,
  );
}
