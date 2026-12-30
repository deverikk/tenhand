import { createEffect, createMemo, For, Match, Show, Switch, type JSX } from "solid-js";
import { readDenial } from "../../../sidecar/src/denial.ts";
import { executeCommand } from "../../core";
import { CopyButton } from "./CopyButton";
import { bindFile, type FileContext } from "./fileChips";
import { highlight } from "./highlight";
import { Markdown, onLinkClick } from "./Markdown";
import { baseName, isWithin, relativePath } from "./paths";
import {
  markMatches,
  markPattern,
  searchResults,
  webResults,
  type SearchFile,
  type SearchResults,
  type WebResult,
} from "./searchResults";
import { plainText, terminalLines, terminalSpans } from "./terminalText";
import type { ToolCall } from "./ToolCard";
import { COMMAND_OUTPUT, READ_TERMINAL } from "./tools";
import { cardLabel, commandRun, errorText, firstChange, kindOf, toolChange, toolFields } from "./toolFacts";

/** What the reader opened inside a card. Kept outside it, since a card is dropped when it scrolls away. */
export interface CardView {
  is(part: string): boolean;
  set(part: string, on: boolean): void;
}

export interface BodyProps {
  tool: ToolCall;
  files: FileContext;
  view: CardView;
}

const SHORT_LINES = 12;
const SHORT_COMMAND = 4;
const MOST_LINES = 2000;
const LONGEST_LINE = 2000;
const MOST_TEXT = 100_000;
const MOST_COLORED = 50_000;

const run = (command: string, args: unknown) =>
  void executeCommand(command, args).catch((error) => console.error(`[session] ${command} failed`, error));

const Button = (props: { onClick(): void; children: JSX.Element }) => (
  <button type="button" class="link-card-button quiet" onClick={() => props.onClick()}>
    {props.children}
  </button>
);

export function Footer(props: { view: CardView; note?: JSX.Element; children?: JSX.Element }) {
  return (
    <div class="tool-foot">
      {props.note}
      <span class="tool-gap" />
      {props.children}
      <Button onClick={() => props.view.set("json", true)}>Show as JSON</Button>
    </div>
  );
}

const cutText = (text: string) => (text.length > MOST_TEXT ? text.slice(0, MOST_TEXT) : text);

function CutNote(props: { text: string }) {
  return (
    <Show when={props.text.length > MOST_TEXT}>
      <p class="tool-note">… {(props.text.length - MOST_TEXT).toLocaleString()} more characters</p>
    </Show>
  );
}

function Pre(props: { text: string; error?: boolean; json?: boolean }) {
  const html = () => (props.json && props.text.length <= MOST_COLORED ? highlight(props.text, "json") : undefined);
  return (
    <>
      <pre class="tool-pre" classList={{ error: props.error }}>
        <Show when={html()} fallback={<code>{cutText(props.text)}</code>}>
          {(colored) => <code innerHTML={colored()} />}
        </Show>
      </pre>
      <CutNote text={props.text} />
    </>
  );
}

/** Exactly what was sent and what came back. */
export function RawBody(props: BodyProps) {
  const input = () => JSON.stringify(props.tool.input ?? {}, null, 2);
  return (
    <>
      <div class="tool-sections">
        <p class="tool-label">Input</p>
        <Pre text={input()} json />
        <Show when={!readDenial(props.tool.output)}>
          <p class="tool-label">{props.tool.status === "failed" ? "Error" : "Output"}</p>
          <Show
            when={props.tool.output}
            fallback={
              <p class="tool-label">{props.tool.status === "running" ? "Waiting for the result…" : "No text"}</p>
            }
          >
            {(output) => <Pre text={output()} error={props.tool.status === "failed"} />}
          </Show>
        </Show>
      </div>
      <div class="tool-foot">
        <span class="tool-gap" />
        <CopyButton
          copy={() => navigator.clipboard.writeText([input(), props.tool.output].filter(Boolean).join("\n\n"))}
        />
        <Button onClick={() => props.view.set("json", false)}>Show as card</Button>
      </div>
    </>
  );
}

const linesOf = (count: number, which: string) =>
  `${count.toLocaleString()} ${which} ${count === 1 ? "line" : "lines"}`;

export function CommandBody(props: BodyProps) {
  let terminal!: HTMLPreElement;
  const ran = createMemo(() => commandRun(props.tool));
  const denied = () => !!readDenial(props.tool.output);
  const failed = () => props.tool.status === "failed";
  const command = createMemo(() => ran().command.trimEnd().split("\n"));
  const output = createMemo(() => (denied() ? [] : terminalLines(ran().output)));
  const isLong = () => output().length > SHORT_LINES || command().length > SHORT_COMMAND;
  const all = () => props.view.is("all");

  const shownCommand = () => (all() ? command() : command().slice(0, SHORT_COMMAND));
  const shownOutput = () => output().slice(-(all() ? MOST_LINES : SHORT_LINES));
  const spans = createMemo(() =>
    terminalSpans(
      shownOutput()
        .map((line) => (line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE)}…` : line))
        .join("\n"),
    ),
  );
  const earlier = () => output().length - shownOutput().length;
  const quiet = () => {
    if (output().length || denied()) return "";
    if (props.tool.status === "running") return "The output shows when it finishes.";
    return props.tool.status === "done" ? "No output" : "";
  };
  createEffect(() => {
    spans();
    terminal.scrollTop = terminal.scrollHeight;
  });

  return (
    <>
      <pre class="term" classList={{ failed: failed(), all: all() }} ref={terminal} tabIndex={all() ? 0 : undefined}>
        <span class="term-command">
          <span class="term-quiet">$ </span>
          {shownCommand().join("\n")}
        </span>
        <Show when={command().length > shownCommand().length}>
          <span class="term-quiet">{`\n… ${linesOf(command().length - shownCommand().length, "more")}`}</span>
        </Show>
        <Show when={earlier() > 0}>
          <span class="term-quiet">{`\n… ${linesOf(earlier(), "earlier")}`}</span>
        </Show>
        <Show when={output().length}>
          {"\n"}
          <span class="term-output">
            <For each={spans()}>{(span) => <span class={span.style || undefined}>{span.text}</span>}</For>
          </span>
        </Show>
        <Show when={quiet()}>
          <span class="term-quiet">{`\n${quiet()}`}</span>
        </Show>
      </pre>
      <Footer
        view={props.view}
        note={
          <Show when={isLong()}>
            <Button onClick={() => props.view.set("all", !all())}>{all() ? "Show less" : "Show all"}</Button>
          </Show>
        }
      >
        <Show when={output().length}>
          <CopyButton copy={() => navigator.clipboard.writeText(plainText(ran().output))} />
        </Show>
        <Show when={output().length > SHORT_LINES}>
          <Button
            onClick={() =>
              run("session.showOutput", { title: props.tool.summary || cardLabel(props.tool.name), text: ran().output })
            }
          >
            Open in a pane
          </Button>
        </Show>
      </Footer>
    </>
  );
}

const SIGN = { add: "+", remove: "−", context: "" } as const;

export function EditBody(props: BodyProps) {
  const change = createMemo(() => toolChange(props.tool));
  const first = createMemo(() => {
    const found = change();
    return found && firstChange(found);
  });
  const path = () => String(props.tool.input?.file_path ?? "");
  const firstLine = () =>
    (change()?.numbered && first()?.lines.find((line) => line.kind !== "context")?.newLine) || null;
  const failed = () => props.tool.status === "failed" && !readDenial(props.tool.output);
  return (
    <>
      <Show when={failed()}>
        <div class="tool-sections">
          <Pre text={errorText(props.tool.output)} error />
        </div>
      </Show>
      <Show when={first()?.lines.length}>
        <div class="tool-diff" classList={{ numbered: change()!.numbered }}>
          <For each={first()!.lines}>
            {(line) => (
              <div class={line.kind}>
                <Show when={change()!.numbered}>
                  <i>{line.newLine ?? line.oldLine}</i>
                </Show>
                <span aria-label={line.kind === "context" ? undefined : line.kind}>{SIGN[line.kind]}</span>
                <span>{line.text.slice(0, LONGEST_LINE)}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={first()?.rest}>
        <p class="tool-note">{first()!.rest}</p>
      </Show>
      <Footer view={props.view}>
        <Show when={props.tool.status === "done"}>
          <Show when={isWithin(path(), props.files.cwd)}>
            <Button
              onClick={() =>
                run("session.review", { path: relativePath(path(), props.files.cwd).replaceAll("\\", "/") })
              }
            >
              Open the diff
            </Button>
          </Show>
          <button
            type="button"
            class="link-card-button quiet"
            data-file
            ref={(el) =>
              createEffect(() => bindFile(el, props.files, { path: path(), line: firstLine(), endLine: null }))
            }
          >
            Open file
          </button>
        </Show>
      </Footer>
    </>
  );
}

const FIRST_FILES = 5;
const FIRST_HITS = 10;
const MOST_ROWS = 1000;
const REMEMBERED = 200;

function FilePath(props: { path: string; files: FileContext; line: number | null }) {
  const shown = () => relativePath(props.path, props.files.cwd);
  const name = () => baseName(shown());
  return (
    <button
      type="button"
      class="found-file"
      data-file
      data-tip-cut
      data-tip={shown()}
      ref={(el) => createEffect(() => bindFile(el, props.files, { path: props.path, line: props.line, endLine: null }))}
    >
      <span>{shown().slice(0, -name().length)}</span>
      {name()}
    </button>
  );
}

function FoundFile(props: { found: SearchFile; files: FileContext; pattern: RegExp | null; most: number }) {
  return (
    <>
      <div class="found-head">
        <FilePath path={props.found.path} files={props.files} line={props.found.hits[0]?.line ?? null} />
        <Show when={props.found.count !== undefined}>
          <span class="found-count">{props.found.count!.toLocaleString()}</span>
        </Show>
      </div>
      <For each={props.found.hits.slice(0, props.most)}>
        {(hit) => (
          <button
            type="button"
            class="found-line"
            classList={{ around: !hit.match }}
            data-file
            ref={(el) =>
              createEffect(() =>
                bindFile(
                  el,
                  props.files,
                  { path: props.found.path, line: hit.line, endLine: null },
                  hit.text.trim().slice(0, REMEMBERED),
                ),
              )
            }
          >
            <i>{hit.line}</i>
            <span>
              <For each={markMatches(hit.text, hit.match ? props.pattern : null)}>
                {(part) => (part.hit ? <mark>{part.text}</mark> : part.text)}
              </For>
            </span>
          </button>
        )}
      </For>
    </>
  );
}

function FoundList(props: BodyProps & { results: SearchResults }) {
  const all = () => props.view.is("all");
  const pattern = createMemo(() => markPattern(props.tool.input));
  const shown = createMemo(() => {
    if (!all()) return props.results.files.slice(0, FIRST_FILES).map((found) => ({ found, most: FIRST_HITS }));
    let left = MOST_ROWS;
    return props.results.files.flatMap((found) => {
      if (left <= 0) return [];
      const most = left;
      left -= found.hits.length + 1;
      return [{ found, most }];
    });
  });
  const more = () => {
    const files = props.results.files.length - shown().length;
    if (files) return `${files.toLocaleString()} more ${files === 1 ? "file" : "files"}`;
    const hidden = shown().reduce((sum, { found, most }) => sum + Math.max(0, found.hits.length - most), 0);
    return hidden ? linesOf(hidden, "more") : "";
  };
  return (
    <div class="found" classList={{ lined: props.results.kind === "lines" }}>
      <For each={shown()}>
        {({ found, most }) => <FoundFile found={found} files={props.files} pattern={pattern()} most={most} />}
      </For>
      <Show when={!props.results.files.length}>
        <p class="tool-note">Nothing found</p>
      </Show>
      <Show when={more()}>
        <Show when={!all()} fallback={<p class="tool-note">{more()}</p>}>
          <button type="button" class="found-more" onClick={() => props.view.set("all", true)}>
            {more()}
          </button>
        </Show>
      </Show>
      <Show when={props.results.limited}>
        <p class="tool-note">The search stopped at its limit, so there may be more.</p>
      </Show>
    </div>
  );
}

function TextResult(props: { tool: ToolCall }) {
  return (
    <Show when={!readDenial(props.tool.output)}>
      <div class="tool-sections">
        <Show
          when={errorText(props.tool.output)}
          fallback={
            <p class="tool-label">{props.tool.status === "running" ? "Waiting for the result…" : "No result"}</p>
          }
        >
          {(text) => <Pre text={text()} error={props.tool.status === "failed"} />}
        </Show>
      </div>
    </Show>
  );
}

export function SearchBody(props: BodyProps) {
  const results = createMemo(() =>
    props.tool.status === "done" ? searchResults(props.tool.name, props.tool.input, props.tool.output) : null,
  );
  return (
    <>
      <Show when={results()} fallback={<TextResult tool={props.tool} />}>
        {(found) => <FoundList {...props} results={found()} />}
      </Show>
      <Footer view={props.view} />
    </>
  );
}

const WebLinks = (props: { results: WebResult[] }) => (
  <div class="web-results" onClick={onLinkClick}>
    <For each={props.results} fallback={<p class="tool-note">Nothing found</p>}>
      {(result) => (
        <a href={result.url} data-tip={result.url}>
          <b>{result.title}</b>
          <span>{result.site}</span>
        </a>
      )}
    </For>
  </div>
);

export function WebBody(props: BodyProps) {
  const results = createMemo(() => (props.tool.status === "done" ? webResults(props.tool.output) : null));
  return (
    <>
      <Show when={results()} fallback={<TextResult tool={props.tool} />}>
        {(found) => <WebLinks results={found()} />}
      </Show>
      <Footer view={props.view} />
    </>
  );
}

export function PageBody(props: BodyProps) {
  const url = () => String(props.tool.input?.url ?? "");
  return (
    <>
      <Show when={props.tool.status === "done" && props.tool.output} fallback={<TextResult tool={props.tool} />}>
        {(output) => (
          <div class="tool-page">
            <Markdown text={cutText(output())} />
            <CutNote text={output()} />
          </div>
        )}
      </Show>
      <Footer
        view={props.view}
        note={
          <a class="tool-link" href={url()} onClick={onLinkClick}>
            {url()}
          </a>
        }
      />
    </>
  );
}

const LONG_VALUE = 200;
const MOST_JSON = 200_000;

function asJson(text: string): string | null {
  if (!/^\s*[[{]/.test(text) || text.length > MOST_JSON) return null;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

function FieldRow(props: { name: string; value: string; json: boolean; error?: boolean; view: CardView }) {
  const part = () => `field:${props.name}`;
  const isLong = () => props.value.length > LONG_VALUE || props.value.split("\n", 4).length > 3;
  const open = () => props.view.is(part());
  return (
    <div class="field">
      <dt>{props.name}</dt>
      <dd>
        <div
          class="field-value"
          classList={{ json: props.json, cut: isLong() && !open(), open: isLong() && open(), error: props.error }}
        >
          {cutText(props.value)}
        </div>
        <Show when={isLong()}>
          <button
            type="button"
            class="field-more"
            aria-expanded={open()}
            onClick={() => props.view.set(part(), !open())}
          >
            {open() ? "Show less" : "Show more"}
          </button>
        </Show>
      </dd>
    </div>
  );
}

export function OtherBody(props: BodyProps) {
  const fields = createMemo(() => toolFields(props.tool.input));
  const result = createMemo(() => {
    const { output, status } = props.tool;
    if (readDenial(output)) return null;
    const text = status === "failed" ? errorText(output) : output?.trim();
    if (!text) return status === "running" ? { value: "Waiting for it…", json: false } : null;
    const json = asJson(text);
    return { value: json ?? text, json: json !== null };
  });
  return (
    <>
      <dl class="fields">
        <For each={fields()}>{(field) => <FieldRow {...field} view={props.view} />}</For>
        <Show when={result()}>
          {(found) => (
            <FieldRow
              name={props.tool.status === "failed" ? "Error" : "Result"}
              value={found().value}
              json={found().json}
              error={props.tool.status === "failed"}
              view={props.view}
            />
          )}
        </Show>
      </dl>
      <Footer view={props.view} />
    </>
  );
}

function TerminalReadBody(props: BodyProps) {
  const reason = () => (typeof props.tool.input?.reason === "string" ? props.tool.input.reason : "");
  return (
    <>
      <div class="tool-sections">
        <Show when={reason()}>
          <p class="tool-label">{reason()}</p>
        </Show>
        <Pre text={props.tool.output ?? ""} />
      </div>
      <Footer view={props.view} />
    </>
  );
}

export function ToolBody(props: BodyProps) {
  const kind = () => kindOf(props.tool.name);
  return (
    <Switch fallback={<OtherBody {...props} />}>
      <Match when={props.view.is("json")}>
        <RawBody {...props} />
      </Match>
      <Match when={[READ_TERMINAL, COMMAND_OUTPUT].includes(props.tool.name) && props.tool.status === "done"}>
        <TerminalReadBody {...props} />
      </Match>
      <Match when={kind() === "command"}>
        <CommandBody {...props} />
      </Match>
      <Match when={kind() === "edit"}>
        <EditBody {...props} />
      </Match>
      <Match when={kind() === "search"}>
        <SearchBody {...props} />
      </Match>
      <Match when={kind() === "web"}>
        <WebBody {...props} />
      </Match>
      <Match when={kind() === "page"}>
        <PageBody {...props} />
      </Match>
    </Switch>
  );
}
