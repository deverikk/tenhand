import { createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import { exitOnClose } from "./motion";
import "./Menu.css";
import "./SelectMenu.css";
import { createTypeAhead } from "./typeAhead";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  detail?: string;
  /** Short text at the end of the line. */
  note?: string;
  extra?: boolean;
}

const MENU_WIDTH = 300;
const SUBMENU_WIDTH = 220;
const GAP = 4;
const MENU_GAP = 6;
const EDGE = 16;
const MAX_HEIGHT = 420;
const HOVER_GRACE = 100;
const SUBMENU_DELAY = 200;

export function SelectMenu<T extends string>(props: {
  label: string;
  value: string;
  text: string;
  options: SelectOption<T>[];
  changed?: boolean;
  moreLabel?: string;
  below?: boolean;
  /** Opens over the page, for a place that would cut it off. */
  floating?: boolean;
  disabled?: boolean;
  /** One more item under a line that does something instead of being chosen. */
  action?: { label: string; run(): void };
  /** Controls under the options, reached with Tab. */
  footer?: JSX.Element;
  onOpen?(): void;
  icon?(value: string): JSX.Element;
  onSelect(value: T): void;
}) {
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let menu: HTMLDivElement | undefined;
  let moreItem: HTMLButtonElement | undefined;
  let submenu: HTMLDivElement | undefined;
  let leaveTimer: number | undefined;
  const [open, setOpen] = createSignal(false);
  const [subOpen, setSubOpen] = createSignal(false);
  const [room, setRoom] = createSignal(MAX_HEIGHT);
  const [spot, setSpot] = createSignal<JSX.CSSProperties>({});
  const [subOnLeft, setSubOnLeft] = createSignal(false);

  const moreLabel = () => props.moreLabel ?? "More";
  const main = () => props.options.filter((option) => !option.extra);
  const extra = () => props.options.filter((option) => option.extra);
  const extraChosen = () => extra().find((option) => option.value === props.value);

  const itemsOf = (list: HTMLElement | undefined) => [
    ...(list?.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]") ?? []),
  ];

  const focusIn = (list: HTMLElement | undefined, fallback: number) =>
    queueMicrotask(() => {
      const current = list?.querySelector<HTMLElement>(":scope > [aria-checked=true]") ?? itemsOf(list).at(fallback);
      current?.focus();
      current?.scrollIntoView({ block: "nearest" });
    });

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  const onMoved = (e: Event) => {
    if (e.type === "resize" || !root.contains(e.target as Node)) close();
  };

  const listen = (on: boolean) => {
    const change = on ? addEventListener : removeEventListener;
    change("pointerdown", onOutside as EventListener, true);
    if (!props.floating) return;
    change("scroll", onMoved, true);
    change("resize", onMoved);
  };

  const show = () => {
    const box = trigger.getBoundingClientRect();
    if (props.floating) {
      const across = { left: `${box.left}px`, width: `${box.width}px` };
      const down = props.below
        ? { top: `${box.bottom + MENU_GAP}px`, bottom: "auto" }
        : { top: "auto", bottom: `${innerHeight - box.top + MENU_GAP}px` };
      setSpot({ position: "fixed", ...across, ...down });
    }
    setRoom(Math.min(MAX_HEIGHT, props.below ? innerHeight - box.bottom - EDGE : box.top - EDGE));
    setSubOnLeft(box.left + MENU_WIDTH + GAP + SUBMENU_WIDTH > innerWidth - EDGE);
    setSubOpen(false);
    props.onOpen?.();
    setOpen(true);
    listen(true);
    if (extraChosen()) queueMicrotask(() => moreItem?.focus());
    else focusIn(menu, 0);
  };

  function close(refocus = false) {
    clearTimeout(leaveTimer);
    setSubOpen(false);
    setOpen(false);
    listen(false);
    if (refocus) trigger.focus();
  }
  onCleanup(() => {
    clearTimeout(leaveTimer);
    listen(false);
  });

  const openSub = (focus: boolean) => {
    clearTimeout(leaveTimer);
    setSubOpen(true);
    if (focus) focusIn(submenu, 0);
  };

  const closeSub = (refocus: boolean) => {
    clearTimeout(leaveTimer);
    setSubOpen(false);
    if (refocus) moreItem?.focus();
  };

  const closeSubByPointer = () => closeSub(submenu?.contains(document.activeElement) ?? false);

  const leaveSoon = () => {
    clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(closeSubByPointer, HOVER_GRACE);
  };

  const onMainPointerOver = (e: PointerEvent) => {
    if (subOpen() && !moreItem?.contains(e.target as Node)) closeSubByPointer();
  };

  const typeAhead = createTypeAhead();

  const openSubSoon = () => {
    clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => openSub(false), SUBMENU_DELAY);
  };

  const navigate = (e: KeyboardEvent, isSub: boolean) => {
    const list = itemsOf(e.currentTarget as HTMLElement);
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") focusAt(index + 1);
    else if (e.key === "ArrowUp") focusAt(index - 1);
    else if (e.key === "Home") focusAt(0);
    else if (e.key === "End") focusAt(-1);
    else if (isSub && (e.key === "ArrowLeft" || e.key === "Escape")) closeSub(true);
    else if (!isSub && e.key === "ArrowRight" && document.activeElement === moreItem) openSub(true);
    else if (e.key === "Escape") close(true);
    else if (e.key === "Tab" && !e.shiftKey && !isSub && props.footer) return;
    else if (e.key === "Tab") return close();
    else return void typeAhead(e, list);
    e.preventDefault();
    e.stopPropagation();
  };

  const pick = (value: T) => {
    close(true);
    if (value !== props.value) props.onSelect(value);
  };

  const Item = (itemProps: { option: SelectOption<T> }) => (
    <button
      type="button"
      role="menuitemradio"
      class="menu-item select-item"
      aria-checked={itemProps.option.value === props.value}
      onClick={() => pick(itemProps.option.value)}
    >
      {props.icon?.(itemProps.option.value)}
      <span class="select-text">
        <span>{itemProps.option.label}</span>
        <Show when={itemProps.option.detail}>
          <span class="select-detail">{itemProps.option.detail}</span>
        </Show>
      </span>
      <Show when={itemProps.option.note}>
        <span class="select-note">{itemProps.option.note}</span>
      </Show>
      <Show when={itemProps.option.value === props.value}>
        <svg class="select-check" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
      </Show>
    </button>
  );

  return (
    <div class="select-menu" ref={root}>
      <button
        type="button"
        class="menu-trigger"
        classList={{ changed: props.changed }}
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-label={`${props.label}: ${props.text}`}
        disabled={props.disabled}
        onClick={() => (open() ? close() : show())}
      >
        {props.icon?.(props.value)}
        <span>{props.text}</span>
        <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      <Show when={open()}>
        <div
          class="menu"
          classList={{ below: props.below }}
          role="menu"
          aria-label={props.label}
          ref={(el) => {
            menu = el;
            exitOnClose(el);
          }}
          style={{ "max-height": `${room()}px`, ...spot() }}
          onKeyDown={(e) => navigate(e, false)}
          onPointerOver={onMainPointerOver}
        >
          <For each={main()}>{(option) => <Item option={option} />}</For>
          <Show when={props.action}>
            {(action) => (
              <>
                <div class="menu-sep" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  class="menu-item select-item"
                  onClick={() => {
                    close(true);
                    action().run();
                  }}
                >
                  <span class="select-text">{action().label}</span>
                </button>
              </>
            )}
          </Show>
          <Show when={extra().length > 0}>
            <div class="menu-sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              class="menu-item select-more"
              ref={moreItem}
              aria-haspopup="menu"
              aria-expanded={subOpen()}
              onClick={() => (subOpen() ? closeSub(false) : openSub(true))}
              onPointerEnter={openSubSoon}
              onPointerLeave={leaveSoon}
            >
              <span class="select-text">
                <span>{moreLabel()}</span>
                <Show when={extraChosen()}>{(chosen) => <span class="select-detail">{chosen().label}</span>}</Show>
              </span>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m6 4 4 4-4 4" />
              </svg>
            </button>
          </Show>
          <Show when={props.footer}>
            <div class="menu-sep" role="separator" />
            <div onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>{props.footer}</div>
          </Show>
        </div>
        <Show when={subOpen()}>
          <div
            class="menu select-submenu"
            classList={{ left: subOnLeft(), below: props.below }}
            role="menu"
            aria-label={moreLabel()}
            ref={submenu}
            style={{ "max-height": `${room()}px` }}
            onKeyDown={(e) => navigate(e, true)}
            onPointerEnter={() => clearTimeout(leaveTimer)}
            onPointerLeave={leaveSoon}
          >
            <For each={extra()}>{(option) => <Item option={option} />}</For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
