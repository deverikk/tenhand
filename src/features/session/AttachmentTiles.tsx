import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { spokenName, tilesThatFit, tooltipOf } from "./attachments";
import type { TrayItem } from "./attachmentTray";
import { viewer } from "./AttachmentViewer";
import { pictureUrl } from "./preparePicture";
import type { Attachment } from "./protocol";
import type { ShownFile } from "./shownFile";
import { linesFrom } from "./terminalLines";
import "./AttachmentTiles.css";

const GAP = 7;
const MORE_WIDTH = 44;
/** Narrower than this, the tiles may wrap once. */
const NARROW = 360;

const PICTURE = "M3 3h10v10H3zM3 11l3-3 2.5 2.5L10.5 9 13 11M10 6h.01";
const FILE = "M4 2.5h5l3 3v8H4zM9 2.5v3h3";
const TEXT = "M3.5 4h9M3.5 7h9M3.5 10h6";
const TERMINAL = "m3.5 5 3 3-3 3M8.5 11.5h4";
const CROSS = "M4.5 4.5l7 7m0-7l-7 7";

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);
export const PictureIcon = () => icon(PICTURE);

type Tile = Attachment & Partial<Pick<TrayItem, "state" | "note">>;

const kindIcon = ({ kind, about }: Attachment) =>
  icon(kind === "image" ? PICTURE : kind !== "text" ? FILE : linesFrom(about) === "terminal" ? TERMINAL : TEXT);

function Thumbnail(props: { tile: Tile; onGone(): void }) {
  const [url] = createResource(
    () => props.tile.path,
    (path) =>
      pictureUrl(path).catch(() => {
        props.onGone();
        return null;
      }),
  );
  return <Show when={url()}>{(src) => <img src={src()} alt="" draggable={false} />}</Show>;
}

function TileView(props: {
  tile: Tile;
  label: string;
  tabIndex?: number;
  onOpen(e: MouseEvent): void;
  onRemove?(): void;
  onFocus?(): void;
}) {
  const [missing, setMissing] = createSignal(false);
  const picture = () => props.tile.kind === "image" && (props.tile.state ?? "ready") === "ready" && !missing();
  const failed = () => props.tile.state === "failed";
  onMount(() => {
    if (props.tile.state || props.tile.kind === "image") return;
    invoke<boolean>("attachment_exists", { path: props.tile.path }).then(
      (there) => setMissing(!there),
      () => {},
    );
  });
  const note = () => (missing() ? "Not on this computer any more" : (props.tile.note ?? props.tile.about));

  return (
    <div class="attachment" classList={{ picture: picture(), failed: failed() }} role="listitem">
      <button
        type="button"
        class="attachment-open"
        aria-label={[props.label, failed() || missing() ? note() : ""].filter(Boolean).join(", ")}
        data-tip={failed() || missing() ? note() : tooltipOf(props.tile)}
        tabIndex={props.tabIndex}
        aria-disabled={failed() || missing() || props.tile.state === "working"}
        onFocus={() => props.onFocus?.()}
        onClick={(e) => !failed() && !missing() && props.tile.state !== "working" && props.onOpen(e)}
      >
        <Show
          when={picture()}
          fallback={
            <>
              <Switch fallback={kindIcon(props.tile)}>
                <Match when={props.tile.state === "working"}>
                  <Spinner />
                </Match>
                <Match when={failed()}>
                  <span class="attachment-problem" aria-hidden="true" />
                </Match>
              </Switch>
              <span class="attachment-words">
                <b>{props.tile.name}</b>
                <Show when={note()}>
                  <span>{note()}</span>
                </Show>
              </span>
            </>
          }
        >
          <Thumbnail tile={props.tile} onGone={() => setMissing(true)} />
        </Show>
      </button>
      <Show when={props.onRemove}>
        <button
          type="button"
          class="attachment-remove"
          tabIndex={-1}
          aria-label={`Remove ${props.tile.name}`}
          onClick={() => props.onRemove!()}
        >
          {icon(CROSS)}
        </button>
      </Show>
    </div>
  );
}

const openFile = ({ path, name, kind }: Attachment) =>
  void executeCommand("session.showFile", {
    path,
    shown: name,
    outside: kind !== "project",
    line: null,
    endLine: null,
    remembered: null,
  } satisfies ShownFile);

const isPicture = (tile: Tile) => tile.kind === "image" && (tile.state ?? "ready") === "ready";

/** The attachments of a message being written, on one line above its text. */
export function AttachmentTray(props: {
  items: TrayItem[];
  onRemove(id: string): void;
  onOpenText?(id: string): void;
  /** Without it, a file opens beside the chat. */
  onOpenFile?(item: TrayItem): void;
  onLeave(): void;
}) {
  let list!: HTMLDivElement;
  const shown = () => props.items.filter((item) => !item.hidden);
  const [all, setAll] = createSignal(false);
  const [fitting, setFitting] = createSignal(Infinity);
  const [at, setAt] = createSignal(0);
  const visible = () => (all() ? shown().length : Math.min(fitting(), shown().length));

  const measure = () => {
    const widths = [...list.querySelectorAll<HTMLElement>(".attachment")].map((tile) => tile.offsetWidth);
    const style = getComputedStyle(list);
    const room = list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (room > 0) setFitting(tilesThatFit(widths, room, list.clientWidth < NARROW ? 2 : 1, GAP, MORE_WIDTH));
  };
  onMount(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    onCleanup(() => observer.disconnect());
  });
  createEffect(on(() => shown().map(({ name, note, about, state }) => [name, note, about, state]), measure));
  createEffect(() => shown().length < 2 && setAll(false));

  const focusTile = (index: number) => {
    const tiles = list.querySelectorAll<HTMLElement>(".attachment-open");
    const next = Math.max(0, Math.min(index, visible() - 1));
    setAt(next);
    if (tiles[next]) tiles[next].focus();
    else props.onLeave();
  };
  const remove = (index: number, refocus: boolean) => {
    props.onRemove(shown()[index].id);
    if (refocus) queueMicrotask(() => focusTile(index));
  };
  const open = (item: TrayItem) => {
    if (item.kind === "text") return props.onOpenText?.(item.id);
    if (item.kind !== "image") return (props.onOpenFile ?? openFile)(item);
    const pictures = shown().filter(isPicture);
    viewer.show({
      tiles: pictures,
      index: pictures.indexOf(item),
      onRemove: (index) => props.onRemove(pictures[index].id),
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || !(e.target as HTMLElement).matches(".attachment-open")) return;
    if (e.key === "ArrowLeft") focusTile(at() - 1);
    else if (e.key === "ArrowRight") focusTile(at() + 1);
    else if (e.key === "Delete" || e.key === "Backspace") remove(at(), true);
    else if (e.key === "Escape") props.onLeave();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      class="attachment-tray"
      classList={{ all: all() }}
      role="list"
      aria-label="Attachments"
      ref={list}
      onKeyDown={onKeyDown}
    >
      <For each={shown().map(({ id }) => id)}>
        {(id, index) => {
          let last = shown().find((item) => item.id === id)!;
          const item = () => (last = shown().find((other) => other.id === id) ?? last);
          return (
            <div class="attachment-place" classList={{ beyond: index() >= visible() }} inert={index() >= visible()}>
              <TileView
                tile={item()}
                label={spokenName(item(), index(), shown().length)}
                tabIndex={index() === Math.min(at(), visible() - 1) ? 0 : -1}
                onFocus={() => setAt(index())}
                onOpen={() => open(item())}
                onRemove={() => remove(index(), false)}
              />
            </div>
          );
        }}
      </For>
      <Show when={visible() < shown().length}>
        <button
          type="button"
          class="attachment-more"
          aria-label={`Show all ${shown().length} attachments`}
          onClick={() => setAll(true)}
        >
          +{shown().length - visible()}
        </button>
      </Show>
    </div>
  );
}

/** The attachments of a message in the chat or in line, above its words. */
export function SentAttachments(props: { attachments: readonly Attachment[]; onRemove?(tile: Attachment): void }) {
  const pictures = () => props.attachments.filter(isPicture);
  const others = () => props.attachments.filter((tile) => !isPicture(tile));
  const label = (tile: Attachment) => spokenName(tile, props.attachments.indexOf(tile), props.attachments.length);
  const open = (tile: Attachment) => {
    if (tile.kind === "image") viewer.show({ tiles: pictures(), index: pictures().indexOf(tile) });
    else if (tile.kind === "text") viewer.show({ tiles: [tile], index: 0 });
    else openFile(tile);
  };
  return (
    <div class="sent-attachments">
      <For each={[pictures(), others()]}>
        {(row) => (
          <Show when={row.length}>
            <div class="sent-row" role="list" aria-label="Attachments">
              <For each={row}>
                {(tile) => (
                  <TileView
                    tile={tile}
                    label={label(tile)}
                    onOpen={() => open(tile)}
                    onRemove={props.onRemove && (() => props.onRemove!(tile))}
                  />
                )}
              </For>
            </div>
          </Show>
        )}
      </For>
    </div>
  );
}

/** Says in a waiting message's row what goes with it. */
export function AttachmentCount(props: { attachments: readonly Attachment[] }) {
  return (
    <span class="attachment-count" data-tip={props.attachments.map(({ name }) => name).join("\n")}>
      {kindIcon(props.attachments[0])}
      <span class="queue-spoken">Attachments: </span>
      {props.attachments.length}
    </span>
  );
}
