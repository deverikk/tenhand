import { createResource, createSignal, For, onMount, Show } from "solid-js";
import type { FastModeDisabledReason, SessionOptions } from "./protocol";
import { Switch } from "../../ui/SettingRow";
import { amount, costNote, limitProblem, nearly, parseAmount, PRESETS, reached, shortAmount } from "./spending";
import { formatCost } from "./usage";
import "./ExtraOptions.css";

/** The settings under the models: fast replies, the backup model and the spending limit. */
export interface Extras {
  options: SessionOptions;
  spent: number;
  /** The plan that pays, null when its name isn't known and undefined without one. */
  plan?: string | null;
  /** Why the model or the account has no fast replies. */
  fastBlocked: string | null;
  /** The least and the most that recent sessions here cost. */
  usualCost(): Promise<[number, number] | null>;
  onChange(changes: Partial<SessionOptions>): void;
}

const BLOCKED: Partial<Record<FastModeDisabledReason, string>> = {
  free: "Not part of your plan",
  extra_usage_disabled: "Needs usage credits, which are off for your account",
  preference: "Turned off by your organization",
  not_first_party: "Not available with your sign-in",
  disabled_by_env: "Turned off on this computer",
  model_not_allowed: "Turned off by your organization",
};

export const fastBlocked = (model: { name: string; fast?: boolean } | null, reason?: FastModeDisabledReason) =>
  (reason && BLOCKED[reason]) || (model && !model.fast ? `${model.name} has no fast version` : null);

export const BoltIcon = () => (
  <svg class="bolt" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M9 1.8 3.8 9H8l-1 5.2L12.2 7H8z" />
  </svg>
);

export function FastRow(props: { extras: Extras }) {
  const on = () => props.extras.options.fastMode && !props.extras.fastBlocked;
  const cost = () => (props.extras.plan === undefined ? "Quicker, and costs more" : "Quicker, paid from usage credits");
  return (
    <div class="extra-row" classList={{ off: !!props.extras.fastBlocked }}>
      <span class="extra-text">
        <span>Fast replies</span>
        <small>{props.extras.fastBlocked ?? cost()}</small>
      </span>
      <fieldset disabled={!!props.extras.fastBlocked}>
        <Switch label="Fast replies" checked={on()} onChange={(fastMode) => props.extras.onChange({ fastMode })} />
      </fieldset>
    </div>
  );
}

export const spentText = ({ options, spent, plan }: Extras) =>
  `${plan === undefined ? "" : "About "}${spent ? amount(spent) : "$0"} of ${amount(options.limit ?? 0)}`;

export function SpentRow(props: { extras: Extras }) {
  const limit = () => props.extras.options.limit ?? 0;
  const part = () => Math.min(100, (props.extras.spent / limit()) * 100);
  return (
    <div class="spent-row">
      <span>
        This session
        <b>{spentText(props.extras)}</b>
      </span>
      <span
        class="spent-meter"
        classList={{
          near: nearly(limit(), props.extras.spent) || reached(limit(), props.extras.spent),
        }}
        role="meter"
        aria-label="Spent of this session's limit"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(part())}
      >
        <span style={{ width: `${part()}%` }} />
      </span>
    </div>
  );
}

export function LimitPanel(props: { extras: Extras; onDone(): void }) {
  const [text, setText] = createSignal(props.extras.options.limit?.toFixed(2) ?? "");
  const [problem, setProblem] = createSignal<string | null>(null);
  const [usual] = createResource(() => props.extras.usualCost().catch(() => null));
  let field!: HTMLInputElement;
  onMount(() => queueMicrotask(() => field.select()));

  const set = (limit: number | null) => {
    const wrong = limitProblem(limit, props.extras.spent);
    if (wrong) return setProblem(wrong);
    props.extras.onChange({ limit });
    props.onDone();
  };
  const range = () => {
    const found = usual();
    if (!found) return "";
    const [least, most] = found;
    return least === most
      ? ` Another session here used ${formatCost(least)}.`
      : ` The last sessions here used ${formatCost(least)} to ${formatCost(most)}.`;
  };

  return (
    <form
      class="limit-panel"
      onSubmit={(e) => {
        e.preventDefault();
        set(parseAmount(text()));
      }}
    >
      <label for="session-limit">Stop this session at</label>
      <div class="limit-field">
        <span aria-hidden="true">$</span>
        <input
          id="session-limit"
          ref={field}
          inputMode="decimal"
          autocomplete="off"
          placeholder="5.00"
          value={text()}
          aria-invalid={!!problem()}
          aria-describedby="session-limit-note"
          onInput={(e) => {
            setText(e.currentTarget.value);
            setProblem(null);
          }}
        />
        <button type="submit" class="strip-button primary">
          Set
        </button>
      </div>
      <p id="session-limit-note" classList={{ wrong: !!problem() }} role={problem() ? "alert" : undefined}>
        {problem() ?? `So far ${formatCost(props.extras.spent)}.${range()}`}
      </p>
      <div class="limit-presets">
        <For each={PRESETS}>
          {(usd) => (
            <button type="button" class="strip-button" onClick={() => set(usd)}>
              {shortAmount(usd)}
            </button>
          )}
        </For>
        <button
          type="button"
          class="strip-button"
          onClick={() => {
            props.extras.onChange({ limit: null });
            props.onDone();
          }}
        >
          No limit
        </button>
      </div>
      <Show when={costNote(props.extras.plan, props.extras.options.fastMode && !props.extras.fastBlocked)}>
        {(note) => <p>{note()}</p>}
      </Show>
    </form>
  );
}
