import { createEffect, createMemo, createResource, createSignal, on, onMount, Show } from "solid-js";
import { workspace, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { current } from "./current";
import { loadBackTo } from "./earlier";
import type { FileContext } from "./fileChips";
import { githubRepo } from "./linkChips";
import { Markdown } from "./Markdown";
import { picturesIn } from "./pictures";
import { runs } from "./runs";
import { shownSubagents } from "./shownSubagent";
import { canStop, requestsOf, StatusMark, stopSubagent, SubagentIcon, SubagentLine } from "./SubagentCard";
import { reportOf, requestOf, statusOf, subagentName, subagentsIn, workItems } from "./subagents";
import type { ToolCall } from "./ToolCard";
import { cardLabel } from "./toolFacts";
import { PictureViewer } from "./ToolPictures";
import { touchedPaths } from "./touched";
import { TurnItems } from "./TurnItems";
import "./FilePane.css";
import "./SubagentPane.css";

const NEAR_BOTTOM = 40;

function Followed(props: { tool: ToolCall; sessionId: string }) {
  let root!: HTMLDivElement;
  let scroller!: HTMLDivElement;
  let following = true;
  const [expanded, setExpanded] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  const [enlarged, setEnlarged] = createSignal<string | null>(null);
  const session = () => runs.get(props.sessionId);
  const cwd = () => session()?.workingIn || session()?.folder || "";
  const [repo] = createResource(() => cwd() || false, githubRepo);
  const request = createMemo(() => requestOf(props.tool, requestsOf(props.sessionId)));
  const work = () => props.tool.agent?.work;
  const items = createMemo(() => workItems(props.tool));
  const asked = () => (typeof props.tool.input?.prompt === "string" ? props.tool.input.prompt : "");
  const lastSaid = () =>
    items()
      .filter((item) => item.kind === "text")
      .at(-1);
  const report = () => {
    const said = lastSaid();
    const given = statusOf(props.tool) === "done" ? reportOf(props.tool) : "";
    return said?.kind === "text" && said.text === given ? "" : given;
  };
  const files = createMemo((): FileContext => ({
    message: props.tool.id,
    cwd: cwd(),
    project: session()?.folder ?? "",
    start: session()?.elsewhere?.start,
    touched: () => touchedPaths(session()?.turns ?? [], cwd()),
  }));

  onMount(() => root.focus());
  createEffect(
    on([() => items().length, () => work()?.streaming, () => statusOf(props.tool)], () => {
      if (following) queueMicrotask(() => (scroller.scrollTop = scroller.scrollHeight));
    }),
  );

  const close = () => {
    const card = document.querySelector<HTMLElement>(`[data-subagent="${CSS.escape(props.tool.id)}"]`);
    workspace.close("subagent");
    card?.focus();
  };

  return (
    <div
      class="file-pane subagent-pane"
      tabIndex={-1}
      ref={root}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div class="file-bar">
        <StatusMark tool={props.tool} asking={!!request()} />
        <b data-tip-cut data-tip={subagentName(props.tool)}>
          {subagentName(props.tool)}
        </b>
        <span class="file-folder">
          <SubagentLine tool={props.tool} cwd={cwd()} request={request()} />
        </span>
        <Show when={canStop(props.sessionId, props.tool)}>
          <button type="button" class="link-card-button" onClick={() => stopSubagent(props.sessionId, props.tool)}>
            Stop
          </button>
        </Show>
      </div>
      <div
        class="subagent-scroll"
        ref={scroller}
        onScroll={() => {
          following = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_BOTTOM;
        }}
      >
        <div class="message assistant">
          <Show when={asked()}>
            <div>
              <span class="meta">What it was asked</span>
              <Markdown text={asked()} repo={repo()} files={files()} />
            </div>
          </Show>
          <TurnItems
            items={items()}
            files={files()}
            repo={repo() ?? null}
            expanded={expanded()}
            onToggle={(id, open) => setExpanded((now) => new Map(now).set(id, open))}
            onEnlarge={setEnlarged}
            sessionId={props.sessionId}
            depth={1}
          />
          <Show when={work()?.streaming}>{(text) => <Markdown text={text()} repo={repo()} chips={false} />}</Show>
          <Show when={report()}>{(text) => <Markdown text={text()} repo={repo()} files={files()} />}</Show>
        </div>
      </div>
      <p class="subagent-note">You can watch, not type here. To change its work, message the session.</p>
      <Show when={enlarged()}>
        {(id) => (
          <PictureViewer
            pictures={picturesIn(work() ? [work()!] : [], (tool) => cardLabel(tool.name))}
            shown={id()}
            onShow={setEnlarged}
            onClose={() => setEnlarged(null)}
          />
        )}
      </Show>
    </div>
  );
}

export function SubagentPane(_props: PaneProps) {
  const id = createMemo(() => shownSubagents.get(current.id()));
  const run = () => runs.get(current.id());
  const tool = createMemo(() => subagentsIn(run()?.turns ?? []).find((found) => found.id === id()));
  /** Its turn, when that isn't loaded yet. */
  const missing = createMemo(() => {
    const outlined = run()?.turns.slice(0, run()?.earlier?.turns ?? 0) ?? [];
    const at = outlined.findIndex((turn) => turn.items.some((item) => item.kind === "tool" && item.id === id()));
    return at < 0 ? null : at;
  });
  const load = () => {
    const at = missing();
    if (at !== null) void loadBackTo(current.id(), at).catch(() => {});
  };
  createEffect(on([() => current.id(), id, () => missing() !== null], load));
  return (
    <Show
      when={tool()}
      keyed
      fallback={
        <EmptyState
          class="file-empty"
          icon={<SubagentIcon />}
          title="No subagent open"
          body="Choose a subagent in the chat to follow it here."
        />
      }
    >
      {(found) => (
        <Show when={missing() !== null} fallback={<Followed tool={found} sessionId={current.id()} />}>
          <Show
            when={run()?.earlier?.state === "failed"}
            fallback={
              <Busy label="Loading what it did" class="subagent-loading">
                <Skeleton width="92%" />
                <Skeleton width="60%" />
              </Busy>
            }
          >
            <LoadNote failed title="Couldn't load what it did" body="It is from earlier in this chat." onRetry={load} />
          </Show>
        </Show>
      )}
    </Show>
  );
}
