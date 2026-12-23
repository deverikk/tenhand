import { createVirtualizer } from "@tanstack/solid-virtual";
import { createEffect, createMemo, createResource, createSignal, For, onMount, Show, type JSX } from "solid-js";
import { SentAttachments } from "./AttachmentTiles";
import { FilesCard } from "./FilesCard";
import type { FileContext } from "./fileChips";
import { githubRepo, hydrateChips, promptHtml } from "./linkChips";
import { Markdown, onChipMenu, onLinkClick } from "./Markdown";
import type { Turn } from "./messages";
import { perFrame } from "./perFrame";
import { Thinking } from "./Thinking";
import { picturesIn } from "./pictures";
import { PLAN_TOOL, plansIn } from "./plan";
import { PlanCard } from "./PlanCard";
import { QuestionCard } from "./QuestionCard";
import { ASK_USER } from "./questions";
import type { Attachment } from "./protocol";
import { finishedLists, isTaskTool, type Task } from "./taskList";
import { TasksDone } from "./TasksDone";
import { touchedPaths } from "./touched";
import { ToolCard, type ToolCall } from "./ToolCard";
import { cardLabel, opensItself } from "./toolFacts";
import { PictureViewer } from "./ToolPictures";
import { CompactedLine, WaitLine } from "./WaitLine";
import type { Wait } from "./waits";
import "./MessageList.css";

const ESTIMATED_TURN_HEIGHT = 240;
const LIST_PADDING_START = 32;
const LIST_PADDING_END = 16;
const TURN_GAP = 32;

const showsProgress = (turn: Turn) => {
  const last = turn.items.filter((item) => item.kind !== "tool" || !isTaskTool(item.name)).at(-1);
  return (last?.kind === "tool" && last.status === "running") || (last?.kind === "thinking" && last.live);
};

interface TurnViewProps {
  turn: Turn;
  cwd: string;
  project: string;
  touched(): string[];
  repo: string | null;
  enter: boolean;
  first: boolean;
  expanded: ReadonlyMap<string, boolean>;
  onToggle(id: string, open: boolean): void;
  onEnlarge(pictureId: string): void;
  onAnswerNow?(tool: ToolCall): void;
  planNumber(id: string): number;
  tasksDone?: Task[];
  wait: Wait | null;
  withoutFiles?: boolean;
}

function Prompt(props: { text: string; repo: string | null }) {
  let root!: HTMLParagraphElement;
  createEffect(() => {
    root.innerHTML = promptHtml(props.text, props.repo);
    hydrateChips(root);
  });
  return <p ref={root} onClick={onLinkClick} onContextMenu={onChipMenu} />;
}

function UserMessage(props: { text: string; attachments?: Attachment[]; repo: string | null }) {
  return (
    <>
      <Show when={props.attachments?.length}>
        <SentAttachments attachments={props.attachments!} />
      </Show>
      <Show when={props.text}>
        <div class="message user">
          <Prompt text={props.text} repo={props.repo} />
        </div>
      </Show>
    </>
  );
}

function TurnView(props: TurnViewProps) {
  // Rendering markdown on every streamed token grows with the reply's length.
  const streaming = perFrame(() => props.turn.streaming);
  const files = createMemo((): FileContext => {
    const { cwd, project, touched } = props;
    return { message: props.turn.id, cwd, project, touched };
  });
  return (
    <div class="turn" classList={{ enter: props.enter, first: props.first }}>
      <div class="user-message">
        <UserMessage text={props.turn.prompt} attachments={props.turn.attachments} repo={props.repo} />
      </div>
      <div class="message assistant">
        <For each={props.turn.items}>
          {(item) => {
            if (item.kind === "compacted") return <CompactedLine made={item} />;
            if (item.kind === "prompt") {
              return (
                <div class="mid-turn">
                  <UserMessage text={item.text} attachments={item.attachments} repo={props.repo} />
                  <span class="meta">Read while Claude worked</span>
                </div>
              );
            }
            if (item.kind === "text") return <Markdown text={item.text} repo={props.repo} files={files()} />;
            if (item.kind === "tool" && isTaskTool(item.name)) return null;
            if (item.kind === "tool" && item.name === ASK_USER) {
              return (
                <QuestionCard
                  tool={item}
                  isOpen={(id) => props.expanded.get(id) ?? false}
                  onToggle={props.onToggle}
                  onAnswerNow={props.onAnswerNow}
                />
              );
            }
            // Thinking stays open while it streams unless the reader closes it.
            const open = () =>
              props.expanded.get(item.id) ??
              (item.kind === "thinking" ? item.live : item.name !== PLAN_TOOL && opensItself(item));
            const toggle = () => props.onToggle(item.id, !open());
            if (item.kind === "tool" && item.name === PLAN_TOOL) {
              return <PlanCard tool={item} number={props.planNumber(item.id)} open={open()} onToggle={toggle} />;
            }
            return item.kind === "tool" ? (
              <ToolCard
                tool={item}
                files={files()}
                open={open()}
                onToggle={toggle}
                view={{
                  is: (part) => props.expanded.get(`${item.id}/${part}`) ?? false,
                  set: (part, on) => props.onToggle(`${item.id}/${part}`, on),
                }}
                onEnlarge={props.onEnlarge}
              />
            ) : (
              <Thinking block={item} open={open()} onToggle={toggle} />
            );
          }}
        </For>
        <Show when={streaming()}>
          {/* Chips wait for the block to finish, so text doesn't jump while it streams. */}
          <Markdown text={streaming()} repo={props.repo} chips={false} />
        </Show>
        <Show when={props.tasksDone}>
          {(tasks) => {
            const id = () => `${props.turn.id}/tasks`;
            const open = () => props.expanded.get(id()) ?? false;
            return <TasksDone tasks={tasks()} open={open()} onToggle={() => props.onToggle(id(), !open())} />;
          }}
        </Show>
        <Show when={!props.withoutFiles}>
          <FilesCard turn={props.turn} cwd={props.cwd} />
        </Show>
        <Show when={props.turn.status === "running" && !props.turn.streaming && !showsProgress(props.turn)}>
          <WaitLine wait={props.wait} />
        </Show>
        <Show when={props.turn.status !== "running" && props.turn.detail}>
          <p class="meta" classList={{ error: props.turn.status === "failed" }}>
            {props.turn.detail}
          </p>
        </Show>
      </div>
    </div>
  );
}

interface MessageListProps {
  turns: Turn[];
  /** The folder the session works in; the chat shows file paths relative to it. */
  cwd: string;
  project: string;
  scroller(): HTMLElement | undefined;
  onLayout(): void;
  before?(turn: Turn): JSX.Element;
  onAnswerNow?(tool: ToolCall): void;
  wait?: Wait | null;
  /** Leaves out the changed files, whose diff only opens for the session on screen. */
  withoutFiles?: boolean;
  /** Hands over a way to scroll to where a turn's conversation was last shortened. */
  onReveal?(reveal: (turnId: string) => void): void;
}

export function MessageList(props: MessageListProps) {
  // Rows unmount when scrolled away, so remember which turns already played their entrance.
  const seen = new Set<string>();
  const [expanded, setExpanded] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  const toggle = (id: string, open: boolean) => setExpanded((current) => new Map(current).set(id, open));
  // A list created with turns already in it (returning to a live session) is built before the pane
  // is on screen; measured then, the scroller is 0×0 and no rows would ever render.
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));

  const [enlarged, setEnlarged] = createSignal<string | null>(null);

  const [repo] = createResource(() => props.cwd || false, githubRepo);

  const finished = createMemo(() => finishedLists(props.turns));

  const virtualizer = createVirtualizer({
    get count() {
      return props.turns.length;
    },
    getScrollElement: () => (mounted() && props.scroller()) || null,
    getItemKey: (index) => props.turns[index]?.id ?? index,
    estimateSize: () => ESTIMATED_TURN_HEIGHT,
    overscan: 3,
    paddingStart: LIST_PADDING_START,
    paddingEnd: LIST_PADDING_END,
    gap: TURN_GAP,
    onChange: () => props.onLayout(),
  });

  props.onReveal?.((turnId) => {
    const index = props.turns.findIndex(({ id }) => id === turnId);
    if (index < 0) return;
    virtualizer.scrollToIndex(index, { align: "start" });
    // The turn may only now get its row, and the line sits anywhere inside it.
    setTimeout(() => {
      const lines = props.scroller()?.querySelectorAll(`li[data-index="${index}"] .compacted`);
      lines?.[lines.length - 1]?.scrollIntoView({ block: "center" });
    }, 100);
  });

  return (
    <>
      <ol class="messages" style={{ height: `${virtualizer.getTotalSize()}px` }}>
        <For each={virtualizer.getVirtualItems()}>
          {(row) => (
            <Show when={props.turns[row.index]} keyed>
              {(turn) => {
                const enter = !seen.has(turn.id);
                seen.add(turn.id);
                return (
                  <li
                    data-index={row.index}
                    aria-posinset={row.index + 1}
                    aria-setsize={props.turns.length}
                    ref={(el) => queueMicrotask(() => virtualizer.measureElement(el))}
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    {props.before?.(turn)}
                    <TurnView
                      turn={turn}
                      cwd={props.cwd}
                      project={props.project}
                      touched={() => touchedPaths(props.turns, props.cwd)}
                      repo={repo() ?? null}
                      enter={enter}
                      first={row.index === 0}
                      expanded={expanded()}
                      onToggle={toggle}
                      onEnlarge={setEnlarged}
                      wait={props.wait ?? null}
                      withoutFiles={props.withoutFiles}
                      tasksDone={finished().get(turn.id)}
                      planNumber={(id) => plansIn(props.turns).findIndex((plan) => plan.id === id) + 1}
                      onAnswerNow={row.index === props.turns.length - 1 ? props.onAnswerNow : undefined}
                    />
                  </li>
                );
              }}
            </Show>
          )}
        </For>
      </ol>
      <Show when={enlarged()}>
        {(id) => (
          <PictureViewer
            pictures={picturesIn(props.turns, (tool) => cardLabel(tool.name))}
            shown={id()}
            onShow={setEnlarged}
            onClose={() => setEnlarged(null)}
          />
        )}
      </Show>
    </>
  );
}
