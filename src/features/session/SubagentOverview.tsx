import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand, workspace } from "../../core";
import { exitOnClose } from "../../ui/motion";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { loadBackTo } from "./earlier";
import { runs } from "./runs";
import { shownSubagents } from "./shownSubagent";
import { canStop, requestsOf, StatusMark, stopSubagent, SubagentIcon } from "./SubagentCard";
import {
  endedText,
  isSubagent,
  overviewLine,
  overviewOf,
  overviewText,
  statusOf,
  subagentCount,
  subagentName,
  workingLabel,
  type OverviewRow,
} from "./subagents";
import type { ToolCall } from "./ToolCard";
import "../../ui/Menu.css";
import "./SubagentOverview.css";

const EDGE = 8;
const GAP = 6;
const MAX_HEIGHT = 480;
const FOLD_ABOVE = 4;

const useOverview = (sessionId: () => string) =>
  createMemo(() => overviewOf(runs.get(sessionId())?.turns ?? [], requestsOf(sessionId())));

function Panel(props: { sessionId: string; trigger: HTMLElement; onClose(refocus: boolean): void }) {
  let panel!: HTMLDivElement;
  let focused: string | undefined;
  const now = createTicking();
  const [unfolded, setUnfolded] = createSignal(false);
  const overview = useOverview(() => props.sessionId);
  const live = createMemo(() => [...overview().asking, ...overview().working]);
  const rows = createMemo(() => new Map([...live(), ...overview().ended].map((row) => [row.tool.id, row])));
  const liveTools = createMemo(() => live().map(({ tool }) => tool));
  const endedTools = createMemo(() => overview().ended.map(({ tool }) => tool));
  const folds = () => liveTools().length > 0 && endedTools().length > FOLD_ABOVE;
  const stoppable = createMemo(() => liveTools().filter((tool) => canStop(props.sessionId, tool)));
  const cwd = () => runs.get(props.sessionId)?.workingIn || runs.get(props.sessionId)?.folder || "";
  const heading = createMemo(() => overviewText(overview()));

  const stops = () => [...panel.querySelectorAll<HTMLElement>(".overview-open, .overview-fold")];
  const focusRow = (id: string | undefined) => {
    const row = id && panel.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] .overview-open`);
    (row || panel.querySelector<HTMLElement>(".overview-fold") || panel).focus();
  };

  // A row that moves or loses its button takes the focus out of the document with it.
  createEffect(
    on(
      [liveTools, endedTools, stoppable],
      () =>
        queueMicrotask(() => {
          if (panel.isConnected && focused && !panel.contains(document.activeElement)) focusRow(focused);
        }),
      { defer: true },
    ),
  );

  const onOutside = (e: Event) => {
    const target = e.target as Node;
    if (!panel.contains(target) && !props.trigger.contains(target)) props.onClose(false);
  };
  const onLeave = () => props.onClose(false);
  onMount(() => {
    const box = props.trigger.getBoundingClientRect();
    panel.style.top = `${box.bottom + GAP}px`;
    panel.style.left = `${Math.max(EDGE, Math.min(box.right, innerWidth - EDGE) - panel.offsetWidth)}px`;
    panel.style.maxHeight = `${Math.min(MAX_HEIGHT, innerHeight - box.bottom - GAP - EDGE)}px`;
    addEventListener("pointerdown", onOutside, true);
    addEventListener("resize", onLeave);
    (stops()[0] ?? panel).focus({ preventScroll: true });
    // How long the earlier ones took, and which started some of their own, is only known once they are loaded.
    const run = runs.get(props.sessionId);
    const first = run?.turns.findIndex((turn) => turn.items.some(isSubagent)) ?? -1;
    if (first >= 0) void loadBackTo(props.sessionId, first).catch(() => {});
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("resize", onLeave);
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === "Escape") props.onClose(true);
    else if (by) {
      const list = stops();
      const row = document.activeElement?.closest("[data-row]")?.querySelector<HTMLElement>(".overview-open");
      const at = list.indexOf(row ?? (document.activeElement as HTMLElement));
      list[Math.max(0, Math.min(at + by, list.length - 1))]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const follow = (tool: ToolCall) => {
    props.onClose(false);
    void executeCommand("session.showSubagent", { toolId: tool.id }).catch((error) =>
      console.error("[session] could not show a subagent", error),
    );
  };

  const Row = (row: { tool: ToolCall }) => {
    const about = (): OverviewRow => rows().get(row.tool.id) ?? { tool: row.tool, depth: 0 };
    const shown = () => workspace.isOpen("subagent") && shownSubagents.get(props.sessionId) === row.tool.id;
    return (
      <li
        class="overview-row"
        classList={{ helper: about().depth > 0, asks: !!about().request, shown: shown() }}
        data-row={row.tool.id}
      >
        <button
          type="button"
          class="overview-open"
          aria-current={shown() ? "true" : undefined}
          onClick={() => follow(row.tool)}
        >
          <StatusMark tool={row.tool} asking={!!about().request} />
          <span class="overview-names">
            <b data-tip-cut data-tip={subagentName(row.tool)}>
              {subagentName(row.tool)}
            </b>
            <span>{overviewLine(row.tool, statusOf(row.tool) === "running" ? now() : 0, cwd(), about().request)}</span>
          </span>
        </button>
        <Show when={canStop(props.sessionId, row.tool)}>
          <button
            type="button"
            class="overview-stop"
            aria-label={`Stop ${subagentName(row.tool)}`}
            data-tip="Stop"
            onClick={() => stopSubagent(props.sessionId, row.tool)}
          >
            <span />
          </button>
        </Show>
      </li>
    );
  };

  return (
    <Portal>
      <div
        class="menu overview"
        role="dialog"
        aria-label="Subagents"
        tabIndex={-1}
        ref={(el) => {
          panel = el;
          exitOnClose(el, document.body);
        }}
        onKeyDown={onKeyDown}
        onFocusIn={(e) => (focused = e.target.closest<HTMLElement>("[data-row]")?.dataset.row)}
      >
        <div class="overview-head">
          <span>
            <b>{heading().count}</b>
            {heading().rest}
          </span>
          <Show when={stoppable().length > 1}>
            <button
              type="button"
              class="overview-stop-all"
              onClick={() => stoppable().forEach((tool) => stopSubagent(props.sessionId, tool))}
            >
              Stop all
            </button>
          </Show>
        </div>
        <div class="overview-list">
          <ul>
            <For each={liveTools()}>{(tool) => <Row tool={tool} />}</For>
          </ul>
          <Show when={folds()}>
            <div class="menu-sep" />
            <button
              type="button"
              class="overview-fold"
              aria-expanded={unfolded()}
              onClick={() => setUnfolded(!unfolded())}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 4l4 4-4 4" />
              </svg>
              {endedText(endedTools())}
            </button>
          </Show>
          <Show when={!folds() || unfolded()}>
            <ul>
              <For each={endedTools()}>{(tool) => <Row tool={tool} />}</For>
            </ul>
          </Show>
        </div>
      </div>
    </Portal>
  );
}

export function SubagentsChip(props: { sessionId: string }) {
  let chip: HTMLButtonElement | undefined;
  const [open, setOpen] = createSignal(false);
  const overview = useOverview(() => props.sessionId);
  const all = () => [...overview().asking, ...overview().working, ...overview().ended];
  const working = () => all().filter(({ tool }) => statusOf(tool) === "running").length;
  const asking = () => all().filter(({ request }) => request).length;
  const count = () => working() || all().length;
  const label = () => (working() ? workingLabel(working(), asking()) : `${subagentCount(all().length)} finished`);
  return (
    <>
      <span class="visually-hidden" role="status">
        {asking() ? label() : ""}
      </span>
      <Show when={all().length}>
        <button
          type="button"
          class="header-chip subagents-chip"
          classList={{ ended: !working() }}
          ref={chip}
          aria-label={label()}
          aria-haspopup="dialog"
          aria-expanded={open()}
          data-tip={label()}
          onClick={() => setOpen(!open())}
        >
          <Show when={working()} fallback={<SubagentIcon />}>
            <Show when={asking()} fallback={<Spinner />}>
              <span class="subagent-asks" />
            </Show>
          </Show>
          <b>
            {count()}
            <span class="subagents-word">{label().replace(/^\S+/, "")}</span>
          </b>
        </button>
        <Show when={open()}>
          <Panel
            sessionId={props.sessionId}
            trigger={chip!}
            onClose={(refocus) => {
              setOpen(false);
              if (refocus) chip?.focus();
            }}
          />
        </Show>
      </Show>
    </>
  );
}

export function SubagentsMark(props: { sessionId: string; iconOnly?: boolean }) {
  const overview = useOverview(() => props.sessionId);
  const live = () => [...overview().asking, ...overview().working].filter(({ tool }) => statusOf(tool) === "running");
  const asking = () => live().filter(({ request }) => request).length;
  const label = () => (asking() ? workingLabel(live().length, asking()) : `${subagentCount(live().length)} working`);
  return (
    <Show when={live().length}>
      <span class="session-runs session-subagents" role="img" aria-label={label()} data-tip={label()}>
        <SubagentIcon />
        <Show when={!props.iconOnly}>{live().length}</Show>
      </span>
    </Show>
  );
}
