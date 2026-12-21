import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createResource, createSignal, For, Index, onCleanup, onMount, Show } from "solid-js";
import { fileName } from "../session/review";
import { away } from "./polling";
import { proposeWithClaude } from "./resolveConflicts";
import {
  conflictsOf,
  fileKindLabel,
  linesOf,
  locate,
  parseMerged,
  proposalsFrom,
  resultOf,
  take,
  type Choice,
  type MergeFiles,
  type Segment,
  type Sides,
} from "./mergeEditor";
import "./ConflictEditor.css";

const POLL_EVERY = 4000;
const CONTEXT = 3;

/** What you've picked so far per file, kept while you move between files and pages. */
const [picked, setPicked] = createSignal<Record<string, Choice[]>>({});

type Side = "base" | "ours" | "theirs";
type Conflict = Extract<Segment, { kind: "conflict" }>;

export function ConflictEditor(props: {
  project: string;
  worktree: string;
  base: string;
  pull: { number: number; title: string; head: string };
  onClose(): void;
  onFinished(): void;
}) {
  const [files, { refetch: refetchFiles }] = createResource(
    () => props.worktree,
    (path) => invoke<MergeFiles | null>("merge_files", { path }),
  );
  const open = () => files.latest?.files.filter((file) => file.open).map((file) => file.path) ?? [];
  const [sides, { refetch: refetchSides }] = createResource(
    () => ({ path: props.worktree, files: open() }),
    async ({ path, files }) => {
      const entries = await Promise.all(
        files.map(async (file) => [file, await invoke<Sides>("conflict_sides", { path, file })] as const),
      );
      return Object.fromEntries(entries) as Record<string, Sides>;
    },
  );
  const refresh = () => Promise.all([refetchFiles(), refetchSides()]);
  createEffect(() => {
    if (away()) return;
    const timer = setInterval(() => void refresh(), POLL_EVERY);
    onCleanup(() => clearInterval(timer));
  });

  const [selected, setSelected] = createSignal<string | null>(null);
  const [current, setCurrent] = createSignal(0);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  createEffect(() => {
    const list = files.latest?.files ?? [];
    if (!list.some((file) => file.path === selected())) setSelected(list.find((file) => file.open)?.path ?? null);
  });

  const file = () => files.latest?.files.find((other) => other.path === selected());
  const fileSides = () => (selected() ? sides.latest?.[selected()!] : undefined);
  const merged = createMemo(() => fileSides()?.merged ?? null);
  const segments = createMemo(() => {
    const text = merged();
    return text ? parseMerged(text) : [];
  });
  const conflicts = createMemo(() => conflictsOf(segments()));
  const proposals = createMemo(() => proposalsFrom(segments(), fileSides()?.worktree ?? null));
  const key = () => `${props.worktree}\n${selected()}`;
  const choices = (): Choice[] => {
    const saved = picked()[key()] ?? [];
    return conflicts().map((_, index) => saved[index] ?? null);
  };
  const choose = (index: number, choice: Choice) => {
    const next = [...choices()];
    next[index] = choice;
    setPicked({ ...picked(), [key()]: next });
  };
  const result = () => resultOf(segments(), choices());

  const counts = createMemo(() => {
    let total = 0;
    let proposed = 0;
    for (const entry of Object.values(sides.latest ?? {})) {
      const parsed = entry.merged ? parseMerged(entry.merged) : [];
      total += conflictsOf(parsed).length;
      proposed += proposalsFrom(parsed, entry.worktree).filter((value) => value !== null).length;
    }
    return { total, proposed };
  });
  const leftOf = (path: string) => {
    const entry = sides.latest?.[path];
    if (!entry?.merged) return "";
    const total = conflictsOf(parseMerged(entry.merged)).length;
    const chosen = (picked()[`${props.worktree}\n${path}`] ?? []).filter(Boolean).length;
    return `${Math.max(0, total - chosen)} left`;
  };
  const done = () => files.latest?.files.filter((other) => !other.open).length ?? 0;
  const allDone = () => !!files.latest && files.latest.files.every((other) => !other.open);

  const act = async (label: string, work: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await work();
      await refresh();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(null);
    }
  };
  const nextOpenFile = () => open().find((path) => path !== selected()) ?? null;
  const markResolved = () =>
    void act("Saving…", async () => {
      const content = result();
      if (content === null || !selected()) return;
      await invoke("save_resolution", { path: props.worktree, file: selected(), content });
      const { [key()]: _, ...rest } = picked();
      setPicked(rest);
      setSelected(nextOpenFile());
      setCurrent(0);
    });
  const takeSide = (theirs: boolean) =>
    void act("Saving…", () => invoke("take_side", { path: props.worktree, file: selected(), theirs }));
  const undo = () => void act("Restoring…", () => invoke("reset_conflict", { path: props.worktree, file: selected() }));
  const discardProposal = () =>
    void act("Discarding…", async () => {
      for (const path of Object.keys(sides.latest ?? {})) {
        const entry = sides.latest![path];
        const parsed = entry.merged ? parseMerged(entry.merged) : [];
        if (proposalsFrom(parsed, entry.worktree).some((value) => value !== null))
          await invoke("reset_conflict", { path: props.worktree, file: path });
      }
    });
  const askClaude = () =>
    void act("Opening…", () =>
      proposeWithClaude({ project: props.project, pull: props.pull, base: props.base, files: open() }),
    );
  const commitAndPush = () =>
    void act("Pushing…", async () => {
      await invoke("commit_merge", { path: props.worktree });
      await invoke("push_branch", { path: props.worktree });
      props.onFinished();
    });
  const abort = () =>
    void act("Aborting…", async () => {
      await invoke("abort_merge", { path: props.worktree });
      props.onClose();
    });

  const nextConflict = () => {
    const list = choices();
    const after = list.findIndex((choice, index) => index > current() && !choice);
    const first = list.findIndex((choice) => !choice);
    if (after >= 0) setCurrent(after);
    else if (first >= 0 && first !== current()) setCurrent(first);
    else if (nextOpenFile()) {
      setSelected(nextOpenFile());
      setCurrent(0);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    const conflict = conflicts()[current()];
    if (event.key === "F7") {
      event.preventDefault();
      nextConflict();
    } else if (event.altKey && conflict && ["1", "2", "3"].includes(event.key)) {
      event.preventDefault();
      const how = (["yours", "main", "both"] as const)[Number(event.key) - 1];
      choose(current(), { how, text: take(conflict, how) });
    }
  };

  let root!: HTMLElement;
  let resultPane!: HTMLDivElement;
  const focusConflict = (index: number) => {
    setCurrent(index);
    if (!root.contains(document.activeElement) || !(document.activeElement instanceof HTMLTextAreaElement))
      root.focus({ preventScroll: true });
  };
  onMount(() => root.focus({ preventScroll: true }));
  createEffect(() => {
    const index = current();
    selected();
    queueMicrotask(() => resultPane?.querySelector(`[data-conflict="${index}"]`)?.scrollIntoView({ block: "nearest" }));
  });

  return (
    <section
      class="ce"
      ref={root}
      tabIndex={-1}
      aria-label={`Resolve conflicts for pull request ${props.pull.number}`}
      onKeyDown={onKey}
    >
      <header class="ce-head">
        <div class="ce-title">
          <h1>Resolve conflicts</h1>
          <div class="ce-sub">
            <span class="pr-branch">{props.pull.head}</span>
            <span>with</span>
            <span class="pr-branch">{props.base}</span>
            <span>
              · in the PR's worktree · {plural(files.latest?.files.length ?? 0, "file")},{" "}
              {plural(counts().total, "conflict")} left
            </span>
          </div>
        </div>
        <div class="ce-acts">
          <button type="button" class="pr-button quiet" onClick={() => props.onClose()}>
            Back to #{props.pull.number}
          </button>
          <button type="button" class="pr-button quiet" disabled={!!busy()} onClick={abort}>
            Abort merge
          </button>
          <button type="button" class="pr-button" disabled={!!busy() || allDone()} onClick={askClaude}>
            Ask Claude to resolve
          </button>
          <button type="button" class="pr-button primary" disabled={!!busy() || !allDone()} onClick={commitAndPush}>
            {busy() === "Pushing…" ? "Pushing…" : "Commit and push"}
          </button>
        </div>
      </header>
      <Show when={error()}>
        <div class="ce-banner bad" role="alert">
          {error()}
        </div>
      </Show>
      <Show when={counts().proposed > 0}>
        <div class="ce-banner">
          <span>
            <b>
              Claude proposed a resolution for {counts().proposed} of {plural(counts().total, "conflict")}.
            </b>{" "}
            <span class="ce-muted">Each one is filled in below and waits for you to accept it.</span>
          </span>
          <span class="pr-gap" />
          <button type="button" class="pr-button quiet" disabled={!!busy()} onClick={discardProposal}>
            Discard proposal
          </button>
        </div>
      </Show>
      <div class="ce-body">
        <aside class="ce-files" aria-label="Conflicted files">
          <div class="ce-group">
            Conflicts
            <span>
              {done()} of {files.latest?.files.length ?? 0} done
            </span>
          </div>
          <For each={files.latest?.files ?? []}>
            {(entry) => (
              <button
                type="button"
                class="ce-file"
                aria-current={entry.path === selected()}
                data-tip={entry.path}
                onClick={() => {
                  setSelected(entry.path);
                  setCurrent(0);
                }}
              >
                <span class={entry.open ? "ce-dot open" : "ce-dot done"} aria-hidden="true">
                  {entry.open ? "!" : "✓"}
                </span>
                <span class="ce-name">{fileName(entry.path)}</span>
                <span class="ce-meta">{entry.open ? leftOf(entry.path) : "done"}</span>
              </button>
            )}
          </For>
          <Show when={files.latest?.clean.length}>
            <div class="ce-group">Merged cleanly</div>
            <For each={files.latest?.clean ?? []}>
              {(path) => (
                <div class="ce-file clean" data-tip={path}>
                  <span class="ce-dot" aria-hidden="true" />
                  <span class="ce-name">{fileName(path)}</span>
                </div>
              )}
            </For>
          </Show>
          <div class="ce-keys">
            Keys: Alt+1 take yours · Alt+2 take {props.base} · Alt+3 take both · F7 next conflict
          </div>
        </aside>
        <div class="ce-work">
          <Show
            when={file()}
            fallback={<div class="ce-note">{files.loading ? "Reading the merge…" : "No conflicts left."}</div>}
          >
            {(entry) => (
              <Show
                when={entry().open}
                fallback={
                  <div class="ce-note">
                    <b>{entry().path}</b> is resolved and staged.
                    <button type="button" class="pr-button quiet" disabled={!!busy()} onClick={undo}>
                      Undo
                    </button>
                  </div>
                }
              >
                <Show when={fileSides()} fallback={<div class="ce-note">Reading {fileName(entry().path)}…</div>}>
                  {(sides) => (
                    <Show
                      when={sides().merged !== null && !sides().binary}
                      fallback={
                        <div class="ce-note">
                          <span>
                            <b>{entry().path}</b>{" "}
                            {sides().binary
                              ? "is a binary file."
                              : `was ${fileKindLabel(entry().kind) || "changed on both sides"}.`}{" "}
                            Pick the side to keep.
                          </span>
                          <span class="ce-note-acts">
                            <button type="button" class="pr-button" disabled={!!busy()} onClick={() => takeSide(false)}>
                              {sides().ours === null && !sides().binary ? "Take yours (delete it)" : "Take yours"}
                            </button>
                            <button type="button" class="pr-button" disabled={!!busy()} onClick={() => takeSide(true)}>
                              {sides().theirs === null && !sides().binary
                                ? `Take ${props.base} (delete it)`
                                : `Take ${props.base}`}
                            </button>
                          </span>
                        </div>
                      }
                    >
                      <div class="ce-tri">
                        <SidePane
                          label="Base"
                          note="where they split"
                          tone="base"
                          side="base"
                          sides={sides()}
                          conflicts={conflicts()}
                          index={current()}
                        />
                        <SidePane
                          label="Yours"
                          note={props.pull.head}
                          tone="mine"
                          side="ours"
                          sides={sides()}
                          conflicts={conflicts()}
                          index={current()}
                        />
                        <SidePane
                          label={capital(props.base)}
                          note={`origin/${props.base}`}
                          tone="theirs"
                          side="theirs"
                          sides={sides()}
                          conflicts={conflicts()}
                          index={current()}
                        />
                      </div>
                      <div class="ce-result">
                        <div class="ce-pane-head">
                          <span class="ce-swatch result" />
                          Result<small>what gets committed</small>
                          <span class="pr-gap" />
                          <Show
                            when={result() !== null}
                            fallback={<span class="ce-muted">Pick a side for each conflict, then edit freely</span>}
                          >
                            <button
                              type="button"
                              class="pr-button primary small"
                              disabled={!!busy()}
                              onClick={markResolved}
                            >
                              Mark {fileName(entry().path)} resolved
                            </button>
                          </Show>
                        </div>
                        <div class="ce-code" ref={resultPane}>
                          <ResultLines
                            segments={segments()}
                            choices={choices()}
                            proposals={proposals()}
                            current={current()}
                            base={props.base}
                            onFocus={focusConflict}
                            onChoose={choose}
                          />
                        </div>
                      </div>
                    </Show>
                  )}
                </Show>
              </Show>
            )}
          </Show>
        </div>
      </div>
    </section>
  );
}

function SidePane(props: {
  label: string;
  note: string;
  tone: "base" | "mine" | "theirs";
  side: Side;
  sides: Sides;
  conflicts: Conflict[];
  index: number;
}) {
  const rows = createMemo(() => {
    const text = props.sides[props.side];
    const conflict = props.conflicts[props.index];
    if (text === null || !conflict) return [];
    const lines = linesOf(text);
    const start = locate(
      text,
      props.conflicts.map((other) => other[props.side]),
    )[props.index];
    const length = linesOf(conflict[props.side]).length;
    const from = Math.max(1, start - CONTEXT);
    const to = Math.min(lines.length, start + length - 1 + CONTEXT);
    const out: { number: number; text: string; changed: boolean }[] = [];
    for (let number = from; number <= to; number++)
      out.push({ number, text: lines[number - 1] ?? "", changed: number >= start && number < start + length });
    return out;
  });
  return (
    <div class="ce-side">
      <div class="ce-pane-head">
        <span class={`ce-swatch ${props.tone}`} />
        {props.label}
        <small>{props.note}</small>
      </div>
      <div class="ce-code">
        <Show
          when={props.sides[props.side] !== null}
          fallback={<div class="ce-empty">{props.side === "base" ? "Added on both sides" : "Deleted"}</div>}
        >
          <For each={rows()}>
            {(row) => (
              <div class={row.changed ? `ce-line ${props.tone}` : "ce-line"}>
                <span class="ce-no">{row.number}</span>
                <span class="ce-tx">{row.text.replace(/\r?\n$/, "")}</span>
              </div>
            )}
          </For>
          <Show when={props.conflicts[props.index] && !props.conflicts[props.index][props.side]}>
            <div class="ce-empty">Nothing here on this side</div>
          </Show>
        </Show>
      </div>
    </div>
  );
}

function ResultLines(props: {
  segments: Segment[];
  choices: Choice[];
  proposals: (string | null)[];
  current: number;
  base: string;
  onFocus(index: number): void;
  onChoose(index: number, choice: Choice): void;
}) {
  const indexes = createMemo(() => {
    let index = 0;
    return props.segments.map((segment) => (segment.kind === "conflict" ? index++ : -1));
  });
  const starts = createMemo(() => {
    let line = 1;
    return props.segments.map((segment, at) => {
      const start = line;
      const text = segment.kind === "same" ? segment.text : (props.choices[indexes()[at]]?.text ?? "");
      line += linesOf(text).length;
      return start;
    });
  });
  return (
    <For each={props.segments}>
      {(segment, at) =>
        segment.kind === "same" ? (
          <Index each={linesOf(segment.text)}>
            {(text, offset) => (
              <div class="ce-line">
                <span class="ce-no">{starts()[at()] + offset}</span>
                <span class="ce-tx">{text().replace(/\r?\n$/, "")}</span>
              </div>
            )}
          </Index>
        ) : (
          <ConflictBlock
            conflict={segment}
            index={indexes()[at()]}
            total={props.choices.length}
            start={starts()[at()]}
            choice={props.choices[indexes()[at()]]}
            proposal={props.proposals[indexes()[at()]]}
            current={props.current === indexes()[at()]}
            base={props.base}
            onFocus={() => props.onFocus(indexes()[at()])}
            onChoose={(choice) => props.onChoose(indexes()[at()], choice)}
          />
        )
      }
    </For>
  );
}

function ConflictBlock(props: {
  conflict: Conflict;
  index: number;
  total: number;
  start: number;
  choice: Choice;
  proposal: string | null;
  current: boolean;
  base: string;
  onFocus(): void;
  onChoose(choice: Choice): void;
}) {
  const status = () => {
    if (props.choice) return props.choice.how === "main" ? `· took ${props.base}` : `· ${HOW[props.choice.how]}`;
    if (props.proposal !== null) return "· Claude proposed a resolution";
    return "· not resolved yet";
  };
  const pick = (how: "yours" | "main" | "both") => props.onChoose({ how, text: take(props.conflict, how) });
  return (
    <div class="ce-block" data-conflict={props.index} onFocusIn={() => props.onFocus()} onClick={() => props.onFocus()}>
      <div class={props.current ? "ce-bar current" : "ce-bar"}>
        <b>
          Conflict {props.index + 1} of {props.total}
        </b>
        <span>{status()}</span>
        <span class="pr-gap" />
        <button type="button" class="pr-button quiet small" onClick={() => pick("yours")}>
          Take yours
        </button>
        <button type="button" class="pr-button quiet small" onClick={() => pick("main")}>
          Take {props.base}
        </button>
        <button type="button" class="pr-button quiet small" onClick={() => pick("both")}>
          Take both
        </button>
        <Show when={props.proposal !== null}>
          <button
            type="button"
            class="pr-button primary small"
            onClick={() => props.onChoose({ how: "claude", text: props.proposal! })}
          >
            Accept Claude's
          </button>
        </Show>
      </div>
      <Show
        when={props.choice}
        fallback={
          <>
            <For each={linesOf(props.proposal ?? "")}>
              {(text) => (
                <div class="ce-line proposed">
                  <span class="ce-no" />
                  <span class="ce-tx">{text.replace(/\r?\n$/, "")}</span>
                </div>
              )}
            </For>
            <Show when={props.proposal === null}>
              <For each={linesOf(props.conflict.ours)}>
                {(text) => (
                  <div class="ce-line mine">
                    <span class="ce-no" />
                    <span class="ce-tx">{text.replace(/\r?\n$/, "")}</span>
                  </div>
                )}
              </For>
              <For each={linesOf(props.conflict.theirs)}>
                {(text) => (
                  <div class="ce-line theirs">
                    <span class="ce-no" />
                    <span class="ce-tx">{text.replace(/\r?\n$/, "")}</span>
                  </div>
                )}
              </For>
            </Show>
          </>
        }
      >
        {(choice) => (
          <div class="ce-edit">
            <div class="ce-gutter" aria-hidden="true">
              <Index each={linesOf(choice().text)}>{(_, offset) => <span>{props.start + offset}</span>}</Index>
            </div>
            <textarea
              class="ce-text"
              spellcheck={false}
              wrap="off"
              aria-label={`Resolution of conflict ${props.index + 1}`}
              rows={Math.max(1, linesOf(choice().text).length)}
              value={choice().text.replace(/\n$/, "")}
              onInput={(event) => {
                const ends = choice().text.endsWith("\n");
                props.onChoose({ how: "edited", text: event.currentTarget.value + (ends ? "\n" : "") });
              }}
            />
          </div>
        )}
      </Show>
    </div>
  );
}

const HOW = {
  yours: "took yours",
  main: "",
  both: "took both",
  claude: "accepted Claude's",
  edited: "edited",
} as const;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
