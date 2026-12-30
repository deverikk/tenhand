import { createRoot, createSignal, untrack } from "solid-js";
import { changeBetween, moveMarks, tidyMarks, type Mark } from "./messageMarks";

export interface MessageBox {
  textarea: HTMLTextAreaElement;
  form: HTMLFormElement;
  /** Around the text, without the buttons below it. */
  area: HTMLElement;
  marks(): Mark[];
  setMarks(marks: Mark[]): void;
  replace(start: number, end: number, text: string): void;
}

interface Listener {
  changed(): void;
  typed(box: MessageBox, change: { added: number; removed: number }): void;
}

const SHAKE_MS = 110;
const STRONGEST = 4;

/** The message box you wrote in last, for extensions. */
export const messageBox = createRoot(() => {
  const boxes = new Set<MessageBox>();
  const texts = new WeakMap<MessageBox, string>();
  const [active, setActive] = createSignal<MessageBox | null>(null);
  const [ownSpelling, setOwnSpelling] = createSignal(false);
  let version = 0;
  let listener: Listener | null = null;

  const changed = () => {
    version++;
    listener?.changed();
  };
  const show = (box: MessageBox | null) => {
    if (active() === box) return;
    setActive(box);
    changed();
  };

  return {
    active,
    version: () => version,
    /** Whether an extension checks the spelling, so that the browser needn't. */
    ownSpelling,
    setOwnSpelling,
    listen(next: Listener) {
      listener = next;
      return () => void (listener = null);
    },
    add(box: MessageBox) {
      boxes.add(box);
      texts.set(box, box.textarea.value);
      return () => {
        boxes.delete(box);
        if (active() === box) show([...boxes].at(-1) ?? null);
      };
    },
    focused: show,
    wrote(box: MessageBox, text: string) {
      const before = texts.get(box) ?? "";
      if (before === text) return;
      texts.set(box, text);
      box.setMarks(moveMarks(untrack(box.marks), before, text));
      if (untrack(active) === box) changed();
    },
    typed(box: MessageBox, before: string) {
      const { added, removed } = changeBetween(before, box.textarea.value);
      listener?.typed(box, { added, removed });
    },
    /** Takes the marks when the text is still the one they were made for. */
    mark(owner: string, marks: Mark[], madeFor: number) {
      const box = active();
      if (!box || madeFor !== version) return false;
      const others = box.marks().filter((mark) => mark.owner !== owner);
      box.setMarks(tidyMarks([...others, ...marks], box.textarea.value.length));
      return true;
    },
    unmark(owner: string) {
      untrack(() => {
        for (const box of boxes) {
          const left = box.marks().filter((mark) => mark.owner !== owner);
          if (left.length < box.marks().length) box.setMarks(left);
        }
      });
    },
  };
});

/** Where the caret is inside the text area. */
export function caretPlace({ textarea, area }: MessageBox) {
  const copy = document.createElement("div");
  copy.className = "composer-behind";
  copy.style.width = `${textarea.clientWidth}px`;
  const caret = document.createElement("span");
  caret.textContent = "\u200b";
  copy.append(textarea.value.slice(0, textarea.selectionStart), caret);
  area.append(copy);
  const place = { x: caret.offsetLeft, y: caret.offsetTop - textarea.scrollTop, height: caret.offsetHeight };
  copy.remove();
  return place;
}

export function shakeBox({ form }: MessageBox, strength: number) {
  if (document.documentElement.dataset.motion === "reduce") return;
  const far = Math.min(Math.max(strength, 0), STRONGEST);
  const step = () => `${(Math.random() * 2 - 1) * far}px ${(Math.random() * 2 - 1) * far}px`;
  form.animate([{ translate: step() }, { translate: step() }, { translate: "0 0" }], { duration: SHAKE_MS });
}

/** The mark under the pointer, or at the caret when the menu came from the keyboard. */
export function markAt(e: MouseEvent): { box: MessageBox; mark: Mark } | null {
  const box = messageBox.active();
  if (!box || e.target !== box.textarea) return null;
  const drawn = [...box.area.querySelectorAll<HTMLElement>("[data-mark]")];
  const { clientX: x, clientY: y } = e;
  const inside = ({ left, right, top, bottom }: DOMRect) => x >= left && x <= right && y >= top && y <= bottom;
  const hit = drawn.findIndex((element) => [...element.getClientRects()].some(inside));
  const caret = box.textarea.selectionStart;
  const byKeyboard = (e as PointerEvent).pointerType === "";
  const mark =
    box.marks()[hit] ?? (byKeyboard ? box.marks().find(({ start, end }) => start <= caret && caret <= end) : undefined);
  return mark ? { box, mark } : null;
}
