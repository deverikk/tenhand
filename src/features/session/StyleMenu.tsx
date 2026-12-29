import { For, Show } from "solid-js";
import { styleLabel, styleOrigin, type OutputStyle } from "./outputStyles";
import "./StyleMenu.css";

export interface StyleChoice {
  /** The one that counts now. */
  name: string;
  all: OutputStyle[];
  /** Claude still works in the style from before. */
  later: boolean;
  /** Offers to follow the project's choice, for work that starts later. */
  follow?: { on: boolean; name: string; onPick(): void };
  onOpen(): void;
  onPick(name: string): void;
  onEdit(path: string): void;
  onMake(): void;
}

const Tick = (props: { on: boolean }) => (
  <span class="options-check" aria-hidden="true">
    <Show when={props.on}>
      <svg viewBox="0 0 16 16" width="14" height="14">
        <path d="M3.5 8.5l3 3 6-6.5" />
      </svg>
    </Show>
  </span>
);

export function StyleMenu(props: { choice: StyleChoice; onDone(): void }) {
  const builtIn = () => props.choice.all.filter((style) => style.origin === "builtIn");
  const added = () => props.choice.all.filter((style) => style.origin !== "builtIn");

  const Row = (row: { style: OutputStyle }) => {
    const on = () => !props.choice.follow?.on && row.style.name === props.choice.name;
    return (
      <div class="style-row">
        <button
          type="button"
          class="options-item"
          aria-pressed={on()}
          onClick={() => {
            props.choice.onPick(row.style.name);
            props.onDone();
          }}
        >
          <Tick on={on()} />
          <span class="options-stack">
            <span class="style-name">
              {styleLabel(row.style.name)}
              <Show when={styleOrigin(row.style)}>{(origin) => <span class="options-tag">{origin()}</span>}</Show>
            </span>
            <Show when={row.style.description}>
              <small>{row.style.description}</small>
            </Show>
          </span>
        </button>
        <Show when={row.style.origin === "project" || row.style.origin === "yours"}>
          <button
            type="button"
            class="options-link style-edit"
            aria-label={`Edit ${styleLabel(row.style.name)}`}
            onClick={() => props.choice.onEdit(row.style.path!)}
          >
            Edit
          </button>
        </Show>
      </div>
    );
  };

  return (
    <>
      <div class="style-list">
        <Show when={props.choice.follow}>
          {(follow) => (
            <div class="style-follow">
              <button
                type="button"
                class="options-item"
                aria-pressed={follow().on}
                onClick={() => {
                  follow().onPick();
                  props.onDone();
                }}
              >
                <Tick on={follow().on} />
                <span class="options-stack">
                  <span>Same as the project</span>
                  <small>{styleLabel(follow().name)}</small>
                </span>
              </button>
            </div>
          )}
        </Show>
        <For each={builtIn()}>{(style) => <Row style={style} />}</For>
        <Show when={added().length}>
          <p class="menu-label">Added</p>
          <For each={added()}>{(style) => <Row style={style} />}</For>
        </Show>
      </div>
      <div class="style-foot">
        <button
          type="button"
          class="options-item"
          onClick={() => {
            props.onDone();
            props.choice.onMake();
          }}
        >
          <span class="options-check" />
          <span class="options-name">Make your own…</span>
        </button>
      </div>
    </>
  );
}
