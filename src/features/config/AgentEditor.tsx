import { createEffect, createMemo, createSignal, on, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { Segmented } from "../../ui/Segmented";
import { Switch } from "../../ui/SettingRow";
import { Strip } from "../../ui/Strip";
import { AgentForm } from "./AgentForm";
import { agentNameProblem, beatenBy, ruleName, type Agent } from "./agents";
import { agentStore as store } from "./agentStore";
import { createEditing, EditingFoot, EditingStrips, fileActions, MoreMenu } from "./Editing";
import { JustAdded } from "./JustAdded";
import { readValue } from "./skills";

export function AgentEditor(props: { agent: Agent }) {
  const [view, setView] = createSignal<"form" | "text">("form");
  const path = createMemo(() => props.agent.path);
  const isNew = () => !store.exists(path());
  const readOnly = () => props.agent.origin === "plugin";
  const problem = () => {
    const draft = editing.draft();
    if (!draft) return null;
    const name = readValue(draft.text, "name") ?? "";
    const unchanged = draft.before !== null && name === (readValue(draft.before, "name") ?? "");
    return unchanged ? null : agentNameProblem(name);
  };
  const editing = createEditing({
    path,
    onDisk: () => (isNew() ? null : props.agent.text),
    save: store.save,
    problem,
  });
  createEffect(on(path, () => setView("form"), { defer: true }));

  const remove = async () => {
    const agent = props.agent;
    const sure = await askConfirm({
      title: `Remove ${agent.name}?`,
      body: "Its file goes to the Recycle Bin. To keep it but not use it, turn it off instead.",
      action: "Remove",
      danger: true,
    });
    if (sure) await editing.attempt(() => store.remove(agent));
  };

  return (
    <section class="config-detail" aria-label={props.agent.name} onKeyDown={editing.onKeyDown}>
      <header>
        <span class="config-title">
          <b>{props.agent.name}</b>
          <span class="config-mono">{path()}</span>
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
        <Show when={!isNew()}>
          <Switch
            label={`${props.agent.name} on`}
            checked={!store.isOff(ruleName(props.agent))}
            onChange={(on) => void editing.attempt(() => store.setOff(ruleName(props.agent), !on))}
          />
        </Show>
        <Show when={!isNew() && !readOnly()}>
          <MoreMenu label={props.agent.name} actions={fileActions(editing, () => void remove())} />
        </Show>
      </header>
      <div class="config-strips">
        <EditingStrips editing={editing} />
        <JustAdded
          key={path()}
          name={props.agent.name}
          undo={() => void editing.attempt(() => store.remove(props.agent))}
        />
        <Show when={beatenBy(props.agent, store.listed())}>
          {(other) => <Strip title="Another with this name is used here" body={other().path} />}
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
          <Show when={path()} keyed>
            <AgentForm editing={editing} name={props.agent.name} problem={problem()} readOnly={readOnly()} />
          </Show>
        </Show>
      </div>
      <Show
        when={!readOnly()}
        fallback={
          <footer class="config-foot">
            <span>Comes with {props.agent.plugin}, so it can't be changed here.</span>
          </footer>
        }
      >
        <EditingFoot editing={editing} />
      </Show>
    </section>
  );
}
