import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
  type JSX,
} from "solid-js";
import { FileIcon } from "../../ui/commandIcons";
import { FileTypeIcon } from "../../ui/FileTypeIcon";
import { createLoadPhase, LoadNote, Skeleton } from "../../ui/Loading";
import { nextMatch } from "../../ui/typeAhead";
import { Segmented } from "../../ui/Segmented";
import { editorAction } from "../editor";
import { composerFocus } from "./composerDraft";
import { fileSearch, type FileBrowser, type LookFor } from "./fileBrowser";
import { MARK_WORDS, mayHoldSecrets, parentRow, spokenRow, type TreeRow } from "./fileTree";
import { markedPath, placesText, type FoundPlace, type Piece } from "./goToFile";
import { baseName } from "./paths";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import "./FileSide.css";

const ROW = 30;
const AROUND = 8;
const INDENT = 14;
const TYPE_AGAIN_MS = 600;

const LOOK_FOR = [
  { value: "name" as const, label: "Files" },
  { value: "text" as const, label: "Text inside" },
];

const Chevron = (props: { open: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true" class="file-chevron" classList={{ open: props.open }}>
    <path d="M6 4l4 4-4 4" />
  </svg>
);
export const MoreIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true" class="more-icon">
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
  </svg>
);

const Marked = (props: { pieces: Piece[] }) => (
  <For each={props.pieces}>{(piece) => (piece.hit ? <mark>{piece.text}</mark> : piece.text)}</For>
);

export interface FileActions {
  /** `quiet` leaves the keyboard where it is. */
  show(path: string, line: number | null, quiet: boolean): void;
  edit(path: string, line?: number | null): void;
  menuFor(path: string): MenuAction[];
}

export interface FileSideHandle {
  focus(): void;
}

/** The files of a session on the left of the file pane, with finding one by its name or by what is in it. */
export function FileSide(props: {
  browser: FileBrowser;
  shown: string | null;
  actions: FileActions;
  ref(handle: FileSideHandle): void;
}) {
  let input!: HTMLInputElement;
  let scroller: HTMLDivElement | undefined;
  let results: HTMLDivElement | undefined;
  const { browser } = props;
  const [menu, setMenu] = createSignal<{ label: string; at: { x: number; y: number }; actions: MenuAction[] } | null>(
    null,
  );
  let menuFrom: HTMLElement | undefined;
  const openMenu = (from: HTMLElement, label: string, at: { x: number; y: number }, actions: MenuAction[]) => {
    menuFrom = from;
    setMenu({ label, at, actions });
  };

  const byText = () => browser.lookFor() === "text";
  const finding = () => byText() || browser.asked().words.length > 0;
  const count = () => (byText() ? browser.places().length : browser.found().length);
  const [at, setAt] = createSignal(0);
  /** Once a place is open, the arrow keys go on to the next one. */
  const [stepping, setStepping] = createSignal(false);
  createEffect(
    on([browser.lookFor, browser.typed, browser.options], () => {
      setAt(0);
      setStepping(false);
    }),
  );

  const focus = () => (finding() || !browser.rows().length ? input.focus() : scroller?.focus());
  props.ref({ focus });
  createEffect(() => {
    const wanted = fileSearch.wanted();
    if (!wanted) return;
    fileSearch.clear();
    browser.setLookFor(wanted);
    // A pane that just opened can't take the keyboard until the next frame.
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });

  const lookFor = (what: LookFor) => {
    browser.setLookFor(what);
    results?.scrollTo(0, 0);
  };

  const openFound = (index: number, quiet: boolean) => {
    if (byText()) {
      const place = browser.places()[index];
      if (!place) return;
      setAt(index);
      setStepping(true);
      return props.actions.show(place.path, place.line, quiet);
    }
    const file = browser.found()[index];
    if (!file) return;
    const { line } = browser.asked();
    browser.setTyped("");
    props.actions.show(file.path, line, quiet);
  };
  const move = (to: number) => {
    const total = count();
    if (!total) return;
    const next = Math.min(Math.max(to, 0), total - 1);
    if (next === at()) return;
    setAt(next);
    results?.children[next]?.scrollIntoView({ block: "nearest" });
    if (byText() && stepping()) openFound(next, true);
  };

  const onFieldKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown") {
      if (finding()) move(at() + 1);
      else scroller?.focus();
    } else if (e.key === "ArrowUp" && finding()) move(at() - 1);
    else if (e.key === "Enter") {
      if (!finding()) return;
      const path = byText() ? browser.places()[at()]?.path : browser.found()[at()]?.path;
      if (!path) return;
      if (e.ctrlKey) props.actions.edit(path, byText() ? browser.places()[at()].line : browser.asked().line);
      else openFound(at(), false);
    } else if (e.key === "Escape") {
      if (browser.typed()) browser.setTyped("");
      else composerFocus.request();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const openTreeMenu = (e: MouseEvent & { currentTarget: HTMLElement }) => {
    const box = e.currentTarget.getBoundingClientRect();
    const changes = browser.changes();
    openMenu(e.currentTarget, "What the tree shows", { x: box.left, y: box.bottom + 4 }, [
      {
        label: "Show files git ignores",
        checked: browser.showIgnored(),
        disabledReason: browser.listing()?.git === false ? "This folder isn't in git" : undefined,
        run: browser.toggleIgnored,
      },
      {
        label: "Only changed files",
        checked: browser.onlyChanged(),
        note: changes ? changes.toLocaleString("en") : undefined,
        disabledReason: changes || browser.onlyChanged() ? undefined : "Nothing has changed",
        run: browser.toggleChanged,
      },
      { label: "Fold everything", separated: true, run: browser.foldAll },
    ]);
  };

  const FoundRow = (row: {
    index: number;
    path: string;
    line: number | null;
    class?: string;
    children: JSX.Element;
  }) => (
    <div
      role="option"
      id={`file-found-${row.index}`}
      class={`file-found ${row.class ?? ""}`}
      aria-selected={at() === row.index}
      data-tip={browser.fullPath(row.path)}
      data-tip-cut
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.ctrlKey) return props.actions.edit(row.path, row.line);
        openFound(row.index, true);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setAt(row.index);
        openMenu(input, baseName(row.path), { x: e.clientX, y: e.clientY }, props.actions.menuFor(row.path));
      }}
    >
      {row.children}
    </div>
  );

  const PlaceRow = (row: { place: FoundPlace; index: number }) => (
    <FoundRow index={row.index} path={row.place.path} line={row.place.line} class="place">
      <Show
        when={!mayHoldSecrets(row.place.path)}
        fallback={<span class="file-found-folder">Covered, as it may hold secrets</span>}
      >
        <span class="file-found-line">
          {row.place.before}
          <mark>{row.place.found}</mark>
          {row.place.after}
        </span>
      </Show>
      <span class="file-found-note">
        {baseName(row.place.path)}:{row.place.line}
      </span>
    </FoundRow>
  );

  return (
    <div class="file-side">
      <div class="file-side-bar">
        <Segmented label="Look for" value={browser.lookFor()} options={LOOK_FOR} onChange={lookFor} />
        <Show when={!finding()}>
          <button
            type="button"
            class="file-tool"
            aria-label="What the tree shows"
            aria-haspopup="menu"
            data-tip="What the tree shows"
            onClick={openTreeMenu}
          >
            <MoreIcon />
          </button>
        </Show>
      </div>
      <input
        ref={input}
        type="text"
        class="file-field"
        role="combobox"
        spellcheck={false}
        autocomplete="off"
        aria-expanded={finding() && count() > 0}
        aria-controls="file-found"
        aria-autocomplete="list"
        aria-activedescendant={finding() && count() ? `file-found-${at()}` : undefined}
        aria-label={byText() ? "Find text inside files" : "Go to file"}
        placeholder={byText() ? "Find in files" : "Go to file"}
        value={browser.typed()}
        onInput={(e) => browser.setTyped(e.currentTarget.value)}
        onKeyDown={onFieldKey}
      />
      <Show
        when={finding()}
        fallback={
          <Tree
            browser={browser}
            shown={props.shown}
            actions={props.actions}
            onMenu={openMenu}
            ref={(el) => (scroller = el)}
          />
        }
      >
        <p class="file-side-note" classList={{ bad: !!browser.searchProblem() }} role="status">
          <Switch>
            <Match when={byText() && !browser.typed()}>Finds text in every file git knows.</Match>
            <Match when={byText()}>{browser.searchProblem() ?? placesText(browser.places(), browser.searched())}</Match>
            <Match when={browser.settled() && !browser.found().length}>No file matches.</Match>
          </Switch>
        </p>
        <div
          id="file-found"
          class="file-founds"
          role="listbox"
          aria-label={byText() ? "Places" : "Files"}
          ref={(el) => (results = el)}
        >
          <Show
            when={byText()}
            fallback={
              <For each={browser.found()}>
                {(file, index) => {
                  const shown = markedPath(file.path, browser.asked().words);
                  return (
                    <FoundRow index={index()} path={file.path} line={browser.asked().line}>
                      <FileTypeIcon path={file.path}>
                        <FileIcon />
                      </FileTypeIcon>
                      <span class="file-found-name">
                        <Marked pieces={shown.name} />
                      </span>
                      <span class="file-found-folder">
                        <Marked pieces={shown.folder} />
                      </span>
                      <Show when={file.mark}>
                        {(mark) => <span class="file-found-note first-up">{MARK_WORDS[mark()]}</span>}
                      </Show>
                    </FoundRow>
                  );
                }}
              </For>
            }
          >
            <For each={browser.places()}>{(place, index) => <PlaceRow place={place} index={index()} />}</For>
          </Show>
        </div>
        <div class="file-side-foot">
          <Show
            when={byText()}
            fallback={
              <>
                <span>
                  <kbd>Enter</kbd>Open
                </span>
                <span>
                  <kbd>Ctrl</kbd>
                  <kbd>Enter</kbd>
                  {editorAction().replace("Open in", "In")}
                </span>
              </>
            }
          >
            <Option
              name="Aa"
              about="Same case"
              on={browser.options().sameCase}
              onClick={() => browser.toggleOption("sameCase")}
            />
            <Option
              name="Whole word"
              on={browser.options().wholeWord}
              onClick={() => browser.toggleOption("wholeWord")}
            />
            <Option
              name=".*"
              about="Pattern"
              on={browser.options().pattern}
              onClick={() => browser.toggleOption("pattern")}
            />
          </Show>
        </div>
      </Show>
      <Show when={menu()}>
        {(shown) => (
          <SessionMenu
            label={shown().label}
            at={shown().at}
            actions={shown().actions}
            onClose={(refocus) => {
              setMenu(null);
              if (refocus && menuFrom?.isConnected) menuFrom.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}

const Option = (props: { name: string; about?: string; on: boolean; onClick(): void }) => (
  <button
    type="button"
    class="file-option"
    aria-pressed={props.on}
    aria-label={props.about}
    data-tip={props.about}
    onClick={() => props.onClick()}
  >
    {props.name}
  </button>
);

function Tree(props: {
  browser: FileBrowser;
  shown: string | null;
  actions: FileActions;
  onMenu(from: HTMLElement, label: string, at: { x: number; y: number }, actions: MenuAction[]): void;
  ref(el: HTMLDivElement): void;
}) {
  let scroller!: HTMLDivElement;
  const { browser } = props;
  const { rows } = browser;
  const [top, setTop] = createSignal(0);
  const [height, setHeight] = createSignal(0);
  const first = () => Math.max(0, Math.floor(top() / ROW) - AROUND);
  const drawn = createMemo(() => rows().slice(first(), Math.ceil((top() + height()) / ROW) + AROUND));
  const index = createMemo(() => rows().findIndex((row) => row.path === browser.selected()));
  const phase = createLoadPhase(() => !browser.settled());

  onMount(() => {
    const sizes = new ResizeObserver(() => setHeight(scroller.clientHeight));
    sizes.observe(scroller);
    onCleanup(() => sizes.disconnect());
  });

  const scrollTo = (row: number) => {
    if (row < 0 || !scroller.clientHeight) return;
    const above = row * ROW;
    if (above < scroller.scrollTop) scroller.scrollTop = above;
    else if (above + ROW > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = above + ROW - scroller.clientHeight;
    }
  };
  // Files that come or go above what you're looking at would push it away.
  createEffect(
    on(rows, (now, before) => {
      const row = Math.floor(scroller.scrollTop / ROW);
      const seen = before?.[row]?.path;
      const next = seen ? now.findIndex(({ path }) => path === seen) : -1;
      if (row > 0 && next >= 0 && next !== row) queueMicrotask(() => (scroller.scrollTop += (next - row) * ROW));
    }),
  );
  createEffect(
    on([() => props.shown, browser.settled, () => height() > 0], ([path, , visible], before) => {
      if (!path || !visible || !browser.reveal(path)) return;
      if (!before || before[0] !== path || !before[1] || !before[2]) queueMicrotask(() => scrollTo(index()));
    }),
  );

  const select = (to: number) => {
    const all = rows();
    if (!all.length) return;
    const next = Math.min(Math.max(to, 0), all.length - 1);
    browser.select(all[next].path);
    scrollTo(next);
  };

  let letters = "";
  let typedAt = 0;
  const typeTo = (e: KeyboardEvent) => {
    if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey || (e.key === " " && !letters)) return false;
    letters = performance.now() - typedAt > TYPE_AGAIN_MS ? e.key : letters + e.key;
    typedAt = performance.now();
    const names = rows().map((row) => row.name);
    const found = nextMatch(names, letters, index());
    if (found >= 0) select(found);
    return true;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const row: TreeRow | undefined = rows()[index()];
    const page = Math.max(1, Math.floor(scroller.clientHeight / ROW) - 1);
    if (e.key === "Enter" && row) {
      if (row.folder) browser.setFolder(row.path, !row.open);
      else if (e.ctrlKey) props.actions.edit(row.path);
      else props.actions.show(row.path, null, false);
    } else if (e.ctrlKey || e.altKey || e.metaKey) return;
    else if (e.key === "ArrowDown") select(index() + 1);
    else if (e.key === "ArrowUp") select(index() < 0 ? 0 : index() - 1);
    else if (e.key === "Home") select(0);
    else if (e.key === "End") select(rows().length - 1);
    else if (e.key === "PageDown") select(index() + page);
    else if (e.key === "PageUp") select(index() - page);
    else if (e.key === "ArrowRight") {
      if (row?.folder && !row.open) browser.setFolder(row.path, true);
      else if (row?.open && rows()[index() + 1]?.level > row.level) select(index() + 1);
    } else if (e.key === "ArrowLeft") {
      if (row?.open) browser.setFolder(row.path, false);
      else if (row && parentRow(rows(), index()) >= 0) select(parentRow(rows(), index()));
    } else if (e.key === "Escape") composerFocus.request();
    else if (e.key === " " && !letters && row) {
      if (row.folder) browser.setFolder(row.path, !row.open);
      else props.actions.show(row.path, null, true);
    } else if (!typeTo(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onMenu = (e: MouseEvent) => {
    e.preventDefault();
    const on = (e.target as Element).closest<HTMLElement>(".file-row");
    // The Menu key gives no place of its own.
    const byMouse = e.button === 2 && !!on;
    const path = byMouse ? on.dataset.path! : rows()[index()]?.path;
    if (!path) return;
    browser.select(path);
    const row = byMouse ? null : scroller.querySelector(`#file-row-${index()}`)?.getBoundingClientRect();
    const at = byMouse || !row ? { x: e.clientX, y: e.clientY } : { x: row.left + 24, y: row.bottom };
    props.onMenu(scroller, baseName(path), at, props.actions.menuFor(path));
  };

  const RowView = (view: { row: TreeRow; at: number }) => (
    <div
      id={`file-row-${view.at}`}
      class="file-row"
      classList={{ ignored: view.row.ignored, shown: view.row.path === props.shown }}
      role="treeitem"
      aria-level={view.row.level}
      aria-setsize={view.row.of}
      aria-posinset={view.row.place}
      aria-expanded={view.row.folder ? view.row.open : undefined}
      aria-selected={view.at === index()}
      aria-label={spokenRow(view.row)}
      data-path={view.row.path}
      style={{ top: `${view.at * ROW}px`, "padding-left": `${10 + (view.row.level - 1) * INDENT}px` }}
      onClick={(e) => {
        browser.select(view.row.path);
        if (view.row.folder) browser.setFolder(view.row.path, !view.row.open);
        else if (e.ctrlKey) props.actions.edit(view.row.path);
        else props.actions.show(view.row.path, null, true);
      }}
    >
      <Show
        when={view.row.folder}
        fallback={
          <FileTypeIcon path={view.row.path}>
            <FileIcon />
          </FileTypeIcon>
        }
      >
        <Chevron open={view.row.open} />
        <FileTypeIcon path={view.row.path} folder={view.row.open ? "open" : "closed"} />
      </Show>
      <span class="file-row-name" data-tip-cut data-tip={view.row.name}>
        {view.row.name}
      </span>
      <Show when={view.row.mark}>
        {(mark) => (
          <span class="file-mark" aria-hidden="true">
            {mark()}
          </span>
        )}
      </Show>
    </div>
  );

  return (
    <>
      <Show when={browser.problem()}>
        {(problem) => (
          <LoadNote failed title="Couldn't list the files" body={problem()} onRetry={() => void browser.refresh()} />
        )}
      </Show>
      <Show when={browser.listing()?.cut}>
        <p class="file-side-note" role="status">
          Only the first {browser.listing()!.files.length.toLocaleString("en")} files are listed.
        </p>
      </Show>
      <Show when={!browser.settled() && phase() !== "quiet"}>
        <div class="file-tree-wait" aria-busy="true">
          <For each={["52%", "68%", "44%", "60%", "38%"]}>{(width) => <Skeleton width={width} />}</For>
        </div>
      </Show>
      <Show when={browser.settled() && !browser.problem() && !rows().length}>
        <p class="file-side-note" role="status">
          {!browser.place()
            ? "This session has no folder yet."
            : browser.onlyChanged()
              ? "Nothing has changed."
              : "This folder is empty."}
        </p>
      </Show>
      <div
        class="file-tree"
        role="tree"
        aria-label="Files"
        tabIndex={rows().length ? 0 : -1}
        aria-activedescendant={index() >= 0 ? `file-row-${index()}` : undefined}
        ref={(el) => {
          scroller = el;
          props.ref(el);
        }}
        onScroll={() => setTop(scroller.scrollTop)}
        onFocus={() => index() < 0 && scroller.matches(":focus-visible") && select(0)}
        onKeyDown={onKeyDown}
        onContextMenu={onMenu}
      >
        <div class="file-tree-rows" role="presentation" style={{ height: `${rows().length * ROW}px` }}>
          <Index each={drawn()}>{(row, offset) => <RowView row={row()} at={first() + offset} />}</Index>
        </div>
      </div>
    </>
  );
}
