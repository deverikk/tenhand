import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { createSignal, Match, onCleanup, onMount, Show, Switch, type JSX } from "solid-js";
import { executeCommand } from "../../core";
import { chooseEditor, editorAction, openInEditor, type EditorProblem } from "../editor";
import { fileLinkAt, isGone, linkOf, refreshLink, type FileLink, type FileTarget } from "./fileChips";
import { likelyTarget } from "./fileRefs";
import { baseName } from "./paths";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import type { ShownFile } from "./shownFile";

type Action = "open" | "editor" | "changes" | "copy" | "reveal";

type Card =
  | { kind: "gone"; path: string; renamed: FileTarget | null }
  | { kind: "outside"; target: FileTarget; go(): void }
  | { kind: "editor"; target: FileTarget; problem: EditorProblem }
  | { kind: "failed"; text: string };

type Popup = { chip: HTMLElement } & (
  | { kind: "menu"; at: { x: number; y: number }; link: FileLink }
  | { kind: "which"; at: { x: number; y: number }; link: FileLink; then: Action }
  | { kind: "card"; card: Card }
);

const GAP = 6;
const EDGE = 8;

// A picked file holds for the other links with that name in the same message.
const chosen = new Map<string, string>();
const choiceKey = (link: FileLink) => `${link.context.message}|${link.ref.path}`;

const below = (chip: HTMLElement) => {
  const box = chip.getBoundingClientRect();
  return { x: box.left, y: box.bottom + GAP };
};

function CardBox(props: { chip: HTMLElement; label: string; onClose(refocus: boolean): void; children: JSX.Element }) {
  let card!: HTMLDivElement;
  const outside = (e: Event) => {
    if (!card.contains(e.target as Node)) props.onClose(false);
  };
  onMount(() => {
    const at = props.chip.getBoundingClientRect();
    const size = card.getBoundingClientRect();
    const above = at.bottom + GAP + size.height > innerHeight - EDGE && at.top - GAP - size.height > EDGE;
    card.style.left = `${Math.min(Math.max(at.left, EDGE), innerWidth - size.width - EDGE)}px`;
    card.style.top = `${above ? at.top - GAP - size.height : at.bottom + GAP}px`;
    (card.querySelector<HTMLElement>("[data-first]") ?? card.querySelector("button"))?.focus();
    addEventListener("pointerdown", outside, true);
    addEventListener("scroll", outside, true);
  });
  onCleanup(() => {
    removeEventListener("pointerdown", outside, true);
    removeEventListener("scroll", outside, true);
  });
  return (
    <div
      class="link-card file-card"
      ref={card}
      role="dialog"
      aria-label={props.label}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        props.onClose(true);
      }}
    >
      {props.children}
    </div>
  );
}

/** Clicks, keys and menus of the file links in replies. */
export function FileLinks() {
  const [popup, setPopup] = createSignal<Popup | null>(null);
  const close = (refocus: boolean) => {
    const chip = popup()?.chip;
    setPopup(null);
    if (refocus && chip?.isConnected) chip.focus();
  };
  const show = (chip: HTMLElement, card: Card) => setPopup({ kind: "card", chip, card });
  const failed = (chip: HTMLElement, what: string) => (error: unknown) =>
    show(chip, { kind: "failed", text: `${what}: ${String(error)}` });

  const openInPane = (link: FileLink, target: FileTarget) => {
    const file: ShownFile = {
      path: target.path,
      shown: target.shown,
      outside: target.outside,
      line: link.ref.line,
      endLine: link.ref.endLine,
      remembered: link.remembered?.lineText ?? link.lineText ?? null,
    };
    return executeCommand("session.showFile", file);
  };

  async function edit(chip: HTMLElement, link: FileLink, target: FileTarget) {
    const remembered = link.remembered?.lineText ?? link.lineText ?? null;
    const problem = await openInEditor({ path: target.path, line: link.ref.line, remembered });
    if (problem) show(chip, { kind: "editor", target, problem });
  }

  async function open(chip: HTMLElement, link: FileLink, target: FileTarget, action: "open" | "editor") {
    const go = async () => {
      try {
        if (target.folder) await invoke("open_folder", { path: target.path });
        else if (action === "editor") await edit(chip, link, target);
        else await openInPane(link, target);
      } catch (error) {
        failed(chip, "Couldn't open it")(error);
      }
    };
    if (target.outside) show(chip, { kind: "outside", target, go: () => void go() });
    else await go();
  }

  async function act(chip: HTMLElement, action: Action, picked?: FileTarget) {
    const before = linkOf(chip);
    if (!before) return;
    try {
      const link = await refreshLink(before);
      if (isGone(link)) {
        const path = link.remembered?.path ?? link.ref.path;
        if (action === "copy") return await navigator.clipboard.writeText(path);
        const renamed = await invoke<FileTarget | null>("renamed_file", { cwd: link.context.cwd, path });
        return show(chip, { kind: "gone", path, renamed });
      }
      const earlier = chosen.get(choiceKey(link));
      const target =
        picked ??
        link.targets.find((other) => other.path === earlier) ??
        link.targets.find((other) => other.path === link.remembered?.path) ??
        likelyTarget(link.targets, link.context.touched());
      if (!target) return void setPopup({ kind: "which", chip, at: below(chip), link, then: action });
      if (action === "copy") await navigator.clipboard.writeText(target.path);
      else if (action === "reveal") await revealItemInDir(target.path);
      else if (action === "changes") await executeCommand("session.review", { path: target.shown });
      else await open(chip, link, target, action);
    } catch (error) {
      failed(chip, "Couldn't open it")(error);
    }
  }

  const menuActions = (chip: HTMLElement, link: FileLink): MenuAction[] => {
    const only = link.targets.length === 1 ? link.targets[0] : null;
    const file: MenuAction[] = [
      { label: editorAction(), shortcut: "Ctrl+click", run: () => void act(chip, "editor") },
      {
        label: "Show changes",
        disabledReason: only?.outside ? "This file is outside the project" : undefined,
        run: () => void act(chip, "changes"),
      },
    ];
    return [
      { label: "Open", shortcut: "Enter", run: () => void act(chip, "open") },
      ...(only?.folder ? [] : file),
      { label: "Copy path", separated: true, run: () => void act(chip, "copy") },
      { label: "Show in File Explorer", run: () => void act(chip, "reveal") },
    ];
  };

  onMount(() => {
    const click = (e: MouseEvent) => {
      const chip = fileLinkAt(e.target);
      if (!chip) return;
      e.preventDefault();
      void act(chip, e.ctrlKey ? "editor" : "open");
    };
    const key = (e: KeyboardEvent) => {
      const chip = e.key === "Enter" ? fileLinkAt(e.target) : null;
      if (!chip) return;
      e.preventDefault();
      void act(chip, e.ctrlKey ? "editor" : "open");
    };
    const menu = (e: MouseEvent) => {
      const chip = fileLinkAt(e.target);
      const link = chip && linkOf(chip);
      if (!link) return;
      e.preventDefault();
      // Shift+F10 reports no pointer position.
      const at = e.button === 2 && e.clientX ? { x: e.clientX, y: e.clientY } : below(chip);
      setPopup({ kind: "menu", chip, at, link });
    };
    document.addEventListener("click", click);
    document.addEventListener("keydown", key);
    document.addEventListener("contextmenu", menu);
    onCleanup(() => {
      document.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
      document.removeEventListener("contextmenu", menu);
    });
  });

  const reveal = (chip: HTMLElement, path: string) => {
    close(true);
    void revealItemInDir(path).catch(failed(chip, "Couldn't show it"));
  };

  const CardBody = (props: { chip: HTMLElement; card: Card }) => (
    <Switch>
      <Match when={props.card.kind === "gone" && props.card}>
        {(card) => (
          <>
            <b>{baseName(card().path)} isn't there any more</b>
            <p>
              {card().renamed
                ? `It was renamed to ${card().renamed!.shown}.`
                : "It was deleted or moved after Claude wrote this."}
            </p>
            <div class="file-card-actions">
              <button
                type="button"
                class="link-card-button quiet"
                onClick={() => {
                  close(true);
                  void navigator.clipboard.writeText(card().path).catch(failed(props.chip, "Couldn't copy it"));
                }}
              >
                Copy path
              </button>
              <Show when={card().renamed}>
                {(renamed) => (
                  <button
                    type="button"
                    class="link-card-button primary"
                    data-first
                    onClick={() => {
                      const link = linkOf(props.chip);
                      close(false);
                      if (link) void open(props.chip, link, renamed(), "open");
                    }}
                  >
                    Open the new file
                  </button>
                )}
              </Show>
            </div>
          </>
        )}
      </Match>
      <Match when={props.card.kind === "outside" && props.card}>
        {(card) => (
          <>
            <b>Open a {card().target.folder ? "folder" : "file"} outside this project?</b>
            <p class="file-card-path">{card().target.path}</p>
            <Show when={card().target.program}>
              <p>Programs and scripts aren't opened from a link.</p>
            </Show>
            <div class="file-card-actions">
              <button type="button" class="link-card-button" data-first onClick={() => close(true)}>
                Cancel
              </button>
              <Show
                when={card().target.program}
                fallback={
                  <button
                    type="button"
                    class="link-card-button primary"
                    onClick={() => {
                      const go = card().go;
                      close(false);
                      go();
                    }}
                  >
                    Open {card().target.folder ? "folder" : "file"}
                  </button>
                }
              >
                <button
                  type="button"
                  class="link-card-button primary"
                  onClick={() => reveal(props.chip, card().target.path)}
                >
                  Show in File Explorer
                </button>
              </Show>
            </div>
          </>
        )}
      </Match>
      <Match when={props.card.kind === "editor" && props.card}>
        {(card) => (
          <>
            <b>{card().problem.title}</b>
            <p>{card().problem.body}</p>
            <div class="file-card-actions">
              <Show
                when={card().problem.kind === "gone"}
                fallback={
                  <button
                    type="button"
                    class="link-card-button quiet"
                    onClick={() => reveal(props.chip, card().target.path)}
                  >
                    Show in File Explorer
                  </button>
                }
              >
                <button
                  type="button"
                  class="link-card-button quiet"
                  onClick={() => {
                    const { target } = card();
                    close(true);
                    void openInEditor({ path: target.path }, true)
                      .then((problem) => problem && show(props.chip, { kind: "editor", target, problem }))
                      .catch(failed(props.chip, "Couldn't open it"));
                  }}
                >
                  Use default app once
                </button>
              </Show>
              <button
                type="button"
                class="link-card-button primary"
                data-first
                onClick={() => {
                  close(false);
                  chooseEditor();
                }}
              >
                Choose an editor
              </button>
            </div>
          </>
        )}
      </Match>
      <Match when={props.card.kind === "failed" && props.card}>
        {(card) => (
          <>
            <p>{card().text}</p>
            <div class="file-card-actions">
              <button type="button" class="link-card-button" onClick={() => close(true)}>
                Close
              </button>
            </div>
          </>
        )}
      </Match>
    </Switch>
  );

  return (
    <Show when={popup()} keyed>
      {(shown) => (
        <Switch>
          <Match when={shown.kind === "menu" && shown}>
            {(menu) => (
              <SessionMenu
                label="File link"
                at={menu().at}
                actions={menuActions(shown.chip, menu().link)}
                onClose={close}
              />
            )}
          </Match>
          <Match when={shown.kind === "which" && shown}>
            {(which) => (
              <SessionMenu
                label={`Which ${baseName(which().link.ref.path)}?`}
                heading
                wide
                at={which().at}
                actions={which().link.targets.map((target) => ({
                  label: target.shown,
                  run: () => {
                    chosen.set(choiceKey(which().link), target.path);
                    void act(shown.chip, which().then, target);
                  },
                }))}
                onClose={close}
              />
            )}
          </Match>
          <Match when={shown.kind === "card" && shown}>
            {(card) => (
              <CardBox chip={shown.chip} label="File link" onClose={close}>
                <CardBody chip={shown.chip} card={card().card} />
              </CardBox>
            )}
          </Match>
        </Switch>
      )}
    </Show>
  );
}
