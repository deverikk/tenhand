import { createSignal, For, onCleanup, Show } from "solid-js";
import { folderParent, hasFolder } from "./folders";
import { baseName, samePath } from "./paths";
import { exitOnClose } from "../../ui/motion";
import "../../ui/Menu.css";
import "./FolderMenu.css";
import { createTypeAhead } from "../../ui/typeAhead";

interface FolderMenuProps {
  folder: string;
  pinned: string[];
  recent: string[];
  home: string;
  locked: boolean;
  sessionPath: string;
  checkFolders(paths: string[]): Promise<boolean[]>;
  onSelect(path: string): void;
  onClear(): void;
  onBrowse(): void;
  onForget(paths: string[]): void;
  onTogglePin(path: string): void;
  onClearRecent(): void;
  onReveal(): void;
  onCopy(): Promise<void>;
}

const FolderIcon = () => (
  <svg class="folder-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  </svg>
);

const PinIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 2.5h4M8 9v4.5" />
    <path class="pin-head" d="M7 2.5v4L4.5 9h7L9 6.5v-4z" />
  </svg>
);

export function FolderMenu(props: FolderMenuProps) {
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let menu: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [missing, setMissing] = createSignal<string[]>([]);

  const recentShown = () =>
    props.folder && !hasFolder(props.pinned, props.folder) && !hasFolder(props.recent, props.folder)
      ? [props.folder, ...props.recent]
      : props.recent;
  const allShown = () => [...props.pinned, ...recentShown()];
  const items = () => [...(menu?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  const checkMissing = async () => {
    const paths = allShown();
    const exists = await props.checkFolders(paths).catch(() => paths.map(() => true));
    setMissing(paths.filter((_, i) => !exists[i]));
  };

  const show = () => {
    setOpen(true);
    addEventListener("pointerdown", onOutside, true);
    void checkMissing();
    queueMicrotask(() => (menu?.querySelector<HTMLElement>("[aria-checked=true]") ?? items()[0])?.focus());
  };

  function close(refocus = false) {
    setOpen(false);
    setCopied(false);
    removeEventListener("pointerdown", onOutside, true);
    if (refocus) trigger.focus();
  }
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  const toggle = () => {
    if (open()) return close();
    if (!props.locked && !allShown().length) return props.onBrowse();
    show();
  };

  const pick = (run: () => void) => {
    close();
    run();
  };

  const focusItem = (index: number) => {
    const list = items();
    list[(index + list.length) % list.length]?.focus();
  };

  const keepFocus = (path: string, change: () => void) => {
    const index = items().findIndex((item) => item.dataset.path === path);
    change();
    const moved = items().find((item) => item.dataset.path === path);
    if (moved) moved.focus();
    else focusItem(Math.min(index, items().length - 1));
  };

  const typeAhead = createTypeAhead();

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const index = items().indexOf(document.activeElement as HTMLElement);
    const path = (document.activeElement as HTMLElement | null)?.dataset.path;
    if (e.key === "ArrowDown") focusItem(index + 1);
    else if (e.key === "ArrowUp") focusItem(index - 1);
    else if (e.key === "Home") focusItem(0);
    else if (e.key === "End") focusItem(-1);
    else if (e.key === "Escape") close(true);
    else if (e.key === "Tab") return close();
    else if (e.key === "Delete" && path) keepFocus(path, () => props.onForget([path]));
    else if (e.key.toLowerCase() === "p" && path) keepFocus(path, () => props.onTogglePin(path));
    else return void typeAhead(e, items());
    e.preventDefault();
  };

  const copy = async () => {
    await props.onCopy();
    setCopied(true);
    setTimeout(() => open() && close(true), 700);
  };

  const removeMissing = () => {
    props.onForget(missing());
    setMissing([]);
    focusItem(0);
  };

  const FolderRow = (row: { path: string }) => {
    const current = () => samePath(row.path, props.folder);
    const pinned = () => hasFolder(props.pinned, row.path);
    const gone = () => hasFolder(missing(), row.path);
    return (
      <div class="menu-row" classList={{ pinned: pinned() }}>
        <button
          type="button"
          role="menuitemradio"
          class="menu-item folder-item"
          classList={{ gone: gone() }}
          aria-checked={current()}
          aria-disabled={gone() && !current()}
          data-path={row.path}
          data-tip={gone() ? `${row.path}\nThis folder doesn't exist anymore.` : row.path}
          onClick={() => !gone() && pick(() => props.onSelect(row.path))}
        >
          <FolderIcon />
          <span class="folder-text">
            <span class="folder-name">{baseName(row.path)}</span>
            <span class="folder-parent">{gone() ? "Not found" : folderParent(row.path, props.home)}</span>
          </span>
          <Show when={current()}>
            <svg class="menu-check" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m3.5 8.5 3 3 6-7" />
            </svg>
          </Show>
        </button>
        <button
          type="button"
          class="menu-pin"
          tabindex="-1"
          aria-label={pinned() ? `Unpin ${baseName(row.path)}` : `Pin ${baseName(row.path)}`}
          data-tip={pinned() ? "Unpin" : "Pin to top"}
          onClick={() => keepFocus(row.path, () => props.onTogglePin(row.path))}
        >
          <PinIcon />
        </button>
      </div>
    );
  };

  return (
    <div class="folder-menu" ref={root}>
      <button
        type="button"
        class="menu-trigger"
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open()}
        data-tip={props.folder || "No folder: Claude works in a private scratch folder"}
        aria-label={props.folder ? `Working folder: ${baseName(props.folder)}` : "Working folder: none"}
        onClick={toggle}
      >
        <FolderIcon />
        <span>{props.folder ? baseName(props.folder) : "No folder"}</span>
        <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      <Show when={open()}>
        <div
          class="menu"
          role="menu"
          aria-label="Working folder"
          ref={(el) => {
            menu = el;
            exitOnClose(el);
          }}
          onKeyDown={onMenuKeyDown}
        >
          <Show
            when={!props.locked}
            fallback={
              <>
                <p class="menu-note">
                  <Show when={props.sessionPath}>
                    <span class="menu-path">{props.sessionPath}</span>
                  </Show>
                  {props.folder
                    ? "This session stays in the folder it started in."
                    : "No folder was chosen, so this chat has its own scratch folder."}
                </p>
                <Show when={props.sessionPath}>
                  <div class="menu-sep" role="separator" />
                  <button type="button" role="menuitem" class="menu-item" onClick={() => pick(props.onReveal)}>
                    Show in File Explorer
                  </button>
                  <button type="button" role="menuitem" class="menu-item" onClick={copy}>
                    {copied() ? "Copied" : "Copy path"}
                  </button>
                </Show>
              </>
            }
          >
            <Show when={props.pinned.length}>
              <p class="menu-label">Pinned</p>
              <For each={props.pinned}>{(path) => <FolderRow path={path} />}</For>
            </Show>
            <Show when={recentShown().length}>
              <p class="menu-label">Recent</p>
              <For each={recentShown()}>{(path) => <FolderRow path={path} />}</For>
            </Show>
            <Show when={allShown().length}>
              <div class="menu-sep" role="separator" />
            </Show>
            <button type="button" role="menuitem" class="menu-item" onClick={() => pick(props.onBrowse)}>
              Open folder…
            </button>
            <Show when={props.folder}>
              <button type="button" role="menuitem" class="menu-item" onClick={() => pick(props.onClear)}>
                No folder
              </button>
            </Show>
            <Show when={missing().length}>
              <button type="button" role="menuitem" class="menu-item subtle" onClick={removeMissing}>
                Remove missing folders
              </button>
            </Show>
            <Show when={props.recent.length}>
              <button type="button" role="menuitem" class="menu-item subtle" onClick={() => pick(props.onClearRecent)}>
                Clear recent folders
              </button>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
