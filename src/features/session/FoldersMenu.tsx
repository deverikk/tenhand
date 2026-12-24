import { createResource, For } from "solid-js";
import { FolderIcon } from "../../ui/commandIcons";
import { foldersLabel } from "./extraFolders";
import { folderParent } from "./folders";
import { baseName } from "./paths";
import { createPopover } from "./SessionOptions";
import "./FoldersMenu.css";

/** The folders Claude can use besides the session's own; there once one was added. */
export function FoldersMenu(props: {
  own: string;
  folders: string[];
  home: string;
  running: boolean;
  checkFolders(paths: string[]): Promise<boolean[]>;
  busyElsewhere(path: string): boolean;
  onAdd(): void;
  onRemove(path: string): void;
  onLeave(): void;
}) {
  const popover = createPopover();
  const [there] = createResource(
    () => popover.open() && [...props.folders],
    (paths) => props.checkFolders(paths).catch(() => paths.map(() => true)),
  );
  const gone = (index: number) => there.latest?.[index] === false;
  const note = (path: string, index: number) =>
    gone(index)
      ? "Not found. The drive may be disconnected"
      : props.busyElsewhere(path)
        ? "Another session is working here"
        : folderParent(path, props.home);

  let list: HTMLUListElement | undefined;
  const remove = (path: string, index: number) => {
    props.onRemove(path);
    if (!props.folders.length) return props.onLeave();
    const rows = list?.querySelectorAll<HTMLElement>(".folders-remove");
    rows?.[Math.min(index, rows.length - 1)]?.focus();
  };

  return (
    <div class="session-options" ref={popover.root}>
      <button
        type="button"
        class="menu-trigger folders-trigger"
        ref={popover.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open()}
        aria-label={`Claude can use ${foldersLabel(props.folders.length)}`}
        data-tip="Folders Claude can use"
        onClick={popover.toggle}
      >
        <FolderIcon />
        <span>{foldersLabel(props.folders.length)}</span>
      </button>
      <popover.Panel class="folders-panel" label="Folders Claude can use">
        <p class="menu-label">Folders Claude can use</p>
        <ul class="folders-list" ref={list}>
          <li class="folders-row">
            <FolderIcon />
            <span class="folders-text" data-tip={props.own}>
              <b>{props.own ? baseName(props.own) : "Its own folder"}</b>
              <small>{props.own ? `${folderParent(props.own, props.home)} · ` : ""}this session's folder</small>
            </span>
          </li>
          <For each={props.folders}>
            {(path, index) => (
              <li class="folders-row" classList={{ gone: gone(index()) }}>
                <FolderIcon />
                <span class="folders-text" data-tip={path}>
                  <b>{baseName(path)}</b>
                  <small>{note(path, index())}</small>
                </span>
                <button
                  type="button"
                  class="folders-remove"
                  aria-label={`Take ${baseName(path)} away from this session`}
                  data-tip={props.running ? "Take away once Claude finishes" : "Take away"}
                  onClick={() => remove(path, index())}
                  onKeyDown={(e) => {
                    if (e.key !== "Delete") return;
                    e.preventDefault();
                    remove(path, index());
                  }}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                  </svg>
                </button>
              </li>
            )}
          </For>
        </ul>
        <div class="menu-sep" role="separator" />
        <button
          type="button"
          class="options-item"
          onClick={() => {
            popover.close();
            props.onAdd();
          }}
        >
          Add a folder…
        </button>
      </popover.Panel>
    </div>
  );
}
