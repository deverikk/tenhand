import { createMemo, createSignal, For, Match, onCleanup, Show, Switch, untrack } from "solid-js";
import { executeCommand, workspace } from "../../core";
import { createStagger } from "../../ui/motion";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { CopyButton } from "./CopyButton";
import { Markdown } from "./Markdown";
import type { PermissionRequest } from "./protocol";
import { runs } from "./runs";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { shownSubagents } from "./shownSubagent";
import {
  endedText,
  reportOf,
  requestOf,
  sortTogether,
  statusOf,
  stepItems,
  subagentCount,
  subagentLine,
  subagentName,
} from "./subagents";
import type { ToolCall } from "./ToolCard";
import { TurnItems, type TurnItemsProps } from "./TurnItems";
import "./LinkCard.css";
import "./SubagentCard.css";
import "./ToolCard.css";

const SHORT_LINES = 6;
const UNFOLD_MS = 200;
const unfolding = createStagger(UNFOLD_MS);

export function SubagentIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 3v3.5A2.5 2.5 0 0 0 6.5 9H12M9.5 6.5 12 9l-2.5 2.5" />
    </svg>
  );
}

const Chevron = () => (
  <svg class="subagent-chevron" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 4l4 4-4 4" />
  </svg>
);

export const requestsOf = (sessionId: string | undefined): PermissionRequest[] =>
  sessionId ? (runs.get(sessionId)?.permissions ?? []) : [];

const run = (command: string, args: unknown) =>
  void executeCommand(command, args).catch((error) => console.error(`[session] ${command} failed`, error));

export function stopSubagent(sessionId: string | undefined, tool: ToolCall) {
  const taskId = tool.agent?.taskId;
  if (sessionId && taskId) run("session.stopTask", { sessionId, taskId });
}

export const canStop = (sessionId: string | undefined, tool: ToolCall) =>
  !!sessionId && !!tool.agent?.taskId && !tool.agent.stopping && statusOf(tool) === "running";

export function StatusMark(props: { tool: ToolCall; asking: boolean }) {
  return (
    <span class="tool-icon">
      <Switch>
        <Match when={props.asking}>
          <span class="subagent-asks" role="img" aria-label="Needs you" />
        </Match>
        <Match when={statusOf(props.tool) === "running"}>
          <Spinner />
        </Match>
        <Match when={statusOf(props.tool) === "done"}>
          <svg class="subagent-done" viewBox="0 0 16 16" role="img" aria-label="Done">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </Match>
        <Match when={statusOf(props.tool) === "failed"}>
          <span class="tool-failed" role="img" aria-label="Failed" />
        </Match>
        <Match when={statusOf(props.tool) === "stopped"}>
          <svg viewBox="0 0 16 16" role="img" aria-label="Stopped">
            <path d="M4 8h8" />
          </svg>
        </Match>
      </Switch>
    </span>
  );
}

function TickingLine(props: { tool: ToolCall; cwd: string; request?: PermissionRequest }) {
  const now = createTicking();
  return <>{subagentLine(props.tool, now(), props.cwd, props.request)}</>;
}

export function SubagentLine(props: { tool: ToolCall; cwd: string; request?: PermissionRequest }) {
  return (
    <Show when={statusOf(props.tool) === "running"} fallback={subagentLine(props.tool, 0, props.cwd)}>
      <TickingLine {...props} />
    </Show>
  );
}

function Report(props: { tool: ToolCall; around: TurnItemsProps }) {
  let text: HTMLDivElement | undefined;
  const [cut, setCut] = createSignal(false);
  const part = () => `${props.tool.id}/report`;
  const all = () => props.around.expanded.get(part()) ?? false;
  const watch = (el: HTMLDivElement) => {
    text = el;
    const observer = new ResizeObserver(() => !all() && setCut(el.scrollHeight > el.clientHeight + 1));
    observer.observe(el);
    onCleanup(() => observer.disconnect());
  };
  const failed = () => statusOf(props.tool) !== "done";
  return (
    <Show when={reportOf(props.tool)}>
      {(report) => (
        <div class="subagent-report">
          <Show when={failed()}>
            <span class="tool-label">Its last words</span>
          </Show>
          <div
            class="subagent-text"
            classList={{ all: all(), cut: cut() && !all() }}
            style={{ "--lines": SHORT_LINES }}
            ref={watch}
          >
            <Markdown text={report()} repo={props.around.repo} files={props.around.files} />
          </div>
          <div class="subagent-actions">
            <Show when={cut() || all()}>
              <button
                type="button"
                class="link-card-button quiet"
                onClick={() => {
                  props.around.onToggle(part(), !all());
                  if (text) text.scrollTop = 0;
                }}
              >
                {all() ? "Show less" : "Show all"}
              </button>
            </Show>
            <CopyButton copy={() => navigator.clipboard.writeText(report())} />
          </div>
        </div>
      )}
    </Show>
  );
}

export function SubagentCard(props: { tool: ToolCall; around: TurnItemsProps }) {
  let title!: HTMLButtonElement;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  // Only one that starts while you watch; those in an old chat are just there.
  const delay = untrack(() => (statusOf(props.tool) === "running" ? unfolding(props.tool.id) : null));
  const session = () => props.around.sessionId;
  const depth = () => props.around.depth ?? 0;
  const request = createMemo(() => requestOf(props.tool, requestsOf(session())));
  const hasMore = () => stepItems(props.tool).length > 0 || !!reportOf(props.tool);
  const folds = () => depth() < 2 && hasMore();
  const open = () => folds() && (props.around.expanded.get(props.tool.id) ?? false);
  const toggle = () => folds() && props.around.onToggle(props.tool.id, !open());
  const follow = () => run("session.showSubagent", { toolId: props.tool.id });
  const shown = () => {
    const id = session();
    return !!id && workspace.isOpen("subagent") && shownSubagents.get(id) === props.tool.id;
  };

  const actions = (): MenuAction[] => {
    const report = reportOf(props.tool);
    return [
      { label: "Open beside the chat", icon: <SubagentIcon />, shortcut: "Enter", run: follow },
      {
        label: "Copy the result",
        icon: (
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M5.5 5.5h7v7h-7zM3.5 10.5v-7h7" />
          </svg>
        ),
        disabledReason: statusOf(props.tool) === "done" && report ? undefined : "It has no result",
        run: () => void navigator.clipboard.writeText(report).catch((error) => console.error("[session]", error)),
      },
      ...(canStop(session(), props.tool)
        ? [
            {
              label: "Stop this subagent",
              icon: (
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="4.5" y="4.5" width="7" height="7" rx="1" />
                </svg>
              ),
              danger: true,
              run: () => stopSubagent(session(), props.tool),
            },
          ]
        : []),
    ];
  };

  return (
    <div
      class="subagent"
      classList={{ open: open(), asks: !!request(), shown: shown(), unfold: delay !== null }}
      style={{ "animation-delay": delay === null ? undefined : `${delay}ms` }}
    >
      <div
        class="subagent-head"
        onContextMenu={(e) => {
          if (!session()) return;
          e.preventDefault();
          e.stopPropagation();
          setMenuAt({ x: e.clientX, y: e.clientY });
        }}
      >
        <button
          type="button"
          class="subagent-title"
          data-subagent={props.tool.id}
          ref={title}
          aria-expanded={folds() ? open() : undefined}
          onClick={() => (session() ? follow() : toggle())}
          onKeyDown={(e) => {
            if (e.key !== " ") return;
            e.preventDefault();
            toggle();
          }}
        >
          <StatusMark tool={props.tool} asking={!!request()} />
          <span class="subagent-names">
            <b data-tip-cut data-tip={subagentName(props.tool)}>
              {subagentName(props.tool)}
            </b>
            <span>
              <SubagentLine tool={props.tool} cwd={props.around.files.cwd} request={request()} />
            </span>
          </span>
        </button>
        <Show when={folds()}>
          <button
            type="button"
            class="subagent-fold"
            tabIndex={-1}
            aria-label={open() ? "Hide the steps" : "Show the steps"}
            onClick={toggle}
          >
            <Chevron />
          </button>
        </Show>
      </div>
      <Show when={open()}>
        <div class="subagent-body">
          <Steps tool={props.tool} around={props.around} />
          <Show when={statusOf(props.tool) !== "running"}>
            <Report tool={props.tool} around={props.around} />
          </Show>
        </div>
      </Show>
      <Show when={menuAt()}>
        {(at) => (
          <SessionMenu
            label={subagentName(props.tool)}
            at={at()}
            trigger={title}
            actions={actions()}
            onClose={(refocus) => {
              setMenuAt(null);
              if (refocus) title.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}

function Steps(props: { tool: ToolCall; around: TurnItemsProps }) {
  return (
    <Show when={stepItems(props.tool).length}>
      <div class="subagent-steps">
        <TurnItems {...props.around} items={stepItems(props.tool)} depth={(props.around.depth ?? 0) + 1} />
      </div>
    </Show>
  );
}

/** Many subagents started in one go, under one heading. */
export function SubagentGroup(props: { tools: ToolCall[]; around: TurnItemsProps }) {
  const session = () => props.around.sessionId;
  const sorted = createMemo(() => sortTogether(props.tools, requestsOf(session())));
  const working = () => sorted().working.length + sorted().more.length;
  const stoppable = () => props.tools.filter((tool) => canStop(session(), tool));
  const key = (part: string) => `${props.tools[0].id}/${part}`;
  const isOpen = (part: string) => props.around.expanded.get(key(part)) ?? false;
  const cards = (tools: ToolCall[]) => (
    <For each={tools}>{(tool) => <SubagentCard tool={tool} around={props.around} />}</For>
  );
  const folded = (part: string, label: () => string, tools: () => ToolCall[]) => (
    <Show when={tools().length}>
      <button
        type="button"
        class="subagent-more"
        aria-expanded={isOpen(part)}
        onClick={() => props.around.onToggle(key(part), !isOpen(part))}
      >
        <Chevron />
        {label()}
      </button>
      <Show when={isOpen(part)}>{cards(tools())}</Show>
    </Show>
  );
  return (
    <section class="subagent-group" aria-label={subagentCount(props.tools.length)}>
      <div class="subagent-group-head">
        <Show when={working() || sorted().asking.length}>
          <Spinner />
        </Show>
        <span>
          <b>{subagentCount(props.tools.length)}</b>
          <Show when={working()}> · {working()} working</Show>
          <Show when={sorted().asking.length}>
            {(count) => (
              <>
                {" "}
                · {count()} {count() === 1 ? "needs" : "need"} you
              </>
            )}
          </Show>
        </span>
        <span class="tool-gap" />
        <Show when={stoppable().length}>
          <button
            type="button"
            class="link-card-button quiet"
            onClick={() => stoppable().forEach((tool) => stopSubagent(session(), tool))}
          >
            Stop all
          </button>
        </Show>
      </div>
      {cards(sorted().asking)}
      {cards(sorted().working)}
      {folded(
        "more",
        () => `${sorted().more.length} more working`,
        () => sorted().more,
      )}
      {folded(
        "ended",
        () => endedText(sorted().ended),
        () => sorted().ended,
      )}
    </section>
  );
}
