import { createMemo, createSignal, For, Show } from "solid-js";
import { FileIcon, PromptIcon } from "./icons";
import { byFile, factLines, scriptFacts, type Finding, type LookedAt } from "./inspect";

const FEW = 5;

export function ReadFirst(props: { worth: Finding[]; onShow(file: string): void }) {
  const [all, setAll] = createSignal(false);
  const places = createMemo(() => byFile(props.worth));
  const listed = () => (all() ? places() : places().slice(0, FEW));
  return (
    <Show when={places().length}>
      <div class="config-worth" role="group" aria-label="Read first">
        <b>{places().length === 1 ? "Read this place first" : `Read these ${places().length} places first`}</b>
        <For each={listed()}>
          {(place) => (
            <button type="button" onClick={() => props.onShow(place.file)}>
              <span>{place.says}</span>
              <span>
                {place.file}, line {place.line}
                {place.more ? ` and ${place.more} more` : ""}
              </span>
            </button>
          )}
        </For>
        <Show when={listed().length < places().length}>
          <button type="button" onClick={() => setAll(true)}>
            <span>Show {places().length - FEW} more</span>
          </button>
        </Show>
      </div>
    </Show>
  );
}

export function FileGroups<T extends { name: string; runs: boolean }>(props: {
  files: T[];
  shown?: string;
  changed?: boolean;
  tip?(file: T): string;
  onShow(file: string): void;
}) {
  const groups = createMemo(() =>
    [
      { title: "Can run", list: props.files.filter(({ runs }) => runs) },
      { title: "Text and other files", list: props.files.filter(({ runs }) => !runs) },
    ].filter(({ list }) => list.length),
  );
  return (
    <div class="config-inside-files">
      <For each={groups()}>
        {(group) => (
          <>
            <h3>
              {group.title} · {group.list.length}
              {props.changed ? " changed" : ""}
            </h3>
            <For each={group.list}>
              {(file) => (
                <button
                  type="button"
                  aria-current={props.shown === file.name ? "true" : undefined}
                  data-tip={props.tip?.(file) ?? file.name}
                  onClick={() => props.onShow(file.name)}
                >
                  {file.runs ? <PromptIcon /> : <FileIcon />}
                  <span>{file.name}</span>
                </button>
              )}
            </For>
          </>
        )}
      </For>
    </div>
  );
}

/** The files of something that isn't added yet, with the places to read first. */
export function Inside(props: { files: LookedAt[]; worth: Finding[]; shown: string; onShow(file: string): void }) {
  return (
    <>
      <ReadFirst worth={props.worth} onShow={props.onShow} />
      <div class="config-inside">
        <FileGroups files={props.files} shown={props.shown} onShow={props.onShow} />
        <ShownFile
          file={props.files.find((file) => file.name === props.shown)}
          marked={props.worth.filter((place) => place.file === props.shown).map((place) => place.line)}
        />
      </div>
    </>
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
