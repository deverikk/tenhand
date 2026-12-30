import { timeOfDay } from "../../core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { exitDialog } from "../../ui/motion";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import { ChangedFiles } from "./ChangedFiles";
import { trapFocus } from "./dialog";
import { BoltIcon, BoxIcon, HookIcon, LinkIcon, PersonIcon, PlugIcon, PromptIcon } from "./icons";
import { Inside } from "./Inside";
import { canRunText, findings } from "./inspect";
import {
  distinctParts,
  nameOf,
  partText,
  sourceOf,
  versionsText,
  type Installed,
  type Offered,
  type PartKind,
  type PluginLook,
  type Scope,
} from "./plugins";
import { pluginStore as store } from "./pluginStore";

const ICONS: Record<PartKind, () => unknown> = {
  skill: BoltIcon,
  command: PromptIcon,
  agent: PersonIcon,
  hook: HookIcon,
  connector: PlugIcon,
  language: PromptIcon,
  plugin: BoxIcon,
  other: BoxIcon,
};

function problemOf(reason: unknown): string {
  if (typeof reason === "string") return reason;
  if (reason instanceof Error) return reason.message;
  const error = reason as { kind?: string; message?: string; until?: number };
  switch (error.kind) {
    case "nothing":
      return "Its files aren't where the source says, or you may not see them.";
    case "offline":
      return "GitHub can't be reached.";
    case "rateLimited": {
      const time = timeOfDay(new Date(error.until!).getTime());
      return `GitHub asks to wait until ${time}. Signing in to GitHub raises the limit.`;
    }
    default:
      return error.message ?? "Something went wrong.";
  }
}

export function PluginDialog(props: {
  plugin: Offered | Installed;
  which: "offered" | "installed" | "update";
  onClose(): void;
}) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const { plugin, which } = props;
  const mine = which === "offered" ? null : (plugin as Installed);
  const name = nameOf(plugin.id);
  const project = configProject.folder() ? projectFor(configProject.folder()).name : null;
  const [look, setLook] = createSignal<PluginLook | null>(null);
  const [busy, setBusy] = createSignal("");
  const [problem, setProblem] = createSignal("");
  const [shown, setShown] = createSignal("");
  const [ticked, setTicked] = createSignal(false);
  const [scope, setScope] = createSignal<Scope>("user");
  const worth = createMemo(() => findings(look()?.files ?? []));
  const running = () => look()?.files.filter(({ runs }) => runs).length ?? 0;
  const starts = () => look()?.parts.some(({ runs }) => runs) ?? false;
  const mustLook = () => which === "offered" && (running() > 0 || worth().length > 0 || starts());
  const canGo = () => !!look() && !busy() && (!mustLook() || ticked());

  const places: SelectOption<Scope>[] = [
    { value: "user", label: "Every project", detail: "Only you" },
    { value: "local", label: `${project}, only you`, detail: "Kept out of git" },
    { value: "project", label: `${project}, everyone`, detail: "Shared in git once you commit" },
  ];

  const read = async () => {
    setBusy("Looking inside…");
    setProblem("");
    try {
      const found = await store.look(plugin.id, which);
      setShown(
        findings(found.files)[0]?.file ?? found.files.find(({ runs }) => runs)?.name ?? found.files[0]?.name ?? "",
      );
      setLook(found);
    } catch (reason) {
      setProblem(problemOf(reason));
    }
    setBusy("");
  };
  onMount(() => {
    dialog.focus();
    void read();
  });
  onCleanup(() => returnTo?.focus());

  const attempt = async (doing: string, work: () => Promise<void>) => {
    setBusy(doing);
    setProblem("");
    try {
      await work();
      props.onClose();
    } catch (reason) {
      setProblem(problemOf(reason));
    }
    setBusy("");
  };
  const go = () => {
    const { commit } = look()!;
    if (which === "update") void attempt("Updating…", () => store.update(mine!, mine!.newer!, commit));
    else void attempt("Adding…", () => store.add(plugin.id, scope(), commit));
  };
  const notNow = () => {
    store.skip(plugin.id, mine!.newer!);
    props.onClose();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, props.onClose)}>
        <div class="confirm-scrim" onPointerDown={() => props.onClose()} />
        <div
          class="confirm config-add looking"
          role="dialog"
          aria-modal="true"
          aria-labelledby="plugin-title"
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id="plugin-title">
            {name}{" "}
            <Show when={which === "update" && versionsText(mine!.version, mine!.newer)}>
              {(versions) => <span class="config-versions">{versions()}</span>}
            </Show>
          </h2>
          <div class="config-dialog">
            <p class="config-add-about">
              {plugin.about || "It doesn't say what it's for."}
              <span>
                From {sourceOf(plugin.id)}
                <Show when={look()?.commit}>
                  {(commit) => (
                    <>
                      , version <span class="config-mono">{commit().slice(0, 7)}</span>
                    </>
                  )}
                </Show>
                <Show when={look()?.url}>
                  {(url) => (
                    <button
                      type="button"
                      class="strip-button quiet config-with-icon"
                      onClick={() => void openUrl(url())}
                    >
                      <LinkIcon /> {look()!.commit ? look()!.from : "Its page"}
                    </button>
                  )}
                </Show>
              </span>
            </p>
            <Show when={look()}>
              {(inside) => (
                <Show
                  when={which !== "update"}
                  fallback={
                    <Show
                      when={inside().changes.length}
                      fallback={<p class="config-note">Its files are the same as yours.</p>}
                    >
                      <ChangedFiles changes={inside().changes} />
                    </Show>
                  }
                >
                  <ul class="config-parts" tabIndex={0} aria-label="What it brings">
                    <For
                      each={distinctParts(inside().parts)}
                      fallback={<li class="config-hint">Nothing that Claude uses was found in it</li>}
                    >
                      {(part) => (
                        <li>
                          {ICONS[part.kind]() as Element}
                          <span class="config-rule-text">
                            {partText(part)}
                            <Show when={part.about}>
                              <span class="config-hint config-mono">{part.about}</span>
                            </Show>
                          </span>
                          <Show when={part.runs}>
                            <span class="config-whose">Can run</span>
                          </Show>
                          <Show when={inside().files.some((file) => file.name === part.file)}>
                            <button
                              type="button"
                              class="strip-button quiet"
                              aria-label={`Read ${part.file}`}
                              onClick={() => setShown(part.file!)}
                            >
                              Read
                            </button>
                          </Show>
                        </li>
                      )}
                    </For>
                  </ul>
                  <Show when={inside().files.length}>
                    <Inside files={inside().files} worth={worth()} shown={shown()} onShow={setShown} />
                  </Show>
                  <Show when={inside().others}>
                    <p class="config-note">
                      {inside().others === 1 ? "1 other file isn't" : `${inside().others} other files aren't`} shown,
                      such as pictures and notes for people.
                    </p>
                  </Show>
                </Show>
              )}
            </Show>
            <Show when={look()?.unread.length}>
              <p class="config-note" data-tip={look()!.unread.slice(0, 20).join("\n")}>
                {look()!.unread.length === 1 ? "1 file was" : `${look()!.unread.length} files were`} too big to show
                here. Read {look()!.unread.length === 1 ? "it" : "them"} on the plugin's page.
              </p>
            </Show>
            <Show when={problem()}>
              <Strip failed title={look() ? "That didn't work" : "Can't look inside"} body={problem()}>
                <Show when={!look()}>
                  <button type="button" class="strip-button" onClick={() => void read()}>
                    Try again
                  </button>
                </Show>
              </Strip>
            </Show>
          </div>
          <Show when={which === "offered" && look()}>
            <div class="config-choices">
              <Show when={which === "offered" && look() && project}>
                <div class="config-field">
                  <span class="config-label">For</span>
                  <SelectMenu
                    label="For"
                    value={scope()}
                    text={places.find(({ value }) => value === scope())!.label}
                    options={places}
                    onSelect={setScope}
                  />
                </div>
              </Show>
              <Show when={mustLook()}>
                <label class="config-tick">
                  <input type="checkbox" checked={ticked()} onChange={(e) => setTicked(e.currentTarget.checked)} />
                  {running()
                    ? canRunText(running())
                    : starts()
                      ? "I looked at what it runs"
                      : "I read the places above"}
                </label>
              </Show>
            </div>
          </Show>
          <div class="confirm-foot">
            <Show when={busy()}>
              <span class="config-busy" role="status">
                <Spinner /> {busy()}
              </span>
            </Show>
            <Show
              when={which !== "installed"}
              fallback={
                <button type="button" class="confirm-action" onClick={() => props.onClose()}>
                  Close
                </button>
              }
            >
              <button
                type="button"
                class="confirm-cancel"
                onClick={() => (which === "update" && look() ? notNow() : props.onClose())}
              >
                {which === "update" && look() ? "Not now" : "Cancel"}
              </button>
              <button type="button" class="confirm-action" disabled={!canGo()} onClick={go}>
                {which === "update" ? "Update" : "Add plugin"}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
}
