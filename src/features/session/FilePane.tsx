import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Compartment, EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, lineNumbers } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  createComputed,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { events, executeCommand, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { chooseEditor, editorAction, openInEditor, type EditorProblem } from "../editor";
import { placedIn } from "./codeName";
import { current } from "./current";
import { fileBrowserOf, fileSearch } from "./fileBrowser";
import { changeBetween, isMarkdown, linesText, mayHoldSecrets, withFrontMatter, type Lines } from "./fileTree";
import { FileSide, MoreIcon, type FileActions, type FileSideHandle } from "./FileSide";
import { Markdown } from "./Markdown";
import { pathMention } from "./mentions";
import { MergeDiff } from "./MergeDiff";
import { baseName } from "./paths";
import { folderOf } from "./review";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { shownFiles, type ShownFile } from "./shownFile";
import { formatSize } from "./worktrees";
import "./MergeDiff.css";
import "./FilePane.css";

interface FileView {
  kind: "text" | "image" | "big" | "other" | "missing";
  size: number;
  program: boolean;
  text: string;
  firstLine: number;
  totalLines: number;
  line: number | null;
  guessed: boolean;
}

/** Under this width the tree and the file take turns. */
const ROOM_FOR_BOTH = 520;
const LONGEST_MARKDOWN = 300_000;

export function FileIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2h5l3 3v9H4z M9 2v3h3" />
    </svg>
  );
}

const InfoIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.3v3.4M8 5.2v.1" />
  </svg>
);

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);
const icons = {
  get editor() {
    return icon("M2.5 5.5h8v7h-8zM5.5 5.5v-3h8v7h-3");
  },
  get message() {
    return icon("M3 3h10a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z");
  },
  get changes() {
    return icon("M6 4h7M6 8h7M6 12h7M3 4h.01M3 8h.01M3 12h.01");
  },
  get copy() {
    return icon("M5.5 5.5h7v7h-7zM3.5 10.5v-7h7");
  },
  get folder() {
    return icon(
      "M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z",
    );
  },
};

interface Marked {
  from: number;
  to: number;
}

const setMarked = StateEffect.define<Marked | null>();
const lineMark = Decoration.line({ class: "file-line" });
const gutterMark = new (class extends GutterMarker {
  elementClass = "file-line-number";
})();

const markedLines = StateField.define<number[]>({
  create: () => [],
  update(starts, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setMarked)) continue;
      const doc = tr.state.doc;
      const range = effect.value;
      if (!range || range.from > doc.lines) return [];
      const last = Math.min(range.to, doc.lines);
      return Array.from({ length: last - range.from + 1 }, (_, i) => doc.line(range.from + i).from);
    }
    return tr.docChanged ? [] : starts;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (starts) => Decoration.set(starts.map((at) => lineMark.range(at)))),
    gutterLineClass.from(field, (starts) => RangeSet.of(starts.map((at) => gutterMark.range(at)))),
  ],
});

function Code(props: { file: ShownFile; view: FileView; onLines(lines: () => Lines | null): void }) {
  let host!: HTMLDivElement;
  const language = new Compartment();
  const numbers = new Compartment();
  let gone = false;

  const numbering = () => {
    const first = props.view.firstLine;
    return lineNumbers({ formatNumber: (n) => String(n + first - 1) });
  };
  const marked = (): Marked | null => {
    const { line, firstLine } = props.view;
    if (!line) return null;
    const from = line - firstLine + 1;
    const { line: asked, endLine } = props.file;
    return { from, to: from + (asked && endLine ? endLine - asked : 0) };
  };

  onMount(() => {
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: props.view.text,
        extensions: [
          // Read-only but still focusable, so the keyboard can scroll and copy.
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ "aria-label": baseName(props.file.path) }),
          numbers.of(numbering()),
          syntaxHighlighting(classHighlighter),
          language.of([]),
          markedLines,
        ],
      }),
    });
    onCleanup(() => {
      gone = true;
      view.destroy();
    });

    props.onLines(() => {
      const { main } = view.state.selection;
      if (main.empty) return null;
      const above = props.view.firstLine - 1;
      const lineAt = (at: number) => view.state.doc.lineAt(at).number + above;
      const endsAtStart = view.state.doc.lineAt(main.to).from === main.to;
      return { from: lineAt(main.from), to: lineAt(endsAtStart ? main.to - 1 : main.to) };
    });

    void LanguageDescription.matchFilename(languages, baseName(props.file.path))
      ?.load()
      .then((support) => !gone && view.dispatch({ effects: language.reconfigure(support) }))
      .catch((error) => console.error("[files] could not load the highlighting", error));

    // The file is read again as Claude works; only a newly opened link moves the view.
    let scrolledFor: ShownFile | undefined;
    createEffect(() => {
      const { text } = props.view;
      const range = marked();
      const file = props.file;
      const changes = changeBetween(view.state.doc.toString(), text.replace(/\r\n?/g, "\n"));
      if (changes) view.dispatch({ changes, effects: numbers.reconfigure(numbering()) });
      view.dispatch({ effects: setMarked.of(range) });
      if (scrolledFor === file) return;
      scrolledFor = file;
      // A pane that just opened has no height until the next frame.
      requestAnimationFrame(() => {
        if (gone) return;
        if (!file.quiet) view.focus();
        const line = view.state.doc.line(Math.min(Math.max(range?.from ?? 1, 1), view.state.doc.lines));
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: host.clientHeight / 3 }),
        });
      });
    });
  });

  return <div class="file-code" ref={host} />;
}

function Picture(props: { path: string; folder?: string; view: FileView }) {
  const [url, setUrl] = createSignal<string>();
  const [broken, setBroken] = createSignal(false);
  const type = () => {
    const ext = props.path.split(".").at(-1)!.toLowerCase();
    return ext === "svg" ? "image/svg+xml" : `image/${ext === "jpg" ? "jpeg" : ext === "ico" ? "x-icon" : ext}`;
  };
  let gone = false;
  createEffect(
    on(
      () => props.view,
      () => {
        invoke<ArrayBuffer>("read_picture", { path: props.path, folder: props.folder })
          .then((bytes) => {
            if (gone) return;
            const before = url();
            setBroken(false);
            setUrl(URL.createObjectURL(new Blob([bytes], { type: type() })));
            if (before) URL.revokeObjectURL(before);
          })
          .catch((error) => {
            console.error("[files] could not read the picture", error);
            setBroken(true);
          });
      },
    ),
  );
  onCleanup(() => {
    gone = true;
    if (url()) URL.revokeObjectURL(url()!);
  });
  return (
    <div class="file-picture">
      <Show when={!broken()} fallback={<p>This picture couldn't be shown.</p>}>
        <Show when={url()}>
          {(src) => <img src={src()} alt={baseName(props.path)} onError={() => setBroken(true)} />}
        </Show>
      </Show>
    </div>
  );
}

/** Files that were shown although they may hold secrets. */
const [uncovered, setUncovered] = createSignal<ReadonlySet<string>>(new Set());

function File(props: {
  file: ShownFile;
  /** Counts the changes on disk in the session's folder. */
  changed: number;
  run(action: Promise<unknown>): void;
  edit(file: ShownFile, useDefault?: boolean): void;
  menu(lines: Lines | null): MenuAction[];
  onBack(): void;
  onClose(): void;
}) {
  let body!: HTMLDivElement;
  let lines: () => Lines | null = () => null;
  const path = () => props.file.path;
  const drawn = () => isMarkdown(path()) || /\.svg$/i.test(path());
  const [source, setSource] = createSignal(false);
  createComputed(
    on(
      () => props.file,
      (file) => void setSource(!!file.line || !!file.code),
    ),
  );
  const covered = () => mayHoldSecrets(path()) && !uncovered().has(path());
  const [view, { refetch }] = createResource(
    () => !covered() && { file: props.file, source: source() },
    async ({ file, source }) => ({
      path: file.path,
      found: await invoke<FileView>("view_file", {
        path: file.path,
        line: file.line,
        remembered: file.remembered,
        folder: file.folder,
        source,
      }),
    }),
  );
  // Reading the resource while it reloads would blank the pane.
  const latest = () => (view.error || covered() || view.latest?.path !== path() ? undefined : view.latest.found);
  const [last, setLast] = createSignal<{ path: string; found: FileView } | null>(null);
  createComputed(() => {
    const found = latest();
    if (found && found.kind !== "missing") setLast({ path: path(), found });
  });
  const deleted = () => latest()?.kind === "missing" && last()?.path === path();
  const shown = () => (deleted() ? last()!.found : latest());
  const markdown = () => {
    const found = shown();
    const whole = found?.kind === "text" && found.text.length <= LONGEST_MARKDOWN;
    return whole && !source() && isMarkdown(path()) ? withFrontMatter(found.text) : null;
  };

  const refresh = () => void refetch();
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "session.ended") refresh();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    sub.dispose();
    removeEventListener("focus", refresh);
  });
  createEffect(on(() => props.changed, refresh, { defer: true }));
  // The code takes the keyboard by itself, once it has a line to go to.
  createEffect(
    on([() => props.file, () => !!shown() || covered() || !!view.error], ([file, ready]) => {
      if (!ready || file.quiet) return;
      requestAnimationFrame(() => {
        if (body.isConnected && !body.contains(document.activeElement)) focusFile(body);
      });
    }),
  );

  const { run } = props;
  const edit = (useDefault = false) => props.edit(props.file, useDefault);
  const name = () => baseName(path());
  const folder = () => (props.file.outside ? path().slice(0, -name().length - 1) : folderOf(props.file.shown));
  const [menu, setMenu] = createSignal<{ x: number; y: number } | null>(null);
  let more!: HTMLButtonElement;
  const [comparing, setComparing] = createSignal(false);
  createEffect(
    on(
      () => props.file,
      (file) => void setComparing(!!file.code),
    ),
  );
  const compared = createMemo(() => {
    const found = shown();
    const { code } = props.file;
    if (!comparing() || !code || found?.kind !== "text") return null;
    if (found.text.split("\n").length < found.totalLines) return { reason: "This file is too large to compare" };
    const placed = placedIn(found.text, code);
    if (placed === null) return { reason: "Nothing in this code matches the file" };
    const before = found.text.replaceAll("\r\n", "\n");
    return placed === before ? { reason: "The file already has this code" } : { before, after: placed };
  });
  const diff = () => {
    const made = compared();
    return made && made.after !== undefined ? { before: made.before, after: made.after } : null;
  };
  const note = () => {
    const made = compared();
    if (made) return made.reason ?? "What the code leaves out before and after it stays as it is";
    const found = shown();
    if (found?.kind !== "text") return null;
    const { line } = props.file;
    if (markdown() !== null) return null;
    if (line && found.line && line !== found.line) return `Line ${line} is now line ${found.line}`;
    const count = found.text.split("\n").length;
    if (count >= found.totalLines)
      return found.guessed ? "This file isn't in Unicode, so some letters may be wrong" : null;
    const lines = `${found.firstLine.toLocaleString()} to ${(found.firstLine + count - 1).toLocaleString()}`;
    return `Large file, showing lines ${lines} of ${found.totalLines.toLocaleString()}`;
  };
  const typeName = () => {
    const dot = name().lastIndexOf(".");
    return dot > 0
      ? `${name()
          .slice(dot + 1)
          .toUpperCase()} files`
      : "this file";
  };

  return (
    <>
      <div class="file-bar">
        <button type="button" class="file-tool file-back" aria-label="Back to files" onClick={() => props.onBack()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 4L6 8l4 4" />
          </svg>
        </button>
        <b>{name()}</b>
        <span class="file-folder" data-tip={props.file.path}>
          {folder()}
        </span>
        <Show when={props.file.code}>
          <button
            type="button"
            class="link-card-button quiet"
            aria-pressed={comparing()}
            onClick={() => setComparing(!comparing())}
          >
            {comparing() ? "Show the file" : "Compare"}
          </button>
        </Show>
        <Show when={drawn() && shown() && !comparing()}>
          <button type="button" class="link-card-button quiet" onClick={() => setSource(!source())}>
            {source() ? "Preview" : "Source"}
          </button>
        </Show>
        <Show when={shown()?.kind === "text"}>
          <button type="button" class="link-card-button quiet" onClick={() => edit()}>
            {editorAction()}
          </button>
        </Show>
        <button
          type="button"
          class="file-tool"
          ref={more}
          aria-label="More"
          aria-haspopup="menu"
          onClick={() => {
            const box = more.getBoundingClientRect();
            setMenu({ x: box.right, y: box.bottom + 4 });
          }}
        >
          <MoreIcon />
        </button>
      </div>
      <Show when={menu()}>
        {(at) => (
          <SessionMenu
            label={name()}
            at={at()}
            actions={props.menu(lines())}
            onClose={(refocus) => {
              setMenu(null);
              if (refocus) more.focus();
            }}
          />
        )}
      </Show>
      <Show when={deleted()}>
        <div class="strip file-deleted" role="status">
          <span class="strip-icon">
            <FileIcon />
          </span>
          <div class="strip-text">
            <b>{name()} was deleted</b>
            <span>You're looking at the last version</span>
          </div>
          <button type="button" class="strip-button" onClick={() => props.onClose()}>
            Close
          </button>
        </div>
      </Show>
      <Show when={note()}>
        {(text) => (
          <div class="file-note" role="status">
            <InfoIcon />
            {text()}
          </div>
        )}
      </Show>
      <div class="file-body" tabIndex={-1} ref={body}>
        <Switch>
          <Match when={covered()}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title={`${name()} may hold secrets`}
              body="It stays covered until you ask, in case someone can see your screen."
              action={
                <button
                  type="button"
                  class="empty-state-button"
                  onClick={() => {
                    setUncovered((all) => new Set([...all, path()]));
                    body.focus();
                  }}
                >
                  Show
                </button>
              }
            />
          </Match>
          <Match when={view.error}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title="Couldn't read this file"
              body={String(view.error)}
            />
          </Match>
          <Match when={diff()} keyed>
            {(made) => (
              <MergeDiff
                path={props.file.path}
                before={made.before}
                after={made.after}
                layout="unified"
                beforeLabel="The file"
                afterLabel="Claude's code"
                threads={[]}
                showThread={() => null}
                onComment={() => {}}
              />
            )}
          </Match>
          <Match when={markdown() !== null}>
            <div class="file-markdown">
              <Markdown text={markdown() ?? ""} chips={false} />
            </div>
          </Match>
          <Match when={shown()?.kind === "text"}>
            <Show when={props.file.path} keyed>
              <Code file={props.file} view={shown()!} onLines={(read) => (lines = read)} />
            </Show>
          </Match>
          <Match when={shown()?.kind === "image"}>
            <Show when={props.file.path} keyed>
              {(path) => <Picture path={path} folder={props.file.folder} view={shown()!} />}
            </Show>
          </Match>
          <Match when={shown()?.kind === "missing"}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title={`${name()} isn't there any more`}
              body="It was deleted or moved."
            />
          </Match>
          <Match when={shown()?.kind === "big"}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title="Too big to show here"
              body={`${name()} · ${formatSize(shown()!.size)}`}
              action={
                <button type="button" class="empty-state-button" onClick={() => edit()}>
                  {editorAction()}
                </button>
              }
            />
          </Match>
          <Match when={shown()?.kind === "other"}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title={`No preview for ${typeName()}`}
              body={`${name()} · ${formatSize(shown()!.size)}`}
              action={
                <Show
                  when={!shown()!.program}
                  fallback={
                    <button
                      type="button"
                      class="empty-state-button"
                      onClick={() => run(revealItemInDir(props.file.path))}
                    >
                      Show in File Explorer
                    </button>
                  }
                >
                  <button type="button" class="empty-state-button" onClick={() => edit(true)}>
                    Open in default app
                  </button>
                </Show>
              }
            />
          </Match>
        </Switch>
      </div>
    </>
  );
}

function focusFile(body: HTMLElement) {
  (body.querySelector<HTMLElement>(".cm-content, .empty-state button") ?? body).focus();
}

function Files(props: { sessionId: string; setTitle(title: string): void }) {
  let pane!: HTMLDivElement;
  let view!: HTMLElement;
  let tree: FileSideHandle | undefined;
  const { sessionId } = props;
  const browser = fileBrowserOf(sessionId);
  onCleanup(browser.follow());

  const file = () => shownFiles.get(sessionId);
  const [side, setSide] = createSignal<"tree" | "file">("tree");
  const [error, setError] = createSignal<{ text: string; path: string } | null>(null);
  const [problem, setProblem] = createSignal<{ found: EditorProblem; file: ShownFile } | null>(null);
  const clear = () => {
    setError(null);
    setProblem(null);
  };
  createEffect(() => {
    const title = file() ? baseName(file()!.path) : "Files";
    // The tab isn't listening yet while the pane is being created.
    queueMicrotask(() => props.setTitle(title));
  });
  createEffect(
    on(file, (now) => {
      clear();
      setSide(now ? "file" : "tree");
      if (now && !now.outside) browser.noteOpened(now.shown);
    }),
  );
  createEffect(() => {
    if (fileSearch.wanted()) setSide("tree");
  });

  const run = (action: Promise<unknown>, path: string) => {
    clear();
    void action.catch((reason) => setError({ text: String(reason), path }));
  };
  const edit = (what: ShownFile, useDefault = false) => {
    const { path, line, remembered } = what;
    const work = async () => {
      const found = await openInEditor({ path, line, remembered }, useDefault);
      setProblem(found && { found, file: what });
    };
    run(work(), path);
  };
  const mention = (path: string, lines: Lines | null) =>
    executeCommand("session.draft", {
      text: `${pathMention(path)}${lines ? ` ${linesText(lines)}` : ""} `,
      inline: true,
    });

  const menuOf = (what: ShownFile, lines: Lines | null = null): MenuAction[] => {
    const { path, shown } = what;
    const folder = shown.endsWith("/");
    const changes: MenuAction[] = [
      { label: editorAction(), icon: icons.editor, shortcut: "Ctrl Enter", run: () => edit(what) },
      { label: "Add to message", icon: icons.message, run: () => run(mention(shown, lines), path) },
      {
        label: "Show changes",
        icon: icons.changes,
        disabledReason: what.outside
          ? "This file is outside the project"
          : browser.listing() && !browser.markOf(shown)
            ? "This file hasn't changed"
            : undefined,
        run: () => run(executeCommand("session.review", { path: shown }), path),
      },
    ];
    return [
      ...(folder ? [changes[1]] : changes),
      {
        label: "Copy path",
        icon: icons.copy,
        separated: true,
        run: () => run(navigator.clipboard.writeText(path), path),
      },
      { label: "Show in File Explorer", icon: icons.folder, run: () => run(revealItemInDir(path), path) },
    ];
  };
  const inFolder = (path: string, line: number | null = null): ShownFile => ({
    path: browser.fullPath(path),
    shown: path,
    outside: false,
    line,
    endLine: null,
    remembered: null,
  });

  const actions: FileActions = {
    show(path, line, quiet) {
      const alone = pane.clientWidth < ROOM_FOR_BOTH;
      const now = file();
      if (now?.shown === path && !now.outside && now.folder && line === null && !now.line) {
        setSide("file");
        if (!quiet || alone) focusFile(view);
        return;
      }
      browser.show(path, line, quiet && !alone);
    },
    edit: (path, line) => edit(inFolder(path, line)),
    menuFor: (path) => menuOf(inFolder(path)),
  };
  const back = () => {
    setSide("tree");
    tree?.focus();
  };

  return (
    <div class="file-pane" ref={pane} data-side={side()}>
      <Show when={error()}>
        {(shown) => (
          <div class="file-note" role="alert">
            <InfoIcon />
            <span>{shown().text}</span>
            <button
              type="button"
              class="link-card-button quiet"
              onClick={() => run(revealItemInDir(shown().path), shown().path)}
            >
              Show in File Explorer
            </button>
          </div>
        )}
      </Show>
      <Show when={problem()}>
        {(shown) => (
          <div class="file-note file-problem" role="alert">
            <InfoIcon />
            <span>
              <b>{shown().found.title}</b> {shown().found.body}
            </span>
            <Show
              when={shown().found.kind === "gone"}
              fallback={
                <button
                  type="button"
                  class="link-card-button quiet"
                  onClick={() => run(revealItemInDir(shown().file.path), shown().file.path)}
                >
                  Show in File Explorer
                </button>
              }
            >
              <button type="button" class="link-card-button quiet" onClick={() => edit(shown().file, true)}>
                Use default app once
              </button>
            </Show>
            <button type="button" class="link-card-button primary" onClick={chooseEditor}>
              Choose an editor
            </button>
          </div>
        )}
      </Show>
      <div class="file-sides">
        <FileSide
          browser={browser}
          shown={file() && !file()!.outside ? file()!.shown : null}
          actions={actions}
          ref={(handle) => (tree = handle)}
        />
        <section
          class="file-view"
          aria-label="File"
          ref={view}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.ctrlKey && file()) edit(file()!);
            else if (e.key !== "Escape" || e.defaultPrevented) return;
            else back();
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <Show
            when={file()}
            fallback={
              <EmptyState
                class="file-empty"
                icon={<FileIcon />}
                title="No file open"
                body="Pick one from the list, or click a file in one of Claude's replies."
              />
            }
          >
            {(shown) => (
              <File
                file={shown()}
                changed={browser.changed()}
                run={(action) => run(action, shown().path)}
                edit={edit}
                menu={(lines) => menuOf(shown(), lines)}
                onBack={back}
                onClose={() => {
                  shownFiles.close(sessionId);
                  back();
                }}
              />
            )}
          </Show>
        </section>
      </div>
    </div>
  );
}

/** The files of the session on screen, with the one that's open for reading. */
export function FilePane(props: PaneProps) {
  const sessionId = () => (current.onPage() ? null : current.id());
  return (
    <Show
      when={sessionId()}
      keyed
      fallback={
        <EmptyState
          class="file-empty"
          icon={<FileIcon />}
          title="No files to show"
          body="Open a session, and the files in its folder show up here."
        />
      }
    >
      {(id) => <Files sessionId={id} setTitle={props.setTitle} />}
    </Show>
  );
}
