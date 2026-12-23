import { invoke } from "@tauri-apps/api/core";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { currentProject, projectFor } from "../session";
import { FileIcon, PromptIcon } from "./icons";
import { canRunText, factLines, findings, scriptFacts, type LookedAt } from "./inspect";
import { PlacePick } from "./PlacePick";
import { nameProblem, readValue, slug } from "./skills";
import { skillStore as store } from "./skillStore";

interface FoundSkill {
  name: string;
  place: unknown;
  runs: boolean;
}

interface Found {
  source: string;
  skills: FoundSkill[];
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
      return { title: "That isn't a link to a skill", body: "Use a GitHub repository or folder, or a SKILL.md file." };
    case "badFile":
      return { title: `${file} can't be looked into`, body: "Use a folder, a .zip or a .md file." };
    case "nothing":
      if (file) return { title: `${file} isn't there anymore`, body: "Nothing was added." };
      return { title: "Nothing at that link", body: "Check the address, or that you may see it." };
    case "noSkill":
      if (file) return { title: `There's no skill in ${file}`, body: "It needs a folder with a SKILL.md file." };
      return { title: "No skill at that link", body: "It needs a folder with a SKILL.md file." };
    case "offline":
      return { title: "Can't reach that site", body: "Nothing was added.", again: true };
    case "rateLimited": {
      const time = new Date(error.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      return { title: "GitHub asks to wait", body: `Try again after ${time}. Signing in to GitHub raises the limit.` };
    }
    default:
      return { title: "That didn't work", body: error.message };
  }
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export function AddFromLink(props: { dropped?: string[]; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let field: HTMLInputElement | undefined;
  let closed = false;
  const returnTo = document.activeElement as HTMLElement | null;
  const folder = currentProject.folder();
  const [link, setLink] = createSignal("");
  const [busy, setBusy] = createSignal("");
  const [problem, setProblem] = createSignal<ReturnType<typeof problemOf> | null>(null);
  const [found, setFound] = createSignal<Found | null>(null);
  const [look, setLook] = createSignal<Look | null>(null);
  const [shown, setShown] = createSignal("");
  const [ticked, setTicked] = createSignal(false);
  const [everywhere, setEverywhere] = createSignal(true);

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

  const open = async (skill: FoundSkill) => {
    const looked = await invoke<Look>("look_inside", { place: skill.place });
    if (closed) return void invoke("drop_looked_at");
    const first = findings(looked.files)[0]?.file ?? looked.files.find(({ runs }) => runs)?.name ?? "SKILL.md";
    setTicked(false);
    setShown(first);
    setLook(looked);
  };
  const show = async (answer: Found) => {
    if (closed) return;
    if (answer.inside && answer.skills.length === 1) return open(answer.skills[0]);
    setFound(answer);
  };
  const follow = () => {
    if (!link().trim() || busy()) return;
    void attempt("Looking inside…", async () => show(await invoke<Found>("find_skills", { link: link() })));
  };
  const openFile = (path: string) => {
    setLook(null);
    setFound(null);
    void attempt(
      "Looking inside…",
      async () => show(await invoke<Found>("find_dropped", { file: path })),
      fileName(path),
    );
  };
  const pick = async () => {
    const picked = await pickFile({ filters: [{ name: "Skills", extensions: ["zip", "md"] }] });
    if (picked) openFile(picked);
  };
  createEffect(
    on(
      () => props.dropped,
      (dropped) => {
        if (!dropped?.length || busy()) return;
        if (dropped.length === 1) openFile(dropped[0]);
        else setProblem({ title: "One at a time", body: "Drop one folder, .zip or .md file." });
      },
    ),
  );

  const text = () => look()?.files.find(({ name }) => name === "SKILL.md")?.text ?? "";
  const name = () => {
    const from = look()?.name ?? "";
    return nameProblem(from) ? slug(readValue(text(), "name") || from) || "skill" : from;
  };
  const worth = createMemo(() => findings(look()?.files ?? []));
  const running = () => look()?.files.filter(({ runs }) => runs) ?? [];
  const reading = () => look()?.files.filter(({ runs }) => !runs) ?? [];
  const mustLook = () => running().length > 0 || worth().length > 0;
  const has = (skill: string, yours: boolean) =>
    store.listed().some((one) => one.name === skill && !one.command && one.origin === (yours ? "yours" : "project"));
  const taken = () => has(name(), everywhere());
  const canAdd = () => !!look() && !busy() && !taken() && (!mustLook() || ticked());

  const add = () => {
    if (!canAdd()) return;
    const { id, files } = look()!;
    void attempt("Adding…", async () => {
      const path = await invoke<string>("add_looked_at", { id, name: name(), folder: everywhere() ? null : folder });
      await store.added(path, files.length, everywhere());
      close();
    });
  };
  const back = () => {
    setProblem(null);
    if (look()) setLook(null);
    else setFound(null);
    queueMicrotask(() => (field ?? dialog).focus());
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      const stops = [
        ...dialog.querySelectorAll<HTMLElement>(
          "input[type=text], input[type=checkbox], input:checked, [tabindex='0'], button:not(:disabled)",
        ),
      ];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  const Files = (list: { title: string; files: LookedAt[] }) => (
    <Show when={list.files.length}>
      <h3>
        {list.title} · {list.files.length}
      </h3>
      <For each={list.files}>
        {(file) => (
          <button
            type="button"
            aria-current={shown() === file.name ? "true" : undefined}
            data-tip={file.name}
            onClick={() => setShown(file.name)}
          >
            {file.runs ? <PromptIcon /> : <FileIcon />}
            <span>{file.name}</span>
          </button>
        )}
      </For>
    </Show>
  );

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={onKeyDown}>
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
                  <h2 id="add-skill-title">{name()}</h2>
                  <div class="config-dialog">
                    <p class="config-add-about">
                      {readValue(text(), "description") ?? "It doesn't say what it's for."}
                      <span>
                        From {inside.source}
                        <Show when={inside.version}>
                          , version <span class="config-mono">{inside.version!.slice(0, 7)}</span>
                        </Show>
                      </span>
                    </p>
                    <Show when={worth().length}>
                      <div class="config-worth" role="group" aria-label="Read first">
                        <b>
                          {worth().length === 1 ? "Read this place first" : `Read these ${worth().length} places first`}
                        </b>
                        <For each={worth()}>
                          {(place) => (
                            <button type="button" onClick={() => setShown(place.file)}>
                              <span>{place.says}</span>
                              <span>
                                {place.file}, line {place.line}
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                    <div class="config-inside">
                      <div class="config-inside-files">
                        <Files title="Can run" files={running()} />
                        <Files title="Text and other files" files={reading()} />
                      </div>
                      <ShownFile
                        file={inside.files.find((file) => file.name === shown())}
                        marked={worth()
                          .filter((place) => place.file === shown())
                          .map((place) => place.line)}
                      />
                    </div>
                    <Show when={inside.skipped.length}>
                      <p class="config-note">
                        Left out, because {inside.skipped.length === 1 ? "it points" : "they point"} somewhere else:{" "}
                        {inside.skipped.join(", ")}
                      </p>
                    </Show>
                    <Show when={folder}>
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
                        title={`You already have a ${name()} skill`}
                        body={`${everywhere() ? "Yours" : "The project's"} has the same name. Rename or remove it first.`}
                      />
                    </Show>
                    <Show when={mustLook()}>
                      <label class="config-tick">
                        <input
                          type="checkbox"
                          checked={ticked()}
                          onChange={(e) => setTicked(e.currentTarget.checked)}
                        />
                        {running().length ? canRunText(running().length) : "I read the places above"}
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
                      ? `${list.skills.length} skills in ${list.source}`
                      : `No skill in that folder, but ${list.skills.length === 1 ? "one" : list.skills.length} above it`}
                  </h2>
                  <div class="config-dialog">
                    <div class="config-found">
                      <For each={list.skills}>
                        {(skill) => (
                          <button
                            type="button"
                            disabled={!!busy()}
                            onClick={() => void attempt("Looking inside…", () => open(skill))}
                          >
                            <b>{skill.name}</b>
                            <span>
                              {has(skill.name, true) || has(skill.name, false)
                                ? "You have this"
                                : skill.runs
                                  ? "Has files that can run"
                                  : "Text only"}
                            </span>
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
                    placeholder="github.com/anthropics/skills/tree/main/skills/pdf"
                    onInput={(e) => {
                      setLink(e.currentTarget.value);
                      setProblem(null);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && follow()}
                  />
                  <span class="config-hint">A GitHub repository or folder, or a link to a SKILL.md file</span>
                </label>
                <button type="button" class="config-dash" disabled={!!busy()} onClick={() => void pick()}>
                  Or drop a folder, a .zip or a .md file here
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
                Add {name()}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}

function ShownFile(props: { file?: LookedAt; marked: number[] }) {
  let code: HTMLOListElement | undefined;
  const facts = createMemo(() => (props.file?.runs && props.file.text !== null ? scriptFacts(props.file.text) : null));
  const marked = createMemo(() => new Set([...props.marked, ...(facts()?.lines ?? [])]));
  const reveal = () =>
    queueMicrotask(() => {
      const line = code?.querySelector<HTMLElement>(".marked");
      if (code) code.scrollTop = line ? line.offsetTop - code.clientHeight / 3 : 0;
    });

  return (
    <div class="config-inside-text">
      <Show when={props.file} keyed>
        {(file) => (
          <Show
            when={file.text !== null}
            fallback={<p class="config-note">This file isn't text, so it can't be shown.</p>}
          >
            <ol
              tabIndex={0}
              aria-label={file.name}
              ref={(list) => {
                code = list;
                reveal();
              }}
            >
              <For each={file.text!.replace(/\n$/, "").split("\n")}>
                {(line, at) => <li classList={{ marked: marked().has(at() + 1) }}>{line || " "}</li>}
              </For>
            </ol>
          </Show>
        )}
      </Show>
      <For each={facts() ? factLines(facts()!) : []}>{(fact) => <span class="config-fact">{fact}</span>}</For>
    </div>
  );
}
