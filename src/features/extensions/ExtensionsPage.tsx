import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { createEffect, createMemo, createSignal, For, on, onMount, Show, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { executeCommand, panes, timeOfDay } from "../../core";
import { askConfirm } from "../../ui/confirm";
import { EmptyState } from "../../ui/EmptyState";
import { Segmented } from "../../ui/Segmented";
import { Switch } from "../../ui/SettingRow";
import { PlusIcon, SearchIcon } from "../config/icons";
import { createDrop } from "../session/fileDrop";
import { SessionMenu, type MenuAction } from "../session/SessionMenu";
import { AccessRequest } from "./AccessRequest";
import { AddDialog, LookDialog, MakeDialog, Tile, type From } from "./AddDialogs";
import { ExtensionSettings } from "./ExtensionSettings";
import { accessList, nameOf, paneOf, problemText, shortParts, type Extension, type Look } from "./extensions";
import { extensionStore as store } from "./extensionStore";
import { AccessIcon, ExtensionsIcon, GlobeIcon, ReloadIcon } from "./icons";
import { instanceOf, openPane, restart } from "./running";
import "../../ui/Strip.css";
import "../config/Config.css";
import "../session/DropOverlay.css";
import "./Extensions.css";

type Dialog = { kind: "add"; from: From } | { kind: "make" } | { kind: "update"; look: Look };

const [failure, setFailure] = createSignal("");
const attempt = async (work: () => Promise<unknown>) => {
  setFailure("");
  try {
    await work();
  } catch (reason) {
    setFailure(String(reason));
  }
};

export function ExtensionsPage() {
  let page!: HTMLDivElement;
  let addButton!: HTMLButtonElement;
  const [dialog, setDialog] = createSignal<Dialog | null>(null);
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const [searching, setSearching] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const close = () => setDialog(null);

  onMount(() => {
    setFailure("");
    void store.refresh().then(store.checkForUpdates);
  });
  const dropping = createDrop({
    folderTarget: () => page,
    takesFolder: () => true,
    onFolder: (path) => setDialog({ kind: "add", from: { kind: "folder", path } }),
    fileTarget: () => page,
    takesFiles: () => true,
    onFiles: ([path]) => setDialog({ kind: "add", from: { kind: "file", path } }),
    areFolders: (paths) => executeCommand<boolean[]>("session.foldersExist", { paths }),
  });

  const actions: MenuAction[] = [
    { label: "From a link or file…", run: () => setDialog({ kind: "add", from: { kind: "link" } }) },
    {
      label: "Load a folder you're working on…",
      run: async () => {
        const path = await pickFolder({ directory: true });
        if (typeof path === "string") setDialog({ kind: "add", from: { kind: "folder", path } });
      },
    },
    { label: "Make a new one…", separated: true, run: () => setDialog({ kind: "make" }) },
  ];
  const matches = (...texts: string[]) =>
    texts.some((text) => text.toLowerCase().includes(query().trim().toLowerCase()));
  const mine = () =>
    store
      .all()
      .filter((one) => matches(nameOf(one), one.manifest?.description ?? "", one.manifest?.author ?? ""))
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const builtIn = () => panes.all().filter((pane) => !paneOf(pane.id) && matches(pane.title));
  const selected = createMemo(() => store.selected() ?? store.all()[0]?.id);

  return (
    <div class="config-page extensions-page" ref={page}>
      <section class="config-list extensions-list" aria-label="Extensions">
        <div class="config-list-head">
          <h2>Extensions</h2>
          <button
            type="button"
            class="config-icon-button"
            aria-label="Search extensions"
            data-tip="Search extensions"
            aria-expanded={searching()}
            onClick={() => {
              setSearching(!searching());
              setQuery("");
            }}
          >
            <SearchIcon />
          </button>
          <button
            type="button"
            class="config-icon-button"
            aria-label="Add an extension"
            data-tip="Add an extension"
            aria-haspopup="menu"
            ref={addButton}
            onClick={() => {
              const box = addButton.getBoundingClientRect();
              setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 4 });
            }}
          >
            <PlusIcon />
          </button>
          <Show when={menuAt()}>
            {(at) => (
              <SessionMenu
                label="Add an extension"
                at={at()}
                trigger={addButton}
                actions={actions}
                onClose={(refocus) => {
                  setMenuAt(null);
                  if (refocus) addButton.focus();
                }}
              />
            )}
          </Show>
        </div>
        <Show when={searching()}>
          <input
            type="text"
            class="config-input"
            aria-label="Search extensions"
            placeholder="Search extensions"
            ref={(input) => queueMicrotask(() => input.focus())}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setSearching(false);
              setQuery("");
            }}
          />
        </Show>
        <Show when={store.error()}>
          <p class="config-hint bad extension-problem" role="alert">
            {store.error()}
          </p>
        </Show>
        <h3>Added by you</h3>
        <Show when={store.loaded() && !mine().length}>
          <p class="config-note">{query() ? "Nothing found" : "Nothing yet. Add one with +, or make your own."}</p>
        </Show>
        <For each={mine().map((one) => one.id)}>
          {(id) => (
            <Show when={store.get(id)}>
              {(extension) => (
                <Row
                  extension={extension()}
                  current={selected() === id}
                  onUpdate={(look) => setDialog({ kind: "update", look })}
                />
              )}
            </Show>
          )}
        </For>
        <Show when={builtIn().length}>
          <h3>Comes with Tenhand</h3>
          <For each={builtIn()}>
            {(pane) => (
              <div class="extension-row fixed">
                <span class="extension-tile">
                  <Show when={pane.icon} fallback={<ExtensionsIcon />}>
                    <Dynamic component={pane.icon} />
                  </Show>
                </span>
                <span class="config-item-text">
                  <b>{pane.title}</b>
                  <span>Pane</span>
                </span>
                <span class="extension-tag">Built in</span>
              </div>
            )}
          </For>
        </Show>
      </section>

      <Show
        when={store.get(selected() ?? "")}
        fallback={
          <div class="config-detail empty">
            <EmptyState
              icon={<ExtensionsIcon />}
              title="Make Tenhand fit your work"
              body="Extensions add panes, commands, menu items and settings. Each one runs separated from Tenhand and asks before it uses anything."
              action={
                <>
                  <button type="button" class="strip-button primary" onClick={() => setDialog({ kind: "make" })}>
                    Make a new one…
                  </button>
                  <button
                    type="button"
                    class="strip-button"
                    onClick={() => setDialog({ kind: "add", from: { kind: "link" } })}
                  >
                    From a link or file…
                  </button>
                </>
              }
            />
          </div>
        }
      >
        {(extension) => <Panel extension={extension()} onUpdate={(look) => setDialog({ kind: "update", look })} />}
      </Show>

      <Show when={dialog()} keyed>
        {(open) => {
          if (open.kind === "make") return <MakeDialog onClose={close} onMade={() => setQuery("")} />;
          if (open.kind === "update") return <LookDialog look={open.look} onClose={close} onAdded={() => {}} />;
          return <AddDialog from={open.from} onClose={close} onAdded={() => setQuery("")} />;
        }}
      </Show>
      <Show when={dropping()}>
        <div class="drop-overlay" aria-hidden="true">
          <b>Drop to look inside</b>
        </div>
      </Show>
    </div>
  );
}

const about = (extension: Extension) => {
  if (extension.problem || store.failure(extension.id)) return "Didn't start";
  const parts = extension.manifest ? shortParts(extension.manifest) : "";
  return [extension.manifest?.author, extension.enabled ? parts : "Off"].filter(Boolean).join(" · ");
};

function Row(props: { extension: Extension; current: boolean; onUpdate(look: Look): void }) {
  const id = () => props.extension.id;
  const name = () => nameOf(props.extension);
  return (
    <div class="extension-row" classList={{ current: props.current }}>
      <button
        type="button"
        class="extension-row-main"
        aria-current={props.current ? "true" : undefined}
        onClick={() => store.select(id())}
      >
        <Tile name={name()} />
        <span class="config-item-text">
          <b>{name()}</b>
          <span>{about(props.extension)}</span>
        </span>
        <Show when={store.requestsOf(id()).length}>
          <span class="config-needs" role="img" aria-label="Asks for access" />
        </Show>
        <Show when={props.extension.linked}>
          <span class="extension-tag">Folder</span>
        </Show>
      </button>
      <Show when={store.update(id())}>
        {(look) => (
          <button type="button" class="strip-button" onClick={() => props.onUpdate(look())}>
            Update…
          </button>
        )}
      </Show>
      <OnOff extension={props.extension} />
    </div>
  );
}

const OnOff = (props: { extension: Extension }) => (
  <Switch
    label={nameOf(props.extension)}
    checked={props.extension.enabled}
    onChange={(on) => void attempt(() => store.turn(props.extension.id, on))}
  />
);

function Panel(props: { extension: Extension; onUpdate(look: Look): void }) {
  const id = createMemo(() => props.extension.id);
  const name = () => nameOf(props.extension);
  const manifest = () => props.extension.manifest;
  const problem = () =>
    (props.extension.problem && problemText(props.extension.problem)) ||
    (props.extension.enabled ? store.failure(id()) : "");
  const firstPane = () => (instanceOf(id()) ? manifest()?.adds.panes[0] : undefined);
  const about = () =>
    [
      manifest()?.author,
      manifest()?.version,
      props.extension.linked && instanceOf(id()) && `loaded ${timeOfDay(instanceOf(id())!.startedAt)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  const openFolder = () => attempt(() => revealItemInDir(props.extension.folder));
  const request = () => store.requestsOf(id())[0];

  const remove = async () => {
    const sure = await askConfirm({
      title: `Remove ${name()}?`,
      body: props.extension.linked
        ? "Its settings, its keys and what you allowed go too. The folder stays where it is."
        : "Its settings, its keys and what you allowed go too. You can add it again any time.",
      action: "Remove",
    });
    if (sure) await attempt(() => store.remove(id()));
  };

  return (
    <section class="config-detail" aria-label={name()}>
      <header>
        <Tile name={name()} />
        <div class="config-title">
          <b>{name()}</b>
          <span>{about()}</span>
        </div>
        <Show when={props.extension.linked}>
          <span class="extension-tag">Folder</span>
        </Show>
        <OnOff extension={props.extension} />
      </header>
      <div class="config-body extension-body">
        <Show when={request()}>
          {(asked) => <AccessRequest request={asked()} more={store.requestsOf(id()).length} />}
        </Show>
        <Show when={failure()}>
          <p class="config-hint bad extension-problem" role="alert">
            {failure()}
          </p>
        </Show>
        <Show when={problem()}>
          <div class="extension-failed" role="alert">
            <b>Didn't start</b>
            <code>{problem()}</code>
            <Show when={props.extension.linked}>
              <span class="extension-muted">Fix it and save, and it starts by itself.</span>
            </Show>
          </div>
        </Show>
        <Show when={manifest()?.description}>
          <p class="extension-about">{manifest()!.description}</p>
        </Show>
        <p class="config-mono extension-source">
          {props.extension.linked ? props.extension.folder : (props.extension.url ?? props.extension.source)}
        </p>
        <div class="extension-actions">
          <Show when={firstPane()}>
            {(pane) => (
              <button
                type="button"
                class="strip-button"
                classList={{ primary: !problem() }}
                onClick={() => openPane(id(), pane())}
              >
                Open pane
              </button>
            )}
          </Show>
          <Show when={store.update(id())}>
            {(look) => (
              <button type="button" class="strip-button" onClick={() => props.onUpdate(look())}>
                Update…
              </button>
            )}
          </Show>
          <Show when={props.extension.enabled && (props.extension.linked || problem())}>
            <button type="button" class="strip-button" onClick={() => void restart(id())}>
              <ReloadIcon />
              {problem() ? "Try again" : "Reload"}
            </button>
          </Show>
          <Show when={props.extension.linked}>
            <button type="button" class="strip-button" onClick={() => void openFolder()}>
              Open folder
            </button>
          </Show>
          <span class="extension-gap" />
          <button type="button" class="strip-button quiet" onClick={() => void remove()}>
            Remove…
          </button>
        </div>
        <Show when={manifest()}>
          {(inside) => (
            <>
              <Access id={id()} access={accessList(inside())} />
              <Show when={inside().adds.settings.length}>
                <ExtensionSettings id={id()} settings={inside().adds.settings} />
              </Show>
            </>
          )}
        </Show>
        <Show when={props.extension.linked || problem() || store.lines(id()).length}>
          <Messages id={id()} name={name()} />
        </Show>
      </div>
    </section>
  );
}

function Access(props: { id: string; access: ReturnType<typeof accessList> }) {
  const words = (allowed: boolean | undefined) =>
    allowed === undefined ? "Not asked yet" : allowed ? "Allowed" : "Not allowed";
  const change = (permission: string, allowed: boolean) =>
    void attempt(() => store.answer(props.id, permission, allowed));
  return (
    <section class="extension-group">
      <h3>Can access</h3>
      <Show when={props.access.length} fallback={<p class="extension-muted">Nothing. It didn't ask for any.</p>}>
        <For each={props.access}>
          {(access) => (
            <div class="extension-line">
              <Show when={access.host} fallback={<AccessIcon />}>
                <GlobeIcon />
              </Show>
              <span class="extension-line-text">
                <span classList={{ "config-mono": !!access.host }}>{access.host ?? access.title}</span>
                <small>“{access.why}”</small>
              </span>
              <small>{words(store.allowed(props.id, access.permission))}</small>
              <Switch
                label={access.title}
                checked={store.allowed(props.id, access.permission) === true}
                onChange={(allowed) => change(access.permission, allowed)}
              />
            </div>
          )}
        </For>
      </Show>
    </section>
  );
}

const KINDS = { tenhand: "Tenhand", log: "Log", error: "Error" } as const;
const clock = (at: number) => new Date(at).toTimeString().slice(0, 8);

function Messages(props: { id: string; name: string }): JSX.Element {
  let box!: HTMLDivElement;
  const [show, setShow] = createSignal<"all" | "errors">("all");
  const shown = () => store.lines(props.id).filter((line) => show() === "all" || line.kind === "error");
  let following = true;
  createEffect(on(shown, () => following && queueMicrotask(() => (box.scrollTop = box.scrollHeight))));
  const text = () =>
    shown()
      .map((line) => `${clock(line.at)} ${KINDS[line.kind]} ${line.text}`)
      .join("\n");
  return (
    <section class="extension-messages" aria-label={`Messages from ${props.name}`}>
      <header>
        <h3>Messages</h3>
        <Segmented
          label="Which messages"
          value={show()}
          options={[
            { value: "all", label: "All" },
            { value: "errors", label: "Errors" },
          ]}
          onChange={setShow}
        />
        <button type="button" class="strip-button quiet" onClick={() => void navigator.clipboard.writeText(text())}>
          Copy
        </button>
        <button type="button" class="strip-button quiet" onClick={() => store.clearLines(props.id)}>
          Clear
        </button>
      </header>
      <div
        class="extension-log"
        tabIndex={0}
        ref={box}
        onScroll={() => (following = box.scrollHeight - box.scrollTop - box.clientHeight < 20)}
      >
        <For each={shown()} fallback={<p class="extension-muted">Nothing yet</p>}>
          {(line) => (
            <div>
              <time>{clock(line.at)}</time>
              <span classList={{ bad: line.kind === "error" }}>{KINDS[line.kind]}</span>
              <code>{line.text}</code>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
