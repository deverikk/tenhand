import { createEffect, createMemo, createSignal, on, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { Segmented } from "../../ui/Segmented";
import { BoltIcon, CheckIcon } from "./icons";
import { Switch } from "../../ui/SettingRow";
import { Strip } from "../../ui/Strip";
import { createEditing, EditingFoot, EditingStrips, fileActions, MoreMenu } from "./Editing";
import { SkillForm } from "./SkillForm";
import { createSource, SourcePanel, UpdateStrip } from "./SkillSource";
import { hiddenBy, nameProblem, newName, readValue, type Skill } from "./skills";
import { skillStore as store } from "./skillStore";
import { TrialPanel } from "./TrialPanel";
import { trialStore } from "./trialStore";

const filesText = (count: number) => (count === 1 ? "1 new file" : `${count} new files`);

export function SkillEditor(props: { skill: Skill }) {
  let nameField: HTMLInputElement | undefined;
  const [trying, setTrying] = createSignal(trialStore.trial()?.path === props.skill.path);
  const [view, setView] = createSignal<"form" | "text">("form");
  const path = createMemo(() => props.skill.path);
  const isNew = () => !store.exists(path());
  const readOnly = () => props.skill.origin === "plugin";
  const problem = () => {
    if (props.skill.command || readOnly()) return null;
    const draft = editing.draft();
    const name = draft && newName(draft.text, draft.before, props.skill.name);
    return name === undefined || name === null ? null : nameProblem(name);
  };
  const editing = createEditing({
    path,
    onDisk: () => (isNew() ? null : props.skill.text),
    save: store.save,
    problem,
  });
  createEffect(
    on(
      path,
      () => {
        setView("form");
        setTrying(trialStore.trial()?.path === path());
      },
      { defer: true },
    ),
  );
  const source = createSource(() => props.skill);
  const typedName = () => (props.skill.command ? null : readValue(editing.text(), "name")) || props.skill.name;
  const stopTrying = () => {
    if (trialStore.trial()?.path === path()) trialStore.close();
    setTrying(false);
  };

  const title = () => (props.skill.command ? `/${props.skill.name}` : props.skill.name);
  const remove = async () => {
    const skill = props.skill;
    const count = skill.files.length;
    const files = count ? ` and the ${count === 1 ? "file" : `${count} files`} with it` : "";
    const sure = await askConfirm({
      title: `Remove ${title()}?`,
      body: `Its text${files} ${count ? "go" : "goes"} to the Recycle Bin. To keep it but not use it, turn it off instead.`,
      action: "Remove",
      danger: true,
    });
    if (sure) await editing.attempt(() => store.remove(skill));
  };

  return (
    <section class="config-detail" aria-label={title()} onKeyDown={editing.onKeyDown}>
      <header>
        <span class="config-title">
          <b>{title()}</b>
          <span class="config-mono">{props.skill.command ? path() : path().replace(/[\\/]SKILL\.md$/, "")}</span>
        </span>
        <Segmented
          label="Show as"
          value={view()}
          options={[
            { value: "form", label: "Form" },
            { value: "text", label: "Text" },
          ]}
          onChange={setView}
        />
        <button
          type="button"
          class="strip-button config-try"
          aria-expanded={trying()}
          onClick={() => (trying() ? stopTrying() : setTrying(true))}
        >
          <BoltIcon />
          Try it
        </button>
        <Show when={!isNew() && !readOnly()}>
          <Switch
            label={`${title()} on`}
            checked={props.skill.listing !== "off"}
            onChange={(on) => void editing.attempt(() => store.setListing(props.skill.name, on ? null : "off"))}
          />
          <MoreMenu label={title()} actions={fileActions(editing, () => void remove())} />
        </Show>
      </header>

      <div class="config-work">
        <div class="config-main">
          <div class="config-strips">
            <EditingStrips editing={editing} />
            <Show when={store.fresh()?.path === path() && store.fresh()}>
              {(added) => (
                <Strip
                  icon={<CheckIcon />}
                  title={
                    added().everywhere ? `${title()} is ready to use` : `${filesText(added().files)} in the project`
                  }
                  body={
                    added().everywhere
                      ? "Claude can open it in new sessions."
                      : "Claude can open it in new sessions. Others get it once you commit."
                  }
                  onDismiss={store.clearFresh}
                >
                  <button
                    type="button"
                    class="strip-button quiet"
                    onClick={() => void editing.attempt(() => store.remove(props.skill))}
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    class="strip-button"
                    onClick={() => {
                      store.clearFresh();
                      setTrying(true);
                    }}
                  >
                    Try it
                  </button>
                </Strip>
              )}
            </Show>
            <UpdateStrip source={source} name={props.skill.name} />
            <Show when={hiddenBy(props.skill, store.listed())}>
              <Strip title="Yours is used here" body="The project's has the same name.">
                <button
                  type="button"
                  class="strip-button"
                  onClick={() => {
                    setView("form");
                    nameField?.focus();
                    nameField?.select();
                  }}
                >
                  Rename…
                </button>
              </Strip>
            </Show>
            <Show when={problem() && view() === "text"}>
              <Strip failed title="The name needs a change" body={problem()!} />
            </Show>
          </div>

          <div class="config-body" classList={{ "as-text": view() === "text" }}>
            <Show
              when={view() === "form"}
              fallback={
                <textarea
                  class="config-text"
                  aria-label="Text of the file"
                  spellcheck={false}
                  readOnly={readOnly()}
                  value={editing.text()}
                  onInput={(e) => editing.write(e.currentTarget.value)}
                />
              }
            >
              <SkillForm
                skill={props.skill}
                editing={editing}
                problem={problem()}
                nameField={(input) => (nameField = input)}
              />
              <SourcePanel source={source} editing={editing} />
            </Show>
          </div>
          <Show
            when={!readOnly()}
            fallback={
              <footer class="config-foot">
                <span>Comes with {props.skill.plugin}, so it can't be changed here.</span>
              </footer>
            }
          >
            <EditingFoot editing={editing} />
          </Show>
        </div>
        <Show when={trying()}>
          <Show when={path()} keyed>
            <TrialPanel skill={props.skill} name={typedName()} text={editing.text()} onClose={stopTrying} />
          </Show>
        </Show>
      </div>
    </section>
  );
}
