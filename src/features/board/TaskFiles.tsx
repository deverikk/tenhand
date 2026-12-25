import { invoke } from "@tauri-apps/api/core";
import { createSignal, For, onMount, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { openInEditor } from "../editor";
import { AttachmentTray, createDrop, createTray, pastedName, quotedPath } from "../session";
import { board, type Card } from "./cards";
import { copyPlace, readLink, savedFiles, savedLinks } from "./cardFiles";
import { CrossIcon, LinkIcon, PlusIcon } from "./icons";
import { addressIn, linkName, shortAddress, type CardLink } from "./links";

/** The files and links of a task while it is written. */
export function createTaskFiles(card: Card | undefined, onFolder: (path: string) => void) {
  const before = card ? savedFiles(card) : [];
  const owner = before.map(copyPlace).find(Boolean)?.owner ?? crypto.randomUUID();
  const place = () => ({ cwd: board.project() || null, project: board.project() || null });
  const tray = createTray({ sessionId: owner, place, onFolder: (path) => onFolder(quotedPath(path)) });
  void tray.bringBack(before, true);
  const [links, setLinks] = createSignal<(CardLink & { reading?: boolean })[]>(card ? savedLinks(card) : []);

  const saved = <T,>(list: readonly T[]) => (list.length ? JSON.stringify(list) : null);

  return {
    tray,
    links,
    addLink(url: string) {
      if (links().some((link) => link.url === url)) return;
      setLinks((all) => [...all, { url, title: "", about: "", reading: true }]);
      void readLink(url).then((read) => setLinks((all) => all.map((link) => (link.url === url ? read : link))));
    },
    removeLink: (url: string) => setLinks((all) => all.filter((link) => link.url !== url)),
    /** Waits for the files; false when one can't go, which its tile then says. */
    settle: () => tray.settle(),
    draft: () => ({
      attachments: saved(tray.ready()),
      links: saved(links().map(({ url, title, about }) => ({ url, title, about }))),
    }),
    /** Once the task is saved, copies it no longer has can go. */
    tidy() {
      const now = new Set(tray.ready().map(({ path }) => path));
      for (const file of before) {
        const copy = copyPlace(file);
        if (copy && !now.has(file.path))
          void invoke("remove_attachment", { sessionId: copy.owner, id: copy.id }).catch(() => {});
      }
    },
  };
}

export type TaskFilesStore = ReturnType<typeof createTaskFiles>;

/** Takes a pasted file or picture, or an address on a line of its own, away from the text. */
export async function pasteIntoTask(e: ClipboardEvent & { currentTarget: HTMLTextAreaElement }, files: TaskFilesStore) {
  const text = e.clipboardData?.getData("text/plain");
  if (text) {
    const address = addressIn(text);
    if (!address) return;
    const { value, selectionStart, selectionEnd } = e.currentTarget;
    const alone = /(^|\n)$/.test(value.slice(0, selectionStart)) && /^(\n|$)/.test(value.slice(selectionEnd));
    if (alone) e.preventDefault();
    return files.addLink(address);
  }
  const pasted = [...(e.clipboardData?.files ?? [])];
  if (!pasted.length) return;
  e.preventDefault();
  const paths = await invoke<string[]>("clipboard_files").catch(() => []);
  if (paths.length) return files.tray.addPaths(paths);
  for (const file of pasted) {
    if (file.type.startsWith("image/")) files.tray.addPicture(pastedName(file, new Date()), file);
  }
}

export function TaskFiles(props: {
  files: TaskFilesStore;
  dropTarget(): HTMLElement;
  onLeave(): void;
  onError(text: string): void;
}) {
  let address!: HTMLInputElement;
  let add!: HTMLButtonElement;
  const [adding, setAdding] = createSignal(false);
  const [wrong, setWrong] = createSignal(false);
  const { files } = props;

  const dragged = createDrop({
    folderTarget: () => undefined,
    takesFolder: () => false,
    onFolder: () => {},
    fileTarget: () => props.dropTarget(),
    takesFiles: () => true,
    onFiles: files.tray.addPaths,
    areFolders: (paths) => executeCommand<boolean[]>("session.foldersExist", { paths }),
  });

  const close = () => {
    setAdding(false);
    setWrong(false);
    add.focus();
  };
  const choose = async () => {
    const picked = await executeCommand<string[] | null>("session.chooseFiles", { defaultPath: board.project() });
    if (picked) files.tray.addPaths(picked);
    close();
  };
  const addAddress = () => {
    const written = address.value.trim();
    const url = addressIn(written) ?? addressIn(`https://${written}`);
    if (!url || !new URL(url).host.includes(".")) return setWrong(true);
    files.addLink(url);
    close();
  };
  const openFile = async (path: string) => {
    if (await openInEditor({ path })) props.onError("That file couldn't be opened in your editor.");
  };

  return (
    <div class="task-files">
      <Show when={files.tray.items().length}>
        <AttachmentTray
          items={files.tray.items()}
          onRemove={files.tray.remove}
          onOpenFile={({ path }) => void openFile(path)}
          onLeave={() => props.onLeave()}
        />
      </Show>
      <Show when={files.links().length}>
        <div class="task-links" role="list" aria-label="Links">
          <For each={files.links()}>
            {(link) => (
              <div class="attachment" role="listitem">
                <span class="attachment-open task-link" data-tip={link.url}>
                  <Show when={!link.reading} fallback={<Spinner />}>
                    <LinkIcon />
                  </Show>
                  <span class="attachment-words">
                    <b>{link.reading ? `Reading ${shortAddress(link.url)}` : linkName(link)}</b>
                    <Show when={link.about}>
                      <span>{link.about}</span>
                    </Show>
                  </span>
                </span>
                <button
                  type="button"
                  class="attachment-remove"
                  aria-label={`Remove ${linkName(link)}`}
                  onClick={() => files.removeLink(link.url)}
                >
                  <CrossIcon />
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={dragged()}>
        <div class="task-drop">Drop to add to this task</div>
      </Show>
      <Show
        when={adding()}
        fallback={
          <button type="button" class="task-add" ref={add} onClick={() => setAdding(true)}>
            <PlusIcon />
            Add file or link
          </button>
        }
      >
        <div
          class="task-adding"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "Enter" && e.target === address) addAddress();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <input
            class="task-input"
            aria-label="Address"
            aria-invalid={wrong()}
            placeholder="Paste an address"
            ref={(el) => {
              address = el;
              onMount(() => el.focus());
            }}
            onInput={() => setWrong(false)}
          />
          <button type="button" class="board-button" onClick={addAddress}>
            Add
          </button>
          <button type="button" class="board-button" onClick={() => void choose()}>
            Choose files…
          </button>
          <Show when={wrong()}>
            <span class="task-wrong" role="alert">
              That isn't a web address.
            </span>
          </Show>
        </div>
      </Show>
      <span class="visually-hidden" aria-live="polite">
        {files.tray.spoken()}
      </span>
    </div>
  );
}
