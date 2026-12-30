import { createEffect, createMemo, Match, Show, Switch } from "solid-js";
import { readDenial } from "../../../sidecar/src/denial.ts";
import { executeCommand } from "../../core";
import { createEntrances } from "../../ui/motion";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { blockedOf, blockedText, type Blocked } from "./blocked";
import { bindFile, type FileContext } from "./fileChips";
import type { DiffLine } from "./fileDiff";
import { canShow, type Picture } from "./pictures";
import { Footer, ToolBody, type BodyProps, type CardView } from "./ToolBodies";
import {
  cardLabel,
  cardSummary,
  clockOf,
  commandRun,
  kindOf,
  readPlace,
  rowLabel,
  toolFact,
  type Fact,
} from "./toolFacts";
import { PictureActions, ToolPictures } from "./ToolPictures";
import type { Subagent } from "./subagents";
import { SHOW_ARTIFACT, shownArtifact } from "./tools";
import type { EditPatch } from "./turnFiles";
import "./DiffView.css";
import "./LinkCard.css";
import "./ToolCard.css";

export type ToolStatus = "running" | "done" | "failed" | "stopped";

export interface ToolCall {
  kind: "tool";
  id: string;
  name: string;
  summary: string;
  status: ToolStatus;
  input?: Record<string, unknown>;
  /** The text it returned. */
  output?: string;
  pictures?: Picture[];
  patch?: EditPatch;
  /** The lines an edit changed, as reported when it ran. */
  hunks?: DiffLine[][];
  /** Known only for a step that ran while the app was open. */
  startedAt?: number;
  ms?: number;
  agent?: Subagent;
  blocked?: Blocked;
}

const STATUS_LABEL: Record<ToolStatus, string> = {
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

const seenRunning = new Set<string>();
const checks = createEntrances();

// The check draws itself only for a tool seen running, not for history loading in.
function StatusIcon(props: {
  id: string;
  status: ToolStatus;
  denied: "Denied" | "Blocked" | null;
  background: boolean;
}) {
  createEffect(() => {
    if (props.status === "running") seenRunning.add(props.id);
  });
  return (
    <span class="tool-icon" role="img" aria-label={props.denied ?? STATUS_LABEL[props.status]}>
      <Switch>
        <Match when={props.status === "running"}>
          <Spinner />
        </Match>
        <Match when={props.background}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 3.5h11v9h-11zM5 7l2 1.5L5 10M8.5 10.5h2.5" />
          </svg>
        </Match>
        <Match when={props.status === "done"}>
          <svg
            viewBox="0 0 16 16"
            classList={{ draw: seenRunning.has(props.id) && checks.fresh(props.id) }}
            aria-hidden="true"
          >
            <path d="M3.5 8.5l3 3 6-7" pathLength="1" />
          </svg>
        </Match>
        <Match when={props.status === "failed" && !props.denied}>
          <span class="tool-failed" />
        </Match>
        <Match when={props.denied}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7m0-7l-7 7" />
          </svg>
        </Match>
        <Match when={props.status === "stopped"}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 8h8" />
          </svg>
        </Match>
      </Switch>
    </span>
  );
}

function Clock(props: { since: number }) {
  const now = createTicking();
  return <>{clockOf(now() - props.since)}</>;
}

function FactText(props: { fact: Fact }) {
  return (
    <span class="tool-fact" classList={{ bad: props.fact.bad }}>
      <Show when={props.fact.isNew}>
        <span class="tool-tag">New</span>
      </Show>
      <Show when={props.fact.change}>
        {(change) => (
          <>
            <Show when={change().added}>
              <span class="diff-added">+{change().added.toLocaleString()}</span>
            </Show>
            <Show when={change().removed}>
              <span class="diff-removed">−{change().removed.toLocaleString()}</span>
            </Show>
          </>
        )}
      </Show>
      {props.fact.text}
    </span>
  );
}

function PictureBody(props: BodyProps & { label: string; onEnlarge(id: string): void }) {
  const only = () =>
    props.tool.pictures?.length === 1 && canShow(props.tool.pictures[0]) ? props.tool.pictures[0] : null;
  return (
    <>
      <ToolPictures tool={props.tool} label={props.label} onEnlarge={props.onEnlarge} />
      <Show when={props.tool.output?.trim()}>{(text) => <p class="tool-note picture-text">{text()}</p>}</Show>
      <Footer
        view={props.view}
        note={
          <Show when={props.tool.pictures?.some(canShow)}>
            <span class="tool-hint">Click to enlarge</span>
          </Show>
        }
      >
        <Show when={only()}>{(picture) => <PictureActions picture={picture()} label={props.label} />}</Show>
      </Footer>
    </>
  );
}

interface ToolCardProps {
  tool: ToolCall;
  /** Reads as a line of text until it is opened, not as a card. */
  plain: boolean;
  files: FileContext;
  open: boolean;
  onToggle(): void;
  view: CardView;
  onEnlarge(pictureId: string): void;
}

export function ToolCard(props: ToolCardProps) {
  // A shown artifact's card brings its pane forward instead of expanding.
  const showsArtifact = () => props.tool.name === SHOW_ARTIFACT && props.tool.status === "done";
  // A file Claude read opens in the File pane, not as a copy in the chat.
  const showsFile = () => kindOf(props.tool.name) === "read" && props.tool.status !== "failed" && !props.tool.pictures;
  const expands = () => !showsArtifact() && !showsFile();
  const denial = () => (props.tool.status === "failed" ? readDenial(props.tool.output) : null);
  const blocked = () => blockedOf(props.tool);
  const refused = () => (blocked() ? "Blocked" : denial() ? "Denied" : null);
  const inBackground = () =>
    props.tool.status === "done" && kindOf(props.tool.name) === "command" && commandRun(props.tool).background;
  const label = () => cardLabel(props.tool.name);
  const summary = createMemo(() => cardSummary(props.tool));
  const fact = createMemo(() => toolFact(props.tool));
  const head = (el: HTMLButtonElement) =>
    createEffect(() => {
      if (!showsFile()) return;
      const place = readPlace(props.tool);
      const path = String(props.tool.input?.file_path ?? "");
      bindFile(el, props.files, {
        path,
        line: place?.part ? place.from : null,
        endLine: place?.part && place.to > place.from ? place.to : null,
      });
    });
  const click = () => {
    if (showsFile()) return;
    if (!showsArtifact()) return props.onToggle();
    const name = shownArtifact(props.tool.input, props.tool.output);
    void executeCommand("artifacts.show", { name }).catch((error) => console.error("[artifacts]", error));
  };
  const body = (): BodyProps => ({ tool: props.tool, files: props.files, view: props.view });
  return (
    <div
      class="tool"
      data-block={props.tool.id}
      classList={{ open: props.open && expands(), plain: props.plain }}
      data-status={refused() ? "denied" : props.tool.status}
    >
      <button
        type="button"
        class="tool-head"
        ref={head}
        data-file={showsFile() ? "" : undefined}
        aria-expanded={expands() ? props.open : undefined}
        data-tip={showsArtifact() ? "Show in the Artifacts pane" : undefined}
        onClick={click}
      >
        <Show when={!props.plain || props.tool.status !== "done"}>
          <StatusIcon id={props.tool.id} status={props.tool.status} denied={refused()} background={inBackground()} />
        </Show>
        <Show when={props.plain ? rowLabel(props.tool) : label()}>
          {(name) => <span class="tool-name">{name()}</span>}
        </Show>
        <span
          class="tool-summary"
          classList={{ [summary().style]: true }}
          data-tip-cut
          data-tip={summary().text + (summary().rest ?? "")}
        >
          <bdi>{summary().text}</bdi>
          <Show when={summary().rest}>
            <span class="tool-where">{summary().rest}</span>
          </Show>
        </span>
        <Show
          when={fact()}
          fallback={
            <Show when={props.tool.status === "running" && props.tool.startedAt}>
              {(since) => (
                <span class="tool-fact">
                  <Clock since={since()} />
                </span>
              )}
            </Show>
          }
        >
          {(found) => <FactText fact={found()} />}
        </Show>
        <svg class="tool-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 4l4 4-4 4" />
        </svg>
      </button>
      <Show when={denial()?.reason}>{(reason) => <p class="tool-reason">“{reason()}”</p>}</Show>
      <Show when={blocked()}>{(found) => <p class="tool-reason">{blockedText(found())}</p>}</Show>
      <Show when={props.open && expands()}>
        <div class="tool-body flush">
          <Show when={props.tool.pictures && !props.view.is("json")} fallback={<ToolBody {...body()} />}>
            <PictureBody {...body()} label={label()} onEnlarge={props.onEnlarge} />
          </Show>
        </div>
      </Show>
    </div>
  );
}
