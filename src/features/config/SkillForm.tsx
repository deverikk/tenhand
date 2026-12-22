import { createSignal, createUniqueId, For, Show } from "solid-js";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { tokensText } from "../session/context";
import { openFile, type Editing } from "./Editing";
import { CrossIcon, FileIcon } from "./icons";
import {
  nameProblem,
  readList,
  readValue,
  setList,
  setValue,
  setWhoStarts,
  splitSkill,
  typedAs,
  whoStarts,
  withBody,
  type Skill,
  type Starter,
} from "./skills";
import { skillStore as store } from "./skillStore";

const STARTERS: (SelectOption<Starter> & { hint: string })[] = [
  { value: "both", label: "Claude and you", detail: "When it fits, or by name", hint: "Claude picks it when it fits" },
  { value: "you", label: "Only you", detail: "When you type its name", hint: "Claude never starts it" },
  { value: "claude", label: "Only Claude", detail: "Not in the / menu", hint: "You can't start it by name" },
];

const shownTool = (tool: string) => /^Bash\((.+)\)$/.exec(tool)?.[1] ?? tool;
const isToolName = (typed: string) => /^(mcp__|[A-Z])/.test(typed);

function AllowedTools(props: { editing: Editing; readOnly: boolean }) {
  const [adding, setAdding] = createSignal(false);
  const tools = () => readList(props.editing.text(), "allowed-tools");
  const change = (next: string[]) => props.editing.write(setList(props.editing.text(), "allowed-tools", next));
  const add = (typed: string) => {
    const tool = typed.trim();
    if (tool) change([...tools(), isToolName(tool) ? tool : `Bash(${tool})`]);
    setAdding(false);
  };

  return (
    <div class="config-field" role="group" aria-label="May use without asking">
      <span class="config-label">May use without asking</span>
      <div class="config-tools">
        <For each={tools()}>
          {(tool) => (
            <span class="config-tool">
              {shownTool(tool)}
              <Show when={!props.readOnly}>
                <button
                  type="button"
                  aria-label={`Ask before ${shownTool(tool)}`}
                  onClick={() => change(tools().filter((other) => other !== tool))}
                >
                  <CrossIcon />
                </button>
              </Show>
            </span>
          )}
        </For>
        <Show when={!props.readOnly} fallback={<Show when={!tools().length}>Nothing extra</Show>}>
          <Show
            when={adding()}
            fallback={
              <button type="button" class="strip-button quiet" onClick={() => setAdding(true)}>
                Add
              </button>
            }
          >
            <input
              class="config-input small"
              aria-label="A command or tool"
              placeholder="git log *"
              ref={(input) => queueMicrotask(() => input.focus())}
              onBlur={(e) => add(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add(e.currentTarget.value);
                else if (e.key === "Escape") setAdding(false);
              }}
            />
          </Show>
        </Show>
      </div>
    </div>
  );
}

export function SkillForm(props: {
  skill: Skill;
  editing: Editing;
  problem: string | null;
  nameField(input: HTMLInputElement): void;
}) {
  const id = createUniqueId();
  const text = () => props.editing.text();
  const readOnly = () => props.skill.origin === "plugin";
  const name = () => (props.skill.command ? null : readValue(text(), "name")) ?? props.skill.name;
  const typed = () => typedAs({ name: readOnly() ? props.skill.name : name(), plugin: props.skill.plugin });
  const off = () => props.skill.listing === "off";
  const who = () => STARTERS.find(({ value }) => value === whoStarts(text(), props.skill.listing))!;
  const listing = (next: string | null) => void props.editing.attempt(() => store.setListing(props.skill.name, next));

  const nameHint = () => {
    if (props.problem) return props.problem;
    if (!off() && who().value === "claude") return "Only Claude starts it";
    return nameProblem(name()) && !readOnly() ? "" : `You type ${typed()}`;
  };

  return (
    <fieldset class="config-form" disabled={readOnly()}>
      <div class="config-pair">
        <div class="config-field">
          <label class="config-label" for={`${id}-name`}>
            Name
          </label>
          <input
            id={`${id}-name`}
            class="config-input mono"
            spellcheck={false}
            readOnly={props.skill.command}
            aria-invalid={!!props.problem}
            aria-describedby={`${id}-name-hint`}
            ref={props.nameField}
            value={name()}
            onInput={(e) => props.editing.write(setValue(text(), "name", e.currentTarget.value))}
          />
          <span class="config-hint" classList={{ bad: !!props.problem }} id={`${id}-name-hint`}>
            {nameHint()}
          </span>
        </div>
        <div class="config-field">
          <span class="config-label">Who can start it</span>
          <SelectMenu
            below
            label="Who can start it"
            value={off() ? "off" : who().value}
            text={off() ? "Off" : who().label}
            options={STARTERS}
            action={off() || !props.editing.onDisk() ? undefined : { label: "Off", run: () => listing("off") }}
            onSelect={(next) => {
              if (props.skill.listing !== "on") listing(null);
              props.editing.write(setWhoStarts(text(), next));
            }}
          />
          <span class="config-hint">{off() ? "Nobody, until you turn it on" : who().hint}</span>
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
          placeholder="Use when…"
          value={readValue(text(), "description") ?? ""}
          onInput={(e) => props.editing.write(setValue(text(), "description", e.currentTarget.value || null))}
        />
        <span class="config-hint">
          {readValue(text(), "description")
            ? "This is all Claude sees until it opens the skill, so say when, not only what."
            : "Without this, Claude has to guess from the first lines."}
        </span>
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
      <div class="config-pair">
        <AllowedTools editing={props.editing} readOnly={readOnly()} />
        <Show when={props.skill.files.length}>
          <div class="config-field">
            <span class="config-label">Files in this skill</span>
            <div class="config-files">
              <For each={props.skill.files}>
                {(file) => (
                  <a
                    href="#"
                    data-tip={file.path}
                    onClick={(e) => {
                      e.preventDefault();
                      void props.editing.attempt(() => openFile(file.path));
                    }}
                  >
                    <FileIcon />
                    <span>{file.name}</span>
                    <span class="config-item-size">{tokensText(Math.ceil(file.size / 4))}, read when needed</span>
                  </a>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </fieldset>
  );
}
