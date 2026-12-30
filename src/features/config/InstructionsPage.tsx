import { createEffect, createSignal, For, Match, on, Show, Switch } from "solid-js";
import { Dynamic } from "solid-js/web";
import { executeCommand } from "../../core";
import { configProject } from "./configProject";
import { InstructionEditor } from "./InstructionEditor";
import { EmptyState } from "../../ui/EmptyState";
import { SelectMenu } from "../../ui/SelectMenu";
import { Strip } from "../../ui/Strip";
import { projectFor, SessionMenu, type MenuAction } from "../session";
import { tokensText } from "../session/context";
import { baseName, relativePath, samePath } from "../session/paths";
import { BookIcon, FileIcon, FolderIcon, KeyIcon, LinkIcon, PlusIcon } from "./icons";
import { drafts } from "./drafts";
import { everySession, newPlaces, type InstructionFile, type NewPlace } from "./instructions";
import { instructionStore as store } from "./instructionStore";
import { keepFresh, moveInList } from "./pageHelpers";
import { withLines } from "./repeated";
import { SuggestLines } from "./SuggestLines";
import "./Config.css";

const iconOf = (file: InstructionFile) => {
  if (file.when === "folder" && file.kind === "project") return FolderIcon;
  if (file.kind === "import") return LinkIcon;
  if (file.kind === "private") return KeyIcon;
  if (file.kind === "memory") return BookIcon;
  return FileIcon;
};

function LookFrom() {
  const root = configProject.folder;
  const label = (folder: string) =>
    samePath(folder, root()) ? baseName(folder) : `${baseName(root())}\\${relativePath(folder, root())}`;
  const known = () => [root(), ...store.places()];
  const options = () =>
    [...known(), ...(known().includes(store.lookFrom()) ? [] : [store.lookFrom()])].map((folder) => ({
      value: folder,
      label: samePath(folder, root()) || store.places().includes(folder) ? label(folder) : folder,
    }));
  const choose = async () => {
    const folder = await executeCommand<string | null>("session.chooseFolder", { defaultPath: store.lookFrom() });
    if (folder) store.setLookFrom(folder);
  };

  return (
    <div class="config-look">
      <span>Look from</span>
      <SelectMenu
        below
        label="Look from"
        value={store.lookFrom()}
        text={options().find(({ value }) => value === store.lookFrom())?.label ?? ""}
        options={options()}
        action={{ label: "Another folder…", run: () => void choose() }}
        onSelect={store.setLookFrom}
      />
    </div>
  );
}

const places = () => {
  const project = projectFor(configProject.folder());
  return newPlaces(store.home(), project.path, project.name);
};

function begin({ path }: { path: string }) {
  if (!store.exists(path) && !drafts.get(path)) {
    drafts.write(
      path,
      `# ${path.startsWith(store.home()) ? "Every project" : baseName(configProject.folder())}\n\n`,
      null,
    );
  }
  store.select(path);
}

function addLines(place: NewPlace, lines: string[]) {
  begin(place);
  const onDisk = store.files().find(({ path }) => path === place.path)?.text ?? null;
  const draft = drafts.get(place.path);
  drafts.write(place.path, withLines(draft?.text ?? onDisk ?? "", lines), draft ? draft.before : onDisk);
}

function AddInstructions() {
  let button!: HTMLButtonElement;
  const [at, setAt] = createSignal<{ x: number; y: number } | null>(null);
  const forFolder = async () => {
    const root = configProject.folder();
    const folder = await executeCommand<string | null>("session.chooseFolder", { defaultPath: root });
    if (folder) begin({ path: `${folder}\\CLAUDE.md` });
  };
  const actions = (): MenuAction[] => [
    ...places().map((place) => ({
      label: place.label,
      icon: place.label === "Private notes" ? <KeyIcon /> : <FileIcon />,
      shortcut: store.exists(place.path) ? "You have this" : undefined,
      run: () => begin(place),
    })),
    ...(configProject.folder()
      ? [{ label: "For one folder…", icon: <FolderIcon />, separated: true, run: () => void forFolder() }]
      : []),
  ];

  return (
    <>
      <button
        type="button"
        class="config-icon-button"
        aria-label="Add instructions"
        data-tip="Add instructions"
        aria-haspopup="menu"
        ref={button}
        onClick={() => {
          const box = button.getBoundingClientRect();
          setAt(at() ? null : { x: box.left, y: box.bottom + 4 });
        }}
      >
        <PlusIcon />
      </button>
      <Show when={at()}>
        {(place) => (
          <SessionMenu
            wide
            label="Add instructions"
            at={place()}
            trigger={button}
            actions={actions()}
            onClose={(refocus) => {
              setAt(null);
              if (refocus) button.focus();
            }}
          />
        )}
      </Show>
    </>
  );
}

export function InstructionsPage() {
  createEffect(on(store.lookFrom, () => void store.refresh(), { defer: true }));
  keepFresh(store.refresh);
  const [suggesting, setSuggesting] = createSignal(false);

  return (
    <div class="config-page">
      <section class="config-list" aria-label="Instruction files" onKeyDown={moveInList}>
        <div class="config-list-head">
          <h2>Instructions</h2>
          <AddInstructions />
        </div>
        <Show when={configProject.folder()}>
          <LookFrom />
        </Show>
        <For each={store.groups()}>
          {(group) => (
            <>
              <h3>
                {group.title}
                <Show when={group.rows.length > 1}>
                  <span>{tokensText(group.tokens)} tokens</span>
                </Show>
              </h3>
              <For each={group.rows}>
                {(row) => (
                  <button
                    type="button"
                    class="config-item"
                    aria-current={store.current()?.path === row.file.path ? "true" : undefined}
                    data-tip={row.file.path}
                    onClick={() => store.select(row.file.path)}
                  >
                    <Dynamic component={iconOf(row.file)} />
                    <span class="config-item-text">
                      <b>{row.name}</b>
                      <span>
                        {drafts.get(row.file.path) ? "Draft, not saved" : (store.note(row.file.path) ?? row.about)}
                      </span>
                    </span>
                    <Show
                      when={drafts.get(row.file.path)}
                      fallback={<span class="config-item-size">{tokensText(row.tokens)}</span>}
                    >
                      <span class="config-unsaved" role="img" aria-label="Not saved" />
                    </Show>
                  </button>
                )}
              </For>
            </>
          )}
        </For>
        <Show when={store.groups().length}>
          <p class="config-note">About {tokensText(everySession(store.groups()))} tokens in every message</p>
        </Show>
        <Show when={configProject.folder()}>
          <button type="button" class="strip-button quiet config-suggest" onClick={() => setSuggesting(true)}>
            Suggest lines…
          </button>
        </Show>
      </section>
      <Switch>
        <Match when={store.error()}>
          {(error) => (
            <section class="config-detail empty">
              <Strip failed title="Couldn't read the instructions" body={error()}>
                <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                  Try again
                </button>
              </Strip>
            </section>
          )}
        </Match>
        <Match when={store.current()}>{(file) => <InstructionEditor file={file()} />}</Match>
        <Match when={store.loaded()}>
          <section class="config-detail empty">
            <EmptyState
              icon={<BookIcon />}
              title="No instructions yet"
              body="What Claude should always know about this project, such as how to run the tests."
              action={
                <button
                  type="button"
                  class="empty-state-button primary"
                  onClick={() => begin(places().at(-2) ?? places()[0])}
                >
                  Write it myself
                </button>
              }
            />
          </section>
        </Match>
      </Switch>
      <Show when={suggesting()}>
        <SuggestLines places={places()} onAdd={addLines} onClose={() => setSuggesting(false)} />
      </Show>
    </div>
  );
}
