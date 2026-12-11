import { createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import { defaultEffort, effortMenuOptions, type EffortChoice } from "./effort";
import { MODE_OPTIONS, modeLabel } from "./modes";
import { modelLabel, modelMenuOptions, type ModelMenuOption } from "./models";
import { baseName } from "./paths";
import type { EffortLevel, ModelOption, PermissionMode, SessionMode } from "./protocol";
import { UsageDetails, usageSummary } from "./UsageMeter";
import type { SessionUsage } from "./usage";
import { exitOnClose } from "../../ui/motion";
import "../../ui/Menu.css";
import "./SessionOptions.css";

const SHORT_EFFORT: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
  max: "Max",
};

function createPopover() {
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

  const onKeyDown = (e: KeyboardEvent) => {
    const list = buttons();
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") close(true);
    else if (e.key === "ArrowDown") list[(index + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(index - 1 + list.length) % list.length]?.focus();
    else return;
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

export function PermissionMenu(props: { mode: PermissionMode; onMode(mode: SessionMode): void }) {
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
        title={changed() ? undefined : `Permissions: ${modeLabel(props.mode)}`}
        onClick={popover.toggle}
      >
        <Shield />
        <Show when={changed()}>{modeLabel(props.mode)}</Show>
      </button>
      <popover.Panel class="permission-panel" label="Permissions">
        <p class="menu-label">Permissions for this session</p>
        <For each={MODE_OPTIONS}>
          {(option) => (
            <button
              type="button"
              class="options-item"
              aria-pressed={option.mode === props.mode}
              onClick={() => {
                props.onMode(option.mode);
                popover.close(true);
              }}
            >
              <Show when={option.mode === props.mode} fallback={<span class="options-check" />}>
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
  folder?: { path: string; onReveal(): void; onCopy(): Promise<void> };
  usage?: SessionUsage | null;
  onModel(model: string): void;
  onEffort(effort: EffortChoice): void;
}) {
  const popover = createPopover();
  const [moreModels, setMoreModels] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  const options = () => modelMenuOptions(props.models);
  const mainModels = () => options().filter((option) => !option.extra);
  const extraModels = () => options().filter((option) => option.extra);
  const fallbackEffort = () => defaultEffort(props.models, props.model);
  const efforts = () => (props.levels.length ? effortMenuOptions(props.levels, fallbackEffort()) : []);
  const pickedModel = (option: ModelMenuOption) => option.value === props.model || option.alias === props.model;
  const pickedEffort = () => efforts().find((option) => option.value === props.effort || option.level === props.effort);
  const label = () => {
    const name = props.models.length ? modelLabel(props.models, props.model) : "Options";
    return props.effort === "default" ? name : `${name} · ${SHORT_EFFORT[props.effort]}`;
  };

  const show = () => {
    setMoreModels(extraModels().some((option) => option.value === props.model));
    popover.show();
  };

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
      title={rowProps.option.detail}
      onClick={() => props.onModel(rowProps.option.value)}
    >
      <Show when={pickedModel(rowProps.option)} fallback={<span class="options-check" />}>
        <Check />
      </Show>
      <span class="options-name">{rowProps.option.label}</span>
      <Show when={rowProps.option.isDefault && rowProps.option.alias}>
        <span class="options-tag">Default</span>
      </Show>
    </button>
  );

  return (
    <div class="session-options" ref={popover.root}>
      <button
        type="button"
        class="options-trigger"
        ref={popover.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open()}
        aria-label={`Model and effort: ${label()}`}
        onClick={() => (popover.open() ? popover.close() : show())}
      >
        {label()}
      </button>
      <popover.Panel class="model-panel" label="Model and effort">
        <Show when={props.models.length}>
          <div class="options-group" role="group" aria-label="Model">
            <p class="menu-label">Model</p>
            <For each={mainModels()}>{(option) => <ModelRow option={option} />}</For>
            <Show when={extraModels().length}>
              <Show
                when={moreModels()}
                fallback={
                  <button type="button" class="options-item" onClick={() => setMoreModels(true)}>
                    <span class="options-check" />
                    <span class="options-name">More models</span>
                    <Chevron />
                  </button>
                }
              >
                <For each={extraModels()}>{(option) => <ModelRow option={option} />}</For>
              </Show>
            </Show>
          </div>
        </Show>

        <Show when={efforts().length}>
          <div class="options-group" role="group" aria-label="Effort">
            <p class="menu-label options-label-row">
              Effort
              <span>
                {pickedEffort()?.level ? SHORT_EFFORT[pickedEffort()!.level!] : (pickedEffort()?.label ?? "")}
              </span>
            </p>
            <div class="options-segments">
              <For each={efforts()}>
                {(option) => (
                  <button
                    type="button"
                    aria-pressed={option === pickedEffort()}
                    title={option.level && option.isDefault ? `${option.detail} · Default` : option.detail}
                    onClick={() => props.onEffort(option.value)}
                  >
                    {option.level ? SHORT_EFFORT[option.level] : "Default"}
                    <Show when={option.level && option.isDefault}>
                      <i aria-hidden="true" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.folder}>
          {(folder) => (
            <div class="options-group options-foot" role="group" aria-label="Folder">
              <span class="options-path" title={folder().path}>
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
    </div>
  );
}
