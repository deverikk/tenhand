import { invoke } from "@tauri-apps/api/core";
import { createResource, createSignal, Show } from "solid-js";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { matchesQuery } from "../../ui/SettingRow";
import { EDITOR_KEYWORDS, editorName, programName } from "./editor";
import { ProgramDialog } from "./ProgramDialog";
import { editorSettings } from "./settings";
import "./EditorRow.css";

const LABEL = "Open files in";
const AT_LINE = "At the line";

export function EditorRow(props: { query: string }) {
  const [adding, setAdding] = createSignal(false);
  const [found, { refetch }] = createResource(() =>
    invoke<{ id: string; name: string }[]>("list_editors").catch((error) => {
      console.error("[editor] could not look for editors", error);
      return null;
    }),
  );
  const settings = editorSettings.value;
  const editor = () => settings().editor;
  const value = () => {
    const chosen = editor();
    return chosen.kind === "known" ? chosen.id : chosen.kind;
  };
  const [programs] = createResource(
    () => settings().custom?.program,
    (program) => invoke<boolean>("program_exists", { program }).catch(() => true),
  );
  const missing = () => {
    const chosen = editor();
    if (chosen.kind === "known") return !!found.latest && !found.latest.some((other) => other.id === chosen.id);
    return chosen.kind === "custom" && programs.latest === false;
  };
  const options = (): SelectOption<string>[] => {
    const custom = settings().custom;
    return [
      { value: "default", label: "Windows default app", note: "File only" },
      ...(found.latest ?? []).map(({ id, name }) => ({ value: id, label: name, note: AT_LINE })),
      ...(custom ? [{ value: "custom", label: programName(custom.program), note: "Your program" }] : []),
    ];
  };
  const choose = (picked: string) => {
    const custom = settings().custom;
    const known = found.latest?.find((other) => other.id === picked);
    if (known) editorSettings.update({ editor: { kind: "known", ...known } });
    else if (picked === "custom" && custom) editorSettings.update({ editor: { kind: "custom", ...custom } });
    else editorSettings.update({ editor: { kind: "default" } });
  };
  const hint = () => {
    const chosen = editor();
    if (chosen.kind === "default") return "Uses the app Windows has for each file type";
    if (chosen.kind === "custom" && !chosen.args.includes("{line}")) return "Opens at the top of the file";
    return "Opens at the line Claude named";
  };

  return (
    <Show when={matchesQuery(props.query, LABEL, "Files", ...EDITOR_KEYWORDS)}>
      <h2 class="settings-cap">Files</h2>
      <div class="setting-row">
        <span class="setting-text">
          <span class="setting-label">{LABEL}</span>
          <Show when={missing()} fallback={<span class="setting-description">{hint()}</span>}>
            <span class="setting-description editor-missing" role="status">
              Not found on this computer
            </span>
          </Show>
        </span>
        <span class="settings-select editor-select">
          <SelectMenu
            label={LABEL}
            value={value()}
            text={editorName(editor())}
            below
            options={options()}
            action={{ label: "Another program…", run: () => setAdding(true) }}
            onOpen={() => void refetch()}
            onSelect={choose}
          />
        </span>
      </div>
      <Show when={adding()}>
        <ProgramDialog
          start={settings().custom}
          onClose={() => setAdding(false)}
          onUse={(custom) => {
            editorSettings.update({ editor: { kind: "custom", ...custom }, custom });
            setAdding(false);
          }}
        />
      </Show>
    </Show>
  );
}
