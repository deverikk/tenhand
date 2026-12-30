import { createVirtualizer, elementScroll, type VirtualItem } from "@tanstack/solid-virtual";
import {
  createComputed,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from "solid-js";
import { createTicking } from "../../ui/ticking";
import { EarlierRow } from "./EarlierRow";
import { FilesCard } from "./FilesCard";
import type { FileContext } from "./fileChips";
import type { ChatReach } from "./FindBar";
import { foldsAround, PROMPT_BLOCK } from "./findInChat";
import { HandedOver } from "./HandedOver";
import { handoffKey, readHandoff } from "./handoffText";
import { LinkedPrompt } from "./LinkedPrompt";
import { isLinked } from "./linkedText";
import { isBackstage, type Detail } from "./folding";
import { lastStep } from "./hookRuns";
import { githubRepo } from "./linkChips";
import { Markdown } from "./Markdown";
import { MemoriesLine } from "./MemoriesLine";
import type { TookOver, Turn, TurnItem } from "./messages";
import { dayMark } from "./messageTimes";
import { loadSavedModels } from "./models";
import { perFrame } from "./perFrame";
import { picturesIn } from "./pictures";
import { plansIn } from "./plan";
import { SubagentsLeft } from "./SubagentsLeft";
import { isSubagent, statusOf, withSubagents } from "./subagents";
import { clearedTasks } from "./clearedTasks";
import { CopyReply } from "./CopyReply";
import { replyOf } from "./replyCopy";
import type { Earlier } from "./runs";
import { TaskCard } from "./TaskCard";
import { taskCards } from "./taskCards";
import { finishedLists, isTaskTool, taskLine, type Task, type TaskLine } from "./taskList";
import { touchedPaths } from "./touched";
import type { ToolCall } from "./ToolCard";
import { cardLabel } from "./toolFacts";
import { PictureViewer } from "./ToolPictures";
import { TurnItems, UserMessage } from "./TurnItems";
import { modelName } from "./usage";
import { WaitLine } from "./WaitLine";
import type { Wait } from "./waits";
import "./MessageList.css";

const ESTIMATED_TURN_HEIGHT = 240;
const LIST_PADDING_START = 32;
const LIST_PADDING_END = 16;
const TURN_GAP = 32;
const EARLIER_HEIGHT = 48;
/** How far above the chat the first message can be before more is loaded. */
const NEAR_TOP = 1200;
export const READING_LINE = 72;

const waitsForSubagent = (turn: Turn) =>
  turn.items.some((item) => isSubagent(item) && statusOf(item) === "running" && !item.agent?.background);

const showsProgress = (turn: Turn, detail: Detail) => {
  if (waitsForSubagent(turn)) return true;
  const hidden = (item: TurnItem) =>
    detail === "everything" ? item.kind === "tool" && isTaskTool(item.name) : isBackstage(item);
  const last = lastStep(turn.items.filter((item) => !hidden(item)));
  return (
    (last?.kind === "tool" && last.status === "running") ||
    (detail === "everything" && last?.kind === "thinking" && last.live)
  );
};

/** Who wrote the reply, when the backup model finished it. */
function writers(turn: Turn) {
  const took = turn.items.find((item): item is TookOver => item.kind === "tookOver" && item.declined !== "aside");
  const name = (model: string) => modelName(loadSavedModels(), model);
  return took && `${name(took.from)}, then ${name(took.by)}`;
}

interface TurnViewProps {
  turn: Turn;
  cwd: string;
  project: string;
  /** Where Claude started, when it isn't `cwd`. */
  start?: string;
  touched(): string[];
  repo: string | null;
  enter: boolean;
  first: boolean;
  last: boolean;
  expanded: ReadonlyMap<string, boolean>;
  onToggle(id: string, open: boolean): void;
  onEnlarge(pictureId: string): void;
  onAnswerNow?(tool: ToolCall): void;
  planNumber(id: string): number;
  tasksDone?: Task[];
  /** The list Claude is still on, or stopped partway through. */
  tasksNow?: TaskLine | null;
  scroller(): HTMLElement | undefined;
  wait: Wait | null;
  withoutFiles?: boolean;
  sessionId?: string;
  detail: Detail;
  replied: boolean;
  mark?: { item: TurnItem; view(): JSX.Element } | null;
  tools?: JSX.Element;
  editor?: JSX.Element;
  ending?: JSX.Element;
}

function TurnView(props: TurnViewProps) {
  // Rendering markdown on every streamed token grows with the reply's length.
  const streaming = perFrame(() => props.turn.streaming);
  const files = createMemo((): FileContext => {
    const { cwd, project, start, touched } = props;
    return { message: props.turn.id, cwd, project, start, touched };
  });
  const handoff = createMemo(() => readHandoff(props.turn.prompt));
  const linked = createMemo(() => isLinked(props.turn.prompt));
  const editor = createMemo(() => props.editor);
  const ending = createMemo(() => props.ending);
  return (
    <div class="turn" classList={{ enter: props.enter, first: props.first }}>
      <div class="user-message">
        <Show
          when={editor()}
          fallback={
            <>
              <Show
                when={handoff()}
                fallback={
                  <Show
                    when={linked()}
                    fallback={
                      <UserMessage
                        text={props.turn.prompt}
                        attachments={props.turn.attachments}
                        repo={props.repo}
                        block={PROMPT_BLOCK}
                      />
                    }
                  >
                    <LinkedPrompt
                      text={props.turn.prompt}
                      block={PROMPT_BLOCK}
                      own={(text) => <UserMessage text={text} attachments={props.turn.attachments} repo={props.repo} />}
                    />
                  </Show>
                }
              >
                {(from) => (
                  <HandedOver
                    sessionId={props.sessionId}
                    title={from().title}
                    body={from().body}
                    block={PROMPT_BLOCK}
                    open={props.expanded.get(handoffKey(props.turn.id)) ?? !!props.last}
                    onToggle={() =>
                      props.onToggle(
                        handoffKey(props.turn.id),
                        !(props.expanded.get(handoffKey(props.turn.id)) ?? !!props.last),
                      )
                    }
                  />
                )}
              </Show>
              {props.tools}
            </>
          }
        >
          <UserMessage text="" attachments={props.turn.attachments} repo={props.repo} />
          {editor()}
        </Show>
      </div>
      <div class="message assistant">
        <Show when={props.detail !== "summary"}>
          <MemoriesLine
            turn={props.turn}
            cwd={props.cwd}
            open={props.expanded.get(`${props.turn.id}/memories`) ?? false}
            onToggle={() => {
              const id = `${props.turn.id}/memories`;
              props.onToggle(id, !props.expanded.get(id));
            }}
          />
        </Show>
        <TurnItems
          items={props.turn.items}
          files={files()}
          repo={props.repo}
          expanded={props.expanded}
          onToggle={props.onToggle}
          onEnlarge={props.onEnlarge}
          onAnswerNow={props.onAnswerNow}
          planNumber={props.planNumber}
          sessionId={props.sessionId}
          detail={props.detail}
          turnId={props.turn.id}
          mark={props.mark}
        />
        <Show when={streaming()}>
          {/* Chips wait for the block to finish, so text doesn't jump while it streams. */}
          <Markdown text={streaming()} repo={props.repo} chips={false} />
        </Show>
        <Show when={props.tasksDone}>
          {(tasks) => {
            const id = `${props.turn.id}/tasks`;
            return (
              <TaskCard
                id={id}
                tasks={tasks()}
                state="finished"
                cwd={props.cwd}
                open={props.expanded.get(id) ?? false}
                onOpen={(open) => props.onToggle(id, open)}
                isOpen={(row) => props.expanded.get(row) ?? false}
                onToggle={props.onToggle}
              />
            );
          }}
        </Show>
        <Show when={props.tasksNow}>
          {(list) => {
            const card = props.sessionId ?? props.turn.id;
            return (
              <TaskCard
                id={`${props.turn.id}/tasks`}
                tasks={list().tasks}
                state={list().state}
                cwd={props.cwd}
                open={!taskCards.folded(card)}
                onOpen={(open) => taskCards.fold(card, !open)}
                isOpen={(row) => props.expanded.get(row) ?? false}
                onToggle={props.onToggle}
                onClear={list().state === "stopped" ? () => clearedTasks.add(list().key) : undefined}
                scroller={props.scroller}
                onSeen={(seen) => taskCards.see(card, seen)}
              />
            );
          }}
        </Show>
        <Show when={!props.withoutFiles}>
          <FilesCard turn={props.turn} cwd={props.cwd} />
        </Show>
        <Show
          when={props.turn.status === "running" && !props.turn.streaming && !showsProgress(props.turn, props.detail)}
        >
          <Show when={props.replied && props.sessionId} fallback={<WaitLine wait={props.wait} />}>
            {(id) => <SubagentsLeft sessionId={id()} fallback={<WaitLine wait={props.wait} />} />}
          </Show>
        </Show>
        <Show
          when={ending()}
          fallback={
            <Show when={props.turn.status !== "running" && props.turn.detail}>
              <p class="meta" classList={{ error: props.turn.status === "failed" }}>
                {[props.turn.detail, writers(props.turn)].filter(Boolean).join(" · ")}
              </p>
            </Show>
          }
        >
          {ending()}
        </Show>
        <Show when={props.turn.status !== "running" && replyOf(props.turn)}>
          {(reply) => <CopyReply reply={reply()} prompt={props.turn.prompt} at={props.turn.repliedAt} />}
        </Show>
      </div>
    </div>
  );
}

interface MessageListProps {
  turns: Turn[];
  /** The first turns are only there in outline, and aren't shown until they are loaded. */
  earlier?: Pick<Earlier, "turns" | "state"> | null;
  onEarlier?(): void;
  /** The folder the session works in; the chat shows file paths relative to it. */
  cwd: string;
  project: string;
  /** Where Claude started, when it isn't `cwd`. */
  start?: string;
  scroller(): HTMLElement | undefined;
  atEnd?(): boolean;
  onLayout(): void;
  before?(turn: Turn): JSX.Element;
  /** Buttons under the user's message. */
  tools?(turn: Turn): JSX.Element;
  /** The turn whose message is being changed, and what stands in its place. Later turns fade. */
  editing?: { turnId: string; editor(): JSX.Element } | null;
  /** Takes the place of the line that says how the last turn ended. */
  ending?(turn: Turn): JSX.Element;
  onAnswerNow?(tool: ToolCall): void;
  /** Left out where subagents can only be watched in their card. */
  sessionId?: string;
  /** How much of what Claude does shows. */
  detail?: Detail;
  /** What stands before one step of a turn. */
  mark?: { turnId: string; item: TurnItem; view(): JSX.Element } | null;
  /** Claude has answered, though something it started may still be running. */
  replied?: boolean;
  wait?: Wait | null;
  /** Leaves out the changed files, whose diff only opens for the session on screen. */
  withoutFiles?: boolean;
  /** Hands over a way to scroll to where a turn's conversation was last shortened. */
  onReveal?(reveal: (turnId: string) => void): void;
  onReach?(reach: ChatReach): void;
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

  const detail = () => props.detail ?? "everything";
  const from = () => props.earlier?.turns ?? 0;
  const indexOf = (turnId: string) => props.turns.findIndex(({ id }) => id === turnId);
  const rowOf = (turnId: string) => indexOf(turnId) - from();
  // Once a chat has been loaded in parts, what is read has to stay in place when one is added above it.
  const inParts = createMemo<boolean>((before) => before || !!props.earlier, false);
  const keyOf = createMemo(() => {
    const first = from();
    return (index: number) => props.turns[first + index]?.id ?? index;
  });

  const now = createTicking(60_000);
  const [enlarged, setEnlarged] = createSignal<string | null>(null);

  const [repo] = createResource(() => props.cwd || false, githubRepo);

  const editedIndex = createMemo(() => {
    const id = props.editing?.turnId;
    return id ? props.turns.findIndex((turn) => turn.id === id) : -1;
  });

  const finished = createMemo(() => finishedLists(props.turns));
  const tasksNow = createMemo(() => {
    const list = taskLine(props.turns);
    return list?.state === "stopped" && clearedTasks.has(list.key) ? null : list;
  });

  let list: HTMLOListElement | undefined;
  const virtualizer = createVirtualizer({
    get count() {
      return props.turns.length - from();
    },
    getScrollElement: () => (mounted() && props.scroller()) || null,
    get getItemKey() {
      return keyOf();
    },
    get anchorTo() {
      return inParts() ? ("end" as const) : ("start" as const);
    },
    estimateSize: () => ESTIMATED_TURN_HEIGHT,
    overscan: 3,
    get paddingStart() {
      return LIST_PADDING_START + (props.earlier ? EARLIER_HEIGHT : 0);
    },
    paddingEnd: LIST_PADDING_END,
    gap: TURN_GAP,
    onChange: () => props.onLayout(),
    scrollToFn: (offset, options, instance) => {
      // Messages added above need the list to be as long as it will be, or the browser stops the scroll short.
      if (list) list.style.height = `${instance.getTotalSize()}px`;
      elementScroll(offset, options, instance);
    },
  });

  const rows = createMemo(() => new Map(virtualizer.getVirtualItems().map((row) => [row.key, row])));
  // By id, as the place of each row only follows a moment after a part was added above it.
  const shownTurns = createMemo(() =>
    [...rows().values()].flatMap(({ key, index }) => {
      const guess = props.turns[from() + index];
      return (guess?.id === key ? guess : props.turns.find(({ id }) => id === key)) ?? [];
    }),
  );

  let earlierRow: HTMLElement | undefined;
  createEffect(() => {
    if (props.earlier?.state !== "idle" || !from() || !earlierRow || props.atEnd?.()) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && props.onEarlier?.(), {
      root: props.scroller() ?? null,
      rootMargin: `${NEAR_TOP}px 0px 0px`,
    });
    observer.observe(earlierRow);
    onCleanup(() => observer.disconnect());
  });

  const reading = () => {
    const scroller = props.scroller();
    const top = scroller?.getBoundingClientRect().top ?? 0;
    const rows = [...(scroller?.querySelectorAll<HTMLElement>(".messages > [data-index]") ?? [])];
    // A message counts from a little under the header that covers the top of the chat.
    const line = top + READING_LINE;
    const row = rows
      .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
      .find((one) => one.getBoundingClientRect().bottom > line);
    const turn = row && props.turns[from() + Number(row.dataset.index)];
    if (!turn) return null;
    const message = row.querySelector(".user-message") ?? row;
    return { turnId: turn.id, inside: message.getBoundingClientRect().bottom < line };
  };

  // Runs before the rows change, so what is read now can be put back in its place.
  createComputed(
    on(
      detail,
      () => {
        const at = reading();
        if (!at || props.atEnd?.()) return;
        setTimeout(() => virtualizer.scrollToIndex(rowOf(at.turnId), { align: "start" }), 60);
      },
      { defer: true },
    ),
  );

  props.onReveal?.((turnId) => {
    const index = rowOf(turnId);
    if (index < 0) return;
    virtualizer.scrollToIndex(index, { align: "start" });
    // The turn may only now get its row, and the line sits anywhere inside it.
    setTimeout(() => {
      const lines = props.scroller()?.querySelectorAll(`li[data-index="${index}"] .compacted`);
      lines?.[lines.length - 1]?.scrollIntoView({ block: "center" });
    }, 100);
  });

  props.onReach?.({
    reading,
    show: (turnId) => {
      const index = rowOf(turnId);
      if (index >= 0) virtualizer.scrollToIndex(index, { align: "start" });
    },
    row: (turnId) => props.scroller()?.querySelector(`.messages > li[data-index="${rowOf(turnId)}"]`) ?? null,
    unfold: (turnId, block) => {
      const turn = props.turns[indexOf(turnId)];
      const folds = turn ? foldsAround(turn, block, detail()) : [];
      const before = expanded();
      setExpanded((current) => new Map([...current, ...folds.map((fold) => [fold, true] as const)]));
      return () =>
        setExpanded((current) => {
          const next = new Map(current);
          for (const fold of folds) {
            const was = before.get(fold);
            if (was === undefined) next.delete(fold);
            else next.set(fold, was);
          }
          return next;
        });
    },
  });

  return (
    <>
      <ol class="messages" ref={list} style={{ height: `${virtualizer.getTotalSize()}px` }}>
        <Show when={props.earlier}>
          {(earlier) => (
            <EarlierRow ref={(el) => (earlierRow = el)} state={earlier().state} onLoad={() => props.onEarlier?.()} />
          )}
        </Show>
        <For each={shownTurns()}>
          {(turn) => {
            const row = createMemo<VirtualItem>((before) => rows().get(turn.id) ?? before!);
            const index = () => from() + row().index;
            const isLast = () => index() === props.turns.length - 1;
            const enter = !seen.has(turn.id);
            seen.add(turn.id);
            return (
              <li
                data-index={row().index}
                classList={{ replaced: editedIndex() >= 0 && index() > editedIndex() }}
                aria-posinset={index() + 1}
                aria-setsize={props.turns.length}
                ref={(el) => queueMicrotask(() => virtualizer.measureElement(el))}
                style={{ transform: `translateY(${row().start}px)` }}
              >
                <Show when={dayMark(turn, props.turns[index() - 1], now())}>
                  {(name) => <div class="day-mark">{name()}</div>}
                </Show>
                {props.before?.(turn)}
                <TurnView
                  turn={turn}
                  cwd={props.cwd}
                  project={props.project}
                  start={props.start}
                  touched={() => touchedPaths(props.turns, props.cwd)}
                  repo={repo() ?? null}
                  enter={enter}
                  first={index() === 0}
                  last={isLast()}
                  expanded={expanded()}
                  onToggle={toggle}
                  onEnlarge={setEnlarged}
                  wait={props.wait ?? null}
                  withoutFiles={props.withoutFiles}
                  sessionId={props.sessionId}
                  detail={detail()}
                  replied={!!props.replied}
                  mark={props.mark?.turnId === turn.id ? props.mark : null}
                  tools={props.tools?.(turn)}
                  editor={index() === editedIndex() ? props.editing!.editor() : undefined}
                  ending={isLast() ? props.ending?.(turn) : undefined}
                  tasksDone={finished().get(turn.id)}
                  tasksNow={isLast() ? tasksNow() : null}
                  scroller={props.scroller}
                  planNumber={(id) => plansIn(props.turns).findIndex((plan) => plan.id === id) + 1}
                  onAnswerNow={isLast() ? props.onAnswerNow : undefined}
                />
              </li>
            );
          }}
        </For>
      </ol>
      <Show when={enlarged()}>
        {(id) => (
          <PictureViewer
            pictures={picturesIn(withSubagents(props.turns), (tool) => cardLabel(tool.name))}
            shown={id()}
            onShow={setEnlarged}
            onClose={() => setEnlarged(null)}
          />
        )}
      </Show>
    </>
  );
}
