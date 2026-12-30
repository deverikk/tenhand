import { timeOfDay } from "../../core";
import { invoke } from "@tauri-apps/api/core";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { SelectMenu } from "../../ui/SelectMenu";
import { exitDialog } from "../../ui/motion";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import { adding, setJustAdded } from "./adding";
import { agentNameProblem, agentPath, toolsText } from "./agents";
import { agentStore } from "./agentStore";
import { configView } from "./configView";
import { connectorStore } from "./connectorStore";
import { trapFocus } from "./dialog";
import { forText, hookKey } from "./hooks";
import { hookStore } from "./hookStore";
import {
  commandPath,
  hookFiles,
  hookFor,
  itemAbout,
  itemName,
  KINDS,
  needsPlugin,
  needsScript,
  pastedFrom,
  type FoundItem,
  type Kind,
} from "./importing";
import { Inside } from "./Inside";
import { instructionStore, type Saved } from "./instructionStore";
import { canRunText, findings, type LookedAt } from "./inspect";
import { momentTitle } from "./moments";
import { change } from "./news";
import { PlacePick } from "./PlacePick";
import { nameProblem, readValue, setValue, slug } from "./skills";
import { skillStore as store } from "./skillStore";

interface Found {
  source: string;
  items: FoundItem[];
  inside: boolean;
}

interface Look {
  id: number;
  name: string;
  source: string;
  version: string | null;
  files: LookedAt[];
  skipped: string[];
}

type ImportError =
  | { kind: "badLink" | "badFile" | "nothing" | "noSkill" | "offline" }
  | { kind: "rateLimited"; until: number }
  | { kind: "failed"; message: string };

function problemOf(error: ImportError | string, file?: string): { title: string; body: string; again?: boolean } {
  if (typeof error === "string") return { title: "That didn't work", body: error };
  switch (error.kind) {
    case "badLink":
      return {
        title: "That isn't a link this can follow",
        body: "Use a GitHub repository or folder, or a .md or .json file.",
      };
    case "badFile":
      return { title: `${file} can't be looked into`, body: "Use a folder, a .zip, a .md or a .json file." };
    case "nothing":
      if (file) return { title: `${file} isn't there anymore`, body: "Nothing was added." };
      return { title: "Nothing at that link", body: "Check the address, or that you may see it." };
    case "noSkill":
      return {
        title: file ? `There's nothing to add in ${file}` : "Nothing to add at that link",
        body: "It has no skills, subagents, commands, hooks or connectors.",
      };
    case "offline":
      return { title: "Can't reach that site", body: "Nothing was added.", again: true };
    case "rateLimited": {
      const time = timeOfDay(new Date(error.until).getTime());
      return { title: "GitHub asks to wait", body: `Try again after ${time}. Signing in to GitHub raises the limit.` };
    }
    default:
      return { title: "That didn't work", body: error.message };
  }
}

/** What Claude reads of it. */
const textFile = (look: Look | null) =>
  look?.files.find(({ name }) => name === "SKILL.md") ?? (look?.files.length === 1 ? look.files[0] : undefined);

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const PLACEHOLDERS: Partial<Record<Kind, string>> = {
  agent: "github.com/acme/kit/blob/main/agents/reviewer.md",
  hook: "github.com/acme/kit/blob/main/.claude/settings.json",
  connector: "github.com/acme/kit/blob/main/.mcp.json",
};

export function AddFromLink(props: { want: Kind; dropped?: string[]; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let field: HTMLInputElement | undefined;
  let closed = false;
  const returnTo = document.activeElement as HTMLElement | null;
  const folder = configProject.folder();
  const [link, setLink] = createSignal("");
  const [busy, setBusy] = createSignal("");
  const [problem, setProblem] = createSignal<ReturnType<typeof problemOf> | null>(null);
  const [found, setFound] = createSignal<Found | null>(null);
  const [look, setLook] = createSignal<(Look & { item: FoundItem }) | null>(null);
  const [shown, setShown] = createSignal("");
  const [ticked, setTicked] = createSignal(false);
  const [everywhere, setEverywhere] = createSignal(true);
  const [hookFile, setHookFile] = createSignal(hookStore.places()[0].file);

  onMount(() => field?.focus());
  onCleanup(() => {
    closed = true;
    void invoke("drop_looked_at");
  });
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };

  const attempt = async (doing: string, work: () => Promise<void>, file?: string) => {
    setBusy(doing);
    setProblem(null);
    try {
      await work();
    } catch (reason) {
      setProblem(problemOf(reason as ImportError | string, file));
    }
    setBusy("");
    if (!closed && !dialog.contains(document.activeElement)) dialog.focus();
  };

  const open = async (item: FoundItem, source: string) => {
    if (item.kind === "connector" && !needsPlugin(item)) {
      props.onClose();
      configView.set("connectors");
      adding.set({ kind: "connector", pasted: pastedFrom(item) });
      return;
    }
    const looked: Look = item.setup
      ? { id: 0, name: itemName(item), source, version: null, files: hookFiles(item), skipped: [] }
      : await invoke<Look>("look_inside", { place: item.place, kind: item.kind });
    if (closed) return void invoke("drop_looked_at");
    const first =
      findings(looked.files)[0]?.file ?? looked.files.find(({ runs }) => runs)?.name ?? textFile(looked)?.name ?? "";
    setTicked(false);
    setShown(first);
    setLook({ ...looked, item });
  };
  const show = async (answer: Found) => {
    if (closed) return;
    if (answer.inside && answer.items.length === 1) return open(answer.items[0], answer.source);
    setFound(answer);
  };
  const follow = () => {
    if (!link().trim() || busy()) return;
    void attempt("Looking inside…", async () =>
      show(await invoke<Found>("find_in_link", { link: link(), want: props.want })),
    );
  };
  const openFile = (path: string) => {
    setLook(null);
    setFound(null);
    void attempt(
      "Looking inside…",
      async () => show(await invoke<Found>("find_dropped", { file: path, want: props.want })),
      fileName(path),
    );
  };
  const pick = async () => {
    const picked = await pickFile({ filters: [{ name: "Skills and other setup", extensions: ["zip", "md", "json"] }] });
    if (picked) openFile(picked);
  };
  createEffect(
    on(
      () => props.dropped,
      (dropped) => {
        if (!dropped?.length || busy()) return;
        if (dropped.length === 1) openFile(dropped[0]);
        else setProblem({ title: "One at a time", body: "Drop one folder, .zip, .md or .json file." });
      },
    ),
  );

  const kind = () => look()?.item.kind ?? "skill";
  const text = () => textFile(look())?.text ?? "";
  const name = () => {
    const from = look()?.name ?? "";
    if (kind() === "agent") {
      const own = readValue(text(), "name") || from;
      return agentNameProblem(own) ? slug(own) || "subagent" : own;
    }
    if (kind() !== "skill") return from;
    return nameProblem(from) ? slug(readValue(text(), "name") || from) || "skill" : from;
  };
  const title = () => (kind() === "command" ? `/${name()}` : name());
  const worth = createMemo(() => findings(look()?.files ?? []));
  const running = () => look()?.files.filter(({ runs }) => runs) ?? [];
  const mustLook = () => running().length > 0 || worth().length > 0;
  const has = (what: Kind, called: string, yours: boolean) => {
    const origin = yours ? "yours" : "project";
    if (what === "agent") return agentStore.listed().some((one) => one.name === called && one.origin === origin);
    return store
      .listed()
      .some((one) => one.name === called && one.command === (what === "command") && one.origin === origin);
  };
  const hasHook = (item: FoundItem, file: string) =>
    hookStore.listed().some(({ key }) => key === hookKey(hookFor(item, file)));
  const youHave = (item: FoundItem) => {
    if (item.kind === "hook") return hookStore.places().some(({ file }) => hasHook(item, file));
    if (item.kind === "connector") return connectorStore.list().some((one) => one.name === item.name);
    return has(item.kind, item.name, true) || has(item.kind, item.name, false);
  };
  const taken = () => (kind() === "hook" ? hasHook(look()!.item, hookFile()) : has(kind(), name(), everywhere()));
  const incomplete = () => !!look() && needsPlugin(look()!.item);
  const canAdd = () => !!look() && !busy() && !incomplete() && !taken() && (!mustLook() || ticked());

  const addText = async () => {
    const place = everywhere() ? instructionStore.home() : `${folder}\\.claude`;
    const isAgent = kind() === "agent";
    const path = isAgent ? agentPath(place, name()) : commandPath(place, name());
    const own = readValue(text(), "name");
    const kept = isAgent && own !== name() ? setValue(text(), "name", name()) : text();
    const saved = await change<Saved>("save_config_file", { path, text: kept, before: null });
    if (saved.kind === "changed") throw `There is a file for ${title()} already.`;
    if (!isAgent) {
      configView.set("skills");
      return store.added(path, 1, everywhere());
    }
    configView.set("agents");
    await agentStore.refresh();
    agentStore.select(path);
    const shared = everywhere() ? "" : " Others get it once you commit.";
    setJustAdded({ key: path, body: `Claude can use it in new sessions.${shared}` });
  };
  const addHook = async () => {
    const entry = hookFor(look()!.item, hookFile());
    await hookStore.add(entry);
    configView.set("hooks");
    hookStore.select(hookKey(entry));
    setJustAdded({ key: hookKey(entry), body: "It runs by itself from now on." });
  };

  const add = () => {
    if (!canAdd()) return;
    const { id, files } = look()!;
    void attempt("Adding…", async () => {
      if (kind() === "hook") {
        await addHook();
        return close();
      }
      if (kind() !== "skill") {
        await addText();
        return close();
      }
      const path = await change<string>("add_looked_at", { id, name: name(), folder: everywhere() ? null : folder });
      configView.set("skills");
      await store.added(path, files.length, everywhere());
      close();
    });
  };
  const about = () => {
    const item = look()!.item;
    if (item.kind === "hook") {
      const { event, matcher } = hookFor(item, "");
      const only = forText({ file: "", event, matcher, hook: {} });
      return only ? `${momentTitle(event)}, only for: ${only}` : momentTitle(event);
    }
    if (item.kind === "connector") return "Gives Claude tools from another service.";
    const says = readValue(text(), "description");
    if (item.kind === "command") return says ?? "Runs when you type its name.";
    if (item.kind !== "agent") return says ?? "It doesn't say what it's for.";
    return `${says ?? "It doesn't say when to use it."} May use: ${toolsText(text())}.`;
  };
  const tickText = () => {
    if (kind() === "hook") return "I looked at what it runs";
    return running().length ? canRunText(running().length) : "I read the places above";
  };
  const hookPlace = () => hookStore.places().find(({ file }) => file === hookFile());
  const back = () => {
    setProblem(null);
    if (look()) setLook(null);
    else setFound(null);
    queueMicrotask(() => (field ?? dialog).focus());
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, close)}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm config-add"
          classList={{ looking: !!look() }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-skill-title"
          tabIndex={-1}
          ref={dialog}
        >
          <Switch>
            <Match when={look()} keyed>
              {(inside) => (
                <>
                  <h2 id="add-skill-title">{title()}</h2>
                  <div class="config-dialog">
                    <p class="config-add-about">
                      {about()}
                      <span>
                        {KINDS[kind()]} from {inside.source}
                        <Show when={inside.version}>
                          , version <span class="config-mono">{inside.version!.slice(0, 7)}</span>
                        </Show>
                      </span>
                    </p>
                    <Inside files={inside.files} worth={worth()} shown={shown()} onShow={setShown} />
                    <Show when={inside.skipped.length}>
                      <p class="config-note">
                        Left out, because {inside.skipped.length === 1 ? "it points" : "they point"} somewhere else:{" "}
                        {inside.skipped.join(", ")}
                      </p>
                    </Show>
                    <Show when={incomplete()}>
                      <Strip
                        failed
                        title="It only works inside its plugin"
                        body="It runs a file that comes with the plugin. Add the whole plugin instead."
                      />
                    </Show>
                    <Show when={!incomplete() && needsScript(inside.item)}>
                      <Strip
                        title="Its script isn't added with it"
                        body="It runs a file in the project. Copy that file there too, or the hook fails."
                      />
                    </Show>
                    <Show when={kind() === "hook" && !incomplete()}>
                      <div class="config-field config-form">
                        <span class="config-label">For</span>
                        <SelectMenu
                          below
                          label="For"
                          value={hookFile()}
                          text={hookPlace()?.label ?? ""}
                          options={hookStore.places().map(({ file, label, note }) => ({
                            value: file,
                            label,
                            detail: note,
                          }))}
                          onSelect={setHookFile}
                        />
                        <span class="config-hint">{hookPlace()?.note}</span>
                      </div>
                    </Show>
                    <Show when={folder && !inside.item.setup}>
                      <PlacePick
                        project={projectFor(folder).name}
                        everywhere={everywhere()}
                        details={{ everywhere: "Only you", project: "Shared in git once you commit" }}
                        everywhereFirst
                        onChange={setEverywhere}
                      />
                    </Show>
                    <Show when={taken()}>
                      <Strip
                        failed
                        title={
                          kind() === "hook"
                            ? "You already have this hook"
                            : `You already have a ${title()} ${KINDS[kind()].toLowerCase()}`
                        }
                        body={
                          kind() === "hook"
                            ? "It's in the place you picked."
                            : `${everywhere() ? "Yours" : "The project's"} has the same name. Rename or remove it first.`
                        }
                      />
                    </Show>
                    <Show when={mustLook() && !incomplete()}>
                      <label class="config-tick">
                        <input
                          type="checkbox"
                          checked={ticked()}
                          onChange={(e) => setTicked(e.currentTarget.checked)}
                        />
                        {tickText()}
                      </label>
                    </Show>
                  </div>
                </>
              )}
            </Match>
            <Match when={found()} keyed>
              {(list) => (
                <>
                  <h2 id="add-skill-title">
                    {list.inside
                      ? `${list.items.length} found in ${list.source}`
                      : `Nothing in that folder, but ${list.items.length === 1 ? "one" : list.items.length} above it`}
                  </h2>
                  <div class="config-dialog">
                    <div class="config-found">
                      <For each={list.items}>
                        {(item) => (
                          <button
                            type="button"
                            disabled={!!busy()}
                            onClick={() => void attempt("Looking inside…", () => open(item, list.source))}
                          >
                            <b>{itemName(item)}</b>
                            <span>{youHave(item) ? "You have this" : itemAbout(item)}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </>
              )}
            </Match>
            <Match when={true}>
              <h2 id="add-skill-title">Add from a link or file</h2>
              <div class="config-dialog">
                <label class="config-field">
                  <span class="config-label">Link</span>
                  <input
                    type="text"
                    class="config-input"
                    spellcheck={false}
                    ref={field}
                    value={link()}
                    placeholder={PLACEHOLDERS[props.want] ?? "github.com/anthropics/skills/tree/main/skills/pdf"}
                    onInput={(e) => {
                      setLink(e.currentTarget.value);
                      setProblem(null);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && follow()}
                  />
                  <span class="config-hint">A GitHub repository or folder, or a link to a .md or .json file</span>
                </label>
                <button type="button" class="config-dash" disabled={!!busy()} onClick={() => void pick()}>
                  Or drop a folder, a .zip, a .md or a .json file here
                </button>
              </div>
            </Match>
          </Switch>
          <Show when={problem()}>
            {(now) => (
              <div class="config-add-problem">
                <Strip failed title={now().title} body={now().body}>
                  <Show when={now().again && !found() && !look()}>
                    <button type="button" class="strip-button" onClick={follow}>
                      Try again
                    </button>
                  </Show>
                </Strip>
              </div>
            )}
          </Show>
          <div class="confirm-foot">
            <Show when={busy()}>
              <span class="config-busy" role="status">
                <Spinner /> {busy()}
              </span>
            </Show>
            <button type="button" class="confirm-cancel" onClick={() => (look() || found() ? back() : close())}>
              {look() || found() ? "Back" : "Cancel"}
            </button>
            <Show
              when={look()}
              fallback={
                <Show when={!found()}>
                  <button type="button" class="confirm-action" disabled={!link().trim() || !!busy()} onClick={follow}>
                    Look inside
                  </button>
                </Show>
              }
            >
              <button type="button" class="confirm-action" disabled={!canAdd()} onClick={add}>
                {kind() === "hook" ? "Add hook" : `Add ${title()}`}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}
