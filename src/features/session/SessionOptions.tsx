import { createEffect, createSignal, For, Match, on, onCleanup, Show, Switch, type JSX } from "solid-js";
import { defaultEffort, effortMenuOptions, type EffortChoice } from "./effort";
import { MODE_OPTIONS, modeLabel } from "./modes";
import { modelLabel, modelMenuOptions, type ModelMenuOption } from "./models";
import { baseName } from "./paths";
import type { EffortLevel, ModelOption, PermissionMode, SessionMode } from "./protocol";
import { BoltIcon, FastRow, LimitPanel, SpentRow, type Extras } from "./ExtraOptions";
import { DEFAULT_STYLE, styleLabel } from "./outputStyles";
import { shortAmount } from "./spending";
import { StyleMenu, type StyleChoice } from "./StyleMenu";
import { UsageDetails, usageSummary } from "./UsageMeter";
import type { SessionUsage } from "./usage";
import { exitOnClose } from "../../ui/motion";
import { createTypeAhead } from "../../ui/typeAhead";
import "../../ui/Menu.css";
import "./SessionOptions.css";

const SHORT_EFFORT: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
  max: "Max",
};

/** Offers to follow the project's choices, for work that starts later. */
export interface Follow {
  project: string;
  model: { on: boolean; value: string | null; onPick(): void };
  effort: { on: boolean; value: EffortLevel | null; onPick(): void };
}

/** Which of several Claude accounts a session goes on with. */
export interface AccountChoice {
  current: string;
  all: { id: string; label: string; detail: string }[];
  /** Claude is working, so it can't change now. */
  busy: boolean;
  onPick(id: string): void;
}

type Flyout = "models" | "backup" | "limit" | "style" | "account";

const FLYOUT_WIDTH: Record<Flyout, number> = { models: 220, backup: 220, limit: 268, style: 300, account: 268 };
const FLYOUT_LABEL: Record<Flyout, string> = {
  models: "More models",
  backup: "If it's too busy",
  limit: "Spending limit",
  style: "Style",
  account: "Claude account",
};
const FLYOUT_GAP = 6;

export function createPopover() {
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let panel: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);
  const [room, setRoom] = createSignal({ below: false, height: 560 });

  const buttons = () => [...(panel?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  // Opens towards the side with more room and stays inside whatever ancestor clips it.
  const place = () => {
    const box = trigger.getBoundingClientRect();
    let clip: Element | null = root.parentElement;
    while (clip && getComputedStyle(clip).overflow === "visible") clip = clip.parentElement;
    const bounds = clip?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
    const above = box.top - Math.max(bounds.top, 0) - 18;
    const below = Math.min(bounds.bottom, innerHeight) - box.bottom - 18;
    setRoom({ below: below > above, height: Math.min(560, Math.max(above, below)) });
  };

  const show = () => {
    place();
    setOpen(true);
    addEventListener("pointerdown", onOutside, true);
    queueMicrotask(() => (panel?.querySelector<HTMLElement>("[aria-pressed=true]") ?? buttons()[0])?.focus());
  };

  function close(refocus = false) {
    setOpen(false);
    removeEventListener("pointerdown", onOutside, true);
    if (refocus) trigger.focus();
  }
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  const typeAhead = createTypeAhead();

  const onKeyDown = (e: KeyboardEvent) => {
    const list = buttons();
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") close(true);
    else if (e.key === "ArrowDown") list[(index + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(index - 1 + list.length) % list.length]?.focus();
    else return void typeAhead(e, list);
    e.preventDefault();
    e.stopPropagation();
  };

  const Panel = (panelProps: { class: string; label: string; children: JSX.Element }) => (
    <Show when={open()}>
      <div
        class={`menu options-panel ${panelProps.class}`}
        classList={{ below: room().below }}
        style={{ "max-height": `${room().height}px` }}
        role="dialog"
        aria-label={panelProps.label}
        ref={(el) => {
          panel = el;
          exitOnClose(el);
        }}
        onKeyDown={onKeyDown}
      >
        {panelProps.children}
      </div>
    </Show>
  );

  return {
    open,
    show,
    close,
    toggle: () => (open() ? close() : show()),
    root: (el: HTMLDivElement) => (root = el),
    trigger: (el: HTMLButtonElement) => (trigger = el),
    Panel,
  };
}

const Check = () => (
  <span class="options-check" aria-hidden="true">
    <svg viewBox="0 0 16 16" width="14" height="14">
      <path d="M3.5 8.5l3 3 6-6.5" />
    </svg>
  </span>
);

const Chevron = () => (
  <svg class="options-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </svg>
);

const Shield = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path d="M8 1.8 13 3.6v4c0 3.2-2.2 5.4-5 6.6-2.8-1.2-5-3.4-5-6.6v-4z" />
  </svg>
);

const SameAsProject = (props: { on: boolean; value: string; onPick(): void }) => (
  <button type="button" class="options-item" aria-pressed={props.on} onClick={() => props.onPick()}>
    <Show when={props.on} fallback={<span class="options-check" />}>
      <Check />
    </Show>
    <span class="options-name">Same as the project</span>
    <span class="options-tag">{props.value}</span>
  </button>
);

export function PermissionMenu(props: {
  mode: PermissionMode;
  follow?: { on: boolean; mode: SessionMode; onPick(): void };
  onMode(mode: SessionMode): void;
}) {
  const popover = createPopover();
  const changed = () => props.mode !== "default";

  return (
    <div class="session-options" ref={popover.root}>
      <button
        type="button"
        class="permission-trigger"
        classList={{ changed: changed() }}
        ref={popover.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open()}
        aria-label={`Permissions: ${modeLabel(props.mode)}`}
        data-tip={changed() ? undefined : `Permissions: ${modeLabel(props.mode)}`}
        onClick={popover.toggle}
      >
        <Shield />
        <Show when={changed()}>{modeLabel(props.mode)}</Show>
      </button>
      <popover.Panel class="permission-panel" label="Permissions">
        <p class="menu-label">Permissions for this session</p>
        <Show when={props.follow}>
          {(follow) => (
            <SameAsProject
              on={follow().on}
              value={modeLabel(follow().mode)}
              onPick={() => {
                follow().onPick();
                popover.close(true);
              }}
            />
          )}
        </Show>
        <For each={MODE_OPTIONS}>
          {(option) => (
            <button
              type="button"
              class="options-item"
              aria-pressed={!props.follow?.on && option.mode === props.mode}
              onClick={() => {
                props.onMode(option.mode);
                popover.close(true);
              }}
            >
              <Show when={!props.follow?.on && option.mode === props.mode} fallback={<span class="options-check" />}>
                <Check />
              </Show>
              <span class="options-stack">
                <span>{option.label}</span>
                <small>{option.detail}</small>
              </span>
            </button>
          )}
        </For>
      </popover.Panel>
    </div>
  );
}

export function SessionOptions(props: {
  models: ModelOption[];
  model: string;
  effort: EffortChoice;
  levels: EffortLevel[];
  follow?: Follow;
  /** Looks like the choices of a form. */
  boxed?: boolean;
  folder?: { path: string; onReveal(): void; onCopy(): Promise<void> };
  usage?: SessionUsage | null;
  extras?: Extras;
  style?: StyleChoice;
  account?: AccountChoice;
  /** Hands over a way to open one of the rows from elsewhere. */
  onReady?(open: (row: "limit" | "style") => void): void;
  /** What to know about a model before switching to it. */
  modelNote?(model: string): string | null;
  onModel(model: string): void;
  onEffort(effort: EffortChoice): void;
}) {
  const popover = createPopover();
  let root!: HTMLDivElement;
  const rows: Partial<Record<Flyout, HTMLButtonElement>> = {};
  let flyoutEl: HTMLDivElement | undefined;
  const [flyout, setFlyout] = createSignal<{
    kind: Flyout;
    top: number;
    left: number;
    side: "left" | "right";
  } | null>(null);
  const openRow = () => rows[flyout()?.kind ?? "models"];
  const [copied, setCopied] = createSignal(false);

  const options = () => modelMenuOptions(props.models);
  const mainModels = () => options().filter((option) => !option.extra);
  const extraModels = () => options().filter((option) => option.extra);
  const fallbackEffort = () => defaultEffort(props.models, props.model);
  const efforts = () => (props.levels.length ? effortMenuOptions(props.levels, fallbackEffort()) : []);
  const pickedModel = (option: ModelMenuOption) =>
    !props.follow?.model.on && (option.value === props.model || option.alias === props.model);
  // Beside "Same as the project", the default model is a choice of its own.
  const valueOf = (option: ModelMenuOption) => (props.follow && option.alias) || option.value;
  const pickedEffort = () => efforts().find((option) => option.value === props.effort || option.level === props.effort);
  const label = () => {
    const name = props.models.length ? modelLabel(props.models, props.model) : "Options";
    const style = props.style && props.style.name !== DEFAULT_STYLE && styleLabel(props.style.name);
    return [name, props.effort !== "default" && SHORT_EFFORT[props.effort], style].filter(Boolean).join(" · ");
  };
  const about = () => (props.style ? "Model, effort and style" : "Model and effort");

  const projectEffort = () => {
    const value = props.follow?.effort.value;
    return value ? efforts().find((option) => option.level === value) : efforts().find((option) => option.isDefault);
  };
  /** Says when what the button shows is the project's own choice. */
  const ownChoice = () => {
    const { project, model, effort } = props.follow ?? {};
    const own = [
      model?.on && model.value && modelLabel(props.models, model.value),
      effort?.on && effort.value && `${SHORT_EFFORT[effort.value]} effort`,
      props.style?.follow?.on && props.style.name !== DEFAULT_STYLE && styleLabel(props.style.name),
    ].filter(Boolean);
    if (!own.length) return;
    const named = own.length > 2 ? `${own.slice(0, -1).join(", ")} and ${own.at(-1)}` : own.join(" and ");
    return `${named} ${own.length > 1 ? "are" : "is"} ${project}'s own setting${own.length > 1 ? "s" : ""}`;
  };

  const pickedExtra = () => extraModels().find(pickedModel);

  const show = () => {
    setFlyout(null);
    popover.show();
  };

  const flyoutItems = () => [...(flyoutEl?.querySelectorAll<HTMLElement>("button:not(.style-edit), input") ?? [])];

  // Sits beside the popover, level with the row, on whichever side has room.
  const openFlyout = (kind: Flyout, focus: boolean) => {
    const from = rows[kind];
    if (!from) return;
    if (kind === "style" && flyout()?.kind !== kind) props.style?.onOpen();
    const width = FLYOUT_WIDTH[kind];
    const row = from.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    const panel = from.closest(".options-panel")!.getBoundingClientRect();
    const left = panel.left - width - FLYOUT_GAP >= 8;
    setFlyout({
      kind,
      top: row.top - box.top - 6,
      left: left ? panel.left - box.left - width - FLYOUT_GAP : panel.right - box.left + FLYOUT_GAP,
      side: left ? "left" : "right",
    });
    if (focus)
      queueMicrotask(() => (flyoutEl?.querySelector<HTMLElement>("[aria-pressed=true]") ?? flyoutItems()[0])?.focus());
  };

  createEffect(
    on(
      () => props.levels.length,
      () => flyout() && requestAnimationFrame(() => flyout() && openFlyout(flyout()!.kind, false)),
      { defer: true },
    ),
  );

  let closing: ReturnType<typeof setTimeout> | undefined;
  const cancelClose = () => {
    clearTimeout(closing);
    closing = undefined;
  };

  const closeFlyout = (refocus: boolean) => {
    cancelClose();
    const from = openRow();
    setFlyout(null);
    if (refocus) from?.focus();
  };

  // A short grace period lets the pointer cut across other rows on its way into the flyout.
  const onPointerOver = (e: PointerEvent) => {
    // What was typed as a limit isn't lost by moving the pointer.
    if (!flyout() || flyout()?.kind === "limit") return;
    const target = e.target as Node;
    if (openRow()?.contains(target) || flyoutEl?.contains(target)) cancelClose();
    else closing ??= setTimeout(() => closeFlyout(false), 300);
  };
  onCleanup(cancelClose);

  const flyoutTypeAhead = createTypeAhead();
  let opening: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(opening));

  const onFlyoutKeyDown = (e: KeyboardEvent) => {
    const list = flyoutItems();
    const focused = document.activeElement as HTMLElement;
    const row = focused.closest(".style-row");
    const index = list.indexOf(row?.querySelector<HTMLElement>(".options-item") ?? focused);
    const typing = focused instanceof HTMLInputElement;
    if (e.key === "ArrowRight" && row) row.querySelector<HTMLElement>(".style-edit")?.focus();
    else if (e.key === "ArrowLeft" && focused.classList.contains("style-edit")) list[index]?.focus();
    else if (e.key === "Escape" || (e.key === "ArrowLeft" && !typing)) closeFlyout(true);
    else if (e.key === "ArrowDown") list[(index + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(index - 1 + list.length) % list.length]?.focus();
    else if (typing) return e.stopPropagation();
    else return void flyoutTypeAhead(e, list);
    e.preventDefault();
    e.stopPropagation();
  };

  const keepInView = (el: HTMLDivElement) => {
    flyoutEl = el;
    exitOnClose(el);
    // By its place in the layout, as it is still growing while it opens.
    const fit = () => {
      const over = root.getBoundingClientRect().top + el.offsetTop + el.offsetHeight - (innerHeight - 8);
      if (over > 0) el.style.top = `${el.offsetTop - over}px`;
    };
    queueMicrotask(fit);
    const resized = new ResizeObserver(fit);
    resized.observe(el);
    onCleanup(() => resized.disconnect());
  };

  const opensFlyout = (kind: Flyout) => ({
    ref: (el: HTMLButtonElement) => (rows[kind] = el),
    "aria-haspopup": true,
    get "aria-expanded"() {
      return flyout()?.kind === kind;
    },
    onPointerEnter: () => {
      clearTimeout(opening);
      if (kind !== "limit") opening = setTimeout(() => flyout()?.kind !== kind && openFlyout(kind, false), 200);
    },
    onPointerLeave: () => clearTimeout(opening),
    onClick: () => (flyout()?.kind === kind ? closeFlyout(false) : openFlyout(kind, true)),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "ArrowRight") return;
      e.preventDefault();
      e.stopPropagation();
      openFlyout(kind, true);
    },
  });

  // For the backup the default model goes by its own name, as "default" isn't one Claude Code knows there.
  const backups = () =>
    options()
      .filter((option) => !option.extra && !pickedModel(option))
      .map((option) => ({ value: option.alias ?? option.value, label: option.label }));
  const backup = () => props.extras?.options.fallbackModel ?? null;
  const pickBackup = (fallbackModel: string | null) => {
    props.extras?.onChange({ fallbackModel });
    closeFlyout(true);
  };

  props.onReady?.((row) => {
    if (!popover.open()) show();
    queueMicrotask(() => {
      rows[row]?.scrollIntoView({ block: "nearest" });
      openFlyout(row, true);
    });
  });

  const copy = async () => {
    await props.folder?.onCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const ModelRow = (rowProps: { option: ModelMenuOption }) => (
    <button
      type="button"
      class="options-item"
      aria-pressed={pickedModel(rowProps.option)}
      data-tip={rowProps.option.detail}
      onClick={() => props.onModel(valueOf(rowProps.option))}
    >
      <Show when={pickedModel(rowProps.option)} fallback={<span class="options-check" />}>
        <Check />
      </Show>
      <span class="options-name">
        {rowProps.option.label}
        <Show when={props.modelNote?.(rowProps.option.value)}>{(note) => <small>{note()}</small>}</Show>
      </span>
      <Show when={rowProps.option.isDefault && rowProps.option.alias}>
        <span class="options-tag">Default</span>
      </Show>
    </button>
  );

  return (
    <div
      class="session-options"
      ref={(el) => {
        root = el;
        popover.root(el);
      }}
      onPointerOver={onPointerOver}
    >
      <button
        type="button"
        class="options-trigger"
        classList={{ chosen: props.boxed && props.follow && !(props.follow.model.on && props.follow.effort.on) }}
        ref={popover.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open()}
        aria-label={`${about()}: ${label()}`}
        data-tip={popover.open() ? undefined : (ownChoice() ?? (label().length > 40 ? label() : undefined))}
        onClick={() => (popover.open() ? popover.close() : show())}
      >
        <Show when={props.extras?.options.fastMode && !props.extras.fastBlocked}>
          <BoltIcon />
        </Show>
        <span class="options-label">{label()}</span>
        <Show when={props.boxed}>
          <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
          </svg>
        </Show>
      </button>
      <popover.Panel class="model-panel" label={about()}>
        <Show when={props.models.length}>
          <div class="options-group" role="group" aria-label="Model">
            <p class="menu-label">Model</p>
            <Show when={props.follow}>
              {(follow) => (
                <SameAsProject
                  on={follow().model.on}
                  value={modelLabel(props.models, follow().model.value ?? "default")}
                  onPick={() => follow().model.onPick()}
                />
              )}
            </Show>
            <For each={mainModels()}>{(option) => <ModelRow option={option} />}</For>
            <Show when={extraModels().length}>
              <button
                type="button"
                class="options-item"
                classList={{ active: flyout()?.kind === "models" }}
                {...opensFlyout("models")}
              >
                <Show when={pickedExtra()} fallback={<span class="options-check" />}>
                  <Check />
                </Show>
                <span class="options-name">More models</span>
                <Show when={pickedExtra()}>{(picked) => <span class="options-tag">{picked().label}</span>}</Show>
                <Chevron />
              </button>
            </Show>
          </div>
        </Show>

        <Show when={efforts().length}>
          <div class="options-group" role="group" aria-label="Effort">
            <p class="menu-label options-label-row">
              Effort
              <Show when={pickedEffort()}>{(picked) => <span>{SHORT_EFFORT[picked().level]}</span>}</Show>
            </p>
            <Show when={props.follow}>
              {(follow) => (
                <SameAsProject
                  on={follow().effort.on}
                  value={projectEffort() ? SHORT_EFFORT[projectEffort()!.level] : ""}
                  onPick={() => follow().effort.onPick()}
                />
              )}
            </Show>
            <div class="options-segments">
              <For each={efforts()}>
                {(option) => (
                  <button
                    type="button"
                    aria-pressed={!props.follow?.effort.on && option.level === pickedEffort()?.level}
                    data-tip={option.isDefault ? `${option.detail} · Default` : option.detail}
                    onClick={() => props.onEffort(props.follow ? option.level : option.value)}
                  >
                    {SHORT_EFFORT[option.level]}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.style}>
          {(style) => (
            <div class="options-group" role="group" aria-label="Style">
              <button
                type="button"
                class="options-item extra-choice"
                classList={{ active: flyout()?.kind === "style" }}
                {...opensFlyout("style")}
              >
                <span class="options-name two-lines">
                  Style
                  <small>{style().later ? "From your next message" : "How Claude writes"}</small>
                </span>
                <span class="options-tag style-tag">{styleLabel(style().name)}</span>
                <Chevron />
              </button>
            </div>
          )}
        </Show>

        <Show when={props.extras}>
          {(extras) => (
            <>
              <div class="options-group" role="group" aria-label="Speed and backup">
                <FastRow extras={extras()} />
                <button
                  type="button"
                  class="options-item extra-choice"
                  classList={{ active: flyout()?.kind === "backup" }}
                  {...opensFlyout("backup")}
                >
                  <span class="options-name two-lines">
                    If it's too busy
                    <small>Use another model instead</small>
                  </span>
                  <span class="options-tag">{backup() ? modelLabel(props.models, backup()!) : "Don't switch"}</span>
                  <Chevron />
                </button>
              </div>
              <div class="options-group" role="group" aria-label="Spending">
                <Show when={extras().options.limit !== null}>
                  <SpentRow extras={extras()} />
                </Show>
                <button
                  type="button"
                  class="options-item extra-choice"
                  classList={{ active: flyout()?.kind === "limit" }}
                  {...opensFlyout("limit")}
                >
                  <span class="options-name">Spending limit</span>
                  <span class="options-tag">
                    {extras().options.limit === null ? "No limit" : shortAmount(extras().options.limit!)}
                  </span>
                  <Chevron />
                </button>
              </div>
            </>
          )}
        </Show>

        <Show when={props.account}>
          {(account) => (
            <div class="options-group" role="group" aria-label="Claude account">
              <button
                type="button"
                class="options-item extra-choice"
                classList={{ active: flyout()?.kind === "account" }}
                disabled={account().busy}
                {...opensFlyout("account")}
              >
                <span class="options-name two-lines">
                  Claude account
                  <small>{account().busy ? "Can change once Claude is done" : "For the next message on"}</small>
                </span>
                <span class="options-tag style-tag">
                  {account().all.find(({ id }) => id === account().current)?.label}
                </span>
                <Chevron />
              </button>
            </div>
          )}
        </Show>

        <Show when={props.folder}>
          {(folder) => (
            <div class="options-group options-foot" role="group" aria-label="Folder">
              <span class="options-path" data-tip-cut data-tip={folder().path}>
                {baseName(folder().path)}
              </span>
              <button type="button" class="options-link" onClick={() => folder().onReveal()}>
                Reveal
              </button>
              <button type="button" class="options-link" onClick={() => void copy()}>
                {copied() ? "Copied" : "Copy path"}
              </button>
            </div>
          )}
        </Show>

        <Show when={props.usage}>
          {(usage) => (
            <details class="options-group options-usage">
              <summary>
                <span>This session · {usageSummary(usage())}</span>
                <Chevron />
              </summary>
              <UsageDetails usage={usage()} models={props.models} />
            </details>
          )}
        </Show>
      </popover.Panel>
      <Show when={popover.open() && flyout()?.kind} keyed>
        {(kind) => (
          <Show when={flyout()}>
            {(place) => (
              <div
                class="menu options-panel options-flyout"
                classList={{ right: place().side === "right", "style-flyout": kind === "style" }}
                style={{ top: `${place().top}px`, left: `${place().left}px`, width: `${FLYOUT_WIDTH[kind]}px` }}
                role="group"
                aria-label={FLYOUT_LABEL[kind]}
                ref={keepInView}
                onKeyDown={onFlyoutKeyDown}
              >
                <Switch>
                  <Match when={kind === "models"}>
                    <For each={extraModels()}>{(option) => <ModelRow option={option} />}</For>
                  </Match>
                  <Match when={kind === "backup"}>
                    <For each={[{ value: null, label: "Don't switch" }, ...backups()]}>
                      {(option) => (
                        <button
                          type="button"
                          class="options-item"
                          aria-pressed={option.value === backup()}
                          onClick={() => pickBackup(option.value)}
                        >
                          <Show when={option.value === backup()} fallback={<span class="options-check" />}>
                            <Check />
                          </Show>
                          <span class="options-name">{option.label}</span>
                        </button>
                      )}
                    </For>
                  </Match>
                  <Match when={kind === "style" && props.style}>
                    {(style) => <StyleMenu choice={style()} onDone={() => closeFlyout(true)} />}
                  </Match>
                  <Match when={kind === "account" && props.account}>
                    {(account) => (
                      <For each={account().all}>
                        {({ id, label, detail }) => (
                          <button
                            type="button"
                            class="options-item"
                            aria-pressed={id === account().current}
                            onClick={() => {
                              popover.close(true);
                              if (id !== account().current) account().onPick(id);
                            }}
                          >
                            <Show when={id === account().current} fallback={<span class="options-check" />}>
                              <Check />
                            </Show>
                            <span class="options-stack">
                              <span>{label}</span>
                              <small>{detail}</small>
                            </span>
                          </button>
                        )}
                      </For>
                    )}
                  </Match>
                  <Match when={kind === "limit" && props.extras}>
                    {(extras) => <LimitPanel extras={extras()} onDone={() => closeFlyout(true)} />}
                  </Match>
                </Switch>
              </div>
            )}
          </Show>
        )}
      </Show>
    </div>
  );
}
