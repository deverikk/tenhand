import { createSignal, createUniqueId, For, Show, type JSX } from "solid-js";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { Switch } from "../../ui/SettingRow";
import {
  accessOf,
  modelLabel,
  neverAsks,
  setAccess,
  setSteps,
  STEP_LIMITS,
  toggleTools,
  TOOL_GROUPS,
  toolsText,
  type Access,
} from "./agents";
import { ChipList } from "./ChipList";
import type { Editing } from "./Editing";
import { readList, readValue, setList, setValue, splitSkill, withBody } from "./skills";

const SAME = "";
const ACCESS: { value: Access; label: string }[] = [
  { value: "read", label: "Read only" },
  { value: "edit", label: "Can edit" },
  { value: "all", label: "Everything" },
  { value: "some", label: "Choose…" },
];
const EFFORTS = [
  { value: SAME, label: "Same as the session" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" },
];
const PERMISSIONS = [
  { value: SAME, label: "Same as the session" },
  { value: "default", label: "Ask first" },
  { value: "acceptEdits", label: "Accept edits" },
  { value: "plan", label: "Plan only" },
  { value: "dontAsk", label: "Only what's allowed", detail: "Refuses the rest" },
  { value: "bypassPermissions", label: "Never ask" },
];

/** Keeps a value that isn't in the list, so opening the menu doesn't lose it. */
const withValue = (options: SelectOption<string>[], value: string): SelectOption<string>[] =>
  options.some((option) => option.value === value) ? options : [...options, { value, label: value }];

export function AgentForm(props: { editing: Editing; name: string; problem: string | null; readOnly: boolean }) {
  const id = createUniqueId();
  const text = () => props.editing.text();
  const value = (key: string) => readValue(text(), key) ?? SAME;
  const write = (key: string, next: string) => props.editing.write(setValue(text(), key, next || null));
  const [choosing, setChoosing] = createSignal(false);
  const [more, setMore] = createSignal(false);
  const access = () => (choosing() ? "some" : accessOf(text()));
  const tools = () => readList(text(), "tools");
  const otherTools = () => tools().filter((tool) => !TOOL_GROUPS.some((group) => group.tools.includes(tool)));
  const groups = () => [...TOOL_GROUPS, ...otherTools().map((tool) => ({ label: tool, tools: [tool] }))];
  const skills = () => readList(text(), "skills");
  const model = () => (value("model") === "inherit" ? SAME : value("model"));
  const models = () =>
    withValue(
      [SAME, "opus", "sonnet", "haiku", "fable"].map((one) => ({ value: one, label: modelLabel(one) })),
      model(),
    );

  const Choice = (about: { label: string; note: string; key: string; options: SelectOption<string>[] }) => (
    <SettingLine shown={more() || value(about.key) !== SAME} label={about.label} note={about.note}>
      <SelectMenu
        below
        label={about.label}
        value={value(about.key)}
        text={withValue(about.options, value(about.key)).find((option) => option.value === value(about.key))!.label}
        options={withValue(about.options, value(about.key))}
        onSelect={(next) => write(about.key, next)}
      />
    </SettingLine>
  );

  return (
    <fieldset class="config-form" disabled={props.readOnly}>
      <div class="config-pair">
        <div class="config-field">
          <label class="config-label" for={`${id}-name`}>
            Name
          </label>
          <input
            id={`${id}-name`}
            class="config-input mono"
            spellcheck={false}
            aria-invalid={!!props.problem}
            aria-describedby={`${id}-name-hint`}
            value={readValue(text(), "name") ?? props.name}
            onInput={(e) => props.editing.write(setValue(text(), "name", e.currentTarget.value))}
          />
          <span class="config-hint" classList={{ bad: !!props.problem }} id={`${id}-name-hint`}>
            {props.problem}
          </span>
        </div>
        <div class="config-field">
          <span class="config-label">Model</span>
          <SelectMenu
            below
            label="Model"
            value={model()}
            text={modelLabel(model())}
            options={models()}
            onSelect={(next) => write("model", next)}
          />
        </div>
      </div>
      <div class="config-field">
        <label class="config-label" for={`${id}-when`}>
          When to use it
        </label>
        <textarea
          id={`${id}-when`}
          class="config-input area"
          rows={2}
          placeholder="Use after…"
          value={value("description")}
          onInput={(e) => write("description", e.currentTarget.value)}
        />
        <span class="config-hint" classList={{ bad: !value("description") }}>
          {value("description")
            ? "Claude reads this to decide when to hand work over."
            : "Claude Code leaves out a subagent that doesn't say this."}
        </span>
      </div>
      <div class="config-field" role="radiogroup" aria-label="What it may do">
        <span class="config-label">What it may do</span>
        <div class="config-pair four">
          <For each={ACCESS}>
            {(choice) => (
              <label class="config-pick">
                <input
                  type="radio"
                  name={`${id}-access`}
                  checked={access() === choice.value}
                  onChange={() => {
                    setChoosing(choice.value === "some");
                    props.editing.write(setAccess(text(), choice.value));
                  }}
                />
                <span>{choice.label}</span>
              </label>
            )}
          </For>
        </div>
        <Show when={access() === "some" && tools().length}>
          <div class="config-checks">
            <For each={groups()}>
              {(group) => {
                const on = () => group.tools.some((tool) => tools().includes(tool));
                const last = () => on() && tools().every((tool) => group.tools.includes(tool));
                return (
                  <label data-tip={last() ? "It needs at least one" : undefined}>
                    <input
                      type="checkbox"
                      checked={on()}
                      disabled={last()}
                      onChange={(e) => props.editing.write(toggleTools(text(), group.tools, e.currentTarget.checked))}
                    />
                    <span>{group.label}</span>
                    <span class="config-mono">{group.label === group.tools[0] ? "" : group.tools.join(", ")}</span>
                  </label>
                );
              }}
            </For>
          </div>
        </Show>
        <span class="config-hint">{toolsText(text())}</span>
        <Show when={neverAsks(text())}>
          <span class="config-hint bad">It also never asks for permission. Your Never rules still apply.</span>
        </Show>
      </div>
      <div class="config-field">
        <label class="config-label" for={`${id}-body`}>
          Instructions
        </label>
        <textarea
          id={`${id}-body`}
          class="config-text grow"
          spellcheck={false}
          value={splitSkill(text()).body}
          onInput={(e) => props.editing.write(withBody(text(), e.currentTarget.value))}
        />
      </div>
      <div class="config-more">
        <button type="button" class="strip-button quiet" aria-expanded={more()} onClick={() => setMore(!more())}>
          {more() ? "Less" : "More"}
        </button>
        <Choice label="Effort" note="How long it thinks" key="effort" options={EFFORTS} />
        <Choice label="Permissions" note="What it does before it acts" key="permissionMode" options={PERMISSIONS} />
        <SettingLine shown={more() || value("maxTurns") !== SAME} label="Stops after" note="Even if it isn't finished">
          <SelectMenu
            below
            label="Stops after"
            value={value("maxTurns")}
            text={value("maxTurns") ? `${value("maxTurns")} steps` : "No limit"}
            options={withValue(
              [
                { value: SAME, label: "No limit" },
                ...STEP_LIMITS.map((steps) => ({ value: steps, label: `${steps} steps` })),
              ],
              value("maxTurns"),
            )}
            onSelect={(next) => props.editing.write(setSteps(text(), next || null))}
          />
        </SettingLine>
        <SettingLine
          shown={more() || value("isolation") === "worktree"}
          label="Own copy of the project"
          note="Works in a worktree"
        >
          <Switch
            label="Own copy of the project"
            checked={value("isolation") === "worktree"}
            onChange={(on) => write("isolation", on ? "worktree" : SAME)}
          />
        </SettingLine>
        <Show when={more() || skills().length}>
          <ChipList
            label="Skills it starts with"
            items={skills()}
            readOnly={props.readOnly}
            adds="A skill"
            placeholder="release-notes"
            onAdd={(skill) => props.editing.write(setList(text(), "skills", [...skills(), skill]))}
            onRemove={(skill) =>
              props.editing.write(
                setList(
                  text(),
                  "skills",
                  skills().filter((other) => other !== skill),
                ),
              )
            }
          />
        </Show>
      </div>
    </fieldset>
  );
}

function SettingLine(props: { shown: boolean; label: string; note: string; children: JSX.Element }) {
  return (
    <Show when={props.shown}>
      <div class="config-set">
        <span>
          {props.label}
          <span class="config-hint">{props.note}</span>
        </span>
        {props.children}
      </div>
    </Show>
  );
}
